import type {
  PluginActivationContext,
  PluginCommand,
  PluginDisposable,
  PluginNoteEvent,
  PluginProcessRequest,
  PluginProcessResult,
  PluginProjectContext,
  PluginSidebarView,
  PluginUserActionContext,
} from "@denote/plugin-sdk";

export type ProcessRunner = (
  request: PluginProcessRequest,
) => PluginProcessResult | Promise<PluginProcessResult>;

export interface FakeHostOptions {
  settings?: Record<string, unknown>;
  files?: Record<string, string>;
  /** Active project, or null when the vault has none. */
  project?: PluginProjectContext | null;
  /** Stands in for the host's process runner. Throw to refuse a request. */
  runProcess?: ProcessRunner;
}

export interface FakeHost {
  context: PluginActivationContext;
  action: PluginUserActionContext;
  files: Map<string, string>;
  commands: Map<string, PluginCommand>;
  sidebar: Map<string, PluginSidebarView>;
  clipboard: string[];
  processes: PluginProcessRequest[];
  logs: string[];
  emit: (event: PluginNoteEvent) => Promise<void>;
  run: (commandId: string, action?: PluginUserActionContext) => Promise<void>;
  dispose: () => Promise<void>;
}

/** The answer of the host for an executable that does not exist. */
export function missingExecutable(): never {
  throw new Error(
    "Plugin operation failed: Unable to start approved tool: No such file or directory (os error 2). Check its executable and arguments.",
  );
}

/** The answer of the host for an executable declared for another platform. */
export function otherPlatform(executable: string): never {
  throw new Error(
    `Plugin operation failed: Plugin denote.import-export is not allowed to run ${executable}`,
  );
}

function version(content: string): string {
  let hash = 0;
  for (let index = 0; index < content.length; index += 1) {
    hash = (Math.imul(hash, 31) + content.charCodeAt(index)) | 0;
  }
  return `v${hash}`;
}

/** An in-memory stand-in for the Denote plugin host. */
export function createFakeHost(options: FakeHostOptions = {}): FakeHost {
  const vault = new Map(Object.entries(options.files ?? {}));
  const storage = new Map<string, unknown>();
  const commands = new Map<string, PluginCommand>();
  const sidebar = new Map<string, PluginSidebarView>();
  const listeners = new Set<(event: PluginNoteEvent) => void | Promise<void>>();
  const disposables: PluginDisposable[] = [];
  const clipboard: string[] = [];
  const processes: PluginProcessRequest[] = [];
  const logs: string[] = [];
  const log = (level: string) => (text: string) => {
    logs.push(`${level}: ${text}`);
  };
  const runProcess: ProcessRunner =
    options.runProcess ?? (() => ({ exitCode: 0, stdout: "", stderr: "" }));

  const readText = async (path: string) => {
    const content = vault.get(path);
    if (content === undefined) {
      throw new Error(`${path} does not exist`);
    }
    return { content, version: version(content) };
  };
  const action: PluginUserActionContext = {
    capabilities: {
      workspaceWrite: {
        readText,
        writeText: async (path, content, expected) => {
          const current = await readText(path);
          if (current.version !== expected) {
            throw new Error(`${path} changed on disk. Reopen it before saving.`);
          }
          vault.set(path, content);
        },
      },
      clipboardWrite: {
        writeText: async (text) => {
          clipboard.push(text);
        },
      },
      process: {
        run: async (request) => {
          processes.push(request);
          return runProcess(request);
        },
      },
    },
  };

  const context: PluginActivationContext = {
    pluginId: "denote.import-export",
    logger: {
      debug: log("debug"),
      info: log("info"),
      warn: log("warn"),
      error: log("error"),
    },
    storage: {
      get: async <T>(key: string) => (storage.get(key) as T | undefined) ?? null,
      set: async (key, value) => {
        storage.set(key, value);
      },
      delete: async (key) => {
        storage.delete(key);
      },
      clear: async () => {
        storage.clear();
      },
    },
    settings: { getAll: async () => options.settings ?? {} },
    capabilities: {
      commands: {
        register: (command) => {
          if (commands.has(command.id)) {
            throw new Error(`Duplicate command ${command.id}`);
          }
          commands.set(command.id, command);
          return { dispose: () => void commands.delete(command.id) };
        },
      },
      sidebar: {
        register: (view) => {
          sidebar.set(view.id, view);
          return { dispose: () => void sidebar.delete(view.id) };
        },
      },
      noteEvents: {
        subscribe: (listener) => {
          listeners.add(listener);
          return { dispose: () => void listeners.delete(listener) };
        },
      },
      projectContext: {
        getCurrent: () => options.project ?? null,
        getRepositories: () => [],
        subscribe: () => ({ dispose: () => undefined }),
      },
    },
    subscriptions: { add: (disposable) => void disposables.push(disposable) },
  };

  return {
    context,
    action,
    files: vault,
    commands,
    sidebar,
    clipboard,
    processes,
    logs,
    emit: async (event) => {
      for (const listener of listeners) {
        await listener(event);
      }
    },
    run: async (commandId, scope = action) => {
      const command = commands.get(commandId);
      if (!command) {
        throw new Error(`Unknown command ${commandId}`);
      }
      await command.run(scope);
    },
    dispose: async () => {
      for (const disposable of disposables.reverse()) {
        await disposable.dispose();
      }
    },
  };
}
