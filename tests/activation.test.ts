import { describe, expect, it } from "vitest";
import { parsePluginManifest } from "@denote/plugin-sdk";
import manifest from "../plugin.json";
import plugin from "../src/index";
import { declaredExecutables } from "../src/pandoc";
import { activateImportExport } from "../src/plugin";
import { PDF_ENGINES } from "../src/settings";
import {
  createFakeHost,
  missingExecutable,
  otherPlatform,
  type FakeHost,
  type FakeHostOptions,
} from "./fakeHost";

const ID = "denote.import-export";
const COPY_HTML = `${ID}.copy-html`;
const PANDOC_HTML = `${ID}.pandoc-html`;
const PANDOC_PDF = `${ID}.pandoc-pdf`;
const PANDOC_DOCX = `${ID}.pandoc-docx`;
const CLEAN_NOTION = `${ID}.clean-notion`;
const COPY_CSV = `${ID}.copy-csv-table`;
const MAC = "/opt/homebrew/bin/pandoc";
const LOCAL = "/usr/local/bin/pandoc";
const EXECUTABLES = declaredExecutables(plugin.manifest);

async function activate(options: FakeHostOptions = {}): Promise<FakeHost> {
  const host = createFakeHost(options);
  await activateImportExport(host.context, EXECUTABLES);
  return host;
}

function view(host: FakeHost): string {
  return host.sidebar.get(`${ID}.overview`)?.content ?? "";
}

