-- Home threads you can talk to: questions about a run, or a plain chat with a model that has no run.
CREATE TABLE IF NOT EXISTS chats (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  requester text NOT NULL,
  repository text NOT NULL,
  repository_id bigint NOT NULL,
  model text NOT NULL,
  title text NOT NULL,
  prompt text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chats_owner ON chats (requester, repository, id);
CREATE TABLE IF NOT EXISTS thread_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id bigint REFERENCES runs(id),
  author text NOT NULL,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE thread_messages ALTER COLUMN run_id DROP NOT NULL;
ALTER TABLE thread_messages ADD COLUMN IF NOT EXISTS chat_id bigint REFERENCES chats(id);
ALTER TABLE thread_messages DROP CONSTRAINT IF EXISTS thread_messages_one_thread;
ALTER TABLE thread_messages ADD CONSTRAINT thread_messages_one_thread CHECK ((run_id IS NULL) <> (chat_id IS NULL));
CREATE INDEX IF NOT EXISTS thread_messages_run ON thread_messages (run_id, id);
CREATE INDEX IF NOT EXISTS thread_messages_chat ON thread_messages (chat_id, id);
