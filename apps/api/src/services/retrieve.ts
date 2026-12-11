import { pool } from "../db/pool.ts";

export const TOP_K = 6;

export type RetrievedChunk = {
  chunkId: string;
  documentId: string;
  name: string;
  version: number;
  pageNumber: number;
  content: string;
  score: number; // cosine similarity, 1 = same direction
};

type Row = {
  chunk_id: string;
  document_id: string;
  name: string;
  version: number;
  page_number: number;
  content: string;
  score: number;
};

/**
 * The user's chunks closest to the query embedding, best first.
 *
 * Why iterative_scan: the HNSW index finds the nearest ~40 chunks across ALL users
 * (hnsw.ef_search) and only then applies WHERE user_id. If those 40 all belong to
 * other people, a normal query returns nothing for this user even though their
 * documents contain the answer. With iterative scans (pgvector 0.8+) the index
 * keeps searching until it has enough rows that pass the filter.
 *
 * relaxed_order can return rows slightly out of order, so the outer query re-sorts
 * them (the MATERIALIZED CTE stops Postgres from merging the two ORDER BYs).
 */
export async function retrieveChunks(userId: string, embedding: number[], limit = TOP_K): Promise<RetrievedChunk[]> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // SET LOCAL only lasts until COMMIT, so pooled connections don't keep it.
    await client.query("SET LOCAL hnsw.iterative_scan = relaxed_order");
    const { rows } = await client.query<Row>(
      `WITH nearest AS MATERIALIZED (
         SELECT id, document_id, page_number, content, embedding <=> $2::vector AS distance
         FROM chunks
         WHERE user_id = $1
         ORDER BY embedding <=> $2::vector
         LIMIT $3
       )
       SELECT n.id AS chunk_id, n.document_id, d.name, d.version, n.page_number, n.content,
              1 - n.distance AS score
       FROM nearest n
       JOIN documents d ON d.id = n.document_id AND d.user_id = $1
       ORDER BY n.distance`,
      [userId, `[${embedding.join(",")}]`, limit],
    );
    await client.query("COMMIT");
    return rows.map((r) => ({
      chunkId: r.chunk_id,
      documentId: r.document_id,
      name: r.name,
      version: r.version,
      pageNumber: r.page_number,
      content: r.content,
      score: Number(r.score),
    }));
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
