CREATE EXTENSION IF NOT EXISTS vector;
CREATE TABLE IF NOT EXISTS users(id serial PRIMARY KEY, email text UNIQUE NOT NULL, password_hash text NOT NULL);
CREATE TABLE IF NOT EXISTS documents(id serial PRIMARY KEY, user_id int REFERENCES users ON DELETE CASCADE,
  title text, content text, content_hash text, doc_date date DEFAULT current_date,
  status text DEFAULT 'queued', error text, created_at timestamptz DEFAULT now(), UNIQUE(user_id, content_hash));
CREATE TABLE IF NOT EXISTS chunks(id serial PRIMARY KEY, document_id int REFERENCES documents ON DELETE CASCADE,
  idx int, content text, embedding vector(768));
CREATE TABLE IF NOT EXISTS decisions(id serial PRIMARY KEY, user_id int REFERENCES users ON DELETE CASCADE,
  subject text, value text, reason text, status text DEFAULT 'current', valid_from date DEFAULT current_date, valid_to date,
  recorded_at timestamptz DEFAULT now(), supersedes_id int, document_id int REFERENCES documents ON DELETE CASCADE,
  evidence_quote text, confirmed boolean DEFAULT false);
CREATE TABLE IF NOT EXISTS tasks(id serial PRIMARY KEY, user_id int REFERENCES users ON DELETE CASCADE,
  description text, deadline_phrase text, deadline date, status text DEFAULT 'pending',
  document_id int REFERENCES documents ON DELETE CASCADE, evidence_quote text, confirmed boolean DEFAULT false);
CREATE TABLE IF NOT EXISTS workflow_runs(id serial PRIMARY KEY, user_id int REFERENCES users ON DELETE CASCADE, workflow text,
  execution_id text, document_id int, status text, error text, created_at timestamptz DEFAULT now(), UNIQUE(workflow, execution_id));
CREATE TABLE IF NOT EXISTS notifications(id serial PRIMARY KEY, user_id int REFERENCES users ON DELETE CASCADE, message text,
  key text, is_read boolean DEFAULT false, created_at timestamptz DEFAULT now(), UNIQUE(user_id, key));
ALTER TABLE documents ADD COLUMN IF NOT EXISTS source_ref text;
CREATE UNIQUE INDEX IF NOT EXISTS documents_source_ref ON documents(user_id, source_ref) WHERE source_ref IS NOT NULL;
CREATE TABLE IF NOT EXISTS connected_sources(id serial PRIMARY KEY, user_id int REFERENCES users ON DELETE CASCADE, provider text,
  account text, refresh_token_enc text, query text, status text DEFAULT 'connected', last_sync timestamptz, last_error text,
  created_at timestamptz DEFAULT now(), UNIQUE(user_id, provider));
CREATE INDEX IF NOT EXISTS chunks_doc ON chunks(document_id);
CREATE INDEX IF NOT EXISTS documents_user ON documents(user_id, status);
CREATE INDEX IF NOT EXISTS decisions_user ON decisions(user_id, lower(subject));
CREATE INDEX IF NOT EXISTS tasks_user ON tasks(user_id, status);
-- chunks.embedding is vector(768) to match nomic-embed-text; another embedding model needs another size.
DO $$ BEGIN CREATE INDEX IF NOT EXISTS chunks_embedding_hnsw ON chunks USING hnsw (embedding vector_cosine_ops); EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'hnsw index skipped (older pgvector)'; END $$;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS source_version text;
