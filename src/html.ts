import { Marked, type RendererObject, type Token, type TokensList } from "marked";
import {
  findFrontmatter,
  frontmatterEntries,
  type FrontmatterEntry,
} from "./frontmatter";

const LINK_SCHEMES = new Set(["http", "https", "mailto"]);
const IMAGE_SCHEMES = new Set(["http", "https"]);
const MAX_TITLE_LENGTH = 200;
const COMMENT = /^\s*<!--[\s\S]*?-->\s*$/;
const LINE_BREAKS = /^(?:\s*<br\s*\/?>)+\s*$/i;

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

const BASIC_REFERENCES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

const STYLE = [
  ":root{color-scheme:light dark;--bg:#ffffff;--fg:#1f2328;--muted:#59636e;--line:#d1d9e0;--soft:#f6f8fa;--link:#0969da}",
  "@media (prefers-color-scheme:dark){:root{--bg:#16181b;--fg:#e6e8ea;--muted:#9aa4ae;--line:#3a4047;--soft:#22262b;--link:#7fb3ff}}",
  'body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}',
  "main{max-width:46rem;margin:0 auto;padding:2rem 1.25rem}",
  "h1,h2,h3,h4,h5,h6{line-height:1.25;margin:1.6em 0 .6em}",
  "h1{font-size:1.9rem}h2{font-size:1.5rem}h3{font-size:1.2rem}",
  "a{color:var(--link)}",
  "img{max-width:100%;height:auto}",
  "pre,code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.9em}",
  "code{background:var(--soft);padding:.1em .3em;border-radius:4px}",
  "pre{background:var(--soft);padding:.9rem 1rem;border-radius:6px;overflow:auto}",
  "pre code{background:none;padding:0}",
  "blockquote{margin:1em 0;padding:0 1em;border-left:4px solid var(--line);color:var(--muted)}",
  "table{border-collapse:collapse;margin:1em 0}",
  "th,td{border:1px solid var(--line);padding:.4em .7em;text-align:left;vertical-align:top}",
  "th{background:var(--soft)}",
  "hr{border:0;border-top:1px solid var(--line);margin:2em 0}",
  ".raw{white-space:pre-wrap}",
].join("\n");

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);
}

