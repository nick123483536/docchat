// Product rule 6, "delete means gone", tested through the real HTTP routes:
// - DELETE /documents/:id removes the row, every chunk and every stored file.
// - Another user can't delete it (404) and can't tell whether it exists.
// - An ingest job that finishes after the delete saves nothing.
// - DELETE /auth/account removes the user, all their documents, chunks and files,
//   and ends every session.
import { existsSync } from "node:fs";
import { readdir, rm, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Own storage folder: test files run in parallel. Set before the app modules load.
process.env.STORAGE_DIR = "./storage-test/delete";
const { createApp } = await import("../src/app.ts");
const { config } = await import("../src/config.ts");
const { pool } = await import("../src/db/pool.ts");
const { storedFilePath, userStorageDir } = await import("../src/lib/storage.ts");
const { storeUpload } = await import("../src/services/documents.ts");
const { saveResults } = await import("../src/services/ingest.ts");

const PASSWORD = "correct horse battery";
let server: Server;
let baseUrl = "";

type Session = { userId: string; cookie: string };

async function request(session: Session | null, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = {};
  if (session) headers.cookie = session.cookie;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(baseUrl + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, setCookie: res.headers.get("set-cookie"), body: text ? JSON.parse(text) : null };
}

async function signup(email: string): Promise<Session> {
  const res = await fetch(`${baseUrl}/auth/signup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  expect(res.status).toBe(201);
  const { user } = (await res.json()) as { user: { id: string } };
  return { userId: user.id, cookie: res.headers.get("set-cookie")!.split(";")[0]! };
}

// A ready document with two chunks and its file on disk, as after a finished ingest.
async function readyDocument(userId: string, name: string): Promise<string> {
  const row = await storeUpload({ userId, name, kind: "pdf", data: Buffer.from("%PDF-1.4 test") });
  const embedding = Array.from({ length: 1536 }, (_, i) => (i === 0 ? 1 : 0));
  const saved = await saveResults({
    documentId: row.id,
    userId,
    version: row.version,
    chunks: [1, 2].map((page, i) => ({ pageNumber: page, chunkIndex: i, content: `${name} page ${page}` })),
    embeddings: [embedding, embedding],
    summary: "summary",
    pages: 2,
    emptyPages: [],
  });
  expect(saved).toBe(true);
  return row.id;
}

async function count(sql: string, params: unknown[]): Promise<number> {
  const { rows } = await pool.query<{ n: string }>(`SELECT count(*) AS n FROM (${sql}) t`, params);
  return Number(rows[0]!.n);
}
const documentRows = (id: string) => count("SELECT 1 FROM documents WHERE id = $1", [id]);
const chunkRows = (id: string) => count("SELECT 1 FROM chunks WHERE document_id = $1", [id]);

beforeAll(async () => {
  await rm(config.storageDir, { recursive: true, force: true });
  server = createApp().listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(config.storageDir, { recursive: true, force: true });
  await pool.end();
});

describe("DELETE /documents/:id", () => {
  it("removes the row, its chunks and its file, and nothing else", async () => {
    const a = await signup("delete-doc@example.com");
    const doomed = await readyDocument(a.userId, "doomed.pdf");
    const kept = await readyDocument(a.userId, "kept.pdf");

    expect((await request(a, "DELETE", `/documents/${doomed}`)).status).toBe(204);

    expect(await documentRows(doomed)).toBe(0);
    expect(await chunkRows(doomed)).toBe(0);
    expect(existsSync(storedFilePath(a.userId, doomed, 1, "pdf"))).toBe(false);

    expect(await documentRows(kept)).toBe(1);
    expect(await chunkRows(kept)).toBe(2);
    expect(existsSync(storedFilePath(a.userId, kept, 1, "pdf"))).toBe(true);

    const list = await request(a, "GET", "/documents");
    expect(list.body.documents.map((d: { id: string }) => d.id)).toEqual([kept]);

    // Deleting again: it's gone.
    expect((await request(a, "DELETE", `/documents/${doomed}`)).status).toBe(404);
  });

  it("removes the files of every version", async () => {
    const a = await signup("delete-versions@example.com");
    const id = await readyDocument(a.userId, "report.pdf");
    await storeUpload({ userId: a.userId, name: "report.pdf", kind: "pdf", data: Buffer.from("%PDF-1.4 v2") });
    // A v1 file left behind (as if the API crashed before deleting it after the v2 commit).
    await writeFile(storedFilePath(a.userId, id, 1, "pdf"), "stale");

    expect((await request(a, "DELETE", `/documents/${id}`)).status).toBe(204);
    expect(await readdir(userStorageDir(a.userId))).toEqual([]);
  });

  it("returns 404 for another user's document and leaves it untouched", async () => {
    const a = await signup("owner@example.com");
    const b = await signup("intruder@example.com");
    const id = await readyDocument(a.userId, "private.pdf");

    const res = await request(b, "DELETE", `/documents/${id}`);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Document not found" }); // same as a document that never existed

    expect(await documentRows(id)).toBe(1);
    expect(await chunkRows(id)).toBe(2);
    expect(existsSync(storedFilePath(a.userId, id, 1, "pdf"))).toBe(true);
    expect((await request(b, "GET", "/documents")).body.documents).toEqual([]);
  });

  it("rejects bad ids and missing sessions", async () => {
    const a = await signup("bad-ids@example.com");
    expect((await request(a, "DELETE", "/documents/not-a-uuid")).status).toBe(404);
    expect((await request(a, "DELETE", "/documents/00000000-0000-4000-8000-000000000000")).status).toBe(404);
    expect((await request(null, "DELETE", "/documents/00000000-0000-4000-8000-000000000000")).status).toBe(401);
  });

  it("stops an ingest job that finishes after the delete from saving anything", async () => {
    const a = await signup("delete-processing@example.com");
    const row = await storeUpload({ userId: a.userId, name: "slow.pdf", kind: "pdf", data: Buffer.from("%PDF-1.4") });
    expect(row.status).toBe("processing");

    expect((await request(a, "DELETE", `/documents/${row.id}`)).status).toBe(204);

    const embedding = Array.from({ length: 1536 }, (_, i) => (i === 0 ? 1 : 0));
    const saved = await saveResults({
      documentId: row.id,
      userId: a.userId,
      version: 1,
      chunks: [{ pageNumber: 1, chunkIndex: 0, content: "late" }],
      embeddings: [embedding],
      summary: "late",
      pages: 1,
      emptyPages: [],
    });
    expect(saved).toBe(false);
    expect(await chunkRows(row.id)).toBe(0);
  });
});

describe("DELETE /auth/account", () => {
  it("needs the right password and deletes nothing without it", async () => {
    const a = await signup("wrong-password@example.com");
    const id = await readyDocument(a.userId, "notes.pdf");

    expect((await request(a, "DELETE", "/auth/account", { password: "not it" })).status).toBe(403);
    expect((await request(a, "DELETE", "/auth/account", {})).status).toBe(400);

    expect(await count("SELECT 1 FROM users WHERE id = $1", [a.userId])).toBe(1);
    expect(await chunkRows(id)).toBe(2);
    expect((await request(a, "GET", "/auth/me")).status).toBe(200);
  });

  it("removes the user, every document, chunk and file, and ends the session", async () => {
    const a = await signup("leaving@example.com");
    const b = await signup("staying@example.com");
    await readyDocument(a.userId, "one.pdf");
    await readyDocument(a.userId, "two.pdf");
    const bDoc = await readyDocument(b.userId, "one.pdf");

    const res = await request(a, "DELETE", "/auth/account", { password: PASSWORD });
    expect(res.status).toBe(204);
    expect(res.setCookie).toMatch(/docchat_session=;/); // cookie cleared

    expect(await count("SELECT 1 FROM users WHERE id = $1", [a.userId])).toBe(0);
    expect(await count("SELECT 1 FROM documents WHERE user_id = $1", [a.userId])).toBe(0);
    expect(await count("SELECT 1 FROM chunks WHERE user_id = $1", [a.userId])).toBe(0);
    expect(existsSync(userStorageDir(a.userId))).toBe(false);

    // The old cookie no longer works anywhere, even though the token hasn't expired.
    expect((await request(a, "GET", "/auth/me")).status).toBe(401);
    expect((await request(a, "GET", "/documents")).status).toBe(401);
    expect((await request(a, "POST", "/chat", { question: "anything?" })).status).toBe(401);

    // The other user is untouched.
    expect(await chunkRows(bDoc)).toBe(2);
    expect(existsSync(storedFilePath(b.userId, bDoc, 1, "pdf"))).toBe(true);

    // The email can be used for a new account.
    await signup("leaving@example.com");
  });

  it("still answers 409 for a duplicate signup", async () => {
    await signup("dupe@example.com");
    const res = await fetch(`${baseUrl}/auth/signup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "dupe@example.com", password: PASSWORD }),
    });
    expect(res.status).toBe(409);
  });
});
