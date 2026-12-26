import type {
  PluginManifest,
  PluginProcessCapability,
  PluginProcessResult,
} from "@denote/plugin-sdk";
import type { PdfEngine } from "./settings";

export type ExportFormat = "html" | "pdf" | "docx";

export const FORMAT_NAMES: Record<ExportFormat, string> = {
  html: "HTML",
  pdf: "PDF",
  docx: "Word",
};

const PLATFORMS = ["macos", "linux", "windows"] as const;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const MAX_DETAIL_LENGTH = 400;
// Pandoc's exit code when the PDF engine is not installed or not on the PATH.
const PDF_ENGINE_NOT_FOUND = 47;
const DEFAULT_PDF_ENGINE = "pdflatex";
const LATEX_ENGINES: ReadonlySet<string> = new Set(["pdflatex", "xelatex"]);
// MacTeX installs its programs here, outside the PATH of an application started from the Dock.
const MACTEX_FOLDER = "/Library/TeX/texbin";
// The host reports -1 when a signal ended the process.
const STOPPED_BY_SIGNAL = -1;

/** Executables the manifest declares for the process permission, one list for each platform. */
export function declaredExecutables(manifest: PluginManifest): string[][] {
  return manifest.permissions.flatMap((permission) =>
    permission.capability === "process"
      ? PLATFORMS.map((platform) => permission.executables[platform] ?? [])
      : [],
  );
}

function segments(path: string): string[] {
  return path.split(/[\\/]+/).filter((segment) => segment !== "" && segment !== ".");
}

/**
 * Rewrites a vault-relative path so that it resolves from the folder the host
 * runs the process in: the active project root, or the vault root without one.
 */
export function processPath(vaultPath: string, projectRoot: string | null): string {
  const target = segments(vaultPath);
  const root = projectRoot === null ? [] : segments(projectRoot);
  let shared = 0;
  while (
    shared < root.length &&
    shared < target.length - 1 &&
    root[shared] === target[shared]
  ) {
    shared += 1;
  }
  const relative = [...root.slice(shared).map(() => ".."), ...target.slice(shared)].join("/");
  // The leading "./" keeps a name that starts with a hyphen from reading as an option.
  return relative.startsWith("../") ? relative : `./${relative}`;
}

export interface ExportRequest {
  /** Vault-relative path of the note. */
  notePath: string;
  /** Vault-relative root of the active project, or null without one. */
  projectRoot: string | null;
  format: ExportFormat;
  title: string;
  /** The text of the note already shows the title, so Pandoc must not print it again. */
  titleInText: boolean;
  pdfEngine: PdfEngine;
}

export interface ExportPlan {
  /** Vault-relative path Pandoc writes. */
  output: string;
  arguments: string[];
}

/**
 * Pandoc looks for the images of a PDF or Word file in the working directory.
 * Denote resolves them from the folder of the note, so that folder is added.
 * A later search path wins, and naming any drops the default, hence both.
 */
function resourcePaths(input: string): string[] {
  const folder = input.slice(0, input.lastIndexOf("/"));
  return ["--resource-path=.", ...(folder === "." ? [] : [`--resource-path=${folder}`])];
}

/**
 * Pandoc prints the `title` metadata above the text. When the text already
 * shows it, an empty value also overrides a frontmatter `title`, and
 * `pagetitle` still names the HTML page.
 */
function titleArguments(title: string, inText: boolean): string[] {
  return inText
    ? ["--metadata", "title=", "--metadata", `pagetitle=${title}`]
    : ["--metadata", `title=${title}`];
}

/**
 * Plans one Pandoc run. `enginePath` names the PDF engine by its full path
 * instead of by the setting.
 */
export function planExport(request: ExportRequest, enginePath?: string): ExportPlan {
  const { notePath, projectRoot, format } = request;
  const pdfEngine = enginePath ?? (request.pdfEngine === "default" ? null : request.pdfEngine);
  if (CONTROL.test(notePath) || segments(notePath).includes("..")) {
    throw new Error(
      `${JSON.stringify(notePath)} cannot be passed to Pandoc: its path has a control character or leaves the vault. Rename the note or its folder and run the command again.`,
    );
  }
  const output = `${notePath.replace(/\.[^./\\]*$/, "")}.${format}`;
  if (output.toLowerCase() === notePath.toLowerCase()) {
    throw new Error(
      `${notePath} is already a .${format} file, and Pandoc would overwrite it with its own output. Run the command on a Markdown note.`,
    );
  }
  const title = request.title.replace(new RegExp(CONTROL, "g"), " ");
  const input = processPath(notePath, projectRoot);
  return {
    output,
    arguments: [
      input,
      "--from",
      "gfm",
      "--standalone",
      ...titleArguments(title, request.titleInText),
      "--output",
      processPath(output, projectRoot),
      ...(format === "html" ? [] : resourcePaths(input)),
      ...(format === "pdf" && pdfEngine !== null ? [`--pdf-engine=${pdfEngine}`] : []),
    ],
  };
}

