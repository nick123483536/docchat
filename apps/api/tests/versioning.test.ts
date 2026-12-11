// Versioning (product rule 3) and the start-up storage sweep.
// - Uploading a name that exists makes version N+1 and removes the old version's
//   chunks and file, in one transaction.
// - A slow ingest job for an old version can't write over the new one.
// - If storing the new version fails, the old version is left untouched.
// - The sweep deletes files that aren't a current version, and nothing else.
// The tests in this file depend on each other and run in order.
import { existsSync } from "node:fs";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Own storage folder: test files run in parallel, and this one wipes and sweeps it.
// Set before the app modules load, because config reads it at import time.
process.env.STORAGE_DIR = "./storage-test/versioning";
const { config } = await import("../src/config.ts");
const { pool } = await import("../src/db/pool.ts");
const { storedFilePath } = await import("../src/lib/storage.ts");
const { storeUpload, sweepOrphanFiles } = await import("../src/services/documents.ts");
const { markFailed, saveResults } = await import("../src/services/ingest.ts");

const DIMS = 1536;
const NAME = "handbook.pdf";
const pdf = (text: string) => Buffer.from(`%PDF-1.4 ${text}`);

let userA = "";
let userB = "";
let docId = "";

async function createUser(email: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    "INSERT INTO users (email, password_hash) VALUES ($1, 'x') RETURNING id",
    [email],
  );
  return rows[0]!.id;
}

// What a finished ingest job would save.
function results(userId: string, documentId: string, version: number, label: string) {
  const embedding = Array.from({ length: DIMS }, (_, i) => (i === 0 ? 1 : 0));
  return {
    documentId,
    userId,
    version,
    chunks: [1, 2].map((page, i) => ({ pageNumber: page, chunkIndex: i, content: `${label} page ${page}` })),
    embeddings: [embedding, embedding],
    summary: `${label} summary`,
    pages: 2,
    emptyPages: [],
  };
}

async function chunkContents(documentId: string): Promise<string[]> {
  const { rows } = await pool.query<{ content: string }>(
    "SELECT content FROM chunks WHERE document_id = $1 ORDER BY chunk_index",
    [documentId],
  );
  return rows.map((r) => r.content);
}

async function documentRow(documentId: string) {
  const { rows } = await pool.query<{ version: number; status: string; summary: string | null }>(
    "SELECT version, status, summary FROM documents WHERE id = $1",
    [documentId],
  );
  return rows[0];
}

beforeAll(async () => {
  await rm(config.storageDir, { recursive: true, force: true });
  userA = await createUser("versioning-a@example.com");
  userB = await createUser("versioning-b@example.com");
});

afterAll(async () => {
  await rm(config.storageDir, { recursive: true, force: true });
  await pool.end();
});

