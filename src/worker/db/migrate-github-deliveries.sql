CREATE TABLE IF NOT EXISTS github_deliveries (
  delivery_id uuid PRIMARY KEY,
  payload jsonb NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_until timestamptz,
  completed_at timestamptz,
  last_error text
);
CREATE INDEX IF NOT EXISTS github_deliveries_pending ON github_deliveries (available_at) WHERE completed_at IS NULL;
