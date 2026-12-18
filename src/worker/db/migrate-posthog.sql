CREATE TABLE IF NOT EXISTS posthog_connections (
  github_user_id text PRIMARY KEY,
  host text NOT NULL,
  project_id text NOT NULL,
  credential text NOT NULL,
  repository_id bigint,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE posthog_connections ADD COLUMN IF NOT EXISTS repository_id bigint;
