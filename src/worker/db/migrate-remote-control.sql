-- Relay data is scoped to a GitHub account. Machine secrets are stored only as hashes.
CREATE TABLE IF NOT EXISTS remote_machines (
  id uuid PRIMARY KEY,
  owner text NOT NULL,
  secret_hash text NOT NULL,
  name text NOT NULL,
  snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS remote_machines_owner ON remote_machines (owner, seen_at);
CREATE TABLE IF NOT EXISTS remote_commands (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  machine_id uuid NOT NULL REFERENCES remote_machines(id) ON DELETE CASCADE,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS remote_commands_machine ON remote_commands (machine_id, id);
