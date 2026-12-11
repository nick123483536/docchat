-- Ingest feedback shown to the user.
-- empty_pages: 1-based page numbers with no extractable text (likely scanned images; OCR is out of scope).
-- error: a user-readable reason when status = 'failed'. Never a stack trace.
ALTER TABLE documents
  ADD COLUMN empty_pages int[] NOT NULL DEFAULT '{}',
  ADD COLUMN error text;
