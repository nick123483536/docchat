import { randomUUID } from "node:crypto";
import { type NextFunction, type Request, type Response, Router } from "express";
import multer from "multer";
import { pool } from "../db/pool.ts";
import { UserFacingError } from "../lib/errors.ts";
import { deleteFile, saveFile, storedFilePath } from "../lib/storage.ts";
import { authedUserId, requireAuth } from "../middleware/requireAuth.ts";
import type { FileKind } from "../services/extract.ts";
import { startIngest } from "../services/ingest.ts";

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const MAX_NAME_LENGTH = 200;
const KINDS: Record<string, FileKind> = { ".pdf": "pdf", ".txt": "txt", ".md": "md" };

function kindOf(fileName: string): FileKind | undefined {
  const dot = fileName.lastIndexOf(".");
  return dot === -1 ? undefined : KINDS[fileName.slice(dot).toLowerCase()];
}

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

type DocumentRow = {
  id: string;
  name: string;
  version: number;
  status: "processing" | "ready" | "failed";
  summary: string | null;
  page_count: number | null;
  empty_pages: number[];
  error: string | null;
  created_at: Date;
};

const DOCUMENT_COLUMNS = "id, name, version, status, summary, page_count, empty_pages, error, created_at";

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
  };
}

export const documentsRouter = Router();
documentsRouter.use(requireAuth);

documentsRouter.get("/", async (req, res) => {
  const { rows } = await pool.query<DocumentRow>(
    `SELECT ${DOCUMENT_COLUMNS} FROM documents WHERE user_id = $1 ORDER BY created_at DESC`,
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

  const documentId = randomUUID();
  let row: DocumentRow;
  try {
    const result = await pool.query<DocumentRow>(
      `INSERT INTO documents (id, user_id, name) VALUES ($1, $2, $3) RETURNING ${DOCUMENT_COLUMNS}`,
      [documentId, userId, name],
    );
    row = result.rows[0]!;
  } catch (err) {
    // unique (user_id, name). Uploading a new version of an existing document comes with versioning.
    if (typeof err === "object" && err !== null && "code" in err && err.code === "23505") {
      res.status(409).json({ error: `You already have a document named "${name}".` });
      return;
    }
    throw err;
  }

  const filePath = storedFilePath(userId, documentId, kind);
  try {
    await saveFile(filePath, file.buffer);
  } catch (err) {
    // Don't leave a document row without its file.
    await pool.query("DELETE FROM documents WHERE id = $1 AND user_id = $2", [documentId, userId]);
    await deleteFile(filePath);
    throw err;
  }

  startIngest({ documentId, userId, name, kind, data: file.buffer });
  res.status(202).json({ document: toJson(row) });
});
