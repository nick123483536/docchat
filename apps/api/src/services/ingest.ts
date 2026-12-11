import { pool } from "../db/pool.ts";
import { UserFacingError } from "../lib/errors.ts";
import { logError } from "../lib/log.ts";
import { type Chunk, chunkPages } from "./chunk.ts";
import { embedTexts } from "./embed.ts";
import { extractPages, type FileKind } from "./extract.ts";
import { summarize } from "./summarize.ts";

export type IngestJob = {
  documentId: string;
  userId: string;
  /** The version this job is for. If a newer version is uploaded meanwhile, this job writes nothing. */
  version: number;
  name: string;
  kind: FileKind;
  data: Buffer;
};

const INSERT_BATCH = 200;

/**
 * Starts processing an uploaded document in the background and returns at once.
 * The upload request doesn't wait: a long PDF can take a minute to embed.
 *
 * Steps: extract text per page → chunk → embed → summarise → save everything in
 * one transaction. Nothing is written until the end, so a failure at any step
 * leaves no partial chunks. The document ends up 'ready' or 'failed', never stuck.
 */
export function startIngest(job: IngestJob): void {
  void runIngest(job);
}

async function runIngest(job: IngestJob): Promise<void> {
  const { documentId, userId, version, name, kind, data } = job;
  try {
    const { pages, emptyPages } = await extractPages(data, kind);
    if (emptyPages.length === pages.length) {
      throw new UserFacingError(
        kind === "pdf"
          ? "No text found in this PDF. It looks like a scanned document, and OCR isn't supported."
          : "This file has no text.",
      );
    }
    const chunks = chunkPages(pages);

    // Cheap early exit before spending OpenAI calls if the user already deleted it
    // or uploaded a newer version. (The check that matters is inside the save transaction.)
    if (!(await isStillProcessing(documentId, userId, version))) return;

    const embeddings = await embedTexts(chunks.map((c) => c.content));
    const summary = await summarize(name, chunks.map((c) => c.content));

    const saved = await saveResults({ documentId, userId, version, chunks, embeddings, summary, pages: pages.length, emptyPages });
    if (!saved) console.log(`ingest ${documentId} v${version}: deleted or replaced during processing; nothing saved`);
  } catch (err) {
    logError(`ingest ${documentId} v${version} failed`, err);
    const message = err instanceof UserFacingError ? err.message : "Processing failed. Please try uploading again.";
    await markFailed(documentId, userId, version, message).catch((e: unknown) => logError("markFailed failed", e));
  }
}

async function isStillProcessing(documentId: string, userId: string, version: number): Promise<boolean> {
  const { rowCount } = await pool.query(
    "SELECT 1 FROM documents WHERE id = $1 AND user_id = $2 AND version = $3 AND status = 'processing'",
    [documentId, userId, version],
  );
  return rowCount === 1;
}

export type Results = {
  documentId: string;
  userId: string;
  version: number;
  chunks: Chunk[];
  embeddings: number[][];
  summary: string;
  pages: number;
  emptyPages: number[];
};

/**
 * Saves all chunks and marks the document ready, in one transaction.
 * Returns false (and writes nothing) if the document no longer exists or is now
 * at a newer version than this job's.
 *
 * SELECT ... FOR UPDATE locks the document row. If a delete or a new version
 * comes in while we're inserting, it waits for our commit and then removes these
 * chunks (ON DELETE CASCADE, or storeUpload's DELETE). If it got there first, the
 * row is gone or its version has moved on, and we stop here. Without the version
 * check, a slow v2 job could save v2's chunks under v3.
 * Exported for tests.
 */
export async function saveResults(r: Results): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rowCount } = await client.query(
      "SELECT 1 FROM documents WHERE id = $1 AND user_id = $2 AND version = $3 AND status = 'processing' FOR UPDATE",
      [r.documentId, r.userId, r.version],
    );
    if (rowCount !== 1) {
      await client.query("ROLLBACK");
      return false;
    }

    for (let start = 0; start < r.chunks.length; start += INSERT_BATCH) {
      const batch = r.chunks.slice(start, start + INSERT_BATCH);
      // One INSERT per batch: unnest turns the parallel arrays into rows.
      await client.query(
        `INSERT INTO chunks (document_id, user_id, page_number, chunk_index, content, embedding)
         SELECT $1, $2, t.page_number, t.chunk_index, t.content, t.embedding::vector
         FROM unnest($3::int[], $4::int[], $5::text[], $6::text[]) AS t(page_number, chunk_index, content, embedding)`,
        [
          r.documentId,
          r.userId,
          batch.map((c) => c.pageNumber),
          batch.map((c) => c.chunkIndex),
          batch.map((c) => c.content),
          batch.map((_, i) => `[${r.embeddings[start + i]!.join(",")}]`), // pgvector text format
        ],
      );
    }

    await client.query(
      `UPDATE documents
       SET status = 'ready', summary = $3, page_count = $4, empty_pages = $5, error = NULL
       WHERE id = $1 AND user_id = $2`,
      [r.documentId, r.userId, r.summary, r.pages, r.emptyPages],
    );
    await client.query("COMMIT");
    return true;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// Only marks this job's version: a failing v2 job must not mark a newer v3 as failed.
// Exported for tests.
export async function markFailed(documentId: string, userId: string, version: number, message: string): Promise<void> {
  await pool.query(
    "UPDATE documents SET status = 'failed', error = $4 WHERE id = $1 AND user_id = $2 AND version = $3 AND status = 'processing'",
    [documentId, userId, version, message],
  );
}

/**
 * Called on start-up. Ingest jobs run inside the API process, so a restart kills
 * any that were running. Without this, those documents would say 'processing'
 * forever. (Assumes one API instance; with several, this would need a job queue.)
 */
export async function failInterruptedIngests(): Promise<void> {
  const { rowCount } = await pool.query(
    "UPDATE documents SET status = 'failed', error = 'Processing was interrupted. Please upload the file again.' WHERE status = 'processing'",
  );
  if (rowCount) console.log(`marked ${rowCount} interrupted document(s) as failed`);
}
