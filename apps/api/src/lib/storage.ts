import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { config } from "../config.ts";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Files are stored as storage/<userId>/<documentId>-v<version>.<ext>. The user's
// original file name is never part of the path, so a name like "../../etc/passwd"
// can't escape. The version is in the name so a new version's file never overwrites
// the old one before the database has switched over (see storeUpload).
// The ids come from our own database and JWT; the checks are a second safety net.
export function storedFilePath(userId: string, documentId: string, version: number, ext: string): string {
  if (!UUID.test(documentId) || !Number.isInteger(version) || version < 1 || !/^[a-z]+$/.test(ext)) {
    throw new Error("Refusing to build a storage path from unexpected values");
  }
  return path.join(userStorageDir(userId), `${documentId}-v${version}.${ext}`);
}

// storage/<userId>. Deleting an account removes this whole folder.
export function userStorageDir(userId: string): string {
  if (!UUID.test(userId)) throw new Error("Refusing to build a storage path from an unexpected user id");
  return path.join(config.storageDir, userId);
}

// Names this app writes (plus the pre-versioning "<documentId>.<ext>"). The start-up
// sweep only ever deletes files matching this, never anything else it finds.
export const STORED_FILE_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(-v\d+)?\.[a-z]+$/i;

export async function saveFile(filePath: string, data: Buffer): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, data);
}

export async function deleteFile(filePath: string): Promise<void> {
  await rm(filePath, { force: true }); // force: no error if it is already gone
}
