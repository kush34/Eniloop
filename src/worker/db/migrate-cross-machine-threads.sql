-- Durable relationships for web-agent children on connected CLI machines.
CREATE TABLE IF NOT EXISTS web_cli_delegations (
  parent_run_id bigint NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  call_id text NOT NULL,
  machine_id uuid NOT NULL,
  session_id text NOT NULL,
  task_hash text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','failed','stopped')),
  result text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (parent_run_id, call_id),
  UNIQUE (machine_id, session_id)
);
ALTER TABLE web_cli_delegations ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
