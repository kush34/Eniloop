ALTER TABLE runs DROP CONSTRAINT IF EXISTS runs_status_check;
ALTER TABLE runs ADD CONSTRAINT runs_status_check CHECK (status IN ('queued', 'inspecting', 'completed', 'failed', 'stopped'));
ALTER TABLE job_attempts DROP CONSTRAINT IF EXISTS job_attempts_status_check;
ALTER TABLE job_attempts ADD CONSTRAINT job_attempts_status_check CHECK (status IN ('running', 'completed', 'failed', 'expired', 'stopped'));
