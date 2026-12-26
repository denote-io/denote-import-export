export const PDF_ENGINES = [
  "default",
  "tectonic",
  "weasyprint",
  "wkhtmltopdf",
  "typst",
  "xelatex",
] as const;

export type PdfEngine = (typeof PDF_ENGINES)[number];

export interface ImportExportSettings {
  pdfEngine: PdfEngine;
  includeFrontmatter: boolean;
}

const DEFAULT_SETTINGS: ImportExportSettings = {
  pdfEngine: "default",
  includeFrontmatter: false,
};

function isPdfEngine(value: unknown): value is PdfEngine {
  return PDF_ENGINES.some((engine) => engine === value);
}

export function parseSettings(values: Record<string, unknown>): ImportExportSettings {
  const pdfEngine = values.pdfEngine ?? DEFAULT_SETTINGS.pdfEngine;
  if (!isPdfEngine(pdfEngine)) {
    throw new Error(
      `PDF engine must be one of ${PDF_ENGINES.join(", ")}. Choose one in the plugin settings.`,
    );
  }
  return { pdfEngine, includeFrontmatter: values.includeFrontmatter === true };
}
