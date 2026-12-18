CREATE TABLE IF NOT EXISTS cli_sessions (
  token_hash text PRIMARY KEY,
  owner text NOT NULL,
  device_id uuid NOT NULL,
  UNIQUE (owner, device_id)
);
