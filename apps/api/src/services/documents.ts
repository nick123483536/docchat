import { readdir, rm, rmdir } from "node:fs/promises";
import path from "node:path";
import { config } from "../config.ts";
import { pool } from "../db/pool.ts";
import { logError } from "../lib/log.ts";
import { deleteFile, saveFile, STORED_FILE_NAME, storedFilePath, userStorageDir, UUID } from "../lib/storage.ts";
import type { FileKind } from "./extract.ts";

const KINDS: Record<string, FileKind> = { ".pdf": "pdf", ".txt": "txt", ".md": "md" };

export function kindOf(fileName: string): FileKind | undefined {
  const dot = fileName.lastIndexOf(".");
  return dot === -1 ? undefined : KINDS[fileName.slice(dot).toLowerCase()];
}

export type DocumentRow = {
  id: string;
  name: string;
  version: number;
  status: "processing" | "ready" | "failed";
  summary: string | null;
  page_count: number | null;
  empty_pages: number[];
  error: string | null;
  created_at: Date;
  uploaded_at: Date;
};

export const DOCUMENT_COLUMNS =
  "id, name, version, status, summary, page_count, empty_pages, error, created_at, uploaded_at";

export type Upload = { userId: string; name: string; kind: FileKind; data: Buffer };

/**
 * Stores an upload as a new document (version 1) or, if the user already has a
 * document with this exact name, as its next version.
 *
 * One transaction:
 *   1. Upsert the row. A new name inserts version 1; an existing name bumps the
 *      version and resets it to 'processing'. The upsert also locks the row, so two
 *      uploads of the same name at once become N+1 and N+2, never a clash.
 *   2. Delete the old version's chunks. From this commit on, nothing can answer
 *      from the old version.
 *   3. Write the new file. Its name includes the version, so it doesn't touch the
 *      old file. If the write fails we roll back and the old version is untouched.
 *   COMMIT, then delete the old file.
 *
 * The old file can't be deleted inside the transaction (a disk isn't
 * transactional). If the process died between COMMIT and that delete, the old
 * file would be left on disk, unused. Answers come only from chunks, and those
 * are already gone. The start-up sweep (sweepOrphanFiles) removes such files.
 */
export async function storeUpload(upload: Upload): Promise<DocumentRow> {
  const { userId, name, kind, data } = upload;
  const client = await pool.connect();
  let row: DocumentRow;
  let newPath: string | undefined;
  try {
    await client.query("BEGIN");
    const result = await client.query<DocumentRow>(
      `INSERT INTO documents (user_id, name) VALUES ($1, $2)
       ON CONFLICT (user_id, name) DO UPDATE
         SET version = documents.version + 1, status = 'processing', summary = NULL, page_count = NULL,
             empty_pages = '{}', error = NULL, uploaded_at = now()
       RETURNING ${DOCUMENT_COLUMNS}`,
      [userId, name],
    );
    row = result.rows[0]!;
    if (row.version > 1) {
      await client.query("DELETE FROM chunks WHERE document_id = $1 AND user_id = $2", [row.id, userId]);
    }
    newPath = storedFilePath(userId, row.id, row.version, kind);
    await saveFile(newPath, data);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    if (newPath) await deleteFile(newPath).catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  if (row.version > 1) {
    const oldPath = storedFilePath(userId, row.id, row.version - 1, kind);
    await deleteFile(oldPath).catch((err: unknown) => {
      // Not fatal: the new version is committed, and the sweep removes this on the next start.
      logError(`could not delete old file for document ${row.id}`, err);
    });
  }
  return row;
}

/**
 * Hard-deletes one of the user's documents. Returns false if the user has no
 * document with this id (including when it belongs to someone else).
 *
 * The row delete is one statement, so it is atomic, and its chunks go with it
 * (ON DELETE CASCADE). If an ingest job or a new-version upload holds the row lock,
 * the delete waits for it and then removes what it wrote; an ingest job that
 * finishes later finds no row and saves nothing.
 * Then every stored file of the document is deleted, whatever its version. As with
 * versioning, files are deleted after the commit, and the start-up sweep catches
 * any left behind by a crash.
 */
export async function deleteDocument(userId: string, documentId: string): Promise<boolean> {
  const { rowCount } = await pool.query("DELETE FROM documents WHERE id = $1 AND user_id = $2", [documentId, userId]);
  if (rowCount !== 1) return false;
  await deleteDocumentFiles(userId, documentId).catch((err: unknown) =>
    logError(`could not delete files of document ${documentId}`, err),
  );
  return true;
}

async function deleteDocumentFiles(userId: string, documentId: string): Promise<void> {
  const dir = userStorageDir(userId);
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (err) {
    if (isNotFound(err)) return;
    throw err;
  }
  const prefix = documentId.toLowerCase();
  for (const name of names) {
    if (STORED_FILE_NAME.test(name) && name.toLowerCase().startsWith(prefix)) {
      await deleteFile(path.join(dir, name));
    }
  }
}

/**
 * Deletes the user and everything they own. Documents and chunks go with the user
 * row (ON DELETE CASCADE, one statement), then the whole storage/<userId> folder is
 * removed. Uploads or ingest jobs running at that moment either finish before the
 * delete (which then removes their results) or fail to write afterwards.
 */
export async function deleteAccount(userId: string): Promise<void> {
  await pool.query("DELETE FROM users WHERE id = $1", [userId]);
  await rm(userStorageDir(userId), { recursive: true, force: true }).catch((err: unknown) =>
    logError(`could not delete storage folder of user ${userId}`, err),
  );
}

/**
 * Called on start-up, before the server accepts requests. Deletes every stored
 * file that isn't the current version of an existing document: leftovers from a
 * crash between a commit and a file delete (replaced versions, deleted documents,
 * deleted accounts) and new files whose transaction never committed. Folders left
 * empty are removed too.
 *
 * Only files and folders with names this app creates are touched; anything else
 * in the storage folder is left alone and logged.
 * Assumes one API instance: with several, one could sweep a file another
 * instance has just written but not yet committed.
 */
export async function sweepOrphanFiles(): Promise<number> {
  const { rows } = await pool.query<{ id: string; user_id: string; name: string; version: number }>(
    "SELECT id, user_id, name, version FROM documents",
  );
  const keep = new Set<string>();
  for (const r of rows) {
    const kind = kindOf(r.name);
    if (kind) keep.add(storedFilePath(r.user_id, r.id, r.version, kind));
  }

  let userDirs;
  try {
    userDirs = await readdir(config.storageDir, { withFileTypes: true });
  } catch (err) {
    if (isNotFound(err)) return 0; // nothing uploaded yet
    throw err;
  }

  let removed = 0;
  for (const dir of userDirs) {
    if (!dir.isDirectory() || !UUID.test(dir.name)) {
      console.warn(`storage sweep: leaving unexpected entry "${dir.name}" alone`);
      continue;
    }
    const dirPath = path.join(config.storageDir, dir.name);
    for (const file of await readdir(dirPath, { withFileTypes: true })) {
      const filePath = path.join(dirPath, file.name);
      if (!file.isFile() || !STORED_FILE_NAME.test(file.name)) {
        console.warn(`storage sweep: leaving unexpected entry "${dir.name}/${file.name}" alone`);
        continue;
      }
      if (!keep.has(filePath)) {
        await deleteFile(filePath);
        removed++;
      }
    }
    await rmdir(dirPath).catch(() => {}); // only succeeds if the folder is now empty
  }
  return removed;
}

function isNotFound(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && err.code === "ENOENT";
}
