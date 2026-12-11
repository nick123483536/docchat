-- Initial schema. gen_random_uuid() is built into Postgres 13+.
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- One row per document name per user. The row holds the CURRENT version only:
-- uploading the same name again bumps `version` and replaces its chunks.
CREATE TABLE documents (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       text NOT NULL,
  version    int  NOT NULL DEFAULT 1,
  status     text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'ready', 'failed')),
  summary    text,
  page_count int,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, name)
);

CREATE TABLE chunks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  -- Copied from the document so retrieval can filter by owner without a join.
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  page_number int  NOT NULL,
  chunk_index int  NOT NULL,
  content     text NOT NULL,
  embedding   vector(1536) NOT NULL
);

CREATE INDEX chunks_user_id_idx ON chunks (user_id);
-- Makes deleting/replacing a document's chunks fast.
CREATE INDEX chunks_document_id_idx ON chunks (document_id);
-- Approximate nearest-neighbour index for cosine similarity search.
CREATE INDEX chunks_embedding_idx ON chunks USING hnsw (embedding vector_cosine_ops);
