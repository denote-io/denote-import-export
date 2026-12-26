import {
  findFrontmatter,
  frontmatterEntries,
  lineEnding,
  withLineEnding,
} from "./frontmatter";
import { CODE_MASK, codeLines, maskCodeSpans, replaceOutsideCode } from "./markdown";

const MAX_PASSES = 8;

const TITLE = /^#[ \t]+\S/;
const HEADING = /^[ \t]{0,3}#{1,6}[ \t]+\S/;
const PROPERTY = /^(\p{L}[^:`*[\]<>|\\#=~]{0,59}):(?:[ \t]+(\S.*))?[ \t]*$/u;
const PLAIN_YAML = /^[\p{L}\p{N}][^:\u0000-\u001f]*$/u;
const RESERVED_YAML_KEY = /^(true|false|yes|no|on|off|null|y|n)$/;

const NOTION_ID = /(^|[^0-9A-Za-z])[0-9a-fA-F]{32}(?![0-9A-Za-z])/g;
const LINK_LABEL = /\[((?:\\.|[^[\]\\])+)\]\(/g;
// Escapes that would break a label or hide a control character stay encoded.
const DECODABLE = /(?:%(?![01][0-9A-Fa-f]|7[Ff]|25|5[B-Db-d])[0-9A-Fa-f]{2})+/g;

const BREAKS = /[ \t]*(?:<br[ \t]*\/?>[ \t]*)+/gi;
const QUOTE_PREFIX = /^(?:[ \t]*>[ \t]?)*/;
const LIST_MARKER = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+/;
// Starts that end the paragraph before them, where a trailing backslash would show as text.
const BLOCK_START =
  /^(?:#{1,6}(?:[ \t]|$)|(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)|(?:[-*_][ \t]*){3,}$|=+[ \t]*$|\||<[a-z/!?])/i;

const ASIDE_OPEN = /^([ \t]*)<aside>[ \t]*/i;
const ASIDE_CLOSE = /[ \t]*<\/aside>[ \t]*$/i;
const ASIDE_TAG = /<(\/?)aside>/gi;
const DETAILS_OPEN = /^([ \t]*)<details(?:[ \t][^>]*)?>[ \t]*/i;
const DETAILS_CLOSE = /[ \t]*<\/details>[ \t]*$/i;
const SUMMARY = /^([ \t]*)<summary>[ \t]*(.*?)[ \t]*<\/summary>[ \t]*$/i;
const BOLD_WRAPPER = /^(?:\*\*(.*)\*\*|<(b|strong)>(.*)<\/\2>)$/i;

function isBlank(line: string | undefined): boolean {
  return (line ?? "").trim() === "";
}

function propertyKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
}

function propertyValue(line: string): string {
  return (PROPERTY.exec(line)?.[2] ?? "").replace(BREAKS, " ").trim();
}

function yamlLine(key: string, value: string): string {
  const name = RESERVED_YAML_KEY.test(key) ? JSON.stringify(key) : key;
  const text = value.trim();
  const plain = PLAIN_YAML.test(text) && !text.includes(" #");
  return `${name}: ${plain ? text : JSON.stringify(text)}`;
}

interface MovedProperties {
  lines: string[];
  added: string[];
}

/**
 * Moves the `Key: value` paragraphs that follow the page title into YAML
 * lines. A paragraph counts when each of its lines names a property and at
 * least one has a value, which keeps a lone "Shopping list:" in place. A
 * property whose key the note already has stays in the body, and every such
 * paragraph in a row is taken so that a second run finds nothing.
 */
function moveProperties(lines: readonly string[], existing: Set<string>): MovedProperties {
  const title = lines.findIndex((line) => !isBlank(line));
  if (title === -1 || !TITLE.test(lines[title] ?? "")) {
    return { lines: [...lines], added: [] };
  }
  const output = lines.slice(0, title + 1);
  const added: string[] = [];
  let index = title + 1;
  for (;;) {
    let start = index;
    while (start < lines.length && isBlank(lines[start])) {
      start += 1;
    }
    let end = start;
    while (end < lines.length && !isBlank(lines[end])) {
      end += 1;
    }
    const paragraph = lines.slice(start, end);
    if (
      !paragraph.every((line) => PROPERTY.test(line)) ||
      !paragraph.some((line) => propertyValue(line) !== "")
    ) {
      break;
    }
    const kept = paragraph.filter((line) => {
      const key = propertyKey(PROPERTY.exec(line)?.[1] ?? "");
      if (key === "" || existing.has(key)) {
        return true;
      }
      existing.add(key);
      added.push(yamlLine(key, propertyValue(line)));
      return false;
    });
    if (kept.length > 0) {
      output.push(...lines.slice(index, start), ...kept);
    }
    index = end;
  }
  output.push(...lines.slice(index));
  return { lines: output, added };
}

/** Drops the separator in front of a Notion ID together with the ID. */
function withoutId(before: string): string {
  return /\s/.test(before) ? "" : before;
}

function stripNotionIds(text: string): string {
  const replaced = text.replace(NOTION_ID, (_match, before: string) => withoutId(before));
  return replaced === text || replaced.trim() === "" ? text : replaced.trim();
}

function decodeLabel(label: string): string {
  let current = label;
  for (;;) {
    const next = current.replace(DECODABLE, (run) => {
      try {
        return decodeURIComponent(run);
      } catch {
        return run;
      }
    });
    if (next === current) {
      return next;
    }
    current = next;
  }
}

function cleanLabels(line: string): string {
  return replaceOutsideCode(line, LINK_LABEL, ({ match, original }) =>
    match[0].includes(CODE_MASK)
      ? original
      : `[${stripNotionIds(decodeLabel(original.slice(1, -2)))}](`,
  );
}

function cleanHeading(line: string): string {
  const replaced = replaceOutsideCode(line, NOTION_ID, ({ match }) =>
    withoutId(match[1] ?? ""),
  );
  return replaced !== line && HEADING.test(replaced.trimEnd()) ? replaced.trimEnd() : line;
}

/**
 * Turns `<br>` into Markdown line breaks. Table rows keep theirs, because a
 * cell has no other way to break a line.
 */
function breakLines(line: string, continues: boolean): string[] {
  if (!/<br/i.test(line)) {
    return [line];
  }
  const quote = QUOTE_PREFIX.exec(line)?.[0] ?? "";
  const rest = line.slice(quote.length);
  if (rest.trimStart().startsWith("|")) {
    return [line];
  }
  const marker = LIST_MARKER.exec(rest)?.[0] ?? "";
  const content = rest.slice(marker.length);
  const indent = quote + " ".repeat(marker.length);
  const heading = /^#{1,6}[ \t]/.test(content);
  const rewritten = replaceOutsideCode(content, BREAKS, ({ match, masked }) => {
    const single = (match[0].match(/<br/gi) ?? []).length === 1;
    const last = masked.slice(match.index + match[0].length).trim() === "";
    if (masked.slice(0, match.index).trim() === "") {
      return "";
    }
    if (heading) {
      return last ? "" : " ";
    }
    if (last) {
      return single && continues ? "\\" : "";
    }
    return single ? `\\\n${indent}` : `\n${indent.trimEnd()}\n${indent}`;
  });
  return `${quote}${marker}${rewritten}`.split("\n");
}

function quoteDepth(line: string): number {
  return (QUOTE_PREFIX.exec(line)?.[0] ?? "").replace(/[^>]/g, "").length;
}

/** True when `following` goes on with the paragraph that `line` belongs to. */
function continuesParagraph(line: string, following: string | undefined): boolean {
  if (following === undefined || quoteDepth(following) > quoteDepth(line)) {
    return false;
  }
  const text = following.replace(QUOTE_PREFIX, "").trimStart();
  return text !== "" && !BLOCK_START.test(text);
}

function cleanInline(lines: readonly string[]): string[] {
  const code = codeLines(lines);
  let headingSeen = false;
  return lines.flatMap((line, index) => {
    if (code[index]) {
      return [line];
    }
    let cleaned = cleanLabels(line);
    if (!headingSeen && HEADING.test(cleaned)) {
      headingSeen = true;
      cleaned = cleanHeading(cleaned);
    }
    const continues = !code[index + 1] && continuesParagraph(line, lines[index + 1]);
    return breakLines(cleaned, continues);
  });
}

function asideEnd(
  lines: readonly string[],
  code: readonly boolean[],
  start: number,
): number | null {
  let depth = 0;
  for (let index = start; index < lines.length; index += 1) {
    if (code[index]) {
      continue;
    }
    const line = maskCodeSpans(lines[index] ?? "");
    for (const tag of line.matchAll(ASIDE_TAG)) {
      depth += tag[1] === "/" ? -1 : 1;
      if (depth === 0) {
        return ASIDE_CLOSE.test(line) && tag.index + tag[0].length >= line.trimEnd().length
          ? index
          : null;
      }
    }
  }
  return null;
}

function trimBlankLines(lines: readonly string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && isBlank(lines[start])) {
    start += 1;
  }
  while (end > start && isBlank(lines[end - 1])) {
    end -= 1;
  }
  return lines.slice(start, end);
}

function summaryLine(indent: string, text: string): string | null {
  const wrapper = BOLD_WRAPPER.exec(text);
  const title = (wrapper ? (wrapper[1] ?? wrapper[3] ?? "") : text).trim();
  return title === "" ? null : `${indent}**${title}**`;
}

function withoutIndent(line: string, indent: string): string {
  return line.startsWith(indent) ? line.slice(indent.length) : line.trimStart();
}

/**
 * Turns `<aside>` callouts into quotes and `<details>` toggles into a bold
 * line plus content. Both keep the indentation of their tag, so a block that
 * Notion nested in a list stays in that list.
 */
function convertBlocks(lines: readonly string[]): string[] {
  const code = codeLines(lines);
  const output: string[] = [];
  const afterBlank = () => output.length === 0 || isBlank(output.at(-1));

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (code[index]) {
      output.push(line);
      continue;
    }
    const aside = ASIDE_OPEN.exec(line);
    const end = aside ? asideEnd(lines, code, index) : null;
    if (aside && end !== null) {
      const indent = aside[1] ?? "";
      const inner = lines.slice(index, end + 1).map((text) => withoutIndent(text, indent));
      inner[0] = (inner[0] ?? "").replace(ASIDE_OPEN, "");
      inner[inner.length - 1] = (inner.at(-1) ?? "").replace(ASIDE_CLOSE, "");
      output.push(
        ...convertBlocks(trimBlankLines(inner)).map((text) =>
          isBlank(text) ? `${indent}>` : `${indent}> ${text}`,
        ),
      );
      index = end;
      continue;
    }
    const stripped = line.replace(DETAILS_OPEN, "$1").replace(DETAILS_CLOSE, "");
    const summary = SUMMARY.exec(stripped);
    const text = summary ? summaryLine(summary[1] ?? "", summary[2] ?? "") : stripped;
    const beforeBlank = isBlank(lines[index + 1]);
    if (text !== null && summary) {
      output.push(...(afterBlank() ? [] : [""]), text, ...(beforeBlank ? [] : [""]));
    } else if (text !== null && (text === line || !isBlank(text))) {
      output.push(text);
    } else if (afterBlank() && beforeBlank && index + 1 < lines.length) {
      // The removed tag stood between two blank lines: keep one of them.
      index += 1;
    }
  }
  return output;
}

function collapseBlankLines(lines: readonly string[]): string[] {
  const code = codeLines(lines);
  // A note that ends with a line break has one empty last entry that is no line.
  const count = lines.at(-1) === "" ? lines.length - 1 : lines.length;
  const output: string[] = [];
  let blank: string[] = [];
  const flush = () => {
    output.push(...(blank.length >= 3 ? [""] : blank));
    blank = [];
  };
  for (let index = 0; index < count; index += 1) {
    const line = lines[index] ?? "";
    if (!code[index] && isBlank(line)) {
      blank.push(line);
    } else {
      flush();
      output.push(line);
    }
  }
  flush();
  return [...output, ...lines.slice(count)];
}

function cleanOnce(text: string): string {
  const lines = text.split("\n");
  const block = findFrontmatter(lines);
  const existing = new Set(
    frontmatterEntries(block?.lines ?? []).map((entry) => propertyKey(entry.key)),
  );
  const moved = moveProperties(block ? lines.slice(block.end + 1) : lines, existing);
  const body = collapseBlankLines(cleanInline(convertBlocks(moved.lines)));
  const head = block ? lines.slice(0, block.end) : ["---"];
  const close = block ? (lines[block.end] ?? "---") : "---";
  if (moved.added.length === 0) {
    return [...(block ? [...head, close] : []), ...body].join("\n");
  }
  return [...head, ...moved.added, close, ...body].join("\n");
}

/**
 * Cleans what a Notion Markdown export leaves in a note. Passes repeat until
 * nothing changes, so running the result through again returns it unchanged.
 */
export function cleanNotionExport(source: string): string {
  const original = source.replace(/\r\n/g, "\n");
  let text = original;
  for (let pass = 0; pass < MAX_PASSES; pass += 1) {
    const next = cleanOnce(text);
    if (next === text) {
      break;
    }
    text = next;
  }
  return text === original ? source : withLineEnding(text, lineEnding(source));
}
