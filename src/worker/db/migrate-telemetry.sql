-- Apply to an existing database: psql "$DATABASE_URL" -f src/worker/db/migrate-telemetry.sql
CREATE TABLE IF NOT EXISTS telemetry_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('window-error', 'unhandled-rejection', 'react-error', 'server-error', 'cli-error')),
  message text NOT NULL,
  stack text,
  route text,
  source text,
  user_agent text,
  digest text,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Widens the kind check on a table created before the CLI reported errors.
ALTER TABLE telemetry_events DROP CONSTRAINT IF EXISTS telemetry_events_kind_check;
ALTER TABLE telemetry_events ADD CONSTRAINT telemetry_events_kind_check CHECK (kind IN ('window-error', 'unhandled-rejection', 'react-error', 'server-error', 'cli-error'));
CREATE INDEX IF NOT EXISTS telemetry_events_created_at ON telemetry_events (created_at DESC);
