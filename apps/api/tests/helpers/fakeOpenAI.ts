// A stand-in for the OpenAI API, run inside the test process (node:http), so the
// full upload → ingest → chat flow can be tested without a key, cost or randomness.
// The app talks to it through OPENAI_BASE_URL with its real HTTP client.
//
// Embeddings: a bag of words hashed into 1536 dimensions, so texts sharing words
// are similar and unrelated texts score ~0. Deterministic on every run.
// Chat: a summary request gets a fixed 3-line summary; an answer request gets an
// answer citing excerpt [1]. Every request is recorded for the test to inspect.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

const DIMS = 1536;
const STOPWORDS = new Set(
  "a an and are as at be by do does for from get how in is it many of on or per the to was we what when where which who why with".split(" "),
);

export const FAKE_SUMMARY = "An employee handbook.\nCovers notice periods and holidays.\nWritten for staff.";
export const FAKE_ANSWER = "Here is what the document says [1].";

export function embed(text: string): number[] {
  const v = new Array<number>(DIMS).fill(0);
  const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  for (const word of words) {
    if (word.length < 2 || STOPWORDS.has(word)) continue;
    let h = 2166136261; // FNV-1a
    for (const ch of word) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    const i = 1 + ((h >>> 0) % (DIMS - 1)); // dimension 0 is kept for "no words"
    v[i] = (v[i] ?? 0) + 1;
  }
  if (!v.some((x) => x !== 0)) v[0] = 1; // a zero vector has no cosine similarity
  const norm = Math.hypot(...v);
  return v.map((x) => x / norm);
}

type ChatMessage = { role: string; content: string };
export type Recorded =
  | { kind: "embeddings"; input: string[]; model?: string; dimensions?: number }
  | { kind: "summary" | "answer"; system: string; user: string };

export type FakeOpenAI = { url: string; requests: Recorded[]; close: () => Promise<void> };

// returnDims: the vector length to send back, to imitate an endpoint that ignores `dimensions`.
export async function startFakeOpenAI({ returnDims = DIMS }: { returnDims?: number } = {}): Promise<FakeOpenAI> {
  const requests: Recorded[] = [];
  const server: Server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c: Buffer) => (raw += c.toString("utf8")));
    req.on("end", () => {
      const send = (body: unknown) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      const body = JSON.parse(raw) as { input?: string[]; model?: string; dimensions?: number; messages?: ChatMessage[] };
      if (req.url?.endsWith("/embeddings") && body.input) {
        requests.push({ kind: "embeddings", input: body.input, model: body.model, dimensions: body.dimensions });
        const sized = (v: number[]) => (returnDims === DIMS ? v : new Array<number>(returnDims).fill(1 / Math.sqrt(returnDims)));
        return send({ data: body.input.map((text, index) => ({ index, embedding: sized(embed(text)) })) });
      }
      if (req.url?.endsWith("/chat/completions") && body.messages) {
        const [system, user] = body.messages.map((m) => m.content);
        const kind = system!.startsWith("You write short summaries") ? "summary" : "answer";
        requests.push({ kind, system: system!, user: user! });
        return send({ choices: [{ message: { content: kind === "summary" ? FAKE_SUMMARY : FAKE_ANSWER } }] });
      }
      res.writeHead(404).end();
    });
  });
  server.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    requests,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
