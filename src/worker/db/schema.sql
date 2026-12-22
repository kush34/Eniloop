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
CREATE TABLE agent_run_controls (
  run_id bigint PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('auto', 'plan', 'supervised')),
  pending_call_id text,
  pending_command text,
  decision text CHECK (decision IN ('approve', 'reject')),
  CHECK ((pending_call_id IS NULL) = (pending_command IS NULL)),
  CHECK (decision IS NULL OR pending_call_id IS NOT NULL)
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
-- Home threads you can talk to: questions about a run, or a plain chat with a model that has no run.
CREATE TABLE chats (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  requester text NOT NULL,
  repository text,
  repository_id bigint,
  model text NOT NULL,
  title text NOT NULL,
  prompt text NOT NULL,
  CONSTRAINT chats_repository_scope CHECK ((repository IS NULL) = (repository_id IS NULL)),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chats_owner ON chats (requester, repository, id);
CREATE TABLE thread_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id bigint REFERENCES runs(id),
  chat_id bigint REFERENCES chats(id),
  author text NOT NULL,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT thread_messages_one_thread CHECK ((run_id IS NULL) <> (chat_id IS NULL))
);
CREATE INDEX thread_messages_run ON thread_messages (run_id, id);
CREATE INDEX thread_messages_chat ON thread_messages (chat_id, id);
-- Versioned rule (and, for bugs, regression test) proposals made by the agent for feedback runs. Rows are insert-only.
CREATE TABLE regression_proposals (
  run_id bigint NOT NULL REFERENCES runs(id),
  version integer NOT NULL CHECK (version > 0),
  rule_title text NOT NULL CHECK (btrim(rule_title) <> ''),
  rule_instructions text NOT NULL CHECK (btrim(rule_instructions) <> ''),
  -- The test is optional: a proposal without one is rule-only. The three fields are set together.
  test_path text,
  test_code text,
  test_command text,
  expected_failure text,
  rationale text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, version),
  CONSTRAINT proposal_test_fields CHECK ((test_path IS NULL) = (test_code IS NULL) AND (test_path IS NULL) = (test_command IS NULL))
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

