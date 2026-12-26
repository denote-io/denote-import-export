import type {
  PluginActivationContext,
  PluginDisposable,
  PluginUserActionContext,
  PluginWorkspaceWriteCapability,
} from "@denote/plugin-sdk";
import { csvToMarkdownTable, isCsvPath, MAX_TABLE_ROWS } from "./csv";
import { CurrentNote, isMarkdownPath } from "./currentNote";
import { noteTitle, renderHtmlDocument } from "./html";
import { cleanNotionExport } from "./notion";
import { FORMAT_NAMES, pandocFailure, runExport, type ExportFormat } from "./pandoc";
import { parseSettings, type ImportExportSettings } from "./settings";

const NAME = "Import and export";
const CLIPBOARD_LIMIT = 1024 * 1024;
const MAX_WARNING_LENGTH = 300;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function workspace(action: PluginUserActionContext): PluginWorkspaceWriteCapability {
  const capability = action.capabilities.workspaceWrite;
  if (!capability) {
    throw new Error(`${NAME} needs the Workspace write permission.`);
  }
  return capability;
}

function utf8Length(text: string): number {
  let bytes = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

function kibibytes(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1024)).toLocaleString("en-US")} KiB`;
}

/** Copies text and returns its size, after checking the host's clipboard limit. */
async function copy(
  action: PluginUserActionContext,
  text: string,
  subject: string,
): Promise<string> {
  const clipboard = action.capabilities.clipboardWrite;
  if (!clipboard) {
    throw new Error(`${NAME} needs the Clipboard write permission.`);
  }
  const size = utf8Length(text);
  if (size > CLIPBOARD_LIMIT) {
    throw new Error(
      `${subject} is ${kibibytes(size)}, over the 1 MiB a plugin may copy. Split the source into smaller parts and copy them one at a time.`,
    );
  }
  await clipboard.writeText(text);
  return kibibytes(size);
}

export async function activateImportExport(
  context: PluginActivationContext,
  executables: readonly (readonly string[])[],
): Promise<void> {
  const { commands, noteEvents, projectContext, sidebar } = context.capabilities;
  if (!commands || !noteEvents) {
    throw new Error(`${NAME} needs the Commands and Note events permissions.`);
  }
  const settings = parseSettings(await context.settings.getAll());
  const current = new CurrentNote();
  let pandoc: string | null = null;
  let lastAction = "";
  let view: PluginDisposable | null = null;
  let viewText = "";

  const refreshView = () => {
    if (!sidebar) {
      return;
    }
    const text = overview(
      settings,
      current.latest(isMarkdownPath),
      current.latest(isCsvPath),
      lastAction,
    );
    if (text === viewText) {
      return;
    }
    viewText = text;
    // The host replaces a view registered again under the same ID, so only
    // the newest handle needs disposing.
    view = sidebar.register({
      id: `${context.pluginId}.overview`,
      title: NAME,
      content: text,
    });
  };

  const requireNote = (): string => {
    const path = current.latest(isMarkdownPath);
    if (path === null) {
      throw new Error("Open or edit a Markdown note, then run this command again.");
    }
    return path;
  };

  const register = (
    id: string,
    title: string,
    run: (action: PluginUserActionContext) => Promise<string>,
  ) => {
    context.subscriptions.add(
      commands.register({
        id: `${context.pluginId}.${id}`,
        title: `${NAME}: ${title}`,
        run: async (action) => {
          try {
            lastAction = await run(action);
          } catch (error) {
            lastAction = `Failed: ${message(error)}`;
            context.logger.error(`Could not ${title}.`, { error: message(error) });
            throw error;
          } finally {
            refreshView();
          }
        },
      }),
    );
  };

  const exportWithPandoc =
    (format: ExportFormat) => async (action: PluginUserActionContext) => {
      const process = action.capabilities.process;
      if (!process) {
        throw new Error(`${NAME} needs the Process permission to run Pandoc.`);
      }
      if (!projectContext) {
        throw new Error(
          `${NAME} needs the Project context permission to find the folder Pandoc runs in.`,
        );
      }
      // Read before the first await: the host fixes the working directory
      // when the command starts.
      const projectRoot = projectContext.getCurrent()?.rootPath ?? null;
      const path = requireNote();
      const note = await workspace(action).readText(path);
      const { title, inText } = noteTitle(note.content, path);
      const run = await runExport(
        process,
        pandoc === null ? executables : [[pandoc], ...executables],
        {
          notePath: path,
          projectRoot,
          format,
          title,
          titleInText: inText,
          pdfEngine: settings.pdfEngine,
        },
      );
      pandoc = run.executable;
      if (run.result.exitCode !== 0) {
        throw new Error(pandocFailure(run.result, run.enginePaths));
      }
      const warnings = run.result.stderr.trim().replace(/\s+/g, " ");
      if (warnings !== "") {
        context.logger.warn("Pandoc reported warnings.", { path, warnings });
      }
      return `Exported ${path} to ${run.output} with Pandoc.${
        warnings === "" ? "" : ` Pandoc reported: ${warnings.slice(0, MAX_WARNING_LENGTH)}`
      }`;
    };

  register("copy-html", "copy the current note as HTML", async (action) => {
    const path = requireNote();
    const note = await workspace(action).readText(path);
    const document = renderHtmlDocument(note.content, path, settings.includeFrontmatter);
    const size = await copy(action, document.html, "The HTML document");
    return `Copied ${path} as HTML titled "${document.title}" (${size}).`;
  });

  for (const format of ["html", "pdf", "docx"] as const) {
    register(
      `pandoc-${format}`,
      `export the current note to ${FORMAT_NAMES[format]} with Pandoc`,
      exportWithPandoc(format),
    );
  }

  register(
    "clean-notion",
    "clean up the Notion export in the current note",
    async (action) => {
      const files = workspace(action);
      const path = requireNote();
      const note = await files.readText(path);
      const cleaned = cleanNotionExport(note.content);
      if (cleaned === note.content) {
        return `Found nothing to clean up in ${path}.`;
      }
      await files.writeText(path, cleaned, note.version);
      return `Cleaned up the Notion export in ${path}.`;
    },
  );

  register("copy-csv-table", "copy the open CSV as a Markdown table", async (action) => {
    const path = current.latest(isCsvPath);
    if (path === null) {
      throw new Error("Open or edit a .csv file in Denote, then run this command again.");
    }
    const file = await workspace(action).readText(path);
    const table = csvToMarkdownTable(file.content);
    const size = await copy(action, table.markdown, "The Markdown table");
    const rows =
      table.totalRows > table.rows
        ? `the first ${table.rows.toLocaleString("en-US")} of ${table.totalRows.toLocaleString("en-US")} rows`
        : `${table.rows} ${table.rows === 1 ? "row" : "rows"}`;
    return `Copied ${rows} and ${table.columns} ${
      table.columns === 1 ? "column" : "columns"
    } of ${path} as a Markdown table (${size}).`;
  });

  context.subscriptions.add(
    noteEvents.subscribe((event) => {
      current.handle(event);
      refreshView();
    }),
  );

  context.subscriptions.add({
    dispose: async () => {
      await view?.dispose();
      view = null;
    },
  });

  refreshView();
}

function overview(
  settings: ImportExportSettings,
  note: string | null,
  csv: string | null,
  lastAction: string,
): string {
  const lines = [
    `Current note: ${note ?? "none. Open or edit a Markdown note first."}`,
    `Open CSV: ${csv ?? "none. Open a .csv file to copy it as a table."}`,
    "",
    "Commands, from the command palette",
    "  Copy the current note as HTML",
    "  Export the current note to HTML, PDF, or Word with Pandoc",
    "  Clean up the Notion export in the current note",
    "  Copy the open CSV as a Markdown table",
    "",
    "Pandoc writes next to the note and replaces a file with the same name.",
    `PDF engine: ${settings.pdfEngine === "default" ? "chosen by Pandoc" : settings.pdfEngine}`,
    `Frontmatter table in copied HTML: ${settings.includeFrontmatter ? "on" : "off"}`,
    `A copied table holds at most ${MAX_TABLE_ROWS.toLocaleString("en-US")} rows.`,
  ];
  if (lastAction !== "") {
    lines.push("", `Last action: ${lastAction}`);
  }
  return lines.join("\n");
}
