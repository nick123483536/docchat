import { z } from "zod";
import { EMBEDDING_DIMS, EMBEDDING_MODEL } from "../config.ts";
import { postOpenAI } from "./openai.ts";

// 100 chunks of ~800 tokens is ~80k tokens per request, well under OpenAI's per-request limit.
const BATCH_SIZE = 100;
const TIMEOUT_MS = 60_000;

const embeddingResponse = z.object({
  data: z.array(z.object({ index: z.number().int(), embedding: z.array(z.number()).length(EMBEDDING_DIMS) })),
});

/** Embeds texts in order. Returns one 1536-number vector per input text. */
export async function embedTexts(texts: string[]): Promise<number[][]> {
  const vectors: number[][] = [];
  for (let start = 0; start < texts.length; start += BATCH_SIZE) {
    const batch = texts.slice(start, start + BATCH_SIZE);
    const json = await postOpenAI("/embeddings", { model: EMBEDDING_MODEL, input: batch }, TIMEOUT_MS);
    const { data } = embeddingResponse.parse(json);
    if (data.length !== batch.length) throw new Error(`Expected ${batch.length} embeddings, got ${data.length}`);
    // The API returns an index per item; sort by it rather than trusting array order.
    for (const item of [...data].sort((a, b) => a.index - b.index)) vectors.push(item.embedding);
  }
  return vectors;
}

