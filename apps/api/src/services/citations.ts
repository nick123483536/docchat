// Pure helpers for turning the model's reply into an answer with verified citations.

export const NOT_FOUND_TOKEN = "NOT_FOUND";

export type ParsedReply = { found: false } | { found: true; answer: string; refs: number[] };

// Matches [2] and also [1, 3], which models sometimes write.
const REF_GROUP = /\[\s*(\d+(?:\s*,\s*\d+)*)\s*\]/g;

/**
 * Checks the model's reply against the chunks it was given (numbered 1..chunkCount).
 *
 * - Exactly "NOT_FOUND" (after trimming) → not found.
 * - Citation numbers outside 1..chunkCount were invented: they're removed from the text.
 * - If no valid citation is left, the answer can't be traced to a source, so it is
 *   treated as not found. A wrong answer is worse than no answer.
 */
export function parseReply(reply: string, chunkCount: number): ParsedReply {
  const trimmed = reply.trim();
  if (trimmed === NOT_FOUND_TOKEN) return { found: false };

  const refs = new Set<number>();
  const answer = trimmed
    .replace(REF_GROUP, (_match, list: string) => {
      const valid = list
        .split(",")
        .map(Number)
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= chunkCount);
      valid.forEach((n) => refs.add(n));
      return [...new Set(valid)].map((n) => `[${n}]`).join(""); // "[1, 3]" → "[1][3]"; invented → ""
    })
    .replace(/[ \t]+([.,;:!?])/g, "$1") // tidy "word [9]." → "word ." → "word."
    .replace(/[ \t]{2,}/g, " ")
    .trim();

  if (refs.size === 0 || answer === "") return { found: false };
  return { found: true, answer, refs: [...refs].sort((a, b) => a - b) };
}

const STOP_WORDS = new Set(
  "the a an and or of to in on for with is are was were be by at from as that this what which who when where how why does do did it its can".split(
    " ",
  ),
);

function terms(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.filter((w) => w.length > 2 && !STOP_WORDS.has(w)) ?? [];
}

/**
 * About maxChars of the chunk, positioned where the most question words appear.
 * The start of a chunk is often just the overlap from the previous chunk, so
 * "first 200 characters" would often show the wrong part.
 */
export function makeSnippet(content: string, question: string, maxChars = 200): string {
  const text = content.replace(/\s+/g, " ").trim();
  if (text.length <= maxChars) return text;

  const wanted = new Set(terms(question));
  // Candidate windows start at each word boundary.
  const starts = [0, ...[...text.matchAll(/ /g)].map((m) => m.index + 1)];
  let bestStart = 0;
  let bestScore = 0;
  for (const start of starts) {
    if (start > text.length - maxChars) break;
    const found = new Set(terms(text.slice(start, start + maxChars)).filter((t) => wanted.has(t)));
    if (found.size > bestScore) {
      bestScore = found.size;
      bestStart = start;
    }
  }
  // (No question word anywhere → bestStart stays 0: show the start of the chunk.)
  // The first window with the most matches has them at its very end; start a little
  // before the first matching word instead, so the match is readable in context.
  if (bestScore > 0) {
    for (const m of text.slice(bestStart).matchAll(/[\p{L}\p{N}]+/gu)) {
      if (!wanted.has(m[0].toLowerCase())) continue;
      const at = bestStart + m.index;
      const from = Math.min(Math.max(0, at - 40), Math.max(0, text.length - maxChars));
      bestStart = from === 0 ? 0 : text.indexOf(" ", from) + 1 || from;
      break;
    }
  }
  // Don't cut the last word in half.
  let end = Math.min(text.length, bestStart + maxChars);
  if (end < text.length) {
    const space = text.lastIndexOf(" ", end);
    if (space > bestStart) end = space;
  }
  return `${bestStart > 0 ? "…" : ""}${text.slice(bestStart, end)}${end < text.length ? "…" : ""}`;
}
