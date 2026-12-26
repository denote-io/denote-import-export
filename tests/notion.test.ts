import { describe, expect, it } from "vitest";
import { cleanNotionExport } from "../src/notion";

const ID = "0123456789abcdef0123456789abcdef";

function lines(...content: string[]): string {
  return `${content.join("\n")}\n`;
}

describe("cleanNotionExport: page properties", () => {
  it("moves the properties under the title into frontmatter", () => {
    const note = lines(
      `# Garden plan ${ID}`,
      "",
      "Created: March 3, 2031 10:12 AM",
      "Status: In progress",
      "Tags: beds, tools",
      "Priority: 2",
      "Review URL: https://example.com/review",
      "",
      "First paragraph.",
    );
    expect(cleanNotionExport(note)).toBe(
      lines(
        "---",
        'created: "March 3, 2031 10:12 AM"',
        "status: In progress",
        "tags: beds, tools",
        "priority: 2",
        'review-url: "https://example.com/review"',
        "---",
        "# Garden plan",
        "",
        "First paragraph.",
      ),
    );
  });

  it("keeps the keys the note already has and leaves those properties in the body", () => {
    const note = lines(
      "---",
      "status: Done",
      "Tags: [a, b]",
      "---",
      "# Title",
      "",
      "Status: In progress",
      "Tags: x, y",
      "Owner: Sample Person",
      "",
      "Body.",
    );
    expect(cleanNotionExport(note)).toBe(
      lines(
        "---",
        "status: Done",
        "Tags: [a, b]",
        "owner: Sample Person",
        "---",
        "# Title",
        "",
        "Status: In progress",
        "Tags: x, y",
        "",
        "Body.",
      ),
    );
  });

  it("takes every property paragraph in a row and quotes what YAML would misread", () => {
    const note = lines(
      "# Title",
      "Due date (UTC): 2031-05-06",
      "On: Yes",
      "",
      "Note: see #4 first",
      "Summary: - starts with a hyphen",
      "",
      "Text: with a colon is still text.",
      "And a second line.",
    );
    expect(cleanNotionExport(note)).toBe(
      lines(
        "---",
        "due-date-utc: 2031-05-06",
        '"on": Yes',
        'note: "see #4 first"',
        'summary: "- starts with a hyphen"',
        "---",
        "# Title",
        "",
        "Text: with a colon is still text.",
        "And a second line.",
      ),
    );
  });

  it("takes a property without a value next to one that has a value", () => {
    const note = lines("# Title", "", "Owner:", "Status: Draft<br>", "Due: <br>", "", "Body.");
    expect(cleanNotionExport(note)).toBe(
      lines("---", 'owner: ""', "status: Draft", 'due: ""', "---", "# Title", "", "Body."),
    );
  });

  it("leaves a note alone that does not start with a title or has no property lines", () => {
    for (const note of [
      lines("Status: Draft", "", "Text."),
      lines("## Section", "", "Status: Draft"),
      lines("# Title", "", "1. Step: mix the paint", "2. Step: wait"),
      lines("# Title", "", "Status: Draft", "and more text"),
      lines("# Title", "", "Shopping list:", "", "- Nails"),
      lines("# Title", "", "https://example.com: a link, not a property"),
    ]) {
      expect(cleanNotionExport(note)).toBe(note);
    }
  });

  it("keeps the delimiters of existing frontmatter as they are", () => {
    const note = lines("---  ", "id: 7", "...", "# Title", "", "Area: North", "", "Body.");
    expect(cleanNotionExport(note)).toBe(
      lines("---  ", "id: 7", "area: North", "...", "# Title", "", "Body."),
    );
  });
});

describe("cleanNotionExport: IDs and labels", () => {
  it("cleans link labels and leaves link targets as they are", () => {
    const note = lines(
      `[Sub%20page%20${ID}.md](Sub%20page%20${ID}.md)`,
      `[Tasks ${ID}](Tasks%20${ID}.csv) and ![Chart%201](Garden%20plan%20${ID}/chart.png)`,
      "[caf%C3%A9 menu](menu.md)",
    );
    expect(cleanNotionExport(note)).toBe(
      lines(
        `[Sub page.md](Sub%20page%20${ID}.md)`,
        `[Tasks](Tasks%20${ID}.csv) and ![Chart 1](Garden%20plan%20${ID}/chart.png)`,
        "[café menu](menu.md)",
      ),
    );
  });

  it("keeps labels that only look encoded or would break when decoded", () => {
    const note = lines(
      "[100%25 ready](a.md) [a%5Bb%5D](b.md) [bad %E0%A4 bytes](c.md) [50% off](d.md)",
      `[${ID}](only-an-id.md) [sha ${ID}01234567](longer.md) [ spaced ](e.md)`,
      `\`[Sub%20page ${ID}](x.md)\` and [see \`%20\` here](f.md)`,
      "```",
      `[Sub%20page ${ID}](x.md)`,
      "```",
    );
    expect(cleanNotionExport(note)).toBe(note);
  });

  it("decodes until nothing is left to decode", () => {
    expect(cleanNotionExport("[a%%32%30b](x.md)\n")).toBe("[a b](x.md)\n");
  });

  it("strips the ID from the first heading only", () => {
    const note = lines(
      "Intro.",
      "",
      `## Plan ${ID} \`${ID}\``,
      "",
      `## Later ${ID}`,
      "",
      `# ${ID}`,
    );
    expect(cleanNotionExport(note)).toBe(
      lines("Intro.", "", `## Plan \`${ID}\``, "", `## Later ${ID}`, "", `# ${ID}`),
    );
  });
});

