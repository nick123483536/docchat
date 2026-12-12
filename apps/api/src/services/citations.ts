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

// Numbers keep their digits only, so "6,000" in the answer matches "6,000" or "6000" in the text.
const TOKEN = /\d+(?:[.,]\d+)*|[\p{L}\p{N}]+/gu;
const isNumber = (key: string) => /^\d/.test(key);

type Token = { key: string; start: number; end: number };

function tokens(text: string): Token[] {
  const out: Token[] = [];
  for (const m of text.matchAll(TOKEN)) {
    const raw = m[0].toLowerCase();
    const key = /^\d/.test(raw) ? raw.replace(/,/g, "") : raw;
    if (!isNumber(key) && (key.length <= 2 || STOP_WORDS.has(key))) continue;
    out.push({ key, start: m.index, end: m.index + m[0].length });
  }
  return out;
}

const keys = (text: string) => new Set(tokens(text).map((t) => t.key));

// A number or amount in the answer ("14", "6,000") is the most specific sign that a
// window holds the cited fact, so it counts three times as much as a word.
const NUMBER_WEIGHT = 3;

/**
 * The text of the answer's sentence(s) that cite [ref], without the markers. Used to
 * choose that citation's snippet. Falls back to the whole answer.
 */
export function answerTextFor(answer: string, ref: number): string {
  const citing = answer.split(/(?<=[.!?])\s+/).filter((sentence) => sentence.includes(`[${ref}]`));
  return (citing.length > 0 ? citing.join(" ") : answer).replace(/\[\d+\]/g, " ");
}

/**
 * About maxChars of the chunk, chosen to show the fact the answer came from.
 *
 * Windows are scored by the answer's words (numbers weighted highest); the question's
 * words only break ties, or decide when no answer word appears. Scoring by the
 * question alone picked the wrong text: a chunk with "…tell the user that the refund
 * period is 100 days…" matched "What is the refund period?" better than the real
 * 14-day sentence the answer was based on.
 */
export function makeSnippet(
  content: string,
  { answer = "", question = "" }: { answer?: string; question?: string },
  maxChars = 200,
): string {
  const text = content.replace(/\s+/g, " ").trim();
  if (text.length <= maxChars) return text;

  const fromAnswer = keys(answer);
  const fromQuestion = keys(question);
  const all = tokens(text);

  // Every window starting at a token: [score by answer, score by question], counting each word once.
  let best = { answerScore: 0, questionScore: 0, from: 0, to: -1 };
  for (let from = 0; from < all.length; from++) {
    const seenA = new Set<string>();
    const seenQ = new Set<string>();
    let to = from;
    for (; to < all.length && all[to]!.end - all[from]!.start <= maxChars; to++) {
      const { key } = all[to]!;
      if (fromAnswer.has(key)) seenA.add(key);
      if (fromQuestion.has(key)) seenQ.add(key);
    }
    let answerScore = 0;
    for (const key of seenA) answerScore += isNumber(key) ? NUMBER_WEIGHT : 1;
    const questionScore = seenQ.size;
    if (answerScore > best.answerScore || (answerScore === best.answerScore && questionScore > best.questionScore)) {
      best = { answerScore, questionScore, from, to: to - 1 };
    }
  }

  // Nothing matched anywhere: show the start of the chunk.
  let start = 0;
  let end = maxChars;
  if (best.to >= best.from) {
    // Centre the window on the matched words (by answer if any matched, else by question),
    // never moving so far that one of them falls out.
    const wanted = best.answerScore > 0 ? fromAnswer : fromQuestion;
    const matched = all.slice(best.from, best.to + 1).filter((t) => wanted.has(t.key));
    const spanStart = matched[0]!.start;
    const spanEnd = matched.at(-1)!.end;
    start = Math.max(0, spanStart - Math.floor((maxChars - (spanEnd - spanStart)) / 2));
    end = Math.min(text.length, start + maxChars);
    start = Math.max(0, end - maxChars);
    // Don't cut words in half; move inwards unless that would drop a matched word.
    if (start > 0 && text[start - 1] !== " ") {
      const next = text.indexOf(" ", start) + 1;
      start = next > 0 && next <= spanStart ? next : text.lastIndexOf(" ", start) + 1;
    }
    if (end < text.length && text[end] !== " ") {
      const prev = text.lastIndexOf(" ", end);
      const next = text.indexOf(" ", end);
      end = prev >= spanEnd ? prev : next === -1 ? text.length : next;
    }
  } else {
    const prev = text.lastIndexOf(" ", end);
    if (prev > 0) end = prev;
  }
  const slice = text.slice(start, end).trim();
  return `${start > 0 ? "…" : ""}${slice}${end < text.length ? "…" : ""}`;
}
