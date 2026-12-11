import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { config } from "../config.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Files are stored as storage/<userId>/<documentId>.<ext>. The user's original file
// name is never part of the path, so a name like "../../etc/passwd" can't escape.
// The ids come from our own database and JWT; the UUID check is a second safety net.
export function storedFilePath(userId: string, documentId: string, ext: string): string {
  if (!UUID.test(userId) || !UUID.test(documentId) || !/^[a-z]+$/.test(ext)) {
    throw new Error("Refusing to build a storage path from unexpected ids");
  }
  return path.join(config.storageDir, userId, `${documentId}.${ext}`);
}

export async function saveFile(filePath: string, data: Buffer): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, data);
}

export async function deleteFile(filePath: string): Promise<void> {
  await rm(filePath, { force: true }); // force: no error if it is already gone
}
