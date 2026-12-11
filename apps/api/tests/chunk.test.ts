// Product rule 4: chunks of ~800 tokens (≤ 2800 chars at 3.5 chars/token) with
// ~100 tokens (≤ 350 chars) of overlap, never across pages, each with its page number.
import { describe, expect, it } from "vitest";
import { chunkPages, chunkText } from "../src/services/chunk.ts";

const MAX_CHARS = 2800;
const OVERLAP_CHARS = 350;

// Numbered lines of ~100 chars, so every line is unique and easy to trace.
const lines = (prefix: string, n: number) =>
  Array.from({ length: n }, (_, i) => `${prefix} line ${i + 1}: ${"lorem ipsum dolor sit amet ".repeat(3)}`.trim());

// How many whole lines at the end of `prev` open `next` (the carried-over overlap).
function overlapLines(prev: string, next: string): string[] {
  const a = prev.split("\n");
  const b = next.split("\n");
  for (let k = Math.min(a.length, b.length - 1); k > 0; k--) {
    if (a.slice(-k).join("\n") === b.slice(0, k).join("\n")) return a.slice(-k);
  }
  return [];
}

describe("chunkPages", () => {
  it("never puts two pages in one chunk, and numbers pages and chunks", () => {
    const pages = [lines("p1", 60).join("\n"), lines("p2", 60).join("\n"), lines("p3", 5).join("\n")];
    const chunks = chunkPages(pages);

    expect(chunks.map((c) => c.chunkIndex)).toEqual(chunks.map((_, i) => i));
    for (const c of chunks) {
      const prefixes = new Set(c.content.split("\n").map((l) => l.split(" ")[0]));
      expect(prefixes).toEqual(new Set([`p${c.pageNumber}`]));
    }
    expect(new Set(chunks.map((c) => c.pageNumber))).toEqual(new Set([1, 2, 3]));
    // Page numbers only go up: a page's chunks are contiguous.
    const pagesInOrder = chunks.map((c) => c.pageNumber);
    expect(pagesInOrder).toEqual([...pagesInOrder].sort((x, y) => x - y));
  });

  it("starts each page fresh: no overlap is carried from the previous page", () => {
    const chunks = chunkPages([lines("p1", 60).join("\n"), lines("p2", 60).join("\n")]);
    const firstOfPage2 = chunks.find((c) => c.pageNumber === 2)!;
    expect(firstOfPage2.content.startsWith("p2 line 1:")).toBe(true);
  });

  it("skips empty and whitespace-only pages but keeps the real page numbers", () => {
    const chunks = chunkPages(["first page text", "", "  \n\n \t ", "fourth page text"]);
    expect(chunks.map((c) => [c.pageNumber, c.chunkIndex, c.content])).toEqual([
      [1, 0, "first page text"],
      [4, 1, "fourth page text"],
    ]);
  });
});

describe("chunkText", () => {
  it("keeps a short page as one chunk", () => {
    expect(chunkText("Title\n\nOne paragraph.")).toEqual(["Title\n\nOne paragraph."]);
  });

  it("makes chunks of at most ~800 tokens with ~100 tokens of overlap", () => {
    const source = lines("p1", 200); // ~20,000 chars
    const chunks = chunkText(source.join("\n"));

    expect(chunks.length).toBeGreaterThan(5);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(MAX_CHARS);
    // Chunks are filled close to the target, not cut short.
    for (const c of chunks.slice(0, -1)) expect(c.length).toBeGreaterThan(MAX_CHARS - 200);

    for (let i = 1; i < chunks.length; i++) {
      const overlap = overlapLines(chunks[i - 1]!, chunks[i]!).join("\n");
      expect(overlap.length).toBeGreaterThan(0);
      expect(overlap.length).toBeLessThanOrEqual(OVERLAP_CHARS);
      expect(overlap.length).toBeGreaterThan(OVERLAP_CHARS - 110); // as many whole lines as fit
    }
    // Nothing is lost: every line appears whole in some chunk.
    for (const line of source) expect(chunks.some((c) => c.split("\n").includes(line))).toBe(true);
  });

  it("never splits a table row across chunks", () => {
    const rows = Array.from(
      { length: 120 },
      (_, i) => `Region ${i + 1} | ${(i * 1.7).toFixed(1)}m | ${(i * 2.3).toFixed(1)}m | ${"note ".repeat(8).trim()}`,
    );
    const chunks = chunkText(["Quarterly revenue", ...rows].join("\n"));
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      for (const line of c.split("\n")) expect(["Quarterly revenue", ...rows]).toContain(line);
    }
  });

  it("splits a line longer than a chunk at spaces, without cutting words", () => {
    const words = Array.from({ length: 2000 }, (_, i) => `word${i}`);
    const chunks = chunkText(words.join(" ")); // one ~18,000-char line
    expect(chunks.length).toBeGreaterThan(5);
    const known = new Set(words);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(MAX_CHARS);
      for (const w of c.split(/\s+/)) expect(known.has(w)).toBe(true);
    }
    expect(chunks.at(-1)!.endsWith("word1999")).toBe(true);
  });

  it("hard-splits a long run with no spaces (e.g. a URL or base64)", () => {
    const blob = "x".repeat(10_000);
    const chunks = chunkText(blob);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(MAX_CHARS);
    expect(chunks.join("").length).toBeGreaterThanOrEqual(blob.length); // overlap only adds
  });

  it("stays within the size limit for messy input (mixed line lengths, blank runs, CRLF)", () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const messy = Array.from({ length: 400 }, () => {
      const r = rand();
      if (r < 0.15) return "";
      const len = r < 0.95 ? Math.floor(rand() * 300) : 3000 + Math.floor(rand() * 4000);
      return Array.from({ length: Math.ceil(len / 6) }, () => "abcde").join(" ");
    }).join("\r\n");
    const chunks = chunkText(messy);
    expect(chunks.length).toBeGreaterThan(10);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(MAX_CHARS);
      expect(c.trim()).toBe(c);
      expect(c).not.toContain("\r");
      expect(c).not.toMatch(/\n{3,}/);
    }
  });

  it("returns nothing for blank text", () => {
    expect(chunkText("")).toEqual([]);
    expect(chunkText(" \n\n\t\n ")).toEqual([]);
  });
});
