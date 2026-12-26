import { describe, expect, it } from "vitest";
import { noteTitle, renderHtmlDocument } from "../src/html";

function render(source: string, includeFrontmatter = false) {
  const { html, title } = renderHtmlDocument(source, "Folder/Sample note.md", includeFrontmatter);
  return { html, title, page: new DOMParser().parseFromString(html, "text/html") };
}

function main(source: string): string {
  return render(source).page.querySelector("main")?.innerHTML.trim() ?? "";
}

describe("noteTitle", () => {
  it("prefers the frontmatter title, then the first heading, then the file name", () => {
    expect(noteTitle('---\ntitle: "Plan: phase two"\n---\n# Heading\n', "a/b.md").title).toBe(
      "Plan: phase two",
    );
    expect(noteTitle("---\ntags: [x]\n---\nIntro.\n\n## First *heading*\n\n# Later\n", "a/b.md").title).toBe(
      "First heading",
    );
    expect(noteTitle("Just text.\n", "Folder/Sample note.md").title).toBe("Sample note");
    expect(noteTitle("", ".md").title).toBe("Untitled");
  });

  it("reads a heading as plain text on one line", () => {
    expect(
      noteTitle("# Q&amp;A with `code`, [a link](x.md) <b>and</b> ![logo](l.png)\n", "n.md").title,
    ).toBe("Q&A with code, a link and logo");
    expect(noteTitle("Setext\ttitle\n=====\n", "n.md").title).toBe("Setext title");
    expect(noteTitle("```\n# not a heading\n```\n", "Notes/Fallback.markdown").title).toBe("Fallback");
  });

  it("skips an empty frontmatter title and cuts a very long one", () => {
    expect(noteTitle("---\ntitle:\n---\n# Heading\n", "n.md").title).toBe("Heading");
    expect(noteTitle(`# ${"x".repeat(300)}\n`, "n.md").title).toBe("x".repeat(200));
  });
});

describe("noteTitle in the text", () => {
  it.each([
    ["# Trip\n\nText.\n", true],
    ["---\ntitle: Trip\n---\n# trip\n", true],
    ["Intro.\n\n## Trip\n", true],
    ["---\ntitle: Trip\n---\n# Day one\n", false],
    ["Text.\n", false],
  ])("reads %j as %s", (source, inText) => {
    expect(noteTitle(source, "Notes/Trip.md").inText).toBe(inText);
  });
});

