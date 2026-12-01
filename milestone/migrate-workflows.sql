BEGIN;
CREATE TABLE IF NOT EXISTS workflow_versions (
  owner text NOT NULL,
  id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  definition jsonb NOT NULL,
  PRIMARY KEY (owner, id, version)
);
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS max_attempts integer NOT NULL DEFAULT 3;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS workflow_checkpoint jsonb;
ALTER TABLE runs DROP CONSTRAINT IF EXISTS runs_status_check;
ALTER TABLE runs ADD CONSTRAINT runs_status_check CHECK (status IN ('queued', 'inspecting', 'awaiting_approval', 'completed', 'failed', 'stopped'));
ALTER TABLE job_attempts DROP CONSTRAINT IF EXISTS job_attempts_status_check;
ALTER TABLE job_attempts ADD CONSTRAINT job_attempts_status_check CHECK (status IN ('running', 'completed', 'paused', 'failed', 'expired', 'stopped'));
COMMIT;
