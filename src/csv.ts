export const MAX_TABLE_ROWS = 1000;

export function isCsvPath(path: string): boolean {
  return /\.csv$/i.test(path);
}

/**
 * Parses RFC 4180 CSV. A quoted field may hold commas, line breaks, and
 * doubled quotes. Records end with CRLF, LF, or CR, and empty lines are skipped.
 */
export function parseCsv(source: string): string[][] {
  const text = source.startsWith("\uFEFF") ? source.slice(1) : source;
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  let quoteLine = 0;
  let line = 1;

  const endRecord = () => {
    record.push(field);
    field = "";
    if (record.length > 1 || record[0] !== "") {
      records.push(record);
    }
    record = [];
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char !== '"') {
        field += char;
        line += char === "\n" ? 1 : 0;
      } else if (text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = false;
      }
    } else if (char === '"' && field === "") {
      quoted = true;
      quoteLine = line;
    } else if (char === ",") {
      record.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") {
        index += 1;
      }
      line += 1;
      endRecord();
    } else {
      field += char;
    }
  }
  if (quoted) {
    throw new Error(
      `The CSV has a quoted field that starts on line ${quoteLine} and never ends. Close the quote and run the command again.`,
    );
  }
  if (field !== "" || record.length > 0) {
    endRecord();
  }
  return records;
}

export interface MarkdownTable {
  markdown: string;
  /** Data rows in the table, without the header. */
  rows: number;
  /** Data rows in the CSV, without the header. */
  totalRows: number;
  columns: number;
}

// Backslashes in front of a pipe are doubled, or they would undo its escape.
function cell(value: string): string {
  return value
    .trim()
    .replace(/\r\n|\r|\n/g, "<br>")
    .replace(/(\\*)\|/g, (_match, slashes: string) => `${slashes}${slashes}\\|`);
}

/**
 * Writes CSV as a GFM table with the first record as header. Keeps at most
 * `maxRows` data rows and pads short records with empty cells.
 */
export function csvToMarkdownTable(
  source: string,
  maxRows: number = MAX_TABLE_ROWS,
): MarkdownTable {
  const records = parseCsv(source);
  const header = records[0];
  if (!header) {
    throw new Error("The CSV file has no rows. Add a header row and run the command again.");
  }
  const rows = records.slice(1, maxRows + 1);
  const columns = [header, ...rows].reduce(
    (widest, record) => Math.max(widest, record.length),
    0,
  );
  const line = (cells: readonly string[]) =>
    `| ${Array.from({ length: columns }, (_, index) => cell(cells[index] ?? "")).join(" | ")} |`;
  const separator = Array.from({ length: columns }, () => "---");
  return {
    markdown: `${[line(header), line(separator), ...rows.map(line)].join("\n")}\n`,
    rows: rows.length,
    totalRows: records.length - 1,
    columns,
  };
}
