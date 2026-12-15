-- Bounded and idempotent delegation between web agent runs.
CREATE TABLE IF NOT EXISTS web_thread_delegations (
  parent_run_id bigint NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  call_id text NOT NULL,
  child_run_id bigint NOT NULL UNIQUE REFERENCES runs(id) ON DELETE CASCADE,
  task_hash text NOT NULL,
  permission_ceiling text NOT NULL CHECK (permission_ceiling IN ('auto', 'supervised', 'plan')),
  PRIMARY KEY (parent_run_id, call_id)
);

-- Messages are delivered to agent model turns, never to approval prompts.
CREATE TABLE IF NOT EXISTS web_thread_inbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  recipient_run_id bigint NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  sender_run_id bigint REFERENCES runs(id) ON DELETE SET NULL,
  request_key text NOT NULL UNIQUE,
  content text NOT NULL,
  delivered_attempt integer,
  delivery_call_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS web_thread_inbox_recipient ON web_thread_inbox (recipient_run_id, id);

-- Stable keys prevent duplicated agent messages when a worker retries a tool call.
ALTER TABLE remote_commands ADD COLUMN IF NOT EXISTS request_key text;
CREATE UNIQUE INDEX IF NOT EXISTS remote_commands_request_key ON remote_commands (machine_id, request_key) WHERE request_key IS NOT NULL;
