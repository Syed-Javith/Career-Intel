CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE workspaces (
  id          uuid PRIMARY KEY,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE documents (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  type          text NOT NULL CHECK (type IN ('resume', 'job')),
  label         text NOT NULL,
  status        text NOT NULL DEFAULT 'queued'
                CHECK (status IN ('queued', 'processing', 'ready', 'failed')),
  error         text,
  source_kind   text CHECK (source_kind IN ('pdf', 'text')),
  source        bytea,          -- raw upload, deleted once ingestion finishes
  extracted     jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX documents_workspace_idx ON documents (workspace_id);
CREATE UNIQUE INDEX documents_one_resume ON documents (workspace_id) WHERE type = 'resume';

CREATE TABLE chunks (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id   uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  workspace_id  uuid NOT NULL,
  section       text NOT NULL,
  position      integer NOT NULL,
  content       text NOT NULL,  -- redacted text only
  embedding     vector(384) NOT NULL
);
CREATE INDEX chunks_workspace_idx ON chunks (workspace_id);
CREATE INDEX chunks_embedding_hnsw ON chunks USING hnsw (embedding vector_cosine_ops);

CREATE TABLE messages (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  role          text NOT NULL CHECK (role IN ('user', 'assistant')),
  content       text NOT NULL,
  meta          jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_workspace_idx ON messages (workspace_id, created_at);
