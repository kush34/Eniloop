-- Apply to a dedicated PostgreSQL database. No public API is provided yet.
CREATE TABLE runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_key text NOT NULL UNIQUE,
  requester text NOT NULL,
  repository text NOT NULL CHECK (repository ~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'),
  issue_number integer CHECK (issue_number > 0),
  issue_snapshot jsonb NOT NULL,
  base_sha text NOT NULL CHECK (base_sha ~ '^[0-9a-f]{40}$'),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'inspecting', 'awaiting_approval', 'completed', 'failed', 'stopped')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE jobs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id bigint NOT NULL UNIQUE REFERENCES runs(id),
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 3,
  workflow_checkpoint jsonb,
  lease_token uuid,
  lease_until timestamptz,
  finished_at timestamptz
);
CREATE TABLE job_attempts (
  job_id bigint NOT NULL REFERENCES jobs(id),
  attempt integer NOT NULL CHECK (attempt > 0),
  status text NOT NULL CHECK (status IN ('running', 'completed', 'paused', 'failed', 'expired', 'stopped')),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  PRIMARY KEY (job_id, attempt)
);
CREATE TABLE run_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id bigint NOT NULL REFERENCES runs(id),
  attempt integer NOT NULL,
  kind text NOT NULL,
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Versioned regression tests proposed by the agent for feedback runs. Rows are insert-only.
CREATE TABLE regression_proposals (
  run_id bigint NOT NULL REFERENCES runs(id),
  version integer NOT NULL CHECK (version > 0),
  test_path text NOT NULL,
  test_code text NOT NULL,
  test_command text NOT NULL,
  rationale text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, version)
);
CREATE INDEX jobs_pending ON jobs (id) WHERE finished_at IS NULL;
CREATE INDEX run_events_run ON run_events (run_id, id);

-- Durable GitHub webhook inbox; processing can continue after the HTTP response.
CREATE TABLE github_deliveries (
  delivery_id uuid PRIMARY KEY,
  payload jsonb NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_until timestamptz,
  completed_at timestamptz,
  last_error text
);
CREATE INDEX github_deliveries_pending ON github_deliveries (available_at) WHERE completed_at IS NULL;

-- One selected repository per GitHub user. Credentials are AES-256-GCM encrypted by the application.
CREATE TABLE repository_connections (
  github_user_id text PRIMARY KEY,
  github_login text NOT NULL,
  repository_id bigint NOT NULL,
  repository_name text NOT NULL,
  installation_id bigint NOT NULL,
  credential text NOT NULL,
  credential_expires_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Encrypted server-side OAuth and login sessions.
CREATE TABLE auth_sessions (
  id text PRIMARY KEY,
  data text NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE TABLE approved_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  repository_id bigint NOT NULL CHECK (repository_id > 0),
  rule_key text NOT NULL CHECK (btrim(rule_key) <> ''),
  version integer NOT NULL CHECK (version > 0),
  title text NOT NULL CHECK (btrim(title) <> ''),
  instructions text NOT NULL CHECK (btrim(instructions) <> ''),
  trigger text NOT NULL CHECK (btrim(trigger) <> ''),
  source_run_id bigint REFERENCES runs(id),
  replay_summary text CHECK (btrim(replay_summary) <> ''),
  approved_by text NOT NULL CHECK (btrim(approved_by) <> ''),
  approved_at timestamptz NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  activation_revision integer NOT NULL DEFAULT 0 CHECK (activation_revision >= 0),
  CONSTRAINT rule_replay_pair CHECK ((source_run_id IS NULL) = (replay_summary IS NULL)),
  UNIQUE (repository_id, rule_key, version)
);

CREATE TABLE rule_activation_events (
  rule_id uuid NOT NULL REFERENCES approved_rules(id),
  revision integer NOT NULL CHECK (revision > 0),
  actor text NOT NULL,
  enabled boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (rule_id, revision)
);

-- Immutable versions of each user's reusable workflow definitions.
CREATE TABLE workflow_versions (
  owner text NOT NULL,
  id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  definition jsonb NOT NULL,
  PRIMARY KEY (owner, id, version)
);
