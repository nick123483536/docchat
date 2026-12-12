import { z } from "zod";
import { config, EMBEDDING_DIMS } from "../config.ts";
import { UserFacingError } from "../lib/errors.ts";
import { postOpenAI } from "./openai.ts";

// 100 chunks of ~800 tokens is ~80k tokens per request, well under OpenAI's per-request limit.
const BATCH_SIZE = 100;
const TIMEOUT_MS = 60_000;

const embeddingResponse = z.object({
  // `index` is optional: Gemini leaves it out when it is 0 (a protobuf default).
  data: z.array(z.object({ index: z.number().int().optional(), embedding: z.array(z.number()) })),
});

/** Embeds texts in order. Returns one EMBEDDING_DIMS-long vector per input text. */
export async function embedTexts(texts: string[]): Promise<number[][]> {
  const vectors: number[][] = [];
  for (let start = 0; start < texts.length; start += BATCH_SIZE) {
    const batch = texts.slice(start, start + BATCH_SIZE);
    // Ask for exactly the column's size: models such as gemini-embedding-001 default to 3072.
    const json = await postOpenAI(
      "/embeddings",
      { model: config.embeddingModel, input: batch, dimensions: EMBEDDING_DIMS },
      TIMEOUT_MS,
    );
    const { data } = embeddingResponse.parse(json);
    if (data.length !== batch.length) throw new Error(`Expected ${batch.length} embeddings, got ${data.length}`);
    // An endpoint that ignores `dimensions` must fail loudly here, not store vectors
    // the database would reject (or, worse, that couldn't be compared with the others).
    const wrong = data.find((item) => item.embedding.length !== EMBEDDING_DIMS);
    if (wrong) {
      throw new UserFacingError(
        `The embedding model returned ${wrong.embedding.length}-number vectors, but this app stores ${EMBEDDING_DIMS}. ` +
          "Set EMBEDDING_MODEL to a model that supports that size.",
      );
    }
    // Place each vector by its index rather than trusting array order; a missing index means
    // the item's own position. Every input must end up with exactly one vector.
    const ordered = new Array<number[] | undefined>(batch.length);
    data.forEach((item, position) => (ordered[item.index ?? position] = item.embedding));
    if (ordered.some((v) => v === undefined)) throw new Error("Embedding response indexes don't match the inputs");
    vectors.push(...(ordered as number[][]));
  }
  return vectors;
}