CREATE TABLE whatsapp_links (
  github_user_id text PRIMARY KEY,
  phone text NOT NULL UNIQUE CHECK (phone ~ '^[1-9][0-9]{4,14}$'),
  model text,
  linked_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE whatsapp_verification_challenges (
  phone text PRIMARY KEY CHECK (phone ~ '^[1-9][0-9]{4,14}$'),
  github_user_id text NOT NULL,
  code_digest text NOT NULL CHECK (code_digest ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz NOT NULL,
  last_sent_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0)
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
  CONSTRAINT rule_replay_pair CHECK (source_run_id IS NOT NULL OR replay_summary IS NULL),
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

-- Replay requests are a lease queue for the worker; results are insert-only.
CREATE TABLE proposal_replay_requests (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id bigint NOT NULL,
  version integer NOT NULL,
  requested_by text NOT NULL CHECK (btrim(requested_by) <> ''),
  requested_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_until timestamptz,
  completed_at timestamptz,
  last_error text,
  FOREIGN KEY (run_id, version) REFERENCES regression_proposals(run_id, version)
);
CREATE UNIQUE INDEX proposal_replay_requests_open ON proposal_replay_requests (run_id, version) WHERE completed_at IS NULL;
CREATE INDEX proposal_replay_requests_pending ON proposal_replay_requests (available_at) WHERE completed_at IS NULL;

-- One row per finished replay of one proposal version. buggy_ref/fixed_ref identify the commits
-- (and recorded patches) used, so the app can tell at read time whether they would still be chosen.
CREATE TABLE proposal_replays (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id bigint NOT NULL,
  version integer NOT NULL,
  result text NOT NULL CHECK (result IN ('reproduced', 'not_reproduced', 'still_failing', 'setup_failed', 'inconclusive')),
  buggy_ref text,
  fixed_ref text,
  requested_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (run_id, version) REFERENCES regression_proposals(run_id, version)
);
CREATE INDEX proposal_replays_latest ON proposal_replays (run_id, version, id DESC);
CREATE TABLE proposal_replay_cases (
  replay_id bigint NOT NULL REFERENCES proposal_replays(id),
  case_name text NOT NULL CHECK (case_name IN ('buggy', 'fixed')),
  result text NOT NULL CHECK (result IN ('passed', 'failed', 'setup_failed', 'inconclusive')),
  command text NOT NULL,
  commit_sha text,
  exit_code integer,
  output text NOT NULL DEFAULT '',
  started_at timestamptz NOT NULL,
  finished_at timestamptz NOT NULL,
  PRIMARY KEY (replay_id, case_name)
);

-- One decision per proposal version. Rows are insert-only. Approval of a version that has a test
-- is refused here unless its newest replay was reproduced (the app also checks the replay is current).
CREATE TABLE proposal_decisions (
  run_id bigint NOT NULL,
  version integer NOT NULL,
  decision text NOT NULL CHECK (decision IN ('approved', 'rejected')),
  decided_by text NOT NULL CHECK (btrim(decided_by) <> ''),
  decided_at timestamptz NOT NULL DEFAULT now(),
  reason text CHECK (btrim(reason) <> ''),
  rule_id uuid REFERENCES approved_rules(id),
  PRIMARY KEY (run_id, version),
  FOREIGN KEY (run_id, version) REFERENCES regression_proposals(run_id, version),
  CONSTRAINT proposal_decision_shape CHECK ((decision = 'approved') = (rule_id IS NOT NULL) AND (decision = 'approved' OR reason IS NOT NULL))
);
CREATE OR REPLACE FUNCTION proposal_decision_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.decision = 'approved'
    AND EXISTS (SELECT 1 FROM regression_proposals p WHERE p.run_id = NEW.run_id AND p.version = NEW.version AND p.test_path IS NOT NULL)
    AND COALESCE((SELECT r.result FROM proposal_replays r WHERE r.run_id = NEW.run_id AND r.version = NEW.version ORDER BY r.id DESC LIMIT 1), '') <> 'reproduced' THEN
    RAISE EXCEPTION 'A proposal with a test needs a reproduced replay before approval.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER proposal_decision_guard BEFORE INSERT ON proposal_decisions FOR EACH ROW EXECUTE FUNCTION proposal_decision_guard();

-- Immutable versions of each user's reusable workflow definitions.
CREATE TABLE workflow_versions (
  owner text NOT NULL,
  id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  definition jsonb NOT NULL,
  PRIMARY KEY (owner, id, version)
);

CREATE TABLE IF NOT EXISTS whatsapp_verified_emails (
  email_hash text PRIMARY KEY,
  github_user_id text NOT NULL
);
CREATE INDEX IF NOT EXISTS whatsapp_verified_emails_owner ON whatsapp_verified_emails (github_user_id);
ALTER TABLE whatsapp_links ADD COLUMN IF NOT EXISTS pending_request jsonb;
CREATE TABLE IF NOT EXISTS whatsapp_inbox (
  message_id text PRIMARY KEY,
  sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  phone text NOT NULL,
  body text NOT NULL,
  response jsonb,
  sent_count integer NOT NULL DEFAULT 0,
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  lease_token uuid,
  completed_at timestamptz,
  last_error text
);
CREATE INDEX IF NOT EXISTS whatsapp_inbox_pending ON whatsapp_inbox (available_at) WHERE completed_at IS NULL;
CREATE TABLE IF NOT EXISTS whatsapp_notifications (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id bigint NOT NULL REFERENCES runs(id),
  phone text NOT NULL,
  status text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  lease_token uuid,
  completed_at timestamptz,
  last_error text
);
CREATE INDEX IF NOT EXISTS whatsapp_notifications_pending ON whatsapp_notifications (available_at) WHERE completed_at IS NULL;
CREATE OR REPLACE FUNCTION whatsapp_queue_run_notification() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IN ('completed', 'failed', 'stopped') AND OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO whatsapp_notifications (run_id, phone, status)
    SELECT NEW.id, phone, NEW.status FROM whatsapp_links WHERE github_user_id=NEW.requester;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS whatsapp_run_notification ON runs;
CREATE TRIGGER whatsapp_run_notification AFTER UPDATE OF status ON runs FOR EACH ROW EXECUTE FUNCTION whatsapp_queue_run_notification();

-- Physical machines report presence independently of interactive CLI sessions.
CREATE TABLE machine_presence (
  id uuid NOT NULL,
  owner text NOT NULL,
  name text NOT NULL,
  seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner, id)
);
CREATE INDEX machine_presence_owner_seen ON machine_presence (owner, seen_at);

CREATE TABLE cli_sessions (
  token_hash text PRIMARY KEY,
  owner text NOT NULL,
  device_id uuid NOT NULL,
  UNIQUE (owner, device_id)
);

-- Online CLI instances and their account-scoped remote control queues.
CREATE TABLE remote_machines (
  id uuid PRIMARY KEY,
  owner text NOT NULL,
  secret_hash text NOT NULL,
  name text NOT NULL,
  device_id uuid,
  snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX remote_machines_owner ON remote_machines (owner, seen_at);
CREATE TABLE remote_commands (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  machine_id uuid NOT NULL REFERENCES remote_machines(id) ON DELETE CASCADE,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX remote_commands_machine ON remote_commands (machine_id, id);

-- Account-scoped thread organization shared by web and CLI clients.
CREATE TABLE thread_dispositions (
  owner text NOT NULL,
  thread_key text NOT NULL,
  disposition jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner, thread_key)
);

-- Bounded and idempotent delegation between web agent runs.
CREATE TABLE web_thread_delegations (
  parent_run_id bigint NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  call_id text NOT NULL,
  child_run_id bigint NOT NULL UNIQUE REFERENCES runs(id) ON DELETE CASCADE,
  task_hash text NOT NULL,
  permission_ceiling text NOT NULL CHECK (permission_ceiling IN ('auto', 'supervised', 'plan')),
  PRIMARY KEY (parent_run_id, call_id)
);
CREATE TABLE web_thread_inbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  recipient_run_id bigint NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  sender_run_id bigint REFERENCES runs(id) ON DELETE SET NULL,
  request_key text NOT NULL UNIQUE,
  content text NOT NULL,
  delivered_attempt integer,
  delivery_call_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX web_thread_inbox_recipient ON web_thread_inbox (recipient_run_id, id);
ALTER TABLE remote_commands ADD COLUMN request_key text;
CREATE UNIQUE INDEX remote_commands_request_key ON remote_commands (machine_id, request_key) WHERE request_key IS NOT NULL;

-- Durable relationships for web-agent children on connected CLI machines.
CREATE TABLE web_cli_delegations (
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

CREATE TABLE IF NOT EXISTS posthog_connections (
  github_user_id text PRIMARY KEY,
  host text NOT NULL,
  project_id text NOT NULL,
  credential text NOT NULL,
  repository_id bigint,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Workflow steps that run on a connected CLI machine. The worker queues operations; the CLI claims them on its poll and posts results.
CREATE TABLE machine_exec (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  machine_id uuid NOT NULL REFERENCES remote_machines(id) ON DELETE CASCADE,
  box text NOT NULL,
  op jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','done','cancelled')),
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX machine_exec_machine ON machine_exec (machine_id, status, id);
CREATE INDEX machine_exec_box ON machine_exec (machine_id, box);

-- Wake an idle worker when a coding job may have become claimable (see runtime/job-wake.ts). The worker also checks
-- on a timer, so lease expiry needs no trigger. Claims and lease renewals match none of these conditions.
CREATE OR REPLACE FUNCTION notify_job_claimable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('eniloop_jobs', '');
  RETURN NULL;
END $$;
-- New runs, webhooks and child threads.
DROP TRIGGER IF EXISTS jobs_notify_new ON jobs;
CREATE TRIGGER jobs_notify_new AFTER INSERT ON jobs FOR EACH ROW EXECUTE FUNCTION notify_job_claimable();
-- A worker released an unfinished job, for example to hand it to the next worker.
DROP TRIGGER IF EXISTS jobs_notify_released ON jobs;
CREATE TRIGGER jobs_notify_released AFTER UPDATE OF lease_until ON jobs FOR EACH ROW
  WHEN (OLD.lease_until IS NOT NULL AND NEW.lease_until IS NULL AND NEW.finished_at IS NULL) EXECUTE FUNCTION notify_job_claimable();
-- Retries and approvals. Some approvals change only the run.
DROP TRIGGER IF EXISTS runs_notify_queued ON runs;
CREATE TRIGGER runs_notify_queued AFTER UPDATE OF status ON runs FOR EACH ROW
  WHEN (NEW.status = 'queued' AND OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION notify_job_claimable();