/**
 * Full paths to try for a PDF engine that Pandoc did not find. Denote starts a
 * process with its own PATH, which on macOS leaves out the folders of Homebrew
 * and MacTeX, so the engine is looked for next to Pandoc and where MacTeX puts
 * it. Every PATH has /usr/bin, and Windows shares one PATH between programs.
 */
export function pdfEnginePaths(pandoc: string, engine: PdfEngine): string[] {
  const name = engine === "default" ? DEFAULT_PDF_ENGINE : engine;
  const folder = pandoc.slice(0, pandoc.lastIndexOf("/"));
  if (!pandoc.startsWith("/") || folder === "/usr/bin") {
    return [];
  }
  return [folder, ...(LATEX_ENGINES.has(name) ? [MACTEX_FOLDER] : [])].map(
    (path) => `${path}/${name}`,
  );
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function list(items: readonly string[]): string {
  return items.length > 1
    ? `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`
    : (items[0] ?? "");
}

export interface PandocRun {
  /** The executable that started. */
  executable: string;
  result: PluginProcessResult;
}

/**
 * Runs Pandoc from the first declared executable that starts. A plugin is not
 * told its platform, so every platform's list is tried in order. The host
 * reports a missing file as a tool it was unable to start, which moves on to
 * the next path, and refuses a path declared for another platform, which
 * skips the rest of that platform's list.
 */
export async function runPandoc(
  process: PluginProcessCapability,
  executables: readonly (readonly string[])[],
  args: readonly string[],
): Promise<PandocRun> {
  const attempted = new Set<string>();
  const missing: string[] = [];
  let answer = "";
  for (const platform of executables) {
    for (const executable of platform) {
      if (attempted.has(executable)) {
        continue;
      }
      attempted.add(executable);
      try {
        const result = await process.run({ executable, arguments: [...args] });
        return { executable, result };
      } catch (error) {
        const reason = message(error);
        if (reason.includes("exceeded its approved timeout")) {
          throw new Error(
            "Pandoc did not finish within 30 seconds, the limit Denote sets for a plugin process. Try a shorter note or another PDF engine.",
          );
        }
        if (reason.includes("is not allowed to run")) {
          break;
        }
        if (!reason.includes("Unable to start approved tool")) {
          throw error;
        }
        missing.push(executable);
        answer = reason;
      }
    }
  }
  const tried = missing.length > 0 ? missing : [...new Set(executables.flat())];
  throw new Error(
    `Pandoc could not be started from ${list(tried)}. Install Pandoc from pandoc.org, or link your installation to one of these paths, then run the command again.${answer === "" ? "" : ` Denote answered: ${answer}`}`,
  );
}

export interface ExportRun extends PandocRun {
  /** Vault-relative path Pandoc wrote. */
  output: string;
  /** Full paths of the PDF engine that were tried after Pandoc missed it on the PATH. */
  enginePaths: string[];
}

/**
 * Exports a note. When Pandoc misses the PDF engine on its PATH, the export
 * runs again with the full path of the engine, one known folder at a time.
 */
export async function runExport(
  process: PluginProcessCapability,
  executables: readonly (readonly string[])[],
  request: ExportRequest,
): Promise<ExportRun> {
  const plan = planExport(request);
  let run = await runPandoc(process, executables, plan.arguments);
  const enginePaths: string[] = [];
  const candidates =
    request.format === "pdf" ? pdfEnginePaths(run.executable, request.pdfEngine) : [];
  for (const path of candidates) {
    if (run.result.exitCode !== PDF_ENGINE_NOT_FOUND) {
      break;
    }
    enginePaths.push(path);
    run = await runPandoc(process, [[run.executable]], planExport(request, path).arguments);
  }
  return { ...run, output: plan.output, enginePaths };
}

/** Describes a Pandoc run that ended with a failing exit code. */
export function pandocFailure(
  result: PluginProcessResult,
  enginePaths: readonly string[] = [],
): string {
  const detail = (result.stderr.trim() || result.stdout.trim())
    .replace(/\s+/g, " ")
    .slice(0, MAX_DETAIL_LENGTH);
  let hint = "";
  if (result.exitCode === PDF_ENGINE_NOT_FOUND) {
    hint = `Pandoc did not find the PDF engine on the PATH that Denote was started with${
      enginePaths.length > 0 ? `, and it is not at ${list(enginePaths)} either` : ""
    }. Install it or choose another PDF engine in the plugin settings.`;
  } else if (result.exitCode === STOPPED_BY_SIGNAL || /file too large/i.test(detail)) {
    hint =
      "Pandoc was stopped while it worked. Denote limits each file a plugin process writes to 1 MiB, so an export larger than that cannot be written.";
  }
  return [`Pandoc failed with exit code ${result.exitCode}.`, hint, detail]
    .filter((part) => part !== "")
    .join(" ");
}
