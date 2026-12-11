// Proves two things about retrieval:
// 1. With many other users' chunks closer to the query, user A still gets their own
//    answer (the hnsw.iterative_scan fix) and a control query shows the bug without it.
// 2. Retrieval never returns another user's chunks.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL } from "./testDb.ts";

// Make Postgres use the HNSW index for every query in this file. With few rows
// per user, the planner often reads the user's rows via the user_id index and
// sorts them instead. That path is exact and never hits the bug, which would make
// this test pass for the wrong reason. Turning sorts off leaves HNSW as the only
// cheap plan, which is what happens in production once users have many chunks.
const url = new URL(TEST_DATABASE_URL);
url.searchParams.set("options", "-c enable_sort=off");
process.env.DATABASE_URL = url.toString();

// Imported after DATABASE_URL is set: the pool reads it when the module loads.
const { pool } = await import("../src/db/pool.ts");
const { retrieveChunks } = await import("../src/services/retrieve.ts");

const DIMS = 1536;
const OTHER_USERS = 20;
const CHUNKS_PER_OTHER_USER = 100; // 2,000 chunks, all much closer to the query than A's

// Small seeded random generator, so the vectors are the same on every run.
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(42);
const gaussian = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
const unit = (v: number[]) => {
  const n = Math.hypot(...v);
  return v.map((x) => x / n);
};
const randomUnit = () => unit(Array.from({ length: DIMS }, gaussian));
// A unit vector with cosine similarity ≈ `similarity` to `base` (random vectors in 1536-d are ~orthogonal).
const near = (base: number[], similarity: number) => {
  const noise = randomUnit();
  const k = Math.sqrt(1 - similarity ** 2);
  return unit(base.map((x, i) => similarity * x + k * noise[i]!));
};
const literal = (v: number[]) => `[${v.join(",")}]`;

const query = randomUnit();
let userA = "";
let userB = "";
let answerChunkId = "";
const aChunkIds = new Set<string>();

async function createUser(email: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    "INSERT INTO users (email, password_hash) VALUES ($1, 'x') RETURNING id",
    [email],
  );
  return rows[0]!.id;
}

async function addDocument(userId: string, name: string, embeddings: number[][]): Promise<string[]> {
  const { rows } = await pool.query<{ id: string }>(
    "INSERT INTO documents (user_id, name, status) VALUES ($1, $2, 'ready') RETURNING id",
    [userId, name],
  );
  const documentId = rows[0]!.id;
  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO chunks (document_id, user_id, page_number, chunk_index, content, embedding)
     SELECT $1, $2, 1, t.i, 'chunk ' || t.i, t.e::vector
     FROM unnest($3::int[], $4::text[]) AS t(i, e)
     RETURNING id`,
    [documentId, userId, embeddings.map((_, i) => i), embeddings.map(literal)],
  );
  return inserted.rows.map((r) => r.id);
}

beforeAll(async () => {
  userA = await createUser("a@example.com");
  userB = await createUser("b@example.com");

  // A: one chunk that answers the question (similarity ~0.6) and five unrelated ones.
  const [answerId, ...rest] = await addDocument(userA, "a-handbook.pdf", [
    near(query, 0.6),
    ...Array.from({ length: 5 }, randomUnit),
  ]);
  answerChunkId = answerId!;
  [answerChunkId, ...rest].forEach((id) => aChunkIds.add(id));

  // B and 20 others: chunks at similarity ~0.95, far closer to the query than A's best.
  await addDocument(userB, "b-notes.pdf", Array.from({ length: CHUNKS_PER_OTHER_USER }, () => near(query, 0.95)));
  for (let u = 0; u < OTHER_USERS; u++) {
    const id = await createUser(`other${u}@example.com`);
    await addDocument(id, `doc-${u}.pdf`, Array.from({ length: CHUNKS_PER_OTHER_USER }, () => near(query, 0.95)));
  }
  await pool.query("ANALYZE chunks");
});

afterAll(async () => {
  await pool.end();
});

describe("retrieveChunks with many other users' chunks nearer the query", () => {
  it("uses the HNSW index for the search (otherwise this test proves nothing)", async () => {
    const client = await pool.connect();
    try {
      const { rows } = await client.query<{ "QUERY PLAN": string }>(
        "EXPLAIN SELECT id FROM chunks WHERE user_id = $1 ORDER BY embedding <=> $2::vector LIMIT 6",
        [userA, literal(query)],
      );
      expect(rows.map((r) => r["QUERY PLAN"]).join("\n")).toContain("chunks_embedding_idx");
    } finally {
      client.release();
    }
  });

  it("control: without iterative_scan, user A gets none of their chunks back", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL hnsw.iterative_scan = off");
      const { rows } = await client.query<{ id: string }>(
        "SELECT id FROM chunks WHERE user_id = $1 ORDER BY embedding <=> $2::vector LIMIT 6",
        [userA, literal(query)],
      );
      await client.query("COMMIT");
      // The index looked at the ~40 nearest chunks overall; all belonged to other users.
      expect(rows.length).toBeLessThan(6);
      expect(rows.map((r) => r.id)).not.toContain(answerChunkId);
    } finally {
      client.release();
    }
  });

  it("returns user A's own answer chunk first", async () => {
    const results = await retrieveChunks(userA, query);
    expect(results).toHaveLength(6);
    expect(results[0]!.chunkId).toBe(answerChunkId);
    expect(results[0]!.score).toBeGreaterThan(0.5);
    expect(results[0]!.name).toBe("a-handbook.pdf");
    // Best first.
    const scores = results.map((r) => r.score);
    expect(scores).toEqual([...scores].sort((x, y) => y - x));
  });

  it("only ever returns the user's own chunks", async () => {
    const forA = await retrieveChunks(userA, query);
    expect(forA.every((r) => aChunkIds.has(r.chunkId))).toBe(true);

    const forB = await retrieveChunks(userB, query);
    expect(forB).toHaveLength(6);
    expect(forB.some((r) => aChunkIds.has(r.chunkId))).toBe(false);
    expect(forB.every((r) => r.name === "b-notes.pdf")).toBe(true);
  });
});
