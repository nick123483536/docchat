import { getDocument, VerbosityLevel } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { TextItem } from "pdfjs-dist/types/src/display/api.js";
import { UserFacingError } from "../lib/errors.ts";

export type FileKind = "pdf" | "txt" | "md";

// Below this many non-space characters, a page counts as "no text" (most likely a scanned image).
const MIN_PAGE_CHARS = 10;

export type ExtractedPages = {
  pages: string[]; // pages[i] is page i + 1
  emptyPages: number[]; // 1-based page numbers with no text
};

export async function extractPages(data: Buffer, kind: FileKind): Promise<ExtractedPages> {
  const pages = kind === "pdf" ? await extractPdfPages(data) : [extractText(data)];
  const emptyPages = pages.flatMap((text, i) => (text.replace(/\s+/g, "").length < MIN_PAGE_CHARS ? [i + 1] : []));
  return { pages, emptyPages };
}

// .txt / .md: the whole file is "page 1". (Upload already checked it is valid UTF-8.)
function extractText(data: Buffer): string {
  return data.toString("utf8").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
}

async function extractPdfPages(data: Buffer): Promise<string[]> {
  const loadingTask = getDocument({
    // pdfjs v6 no longer has an eval() code path (the old isEvalSupported option), so
    // fonts in a malicious PDF can't run code here (the 2024 CVE-2024-4367 class of bug).
    data: new Uint8Array(data),
    verbosity: VerbosityLevel.ERRORS,
  });
  try {
    const pdf = await loadingTask.promise;
    const pages: string[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      pages.push(itemsToText(content.items.filter((item): item is TextItem => "str" in item)));
      page.cleanup();
    }
    return pages;
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    if (name === "PasswordException") throw new UserFacingError("This PDF is password-protected.");
    if (name === "InvalidPDFException") throw new UserFacingError("This file isn't a readable PDF.");
    throw err;
  } finally {
    await loadingTask.destroy();
  }
}

type Positioned = { str: string; x: number; y: number; width: number; size: number };

/**
 * Rebuilds a page's lines from positioned text pieces.
 *
 * PDFs store text as pieces drawn at x/y positions, not as lines. Pieces at the
 * same height are one visual line, so we group by y and sort each line by x.
 * That keeps a table row on one line. A wide horizontal gap (a column gap in a
 * table) becomes " | ", so a row like "Revenue | 2023 | 4.2m" keeps its columns.
 */
export function itemsToText(items: TextItem[]): string {
  const pieces: Positioned[] = items
    .filter((item) => item.str.trim() !== "")
    .map((item) => {
      const [, , c = 0, d = 0, e = 0, f = 0] = item.transform as number[];
      return { str: item.str, x: e, y: f, width: item.width, size: Math.hypot(c, d) || item.height || 10 };
    })
    .sort((a, b) => b.y - a.y || a.x - b.x); // PDF y grows upwards, so top of page first

  const lines: Positioned[][] = [];
  for (const piece of pieces) {
    const line = lines.at(-1);
    // Same line if the baselines are within half a character height (allows small sub/superscript shifts).
    if (line && Math.abs(line[0]!.y - piece.y) <= Math.max(2, piece.size * 0.5)) line.push(piece);
    else lines.push([piece]);
  }

  return lines
    .map((line) => {
      line.sort((a, b) => a.x - b.x);
      let text = "";
      let prev: Positioned | undefined;
      for (const piece of line) {
        if (prev) {
          const gap = piece.x - (prev.x + prev.width);
          if (gap > piece.size * 1.5) text = text.trimEnd() + " | ";
          else if (gap > piece.size * 0.15 && !text.endsWith(" ") && !piece.str.startsWith(" ")) text += " ";
        }
        text += piece.str;
        prev = piece;
      }
      return text.replace(/\s+/g, " ").trim();
    })
    .filter(Boolean)
    .join("\n");
}