describe("renderHtmlDocument", () => {
  it("writes one standalone document with light and dark colors", () => {
    const { html, title, page } = render("# Sample\n\nText with **bold** and `code`.\n");
    expect(title).toBe("Sample");
    expect(html.startsWith("<!doctype html>\n<html>\n<head>\n")).toBe(true);
    expect(page.title).toBe("Sample");
    expect(page.querySelector("meta[charset]")?.getAttribute("charset")).toBe("utf-8");
    expect(page.querySelectorAll("style")).toHaveLength(1);
    expect(page.querySelector("style")?.textContent).toContain("color-scheme:light dark");
    expect(page.querySelector("style")?.textContent).toContain("prefers-color-scheme:dark");
    expect(page.querySelectorAll("script, link, iframe, base")).toHaveLength(0);
    expect(html).not.toMatch(/url\(|@import|https?:/);
    expect(main("# Sample\n\nText with **bold** and `code`.\n")).toBe(
      "<h1>Sample</h1>\n<p>Text with <strong>bold</strong> and <code>code</code>.</p>",
    );
  });

  it("renders GitHub-flavored Markdown", () => {
    const { page } = render(
      [
        "- [x] done",
        "- [ ] open",
        "",
        "| Item | Count |",
        "| :-- | --: |",
        "| Nails | 40 |",
        "",
        "~~old~~ <https://example.com/a?b=1&c=2> person@example.com",
        "",
        "```ts title",
        "const a = 1 < 2 && \"x\";",
        "```",
        "",
      ].join("\n"),
    );
    expect(page.querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
    expect(page.querySelector("td")?.textContent).toBe("Nails");
    expect(page.querySelector("del")?.textContent).toBe("old");
    expect([...page.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toEqual([
      "https://example.com/a?b=1&c=2",
      "mailto:person@example.com",
    ]);
    expect(page.querySelector("pre code")?.className).toBe("language-ts");
    expect(page.querySelector("pre code")?.textContent).toBe('const a = 1 < 2 && "x";\n');
  });

  it("shows raw HTML as text and leaves comments out", () => {
    const source = [
      '<div onclick="steal()">',
      "block",
      "</div>",
      "",
      "Inline <b>bold</b> and <script>alert(1)</script> and <kbd>a < b & c</kbd>.",
      "",
      "<!-- private remark -->",
      "",
      "Visible <!-- hidden --> text &copy; &lt;ok&gt;.",
      "",
    ].join("\n");
    const { page, html } = render(source);
    expect(page.querySelectorAll("div, b, script, kbd")).toHaveLength(0);
    expect(page.querySelector("p.raw")?.textContent).toBe('<div onclick="steal()">\nblock\n</div>');
    expect(page.querySelector("main")?.textContent).toContain(
      "Inline <b>bold</b> and <script>alert(1)</script> and <kbd>a < b & c</kbd>.",
    );
    expect(page.querySelector("main")?.textContent).toContain("Visible  text \u00a9 <ok>.");
    expect(html).not.toContain("private remark");
    expect(html).not.toContain("hidden");
  });

  it("keeps plain br tags as line breaks", () => {
    const { page } = render(
      [
        "| Item | Note |",
        "| --- | --- |",
        "| Paint | two<br>coats<BR />dry |",
        "",
        "One<br/>two",
        "",
        "<br>",
        "",
        '<br class="x" onclick="steal()">',
        "",
      ].join("\n"),
    );
    expect(page.querySelectorAll("td")[1]?.innerHTML).toBe("two<br>coats<br>dry");
    expect(page.querySelector("main > p")?.innerHTML).toBe("One<br>two");
    expect(page.querySelectorAll("main > br")).toHaveLength(1);
    expect(page.querySelector("p.raw")?.textContent).toBe('<br class="x" onclick="steal()">');
    expect(page.querySelectorAll("br")).toHaveLength(4);
    expect(noteTitle("# One<br>two\n", "n.md").title).toBe("One two");
  });

  it("keeps http, https, mailto, and relative targets and drops the rest", () => {
    const source = [
      "[web](https://example.com/a?x=1&amp;y=2 \"Go & see\") [plain](http://example.com)",
      "[mail](mailto:person@example.com) [note](../Other%20note.md#part) [anchor](#top)",
      "[script](javascript:alert(1)) [data](data:text/html,<b>x</b>) [file](file:///etc/hosts)",
      "[entity](&#x6A;avascript:alert(1)) [named](javascript&colon;alert(1)) [caps](JaVaScRiPt:alert(1))",
      "![ok](https://example.com/a.png \"Shot\") ![local](img/a%20b.png) ![bad **alt**](data:image/png;base64,AAAA) ![mail](mailto:person@example.com)",
      "",
    ].join("\n");
    const { page } = render(source);
    const links = [...page.querySelectorAll("a")].map((link) => [
      link.textContent,
      link.getAttribute("href"),
    ]);
    expect(links).toEqual([
      ["web", "https://example.com/a?x=1&y=2"],
      ["plain", "http://example.com"],
      ["mail", "mailto:person@example.com"],
      ["note", "../Other%20note.md#part"],
      ["anchor", "#top"],
      ["named", "javascript&colon;alert(1)"],
    ]);
    expect(page.querySelector("a")?.getAttribute("title")).toBe("Go & see");
    expect(page.querySelector("main")?.textContent).toContain("script data file");
    expect(page.querySelector("main")?.textContent).toContain("entity named caps");
    const images = [...page.querySelectorAll("img")].map((image) => [
      image.getAttribute("src"),
      image.getAttribute("alt"),
      image.getAttribute("title"),
    ]);
    expect(images).toEqual([
      ["https://example.com/a.png", "ok", "Shot"],
      ["img/a%20b.png", "local", null],
    ]);
    expect(page.querySelector("main")?.textContent).toContain("bad alt mail");
  });

  it("produces no script, handler, or unsafe target for hostile notes", () => {
    const hostile = [
      "<script>alert(1)</script>",
      "",
      "<img src=x onerror=alert(1)>",
      "",
      'Text <img src="x" onerror="alert(1)"> <svg/onload=alert(1)> <a href="javascript:alert(1)">x</a>',
      "",
      "<kbd><img src=x onerror=alert(1)//</kbd> <code>`<script>alert(1)</script>`</code>",
      "",
      "[a](java\tscript:alert(1)) [b]( javascript:alert(1)) [c](vbscript:msgbox(1))",
      "",
      "[d](<javascript:alert(1)>) [f][e] <javascript:alert(1)> ![g](javascript:alert(1))",
      "",
      "[e]: javascript:alert(1)",
      "",
      '[h](https://example.com/"onmouseover="alert(1)) ![i](x.png "t\\" onerror=\\"alert(1)")',
      "",
      '```"><script>alert(1)</script>',
      "</code></pre><script>alert(1)</script>",
      "```",
      "",
      "| a | b |",
      "| --- | --- |",
      "| <script>alert(1)</script> | [x](javascript:alert(1)) |",
      "",
      "</main></body><script>alert(1)</script>",
      "",
      "<style>body{display:none}</style><iframe src=https://example.com></iframe>",
      "",
    ].join("\n");
    const { page } = render(`---\ntitle: "</title><script>alert(1)</script>"\nkey: "<img src=x onerror=alert(1)>"\n---\n${hostile}`, true);
    expect(page.querySelectorAll("script, iframe, object, embed, svg, form, base, link")).toHaveLength(0);
    expect(page.querySelectorAll("style")).toHaveLength(1);
    for (const element of page.querySelectorAll("*")) {
      for (const attribute of element.attributes) {
        expect(attribute.name.startsWith("on"), `${element.tagName} ${attribute.name}`).toBe(false);
      }
    }
    for (const link of page.querySelectorAll("a")) {
      expect(link.getAttribute("href")).toMatch(/^(https?:|mailto:|[^:]*$)/);
    }
    for (const image of page.querySelectorAll("img")) {
      expect(image.getAttribute("src")).toMatch(/^(https?:|[^:]*$)/);
    }
    expect(page.title).toBe("</title><script>alert(1)</script>");
    expect(page.querySelectorAll("body > *")).toHaveLength(1);
  });

  it("adds the frontmatter as a table only when asked", () => {
    const source = [
      "---",
      "title: Trip",
      "tags:",
      "  - rail",
      '  - "sea & air"',
      "owner: 'Sample Person' # comment",
      "aliases: [One, \"Two\"]",
      "summary: >",
      "  Three days",
      "  by train.",
      "# a comment line",
      "---",
      "Body.",
      "",
    ].join("\n");
    expect(render(source).page.querySelector("table")).toBeNull();
    const { page } = render(source, true);
    const rows = [...page.querySelectorAll("table.frontmatter tr")].map((row) => [
      row.querySelector("th")?.textContent,
      row.querySelector("td")?.textContent,
    ]);
    expect(rows).toEqual([
      ["title", "Trip"],
      ["tags", "rail, sea & air"],
      ["owner", "Sample Person"],
      ["aliases", "One, Two"],
      ["summary", "Three days by train."],
    ]);
    expect(page.querySelector("main")?.lastElementChild?.outerHTML).toBe("<p>Body.</p>");
    expect(render("No frontmatter.\n", true).page.querySelector("table")).toBeNull();
  });

  it("accepts Windows line endings", () => {
    expect(main("---\r\ntitle: T\r\n---\r\n# A\r\n\r\nB\r\n")).toBe("<h1>A</h1>\n<p>B</p>");
  });
});
