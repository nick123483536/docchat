import { type NextFunction, type Request, type Response, Router } from "express";
import multer from "multer";
import { z } from "zod";
import { pool } from "../db/pool.ts";
import { UserFacingError } from "../lib/errors.ts";
import { authedUserId, requireAuth } from "../middleware/requireAuth.ts";
import type { FileKind } from "../services/extract.ts";
import { deleteDocument, DOCUMENT_COLUMNS, type DocumentRow, kindOf, storeUpload } from "../services/documents.ts";
import { startIngest } from "../services/ingest.ts";

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const MAX_NAME_LENGTH = 200;
// Memory storage: the file is in RAM (max 20 MB) until we've checked it, so a
// rejected upload never touches the disk.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 0 },
  defParamCharset: "utf8", // browsers send UTF-8 file names; multer's default (latin1) garbles "résumé.pdf"
  fileFilter: (_req, file, cb) => {
    // Filter on the extension only: browsers send unreliable MIME types for .md.
    // The content itself is checked after upload (see checkContent).
    if (kindOf(file.originalname)) cb(null, true);
    else cb(new UserFacingError("Only PDF, .txt and .md files are supported."));
  },
}).single("file");

// Runs multer and turns its errors into clear 4xx JSON responses.
function receiveFile(req: Request, res: Response, next: NextFunction): void {
  upload(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      const message =
        err.code === "LIMIT_FILE_SIZE"
          ? "File is larger than 20 MB."
          : err.code === "LIMIT_UNEXPECTED_FILE" || err.code === "LIMIT_FILE_COUNT" || err.code === "LIMIT_FIELD_COUNT"
            ? 'Send exactly one file, in a form field named "file".'
            : "Upload failed.";
      res.status(err.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({ error: message });
      return;
    }
    if (err instanceof UserFacingError) {
      res.status(400).json({ error: err.message });
      return;
    }
    // The client closed the connection mid-upload.
    if (err instanceof Error && err.message === "Request aborted") {
      res.status(400).json({ error: "The upload was interrupted. Please try again." });
      return;
    }
    next(err);
  });
}

// The extension says what the file claims to be; this checks it really is that.
function checkContent(data: Buffer, kind: FileKind): string | undefined {
  if (data.length === 0) return "The file is empty.";
  if (kind === "pdf") {
    return data.subarray(0, 1024).includes("%PDF-") ? undefined : "This file doesn't look like a PDF.";
  }
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    return "Text files must be UTF-8 encoded.";
  }
  return data.includes(0) ? "This doesn't look like a text file." : undefined;
}

// The display name and the key that later decides "same document, new version".
// Only the last path segment, no control characters, length-capped.
function cleanName(original: string): string {
  const base = original.split(/[\\/]/).pop() ?? "";
  return base.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(-MAX_NAME_LENGTH);
}

function toJson(row: DocumentRow) {
  return {
    id: row.id,
    name: row.name,
    version: row.version,
    status: row.status,
    summary: row.summary,
    pageCount: row.page_count,
    emptyPages: row.empty_pages,
    error: row.error,
    createdAt: row.created_at,
    uploadedAt: row.uploaded_at,
  };
}

export const documentsRouter = Router();
documentsRouter.use(requireAuth);

documentsRouter.get("/", async (req, res) => {
  const { rows } = await pool.query<DocumentRow>(
    `SELECT ${DOCUMENT_COLUMNS} FROM documents WHERE user_id = $1 ORDER BY uploaded_at DESC`,
    [authedUserId(req)],
  );
  res.json({ documents: rows.map(toJson) });
});

documentsRouter.post("/", receiveFile, async (req, res) => {
  const userId = authedUserId(req);
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: 'Choose a file to upload (form field "file").' });
    return;
  }
  const name = cleanName(file.originalname);
  const kind = kindOf(name);
  if (!name || !kind) {
    res.status(400).json({ error: "Only PDF, .txt and .md files are supported." });
    return;
  }
  const problem = checkContent(file.buffer, kind);
  if (problem) {
    res.status(400).json({ error: problem });
    return;
  }

  // Same name as an existing document → stored as its next version (see storeUpload).
  const row = await storeUpload({ userId, name, kind, data: file.buffer });
  startIngest({ documentId: row.id, userId, version: row.version, name, kind, data: file.buffer });
  res.status(202).json({ document: toJson(row) });
});

// Hard delete: the row, its chunks and its files. 404 both for "no such document"
// and "someone else's document", so the response never reveals whether another
// user's document exists.
documentsRouter.delete("/:id", async (req, res) => {
  const id = z.uuid().safeParse(req.params.id);
  if (!id.success || !(await deleteDocument(authedUserId(req), id.data))) {
    res.status(404).json({ error: "Document not found" });
    return;
  }
  res.status(204).end();
});