describe("cleanNotionExport: HTML leftovers", () => {
  it("turns callouts into quotes", () => {
    const note = lines(
      "<aside>",
      "💡 Remember the gate code.",
      "",
      "It changes on Monday.",
      "",
      "</aside>",
      "",
      "<aside>Short note</aside>",
    );
    expect(cleanNotionExport(note)).toBe(
      lines(
        "> 💡 Remember the gate code.",
        ">",
        "> It changes on Monday.",
        "",
        "> Short note",
      ),
    );
  });

  it("handles a callout inside a callout and keeps code as written", () => {
    const note = lines(
      "<aside>",
      "Outer",
      "",
      "<aside>",
      "Inner",
      "</aside>",
      "",
      "```",
      "<aside>stays</aside><br>",
      "```",
      "</aside>",
    );
    expect(cleanNotionExport(note)).toBe(
      lines(
        "> Outer",
        ">",
        "> > Inner",
        ">",
        "> ```",
        "> <aside>stays</aside><br>",
        "> ```",
      ),
    );
  });

  it("keeps a callout or toggle that is nested in a list at its indentation", () => {
    const note = lines(
      "- item",
      "",
      "    <aside>",
      "    Nested callout",
      "",
      "    second paragraph",
      "    </aside>",
      "",
      "    <details>",
      "    <summary>Nested toggle</summary>",
      "",
      "    Hidden text",
      "",
      "    </details>",
    );
    expect(cleanNotionExport(note)).toBe(
      lines(
        "- item",
        "",
        "    > Nested callout",
        "    >",
        "    > second paragraph",
        "",
        "    **Nested toggle**",
        "",
        "    Hidden text",
      ),
    );
  });

  it("leaves a callout that never closes or closes mid-line", () => {
    for (const note of [
      lines("<aside>", "Open forever"),
      lines("<aside>", "Text", "</aside> trailing words"),
      lines("Text with `<aside>` in code", "</aside>"),
    ]) {
      expect(cleanNotionExport(note)).toBe(note);
    }
  });

  it("turns a toggle into a bold line plus its content", () => {
    const note = lines(
      "Intro.",
      "",
      "<details>",
      "<summary>Packing list</summary>",
      "",
      "- Tent",
      "- Stove",
      "",
      "</details>",
      "",
      "After.",
    );
    expect(cleanNotionExport(note)).toBe(
      lines("Intro.", "", "**Packing list**", "", "- Tent", "- Stove", "", "After."),
    );
  });

  it("gives the bold line its own paragraph and does not double the markers", () => {
    const note = lines(
      "Before.",
      "<details open><summary><strong>Notes</strong></summary>",
      "Line one.</details>",
      "<details>",
      "<summary>**Kept bold**</summary>",
      "<summary></summary>",
      "</details>",
    );
    expect(cleanNotionExport(note)).toBe(
      lines("Before.", "", "**Notes**", "", "Line one.", "", "**Kept bold**"),
    );
  });

  it("turns br tags into Markdown line breaks", () => {
    const note = lines(
      "First<br>second<br/>third",
      "Stay <br> here<br><br>new paragraph",
      "- item one<br>still item one",
      "> quoted<BR />still quoted",
      "`<br>` in code<br>",
      "next line<br>",
      "",
      "<br>End<br>",
    );
    expect(cleanNotionExport(note)).toBe(
      lines(
        "First\\",
        "second\\",
        "third",
        "Stay\\",
        "here",
        "",
        "new paragraph",
        "- item one\\",
        "  still item one",
        "> quoted\\",
        "> still quoted",
        "`<br>` in code\\",
        "next line",
        "",
        "End",
      ),
    );
  });

  it("drops a br tag at the end of a paragraph, where a backslash would show", () => {
    const note = lines(
      "Before a heading<br>",
      "## Heading",
      "Before a list<br>",
      "- item<br>",
      "  - nested",
      "",
      "Before a quote<br>",
      "> quoted<br>",
      "lazy line<br>",
      "| a |",
      "Before a rule<br>",
      "---",
      "Last line<br>",
    );
    expect(cleanNotionExport(note)).toBe(
      lines(
        "Before a heading",
        "## Heading",
        "Before a list",
        "- item",
        "  - nested",
        "",
        "Before a quote",
        "> quoted\\",
        "lazy line",
        "| a |",
        "Before a rule",
        "---",
        "Last line",
      ),
    );
  });

  it("reads three backticks with text and backticks after them as inline code", () => {
    const note = lines("```a<br>b``` and c<br>d", "", "~~~ `x`", "e<br>f", "~~~");
    expect(cleanNotionExport(note)).toBe(
      lines("```a<br>b``` and c\\", "d", "", "~~~ `x`", "e<br>f", "~~~"),
    );
  });

  it("keeps br tags in table rows and joins them with a space in headings", () => {
    const note = lines("## One<br>two<br>", "", "| a<br>b | c |", "| --- | --- |", "| 1<br>2 | 3 |");
    expect(cleanNotionExport(note)).toBe(
      lines("## One two", "", "| a<br>b | c |", "| --- | --- |", "| 1<br>2 | 3 |"),
    );
  });

  it("collapses three or more blank lines into one, outside code", () => {
    const note = lines("A", "", "", "", "B", "", "", "C", "```", "x", "", "", "", "y", "```", "", "", "", "");
    expect(cleanNotionExport(note)).toBe(
      lines("A", "", "B", "", "", "C", "```", "x", "", "", "", "y", "```", ""),
    );
  });
});

