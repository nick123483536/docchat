-- When the CURRENT version was uploaded. created_at stays the document's first upload;
-- re-uploading the same name (new version) resets uploaded_at.
ALTER TABLE documents ADD COLUMN uploaded_at timestamptz NOT NULL DEFAULT now();
UPDATE documents SET uploaded_at = created_at;
