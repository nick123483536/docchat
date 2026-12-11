// Splits page text into overlapping chunks for embedding.
//
// Sizes are in characters, estimated from tokens at 3.5 chars/token. English is
// usually ~4 chars/token; 3.5 is deliberately pessimistic, so numbers and tables
// (which use more tokens per character) still stay near the 800-token target.

export const CHARS_PER_TOKEN = 3.5;
export const TARGET_TOKENS = 800;
export const OVERLAP_TOKENS = 100;

const MAX_CHARS = Math.floor(TARGET_TOKENS * CHARS_PER_TOKEN); // 2800
const OVERLAP_CHARS = Math.floor(OVERLAP_TOKENS * CHARS_PER_TOKEN); // 350
// A single piece must leave room for the overlap carried in from the previous chunk
// (plus the "\n" joining them), so no chunk ever exceeds MAX_CHARS.
const MAX_PIECE_CHARS = MAX_CHARS - OVERLAP_CHARS - 1;

export type Chunk = { pageNumber: number; chunkIndex: number; content: string };

/**
 * Chunks every page separately, so no chunk spans two pages and each chunk has
 * exactly one page number to cite. chunkIndex runs across the whole document.
 */
export function chunkPages(pages: string[]): Chunk[] {
  const chunks: Chunk[] = [];
  pages.forEach((text, i) => {
    for (const content of chunkText(text)) {
      chunks.push({ pageNumber: i + 1, chunkIndex: chunks.length, content });
    }
  });
  return chunks;
}

/**
 * Packs whole lines into chunks of up to MAX_CHARS. Lines are kept whole so a
 * table row is never cut in half; only a line longer than a whole chunk gets
 * split (at spaces). Each new chunk starts with the last ~OVERLAP_CHARS of the
 * previous one, so a sentence that straddles the boundary is still findable.
 */
export function chunkText(text: string): string[] {
  const pieces = text
    .replace(/\r\n?/g, "\n")
    .replace(/\n{3,}/g, "\n\n") // collapse runs of blank lines
    .split("\n")
    .map((line) => line.trimEnd())
    .flatMap(splitLongLine);

  const chunks: string[] = [];
  let current: string[] = [];
  let length = 0; // characters in current, counting the "\n" joins
  let hasNew = false; // current holds more than just the overlap from the last chunk

  for (const piece of pieces) {
    const added = (current.length > 0 ? 1 : 0) + piece.length;
    if (hasNew && length + added > MAX_CHARS) {
      chunks.push(current.join("\n"));
      current = overlapTail(current);
      length = current.join("\n").length;
      hasNew = false;
    }
    current.push(piece);
    length += (current.length > 1 ? 1 : 0) + piece.length;
    if (piece.trim() !== "") hasNew = true;
  }
  if (hasNew) chunks.push(current.join("\n"));

  return chunks.map((chunk) => chunk.trim()).filter(Boolean);
}

// Splits a line longer than MAX_PIECE_CHARS at the last space before the limit
// (or hard, if there is no space, e.g. a long URL or base64 blob).
function splitLongLine(line: string): string[] {
  const parts: string[] = [];
  let rest = line;
  while (rest.length > MAX_PIECE_CHARS) {
    const space = rest.lastIndexOf(" ", MAX_PIECE_CHARS);
    const cut = space > MAX_PIECE_CHARS / 2 ? space : MAX_PIECE_CHARS;
    parts.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  parts.push(rest);
  return parts;
}

// The last lines of a chunk, up to OVERLAP_CHARS in total, to start the next chunk with.
// If even the last line is too long, take its last OVERLAP_CHARS, starting at a word boundary.
function overlapTail(lines: string[]): string[] {
  const tail: string[] = [];
  let length = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    const added = line.length + (tail.length > 0 ? 1 : 0);
    if (length + added > OVERLAP_CHARS) break;
    tail.unshift(line);
    length += added;
  }
  if (tail.length > 0) return tail;

  const last = lines.at(-1) ?? "";
  const slice = last.slice(-OVERLAP_CHARS);
  const space = slice.indexOf(" ");
  return [space >= 0 ? slice.slice(space + 1) : slice];
}
