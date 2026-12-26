import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { noteTitle } from "../src/html";
import { planExport } from "../src/pandoc";

// CI sets PANDOC to an installed Pandoc. Without it these tests are skipped.
const pandoc = process.env.PANDOC;

describe.runIf(pandoc)("the title in a real Pandoc export", () => {
  let folder: string;
  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), "import-export-"));
  });
  afterAll(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  const run = (source: string, format: "html" | "docx") => {
    writeFileSync(join(folder, "Note.md"), source);
    const { title, inText } = noteTitle(source, "Note.md");
    const plan = planExport({
      notePath: "Note.md",
      projectRoot: null,
      format,
      title,
      titleInText: inText,
      pdfEngine: "default",
    });
    execFileSync(pandoc!, plan.arguments, { cwd: folder });
    return join(folder, plan.output);
  };

  const cases: Array<[string, string]> = [
    ["a heading", "# Site plan\n\nText.\n"],
    ["a heading and the same frontmatter title", "---\ntitle: Site plan\n---\n# Site plan\n\nText.\n"],
    ["a frontmatter title only", "---\ntitle: Site plan\n---\nText.\n"],
  ];

  it.each(cases)("shows once in HTML with %s", (_name, source) => {
    const page = new DOMParser().parseFromString(readFileSync(run(source, "html"), "utf8"), "text/html");
    expect(page.title).toBe("Site plan");
    expect(page.body.textContent?.match(/Site plan/g)).toHaveLength(1);
  });

  it.each(cases)("shows once in Word with %s", (_name, source) => {
    const xml = execFileSync("unzip", ["-p", run(source, "docx"), "word/document.xml"], {
      encoding: "utf8",
    });
    const paragraphs = [...xml.matchAll(/<w:p[ >].*?<\/w:p>/gs)].map((match) =>
      match[0].replace(/<[^>]+>/g, "").trim(),
    );
    expect(paragraphs).toEqual(["Site plan", "Text."]);
  });
});
