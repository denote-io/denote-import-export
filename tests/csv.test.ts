import { describe, expect, it } from "vitest";
import { csvToMarkdownTable, isCsvPath, parseCsv } from "../src/csv";

describe("parseCsv", () => {
  it("reads plain records with any line ending", () => {
    expect(parseCsv("a,b\r\n1,2\n3,4\r5,6")).toEqual([
      ["a", "b"],
      ["1", "2"],
      ["3", "4"],
      ["5", "6"],
    ]);
  });

  it("keeps commas, quotes, and line breaks inside quoted fields", () => {
    expect(parseCsv('name,note\n"Lamp, desk","said ""hi""\r\nand left"\n')).toEqual([
      ["name", "note"],
      ["Lamp, desk", 'said "hi"\r\nand left'],
    ]);
  });

  it("keeps empty fields and skips empty lines", () => {
    expect(parseCsv('a,,c\n\n"",x,\n\n')).toEqual([
      ["a", "", "c"],
      ["", "x", ""],
    ]);
  });

  it("drops a byte order mark and treats a stray quote as text", () => {
    expect(parseCsv('\uFEFFsize,label\n5" disk,"a"b\n')).toEqual([
      ["size", "label"],
      ['5" disk', "ab"],
    ]);
  });

  it("names the line of a quote that never closes", () => {
    expect(() => parseCsv('a,b\n1,"open\n2,3\n')).toThrow(
      "The CSV has a quoted field that starts on line 2 and never ends.",
    );
  });
});

describe("csvToMarkdownTable", () => {
  it("writes a table with the first record as header", () => {
    expect(csvToMarkdownTable("Task,Owner\nPaint shed,Sample Person\n")).toEqual({
      markdown: "| Task | Owner |\n| --- | --- |\n| Paint shed | Sample Person |\n",
      rows: 1,
      totalRows: 1,
      columns: 2,
    });
  });

  it("escapes pipes and turns line breaks into br tags", () => {
    const table = csvToMarkdownTable('Rule,Text\n"a|b"," first\r\nsecond\nthird "\n');
    expect(table.markdown).toBe(
      "| Rule | Text |\n| --- | --- |\n| a\\|b | first<br>second<br>third |\n",
    );
  });

  it("keeps a backslash in front of a pipe from undoing the escape", () => {
    const table = csvToMarkdownTable("Path,Rule\nC:\\dir\\,a\\|b\\\\|c\n");
    expect(table.markdown).toBe(
      "| Path | Rule |\n| --- | --- |\n| C:\\dir\\ | a\\\\\\|b\\\\\\\\\\|c |\n",
    );
  });

  it("pads short records to the widest one", () => {
    const table = csvToMarkdownTable("a\n1,2,3\n4\n");
    expect(table.markdown).toBe("| a |  |  |\n| --- | --- | --- |\n| 1 | 2 | 3 |\n| 4 |  |  |\n");
    expect(table.columns).toBe(3);
  });

  it("keeps at most 1,000 rows and reports how many the file has", () => {
    const source = `n\n${Array.from({ length: 1005 }, (_, index) => index).join("\n")}\n`;
    const table = csvToMarkdownTable(source);
    expect(table.rows).toBe(1000);
    expect(table.totalRows).toBe(1005);
    expect(table.markdown.trimEnd().split("\n")).toHaveLength(1002);
    expect(table.markdown.trimEnd().endsWith("| 999 |")).toBe(true);
  });

  it("accepts a header without rows and refuses an empty file", () => {
    expect(csvToMarkdownTable("only,header").markdown).toBe(
      "| only | header |\n| --- | --- |\n",
    );
    expect(() => csvToMarkdownTable("\n\n")).toThrow("The CSV file has no rows.");
  });
});

describe("isCsvPath", () => {
  it("matches the extension in any case", () => {
    expect(isCsvPath("Exports/Tasks.CSV")).toBe(true);
    expect(isCsvPath("Exports/tasks.csv.md")).toBe(false);
  });
});