describe("Import and export", () => {
  it("declares a valid manifest and exports it", () => {
    expect(parsePluginManifest(manifest).id).toBe(ID);
    expect(plugin.manifest.permissions.map((entry) => entry.capability)).toEqual([
      "commands",
      "sidebar",
      "note-events",
      "workspace-write",
      "clipboard-write",
      "project-context",
      "process",
    ]);
    expect(manifest.settings.properties.pdfEngine.options.map((option) => option.value)).toEqual([
      ...PDF_ENGINES,
    ]);
    expect(manifest.legal).toEqual(["legal/THIRD_PARTY_NOTICES.md", "legal/marked-LICENSE.md"]);
  });

  it("changes nothing on activation and registers its commands and view", async () => {
    const files = { "Notes/Trip.md": "# Trip\n", "Data/list.csv": "a,b\n" };
    const host = await activate({ files });
    expect(Object.fromEntries(host.files)).toEqual(files);
    expect(host.clipboard).toEqual([]);
    expect(host.processes).toEqual([]);
    expect([...host.commands.values()].map((command) => command.title)).toEqual([
      "Import and export: copy the current note as HTML",
      "Import and export: export the current note to HTML with Pandoc",
      "Import and export: export the current note to PDF with Pandoc",
      "Import and export: export the current note to Word with Pandoc",
      "Import and export: clean up the Notion export in the current note",
      "Import and export: copy the open CSV as a Markdown table",
    ]);
    expect([...host.commands.keys()]).toEqual([
      COPY_HTML,
      PANDOC_HTML,
      PANDOC_PDF,
      PANDOC_DOCX,
      CLEAN_NOTION,
      COPY_CSV,
    ]);
    expect(view(host)).toContain("Current note: none. Open or edit a Markdown note first.");
    expect(view(host)).toContain("PDF engine: chosen by Pandoc");
    expect(view(host)).not.toContain("Last action");
  });

  it("copies the current note as an HTML document", async () => {
    const host = await activate({
      files: { "Notes/Trip.md": "---\ntitle: Rail trip\n---\n# Day one\n\nPack <b>light</b>.\n" },
    });
    await host.emit({ path: "Notes/Trip.md", kind: "opened" });
    await host.run(COPY_HTML);

    expect(host.clipboard).toHaveLength(1);
    const html = host.clipboard[0] ?? "";
    expect(html).toContain("<title>Rail trip</title>");
    expect(html).toContain("<h1>Day one</h1>\n<p>Pack &lt;b&gt;light&lt;/b&gt;.</p>");
    expect(html).not.toContain("frontmatter");
    expect(host.files.get("Notes/Trip.md")).toContain("Pack <b>light</b>.");
    expect(view(host)).toContain(
      'Last action: Copied Notes/Trip.md as HTML titled "Rail trip" (1 KiB).',
    );
  });

  it("adds the frontmatter table with the setting", async () => {
    const host = await activate({
      settings: { includeFrontmatter: true },
      files: { "Trip.md": "---\ntitle: Rail trip\n---\nText.\n" },
    });
    await host.emit({ path: "Trip.md", kind: "changed" });
    await host.run(COPY_HTML);
    expect(host.clipboard[0]).toContain(
      '<table class="frontmatter">\n<tbody>\n<tr><th scope="row">title</th><td>Rail trip</td></tr>',
    );
    expect(view(host)).toContain("Frontmatter table in copied HTML: on");
  });

  it("exports with the first Pandoc that starts, from the project folder", async () => {
    const host = await activate({
      settings: { pdfEngine: "typst" },
      project: { projectId: "project-1", rootPath: "Work/Site" },
      files: { "Work/Site/docs/Plan.md": "# Site plan\n\nText.\n" },
      runProcess: (request) =>
        request.executable === MAC
          ? missingExecutable()
          : { exitCode: 0, stdout: "", stderr: "" },
    });
    await host.emit({ path: "Work/Site/docs/Plan.md", kind: "saved" });
    await host.run(PANDOC_PDF);

    expect(host.processes).toEqual([
      expect.objectContaining({ executable: MAC }),
      {
        executable: LOCAL,
        arguments: [
          "./docs/Plan.md",
          "--from",
          "gfm",
          "--standalone",
          "--metadata",
          "title=",
          "--metadata",
          "pagetitle=Site plan",
          "--output",
          "./docs/Plan.pdf",
          "--resource-path=.",
          "--resource-path=./docs",
          "--pdf-engine=typst",
        ],
      },
    ]);
    expect(view(host)).toContain(
      "Last action: Exported Work/Site/docs/Plan.md to Work/Site/docs/Plan.pdf with Pandoc.",
    );
    expect(view(host)).toContain("PDF engine: typst");

    await host.run(PANDOC_DOCX);
    await host.run(PANDOC_HTML);
    expect(host.processes.slice(2).map((request) => request.executable)).toEqual([LOCAL, LOCAL]);
    expect(host.processes[2]?.arguments).toContain("./docs/Plan.docx");
    expect(host.processes[3]?.arguments.at(-1)).toBe("./docs/Plan.html");
    expect([...host.files.keys()]).toEqual(["Work/Site/docs/Plan.md"]);
  });

  it("reports Pandoc warnings and failures", async () => {
    let answer = { exitCode: 0, stdout: "", stderr: "[WARNING] Could not fetch\n  a resource\n" };
    const host = await activate({
      files: { "Trip.md": "Text.\n" },
      runProcess: () => answer,
    });
    await host.emit({ path: "Trip.md", kind: "opened" });
    await host.run(PANDOC_HTML);
    expect(host.processes[0]?.arguments).toContain("title=Trip");
    expect(view(host)).toContain(
      "Exported Trip.md to Trip.html with Pandoc. Pandoc reported: [WARNING] Could not fetch a resource",
    );
    expect(host.logs).toContain("warn: Pandoc reported warnings.");

    answer = { exitCode: 47, stdout: "", stderr: "pdflatex not found." };
    await expect(host.run(PANDOC_PDF)).rejects.toThrow(
      "Pandoc failed with exit code 47. Pandoc did not find the PDF engine on the PATH that Denote was started with, and it is not at /opt/homebrew/bin/pdflatex or /Library/TeX/texbin/pdflatex either.",
    );
    expect(host.processes).toHaveLength(4);
    expect(view(host)).toContain("Last action: Failed: Pandoc failed with exit code 47.");
    expect(host.logs).toContain("error: Could not export the current note to PDF with Pandoc.");
  });

  it("finds a PDF engine that is installed next to Pandoc but not on the PATH", async () => {
    const host = await activate({
      settings: { pdfEngine: "typst" },
      files: { "Trip.md": "# Trip\n" },
      runProcess: (request) =>
        request.arguments.includes("--pdf-engine=typst")
          ? { exitCode: 47, stdout: "", stderr: "typst not found." }
          : { exitCode: 0, stdout: "", stderr: "" },
    });
    await host.emit({ path: "Trip.md", kind: "opened" });
    await host.run(PANDOC_PDF);
    expect(host.processes.map((request) => request.arguments.at(-1))).toEqual([
      "--pdf-engine=typst",
      "--pdf-engine=/opt/homebrew/bin/typst",
    ]);
    expect(view(host)).toContain("Last action: Exported Trip.md to Trip.pdf with Pandoc.");
  });

  it("explains a missing Pandoc and missing permissions", async () => {
    const host = await activate({
      files: { "Trip.md": "Text.\n" },
      runProcess: (request) =>
        request.executable.startsWith("C:")
          ? otherPlatform(request.executable)
          : missingExecutable(),
    });
    await host.emit({ path: "Trip.md", kind: "opened" });
    await expect(host.run(PANDOC_HTML)).rejects.toThrow(
      "Pandoc could not be started from /opt/homebrew/bin/pandoc, /usr/local/bin/pandoc or /usr/bin/pandoc. Install Pandoc from pandoc.org",
    );
    expect(host.processes).toHaveLength(4);

    const { process: _process, ...withoutProcess } = host.action.capabilities;
    await expect(host.run(PANDOC_HTML, { capabilities: withoutProcess })).rejects.toThrow(
      "Import and export needs the Process permission to run Pandoc.",
    );
    const { clipboardWrite: _clipboard, ...withoutClipboard } = host.action.capabilities;
    await expect(host.run(COPY_HTML, { capabilities: withoutClipboard })).rejects.toThrow(
      "Import and export needs the Clipboard write permission.",
    );
    await expect(host.run(CLEAN_NOTION, { capabilities: {} })).rejects.toThrow(
      "Import and export needs the Workspace write permission.",
    );

    const bare = createFakeHost({ files: { "Trip.md": "Text.\n" } });
    const { projectContext: _project, ...capabilities } = bare.context.capabilities;
    await activateImportExport({ ...bare.context, capabilities }, EXECUTABLES);
    await bare.emit({ path: "Trip.md", kind: "opened" });
    await expect(bare.run(PANDOC_HTML)).rejects.toThrow(
      "Import and export needs the Project context permission",
    );
    expect(bare.processes).toEqual([]);
  });

  it("cleans up a Notion export in place, once", async () => {
    const id = "0123456789abcdef0123456789abcdef";
    const host = await activate({
      files: {
        "Import/Trip.md": `# Trip ${id}\n\nStatus: Draft\n\n<aside>\nBook seats.\n</aside>\n`,
      },
    });
    await host.emit({ path: "Import/Trip.md", kind: "opened" });
    await host.run(CLEAN_NOTION);
    const cleaned = "---\nstatus: Draft\n---\n# Trip\n\n> Book seats.\n";
    expect(host.files.get("Import/Trip.md")).toBe(cleaned);
    expect(view(host)).toContain("Last action: Cleaned up the Notion export in Import/Trip.md.");

    await host.run(CLEAN_NOTION);
    expect(host.files.get("Import/Trip.md")).toBe(cleaned);
    expect(view(host)).toContain("Last action: Found nothing to clean up in Import/Trip.md.");
  });

  it("copies the open CSV as a table and tracks it apart from the note", async () => {
    const host = await activate({
      files: {
        "Data/tasks.csv": 'Task,Note\nPaint,"two|coats"\nSand,\n',
        "Data/big.csv": `n\n${Array.from({ length: 1200 }, (_, index) => index).join("\n")}\n`,
        "Trip.md": "Text.\n",
      },
    });
    await expect(host.run(COPY_CSV)).rejects.toThrow(
      "Open or edit a .csv file in Denote, then run this command again.",
    );
    await host.emit({ path: "Data/tasks.csv", kind: "opened" });
    await host.emit({ path: "Trip.md", kind: "opened" });
    expect(view(host)).toContain("Current note: Trip.md\nOpen CSV: Data/tasks.csv");

    await host.run(COPY_CSV);
    expect(host.clipboard.at(-1)).toBe(
      "| Task | Note |\n| --- | --- |\n| Paint | two\\|coats |\n| Sand |  |\n",
    );
    expect(view(host)).toContain(
      "Last action: Copied 2 rows and 2 columns of Data/tasks.csv as a Markdown table (1 KiB).",
    );

    await host.emit({ path: "Data/big.csv", kind: "changed" });
    await host.run(COPY_CSV);
    expect(view(host)).toContain(
      "Copied the first 1,000 of 1,200 rows and 1 column of Data/big.csv as a Markdown table",
    );
    await host.emit({ path: "Data/big.csv", kind: "closed" });
    expect(view(host)).toContain("Open CSV: Data/tasks.csv");
    expect(host.files.get("Data/tasks.csv")).toContain("two|coats");
  });

  it("acts on the Markdown note that was opened or edited last", async () => {
    const host = await activate({
      files: { "One.md": "# One\n", "Two.md": "# Two\n", "board.svg": "<svg/>" },
    });
    await expect(host.run(COPY_HTML)).rejects.toThrow(
      "Open or edit a Markdown note, then run this command again.",
    );
    expect(view(host)).toContain("Last action: Failed: Open or edit a Markdown note");

    await host.emit({ path: "One.md", kind: "opened" });
    await host.emit({ path: "Two.md", kind: "opened" });
    await host.emit({ path: "board.svg", kind: "opened" });
    await host.run(COPY_HTML);
    expect(host.clipboard.at(-1)).toContain("<title>Two</title>");

    await host.emit({ path: "Two.md", kind: "closed" });
    await host.run(COPY_HTML);
    expect(host.clipboard.at(-1)).toContain("<title>One</title>");
  });

  it("refuses to copy more than the clipboard limit and says what failed to read", async () => {
    const host = await activate({ files: { "Big.md": `${"word ".repeat(220_000)}\n` } });
    await host.emit({ path: "Big.md", kind: "opened" });
    await expect(host.run(COPY_HTML)).rejects.toThrow(
      "The HTML document is 1,076 KiB, over the 1 MiB a plugin may copy.",
    );
    expect(host.clipboard).toEqual([]);

    await host.emit({ path: "Gone.md", kind: "opened" });
    await expect(host.run(COPY_HTML)).rejects.toThrow("Gone.md does not exist");
  });

  it("rejects an unknown PDF engine", async () => {
    await expect(activate({ settings: { pdfEngine: "paper" } })).rejects.toThrow(
      "PDF engine must be one of default, tectonic, weasyprint, wkhtmltopdf, typst, xelatex.",
    );
  });

  it("works without the sidebar permission and cleans up on disposal", async () => {
    const host = createFakeHost({ files: { "Trip.md": "Text.\n" } });
    const { sidebar: _sidebar, ...capabilities } = host.context.capabilities;
    await activateImportExport({ ...host.context, capabilities }, EXECUTABLES);
    await host.emit({ path: "Trip.md", kind: "opened" });
    await host.run(COPY_HTML);
    expect(host.sidebar.size).toBe(0);
    expect(host.clipboard).toHaveLength(1);

    const full = await activate();
    await full.emit({ path: "Trip.md", kind: "opened" });
    await full.dispose();
    expect(full.commands.size).toBe(0);
    expect(full.sidebar.size).toBe(0);
  });

  it("requires its core permissions", async () => {
    const host = createFakeHost();
    await expect(
      activateImportExport({ ...host.context, capabilities: {} }, EXECUTABLES),
    ).rejects.toThrow("Import and export needs the Commands and Note events permissions.");
  });
});