describe("cleanNotionExport: whole notes", () => {
  const page = lines(
    `# Trip notes ${ID}`,
    "",
    "Created: May 6, 2031 8:30 AM",
    "Tags: travel",
    "",
    "Summary: three days by train",
    "",
    "",
    "",
    "<aside>",
    "🚆 Book seats<br>before Friday.",
    "</aside>",
    "",
    `See [Budget%20${ID}.csv](Budget%20${ID}.csv).`,
    "",
    "<details>",
    "<summary>Stops</summary>",
    "",
    "| Day | Town |",
    "| --- | --- |",
    "| 1 | North<br>harbour |",
    "",
    "</details>",
  );

  it("cleans a whole page", () => {
    expect(cleanNotionExport(page)).toBe(
      lines(
        "---",
        'created: "May 6, 2031 8:30 AM"',
        "tags: travel",
        "summary: three days by train",
        "---",
        "# Trip notes",
        "",
        "> 🚆 Book seats\\",
        "> before Friday.",
        "",
        `See [Budget.csv](Budget%20${ID}.csv).`,
        "",
        "**Stops**",
        "",
        "| Day | Town |",
        "| --- | --- |",
        "| 1 | North<br>harbour |",
      ),
    );
  });

  it("changes nothing on a second run", () => {
    const notes = [
      page,
      lines("# T", "", "<details>", "Key: value", "</details>"),
      lines("# T", "", "<aside>", "Key: value", "</aside>", "", "", "", "Tail<br>"),
      lines("---", "a: 1", "---", "# T", "A: 2", "B: 3<br>C: 4", "", "D: 5"),
      "No trailing newline<br>and more",
    ];
    for (const note of notes) {
      const once = cleanNotionExport(note);
      expect(cleanNotionExport(once)).toBe(once);
    }
  });

  it("changes nothing on a second run for generated notes", () => {
    const fragments = [
      "",
      "",
      `# Title ${ID}`,
      "Key: value",
      "Empty:",
      "Status: Draft<br>",
      "<aside>",
      "</aside>",
      "    <aside>Nested</aside>",
      "<details>",
      "</details>",
      "<summary>Sum</summary>",
      "Text<br>more",
      "Text<br><br>more",
      "<br>lead",
      "- item<br>next",
      "> quote<br>",
      "| a<br>b |",
      "```",
      "`<br>` code",
      `[Label%20${ID}](Target%20${ID}.md)`,
      "---",
      "Plain text",
    ];
    // A small linear congruential generator keeps the notes the same on every run.
    let state = 7;
    const next = (limit: number) => {
      state = (state * 48271) % 2147483647;
      return state % limit;
    };
    for (let round = 0; round < 2000; round += 1) {
      const note = Array.from({ length: 1 + next(12) }, () => fragments[next(fragments.length)]);
      const once = cleanNotionExport(lines(...note.map((line) => line ?? "")));
      expect(cleanNotionExport(once)).toBe(once);
    }
  });

  it("keeps Windows line endings and returns an untouched note as it is", () => {
    expect(cleanNotionExport("# T\r\n\r\nStatus: Draft\r\n\r\nBody<br>more\r\n")).toBe(
      "---\r\nstatus: Draft\r\n---\r\n# T\r\n\r\nBody\\\r\nmore\r\n",
    );
    const mixed = "# T\r\n\r\nPlain text.\nMore.\n";
    expect(cleanNotionExport(mixed)).toBe(mixed);
  });
});
