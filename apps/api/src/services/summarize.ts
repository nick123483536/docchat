import { wrapUntrusted } from "../lib/untrusted.ts";
import { complete } from "./llm.ts";
import { summarySystemPrompt, summaryUserMessage } from "./prompts.ts";

// The start of a document is usually enough to say what it is, and keeps the cost per upload flat.
const SUMMARY_CHUNKS = 3;
const MAX_SUMMARY_CHARS = 1000;

/** A 3–5 line plain-text summary of what the document is about, from its first chunks. */
export async function summarize(name: string, chunks: string[]): Promise<string> {
  const { tag, text } = wrapUntrusted(chunks.slice(0, SUMMARY_CHUNKS));

  const summary = await complete({
    system: summarySystemPrompt(tag),
    user: summaryUserMessage(name, text),
    maxTokens: 300,
  });

  return summary
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
    .filter(Boolean)
    .slice(0, 5)
    .join("\n")
    .slice(0, MAX_SUMMARY_CHARS);
}
