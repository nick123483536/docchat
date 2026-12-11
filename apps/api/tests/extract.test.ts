// Product rule 4: text is extracted per page with line breaks kept, table rows stay
// on one line, and pages with no text (scanned images) are reported.
import { describe, expect, it } from "vitest";
import { UserFacingError } from "../src/lib/errors.ts";
import { extractPages } from "../src/services/extract.ts";
import { buildPdf, type PdfText, textPage } from "./helpers/pdf.ts";

// Page 1: a heading, a sentence and a table whose cells are drawn one by one.
const table: PdfText[] = [
  ["Region", "Q1", "Q2"],
  ["North", "4.2m", "4.8m"],
  ["South", "3.1m", "3.6m"],
].flatMap((row, r) => row.map((cell, c) => ({ x: 72 + c * 150, y: 660 - r * 20, text: cell })));
const page1 = [
  { x: 72, y: 740, text: "Quarterly Report", size: 18 },
  { x: 72, y: 710, text: "Revenue grew in every region this quarter." },
  ...table,
];
// Page 3: 40 lines of small text.
const page3 = textPage(
  Array.from({ length: 40 }, (_, i) => `${i + 1}. The quick brown fox jumps over the lazy dog.`),
  8,
);
// Page 2 has no text at all, like a scanned image.
const report = buildPdf([page1, [], page3]);

describe("extractPages (PDF)", () => {
  it("returns one text per page and reports the empty (scanned) page", async () => {
    const { pages, emptyPages } = await extractPages(report, "pdf");
    expect(pages).toHaveLength(3);
    expect(emptyPages).toEqual([2]);
  });

  it("keeps each table row on one line, with columns separated", async () => {
    const { pages } = await extractPages(report, "pdf");
    expect(pages[0]!.split("\n")).toEqual([
      "Quarterly Report",
      "Revenue grew in every region this quarter.",
      "Region | Q1 | Q2",
      "North | 4.2m | 4.8m",
      "South | 3.1m | 3.6m",
    ]);
  });

  it("keeps line breaks in order", async () => {
    const { pages } = await extractPages(report, "pdf");
    const lines = pages[2]!.split("\n");
    expect(lines).toHaveLength(40);
    expect(lines[0]).toBe("1. The quick brown fox jumps over the lazy dog.");
    expect(lines[39]).toBe("40. The quick brown fox jumps over the lazy dog.");
  });

  it("reports every page of an image-only PDF as empty", async () => {
    const { emptyPages } = await extractPages(buildPdf([[], []]), "pdf");
    expect(emptyPages).toEqual([1, 2]);
  });

  it("rejects a file that isn't a readable PDF with a clear message", async () => {
    const err = await extractPages(Buffer.from("%PDF-1.4\nthis is not really a pdf"), "pdf").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UserFacingError);
    expect((err as Error).message).toBe("This file isn't a readable PDF.");
  });
});

describe("extractPages (text)", () => {
  it("treats a .txt or .md file as page 1, without the BOM and with \\n line ends", async () => {
    const data = Buffer.from("﻿# Notes\r\nLine two\rLine three", "utf8");
    expect(await extractPages(data, "md")).toEqual({ pages: ["# Notes\nLine two\nLine three"], emptyPages: [] });
  });

  it("reports a blank text file as having no text", async () => {
    expect((await extractPages(Buffer.from("  \n \n"), "txt")).emptyPages).toEqual([1]);
  });
});
