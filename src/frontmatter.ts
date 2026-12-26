export interface FrontmatterBlock {
  /** Lines between the delimiters. */
  lines: string[];
  /** Index of the closing delimiter in the note. */
  end: number;
}

export interface FrontmatterEntry {
  key: string;
  value: string;
}

const TOP_LEVEL_KEY = /^([^\s#:"'-][^:]*|"[^"]*"|'[^']*'):(?:[ \t]+(.*)|[ \t]*)$/;
const BLOCK_SCALAR = /^[|>][+-]?\d*$/;
const QUOTED_SCALAR = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')[ \t]*(?:#.*)?$/;

export function lineEnding(text: string): "\n" | "\r\n" {
  const index = text.indexOf("\n");
  return index > 0 && text[index - 1] === "\r" ? "\r\n" : "\n";
}

export function withLineEnding(text: string, ending: "\n" | "\r\n"): string {
  const normalized = text.replace(/\r\n/g, "\n");
  return ending === "\n" ? normalized : normalized.replace(/\n/g, "\r\n");
}

/** Finds leading YAML frontmatter in a note that is split into lines. */
export function findFrontmatter(lines: readonly string[]): FrontmatterBlock | null {
  if (!/^---[ \t]*$/.test(lines[0] ?? "")) {
    return null;
  }
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index]?.trimEnd();
    if (line === "---" || line === "...") {
      return { lines: lines.slice(1, index), end: index };
    }
  }
  return null;
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (/^".*"$/.test(trimmed)) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return typeof parsed === "string" ? parsed : trimmed.slice(1, -1);
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  if (/^'.*'$/.test(trimmed)) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

function displayValue(inline: string, nested: readonly string[]): string {
  const flow = /^\[(.*)\]$/.exec(inline);
  if (flow) {
    return (flow[1] ?? "")
      .split(",")
      .map(unquote)
      .filter((item) => item !== "")
      .join(", ");
  }
  const quoted = QUOTED_SCALAR.exec(inline);
  const scalar = BLOCK_SCALAR.test(inline)
    ? ""
    : unquote(quoted?.[1] ?? inline.replace(/[ \t]+#.*$/, ""));
  const list = nested.length > 0 && nested.every((line) => /^-([ \t]|$)/.test(line));
  const parts = nested.map((line) => unquote(list ? line.slice(1) : line));
  return [scalar, ...parts].filter((part) => part !== "").join(list ? ", " : " ");
}

/**
 * Reads the top-level keys with their values as display text. Lists and
 * nested values are flattened, not interpreted.
 */
export function frontmatterEntries(lines: readonly string[]): FrontmatterEntry[] {
  const entries: Array<{ key: string; inline: string; nested: string[] }> = [];
  for (const line of lines) {
    const match = TOP_LEVEL_KEY.exec(line);
    if (match) {
      entries.push({
        key: unquote(match[1] ?? ""),
        inline: (match[2] ?? "").trim(),
        nested: [],
      });
    } else if (line.trim() !== "" && !line.trimStart().startsWith("#")) {
      entries.at(-1)?.nested.push(line.trim());
    }
  }
  return entries.map(({ key, inline, nested }) => ({
    key,
    value: displayValue(inline, nested),
  }));
}
