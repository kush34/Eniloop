-- Requires migrate-regression-proposals.sql and migrate-rules.sql. Safe to apply more than once.
BEGIN;
ALTER TABLE approved_rules DROP CONSTRAINT IF EXISTS rule_replay_pair;
ALTER TABLE approved_rules ADD CONSTRAINT rule_replay_pair CHECK (source_run_id IS NOT NULL OR replay_summary IS NULL);

-- Replay requests are a lease queue for the worker; results are insert-only.
CREATE TABLE IF NOT EXISTS proposal_replay_requests (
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
CREATE UNIQUE INDEX IF NOT EXISTS proposal_replay_requests_open ON proposal_replay_requests (run_id, version) WHERE completed_at IS NULL;
CREATE INDEX IF NOT EXISTS proposal_replay_requests_pending ON proposal_replay_requests (available_at) WHERE completed_at IS NULL;

-- One row per finished replay of one proposal version. buggy_ref/fixed_ref identify the commits
-- (and recorded patches) used, so the app can tell at read time whether they would still be chosen.
CREATE TABLE IF NOT EXISTS proposal_replays (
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
CREATE INDEX IF NOT EXISTS proposal_replays_latest ON proposal_replays (run_id, version, id DESC);
CREATE TABLE IF NOT EXISTS proposal_replay_cases (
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
CREATE TABLE IF NOT EXISTS proposal_decisions (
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
DROP TRIGGER IF EXISTS proposal_decision_guard ON proposal_decisions;
CREATE TRIGGER proposal_decision_guard BEFORE INSERT ON proposal_decisions FOR EACH ROW EXECUTE FUNCTION proposal_decision_guard();

COMMIT;
