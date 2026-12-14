-- Live permission mode and a single pending sandbox command per agent run.
CREATE TABLE IF NOT EXISTS agent_run_controls (
  run_id bigint PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('auto', 'plan', 'supervised')),
  pending_call_id text,
  pending_command text,
  decision text CHECK (decision IN ('approve', 'reject')),
  CHECK ((pending_call_id IS NULL) = (pending_command IS NULL)),
  CHECK (decision IS NULL OR pending_call_id IS NOT NULL)
);