describe("uploading a new version", () => {
  it("stores a new name as version 1", async () => {
    const row = await storeUpload({ userId: userA, name: NAME, kind: "pdf", data: pdf("v1") });
    docId = row.id;
    expect(row.version).toBe(1);
    expect(row.status).toBe("processing");
    expect(existsSync(storedFilePath(userA, docId, 1, "pdf"))).toBe(true);

    expect(await saveResults(results(userA, docId, 1, "v1"))).toBe(true);
    expect(await chunkContents(docId)).toEqual(["v1 page 1", "v1 page 2"]);
  });

  it("replaces the old version: same document, version 2, old chunks and file gone", async () => {
    const row = await storeUpload({ userId: userA, name: NAME, kind: "pdf", data: pdf("v2") });
    expect(row.id).toBe(docId);
    expect(row.version).toBe(2);
    expect(row.status).toBe("processing");
    expect(row.summary).toBeNull();

    expect(await chunkContents(docId)).toEqual([]);
    expect(existsSync(storedFilePath(userA, docId, 1, "pdf"))).toBe(false);
    expect(existsSync(storedFilePath(userA, docId, 2, "pdf"))).toBe(true);
  });

  it("ignores a slow ingest job for the old version", async () => {
    // v1's job finishing late must neither save its chunks nor mark v2 as failed.
    expect(await saveResults(results(userA, docId, 1, "stale v1"))).toBe(false);
    await markFailed(docId, userA, 1, "stale failure");
    expect(await chunkContents(docId)).toEqual([]);
    expect(await documentRow(docId)).toMatchObject({ version: 2, status: "processing" });

    expect(await saveResults(results(userA, docId, 2, "v2"))).toBe(true);
    expect(await chunkContents(docId)).toEqual(["v2 page 1", "v2 page 2"]);
    expect(await documentRow(docId)).toMatchObject({ version: 2, status: "ready", summary: "v2 summary" });
  });

  it("leaves the current version untouched if storing the new one fails", async () => {
    // A folder where version 3's file should go makes the file write fail mid-transaction.
    const blocker = storedFilePath(userA, docId, 3, "pdf");
    await mkdir(blocker, { recursive: true });
    try {
      await expect(storeUpload({ userId: userA, name: NAME, kind: "pdf", data: pdf("v3") })).rejects.toThrow();
    } finally {
      await rm(blocker, { recursive: true, force: true });
    }
    expect(await documentRow(docId)).toMatchObject({ version: 2, status: "ready", summary: "v2 summary" });
    expect(await chunkContents(docId)).toEqual(["v2 page 1", "v2 page 2"]);
    expect(existsSync(storedFilePath(userA, docId, 2, "pdf"))).toBe(true);
  });

  it("gives two simultaneous uploads of one name different versions", async () => {
    const [x, y] = await Promise.all([
      storeUpload({ userId: userA, name: NAME, kind: "pdf", data: pdf("x") }),
      storeUpload({ userId: userA, name: NAME, kind: "pdf", data: pdf("y") }),
    ]);
    expect([x.version, y.version].sort()).toEqual([3, 4]);
    expect(await documentRow(docId)).toMatchObject({ version: 4 });
    const files = await readdir(path.join(config.storageDir, userA));
    expect(files).toEqual([`${docId}-v4.pdf`]);
  });

  it("treats the same name from another user as a separate document", async () => {
    const row = await storeUpload({ userId: userB, name: NAME, kind: "pdf", data: pdf("b") });
    expect(row.id).not.toBe(docId);
    expect(row.version).toBe(1);
    expect(await documentRow(docId)).toMatchObject({ version: 4 });
  });
});

describe("start-up storage sweep", () => {
  it("deletes files that aren't a current version, and leaves everything else", async () => {
    const dirA = path.join(config.storageDir, userA);
    const current = storedFilePath(userA, docId, 4, "pdf");
    const replaced = storedFilePath(userA, docId, 2, "pdf"); // crash after commit, before old-file delete
    const legacy = path.join(dirA, `${docId}.pdf`); // pre-versioning file name
    const deletedDoc = storedFilePath(userA, "00000000-0000-4000-8000-000000000001", 1, "pdf");
    const goneUserDir = path.join(config.storageDir, "00000000-0000-4000-8000-000000000002"); // deleted account
    const goneUserFile = path.join(goneUserDir, "00000000-0000-4000-8000-000000000003-v1.txt");
    const notOurs = path.join(dirA, "notes.txt");
    const notOursTop = path.join(config.storageDir, "README");

    await mkdir(goneUserDir, { recursive: true });
    for (const file of [replaced, legacy, deletedDoc, goneUserFile, notOurs, notOursTop]) {
      await writeFile(file, "x");
    }

    expect(await sweepOrphanFiles()).toBe(4);

    expect(existsSync(current)).toBe(true);
    for (const file of [replaced, legacy, deletedDoc, goneUserFile]) expect(existsSync(file)).toBe(false);
    expect(existsSync(goneUserDir)).toBe(false); // emptied folder removed
    expect(existsSync(notOurs)).toBe(true); // names we never create are left alone
    expect(existsSync(notOursTop)).toBe(true);
    // User B's current file is kept too.
    expect((await readdir(path.join(config.storageDir, userB))).length).toBe(1);
  });

  it("does nothing when the storage folder doesn't exist yet", async () => {
    await rm(config.storageDir, { recursive: true, force: true });
    expect(await sweepOrphanFiles()).toBe(0);
  });
});