/** Escapes text and keeps character references, which Markdown text may hold. */
function escapeText(text: string): string {
  return text.replace(
    /[<>"']|&(?!(?:#\d{1,7}|#[Xx][0-9A-Fa-f]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});)/g,
    (char) => ESCAPES[char] ?? char,
  );
}

/** Resolves numeric character references and the five basic named ones. */
function decodeReferences(text: string): string {
  return text.replace(
    /&(?:#(\d{1,7})|#[Xx]([0-9A-Fa-f]{1,6})|(amp|lt|gt|quot|apos));/g,
    (reference: string, decimal?: string, hex?: string, name?: string) => {
      if (name) {
        return BASIC_REFERENCES[name] ?? reference;
      }
      const code = decimal ? Number.parseInt(decimal, 10) : Number.parseInt(hex ?? "", 16);
      const valid = code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff);
      return valid ? String.fromCodePoint(code) : reference;
    },
  );
}

/**
 * Returns the target when it is relative or uses an allowed scheme. Browsers
 * skip whitespace and control characters around and inside a scheme, so the
 * check removes them first.
 */
function safeUrl(
  target: string,
  schemes: ReadonlySet<string>,
  literal: boolean,
): string | null {
  const url = (literal ? target : decodeReferences(target)).trim();
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(
    url.replace(/[\u0000-\u0020\u007f-\u009f]/g, ""),
  );
  return !scheme || schemes.has((scheme[1] ?? "").toLowerCase()) ? url : null;
}

function titleAttribute(title: string | null | undefined): string {
  return title ? ` title="${escapeText(title)}"` : "";
}

/**
 * The parts of the output that could carry markup from the note. Raw HTML is
 * shown as text, except for comments, which are left out, and plain `<br>`
 * tags, which stay line breaks because Markdown tables have no other way to
 * break a line. Every other text is escaped here instead of trusting flags on
 * the tokens.
 */
const renderer: RendererObject = {
  html(token) {
    if (COMMENT.test(token.text)) {
      return "";
    }
    if (LINE_BREAKS.test(token.text)) {
      const breaks = "<br>".repeat(token.text.match(/<br/gi)?.length ?? 1);
      return token.block ? `${breaks}\n` : breaks;
    }
    const text = escapeHtml(token.text.replace(/\n+$/, ""));
    return token.block ? `<p class="raw">${text}</p>\n` : text;
  },
  text(token) {
    return "tokens" in token && token.tokens
      ? this.parser.parseInline(token.tokens)
      : escapeText(token.text);
  },
  code(token) {
    const language = /^[\w+#.-]+/.exec((token.lang ?? "").trim())?.[0];
    const attribute = language ? ` class="language-${escapeHtml(language)}"` : "";
    const code = escapeHtml(token.text.replace(/\n$/, ""));
    return `<pre><code${attribute}>${code}\n</code></pre>\n`;
  },
  link(token) {
    const label = token.autolink
      ? escapeHtml(token.text)
      : this.parser.parseInline(token.tokens);
    const href = safeUrl(token.href, LINK_SCHEMES, token.autolink === true);
    return href === null
      ? label
      : `<a href="${escapeHtml(href)}"${titleAttribute(token.title)}>${label}</a>`;
  },
  image(token) {
    const alt = escapeText(
      this.parser.parseInline(token.tokens, this.parser.textRenderer),
    );
    const source = safeUrl(token.href, IMAGE_SCHEMES, false);
    return source === null
      ? alt
      : `<img src="${escapeHtml(source)}" alt="${alt}"${titleAttribute(token.title)}>`;
  },
};

const markdown = new Marked({ gfm: true, breaks: false }).use({ renderer });

interface ParsedNote {
  entries: FrontmatterEntry[];
  tokens: TokensList;
}

function failure(path: string, error: unknown): Error {
  const reason = error instanceof Error ? error.message : String(error);
  return new Error(`${path} could not be read as Markdown. ${reason}`);
}

function parseNote(source: string, path: string): ParsedNote {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const block = findFrontmatter(lines);
  const body = (block ? lines.slice(block.end + 1) : lines).join("\n");
  try {
    return {
      entries: frontmatterEntries(block?.lines ?? []),
      tokens: markdown.lexer(body),
    };
  } catch (error) {
    throw failure(path, error);
  }
}

function plainText(tokens: readonly Token[]): string {
  return tokens
    .map((token) => {
      if (token.type === "br") {
        return " ";
      }
      if (token.type === "html") {
        return LINE_BREAKS.test(token.text) ? " " : "";
      }
      if ("tokens" in token && Array.isArray(token.tokens)) {
        return plainText(token.tokens);
      }
      return "text" in token && typeof token.text === "string" ? token.text : "";
    })
    .join("");
}

function singleLine(text: string): string {
  const flat = text.replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, " ").trim();
  return [...flat].slice(0, MAX_TITLE_LENGTH).join("").trim();
}

function frontmatterTitle(note: ParsedNote): string {
  return note.entries.find((entry) => entry.key.toLowerCase() === "title")?.value ?? "";
}

function firstHeading(note: ParsedNote): string {
  const heading = note.tokens.find((token) => token.type === "heading");
  return heading && "tokens" in heading && Array.isArray(heading.tokens)
    ? decodeReferences(plainText(heading.tokens))
    : "";
}

function titleOf(note: ParsedNote, path: string): string {
  const fileName = (path.split(/[\\/]/).pop() ?? "").replace(/\.[^.]*$/, "");
  return (
    [frontmatterTitle(note), firstHeading(note), fileName]
      .map(singleLine)
      .find((title) => title !== "") ?? "Untitled"
  );
}

export interface NoteTitle {
  /** Frontmatter `title`, else the first heading, else the file name. */
  title: string;
  /** The first heading already shows the title in the text of the note. */
  inText: boolean;
}

export function noteTitle(source: string, path: string): NoteTitle {
  const note = parseNote(source, path);
  const title = titleOf(note, path);
  return { title, inText: singleLine(firstHeading(note)).toLowerCase() === title.toLowerCase() };
}

function frontmatterTable(entries: readonly FrontmatterEntry[]): string {
  if (entries.length === 0) {
    return "";
  }
  const rows = entries.map(
    ({ key, value }) =>
      `<tr><th scope="row">${escapeHtml(key)}</th><td>${escapeHtml(value)}</td></tr>`,
  );
  return `<table class="frontmatter">\n<tbody>\n${rows.join("\n")}\n</tbody>\n</table>\n`;
}

export interface HtmlDocument {
  title: string;
  html: string;
}

/**
 * Writes a note as one HTML document with its own small style sheet. The
 * document loads no script and nothing from the network besides the images
 * the note itself links.
 */
export function renderHtmlDocument(
  source: string,
  path: string,
  includeFrontmatter: boolean,
): HtmlDocument {
  const note = parseNote(source, path);
  const title = titleOf(note, path);
  let body: string;
  try {
    body = markdown.parser(note.tokens);
  } catch (error) {
    throw failure(path, error);
  }
  const table = includeFrontmatter ? frontmatterTable(note.entries) : "";
  const html = [
    "<!doctype html>",
    "<html>",
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>\n${STYLE}\n</style>`,
    "</head>",
    "<body>",
    "<main>",
    `${table}${body.trimEnd()}`,
    "</main>",
    "</body>",
    "</html>",
    "",
  ].join("\n");
  return { title, html };
}
