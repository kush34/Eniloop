-- Historical attempt details were not recorded and cannot be reconstructed.
CREATE TABLE IF NOT EXISTS job_attempts (
  job_id bigint NOT NULL REFERENCES jobs(id),
  attempt integer NOT NULL CHECK (attempt > 0),
  status text NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'expired')),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  PRIMARY KEY (job_id, attempt)
);
