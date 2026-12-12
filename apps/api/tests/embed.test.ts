// The embeddings request works with any OpenAI-compatible provider: the model comes from
// EMBEDDING_MODEL, the request asks for 1536 dimensions, and an endpoint that ignores
// that and returns another size fails with a clear message instead of storing bad vectors.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, describe, expect, it } from "vitest";
import { embed, startFakeOpenAI } from "./helpers/fakeOpenAI.ts";

const ok = await startFakeOpenAI();
const ignoresDims = await startFakeOpenAI({ returnDims: 3072 });
// Answers every request the way Gemini's OpenAI-compatible endpoint reports an unknown model.
const geminiError = createServer((_req, res) => {
  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify([{ error: { code: 404, message: "models/x is not found for API version v1beta", status: "NOT_FOUND" } }]));
});
geminiError.listen(0, "127.0.0.1");
await new Promise((resolve) => geminiError.once("listening", resolve));
// Answers like Gemini's endpoint: items in order, and the first has no `index` (protobuf drops a 0).
const geminiShape = createServer((req, res) => {
  let raw = "";
  req.on("data", (c: Buffer) => (raw += c.toString("utf8")));
  req.on("end", () => {
    const { input } = JSON.parse(raw) as { input: string[] };
    const data = input.map((text, i) => ({ object: "embedding", ...(i === 0 ? {} : { index: i }), embedding: embed(text) }));
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ object: "list", data, model: "gemini-embedding-001" }));
  });
});
geminiShape.listen(0, "127.0.0.1");
await new Promise((resolve) => geminiShape.once("listening", resolve));
const geminiShapeUrl = `http://127.0.0.1:${(geminiShape.address() as AddressInfo).port}/v1`;
const geminiErrorUrl = `http://127.0.0.1:${(geminiError.address() as AddressInfo).port}/v1`;
process.env.OPENAI_API_KEY = "test-key";
process.env.OPENAI_BASE_URL = ok.url;
process.env.EMBEDDING_MODEL = "some-other-embedding-model";
const { config } = await import("../src/config.ts");
const { embedTexts } = await import("../src/services/embed.ts");

afterAll(async () => {
  await Promise.all([ok.close(), ignoresDims.close()]);
  await new Promise((resolve) => geminiError.close(resolve));
  await new Promise((resolve) => geminiShape.close(resolve));
});

describe("embedTexts", () => {
  it("sends the EMBEDDING_MODEL and asks for 1536 dimensions", async () => {
    const vectors = await embedTexts(["notice period", "holidays"]);
    expect(vectors.map((v) => v.length)).toEqual([1536, 1536]);
    expect(ok.requests.at(-1)).toMatchObject({ kind: "embeddings", model: "some-other-embedding-model", dimensions: 1536 });
  });

  it("fails clearly when the endpoint ignores the requested size", async () => {
    await withBaseUrl(ignoresDims.url, () =>
      expect(embedTexts(["notice period"])).rejects.toThrow(
        "The embedding model returned 3072-number vectors, but this app stores 1536.",
      ),
    );
  });

  it("accepts Gemini's response shape: no index on the first item", async () => {
    await withBaseUrl(geminiShapeUrl, async () => {
      const vectors = await embedTexts(["notice period", "holidays", "pension"]);
      expect(vectors).toEqual([embed("notice period"), embed("holidays"), embed("pension")]);
    });
  });

  it("reports a Gemini-style error by its status, without the message", async () => {
    await withBaseUrl(geminiErrorUrl, async () => {
      const err: unknown = await embedTexts(["notice period"]).catch((e: unknown) => e);
      expect(String(err)).toContain("returned 404 (NOT_FOUND)");
      expect(String(err)).not.toContain("is not found");
    });
  });
});

async function withBaseUrl(url: string, fn: () => Promise<unknown>): Promise<void> {
  const original = config.openaiBaseUrl;
  config.openaiBaseUrl = url;
  try {
    await fn();
  } finally {
    config.openaiBaseUrl = original;
  }
}
