import { config } from "../config.ts";
import { wrapUntrusted } from "../lib/untrusted.ts";
import { answerTextFor, makeSnippet, parseReply } from "./citations.ts";
import { embedTexts } from "./embed.ts";
import { complete } from "./llm.ts";
import { answerExcerpt, answerSystemPrompt, answerUserMessage } from "./prompts.ts";
import { retrieveChunks } from "./retrieve.ts";

export const NOT_FOUND_MESSAGE = "I couldn't find this in your documents.";

export type Citation = {
  ref: number; // the [n] used in the answer text
  documentId: string;
  name: string;
  version: number;
  page: number;
  snippet: string;
};

export type ChatAnswer = { answer: string; citations: Citation[]; found: boolean };

const notFound = (): ChatAnswer => ({ answer: NOT_FOUND_MESSAGE, citations: [], found: false });

/**
 * Retrieval flow: embed the question → the user's 6 nearest chunks → if the best
 * one is under MIN_SIMILARITY, stop (no LLM call) → otherwise ask the LLM to answer
 * from those chunks only, citing them by number → keep only real citations.
 */
export async function answerQuestion(userId: string, question: string): Promise<ChatAnswer> {
  const [embedding] = await embedTexts([question]);
  const chunks = await retrieveChunks(userId, embedding!);

  // Logged for tuning MIN_SIMILARITY on real documents. The question text is not
  // logged: it can contain private information.
  const top = chunks[0]?.score;
  console.log(
    `chat user=${userId} top_similarity=${top === undefined ? "none" : top.toFixed(3)} ` +
      `threshold=${config.minSimilarity} chunks=${chunks.length}`,
  );

  if (top === undefined || top < config.minSimilarity) return notFound();

  // One random delimiter per request, used by both prompts.
  const excerpts = wrapUntrusted(
    chunks.map((c) => answerExcerpt(c.name, c.version, c.pageNumber, c.content)),
  );
  const reply = await complete({
    system: answerSystemPrompt(excerpts.tag),
    user: answerUserMessage(excerpts.text, question),
    maxTokens: 700,
    temperature: config.llmTemperature,
  });

  const parsed = parseReply(reply, chunks.length);
  if (!parsed.found) return notFound();

  const citations = parsed.refs.map((ref): Citation => {
    const chunk = chunks[ref - 1]!;
    return {
      ref,
      documentId: chunk.documentId,
      name: chunk.name,
      version: chunk.version,
      page: chunk.pageNumber,
      // Chosen by the sentence that cites this chunk, so it shows the fact the answer used.
      snippet: makeSnippet(chunk.content, { answer: answerTextFor(parsed.answer, ref), question }),
    };
  });
  return { answer: parsed.answer, citations, found: true };
}
