CREATE TABLE IF NOT EXISTS posthog_connections (
  github_user_id text PRIMARY KEY,
  host text NOT NULL,
  project_id text NOT NULL,
  credential text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
