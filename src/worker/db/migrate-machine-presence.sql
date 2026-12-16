-- A machine can be online without an interactive remote-control session.
CREATE TABLE IF NOT EXISTS machine_presence (
  id uuid NOT NULL,
  owner text NOT NULL,
  name text NOT NULL,
  seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner, id)
);
CREATE INDEX IF NOT EXISTS machine_presence_owner_seen ON machine_presence (owner, seen_at);
ALTER TABLE remote_machines ADD COLUMN IF NOT EXISTS device_id uuid;
