// The text after a backtick fence holds no backtick: "```a```" is inline code.
const FENCE = /^(?:[ \t]*>)*[ \t]*(?:(`{3,})([^`]*)|(~{3,})(.*))$/;

/** Stands in for inline code while a pattern runs, so matches never start inside it. */
export const CODE_MASK = "\u0000";

/**
 * True for every line that opens, closes, or lies inside fenced code. A fence
 * may sit inside a quote or a list, and an unclosed one runs to the end.
 */
export function codeLines(lines: readonly string[]): boolean[] {
  let fence: string | null = null;
  return lines.map((line) => {
    const match = FENCE.exec(line);
    if (!match) {
      return fence !== null;
    }
    const marker = match[1] ?? match[3] ?? "";
    if (fence === null) {
      fence = marker;
    } else if (
      marker[0] === fence[0] &&
      marker.length >= fence.length &&
      (match[2] ?? match[4] ?? "").trim() === ""
    ) {
      fence = null;
    }
    return true;
  });
}

/** Replaces inline code spans with a filler of the same length. */
export function maskCodeSpans(line: string): string {
  const runs = [...line.matchAll(/`+/g)];
  let masked = line;
  for (let index = 0; index < runs.length; index += 1) {
    const open = runs[index];
    const closing = runs.findIndex(
      (run, at) => at > index && run[0].length === open?.[0].length,
    );
    const close = runs[closing];
    if (!open || !close) {
      continue;
    }
    const end = close.index + close[0].length;
    masked =
      masked.slice(0, open.index) +
      CODE_MASK.repeat(end - open.index) +
      masked.slice(end);
    index = closing;
  }
  return masked;
}

export interface CodeAwareMatch {
  /** The match in the masked line: groups hold the filler where code was. */
  match: RegExpExecArray;
  /** The text the match covers in the line as written. */
  original: string;
  /** The whole masked line. */
  masked: string;
}

/** Rewrites the matches of a global `pattern` that lie outside inline code. */
export function replaceOutsideCode(
  line: string,
  pattern: RegExp,
  replace: (found: CodeAwareMatch) => string,
): string {
  const masked = maskCodeSpans(line);
  let result = "";
  let last = 0;
  for (const match of masked.matchAll(pattern)) {
    const end = match.index + match[0].length;
    result +=
      line.slice(last, match.index) +
      replace({ match, original: line.slice(match.index, end), masked });
    last = end;
  }
  return result + line.slice(last);
}
