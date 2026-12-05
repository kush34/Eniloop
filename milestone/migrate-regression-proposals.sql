-- Versioned rule (and, for bugs, regression test) proposals made by the agent for feedback runs. Rows are insert-only.
-- Safe to apply more than once, including on a database that has the earlier test-only version of this table.
BEGIN;

CREATE TABLE IF NOT EXISTS regression_proposals (
  run_id bigint NOT NULL REFERENCES runs(id),
  version integer NOT NULL CHECK (version > 0),
  rule_title text,
  rule_instructions text,
  test_path text,
  test_code text,
  test_command text,
  expected_failure text,
  rationale text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, version)
);

ALTER TABLE regression_proposals
  ADD COLUMN IF NOT EXISTS rule_title text,
  ADD COLUMN IF NOT EXISTS rule_instructions text,
  ADD COLUMN IF NOT EXISTS expected_failure text,
  ALTER COLUMN test_path DROP NOT NULL,
  ALTER COLUMN test_code DROP NOT NULL,
  ALTER COLUMN test_command DROP NOT NULL;

ALTER TABLE regression_proposals
  DROP CONSTRAINT IF EXISTS proposal_test_fields,
  DROP CONSTRAINT IF EXISTS proposal_rule_fields;
ALTER TABLE regression_proposals
  ADD CONSTRAINT proposal_test_fields CHECK ((test_path IS NULL) = (test_code IS NULL) AND (test_path IS NULL) = (test_command IS NULL));
-- NOT VALID: new rows must carry a rule; versions saved before rules existed stay readable but cannot be approved.
ALTER TABLE regression_proposals
  ADD CONSTRAINT proposal_rule_fields CHECK (rule_title IS NOT NULL AND btrim(rule_title) <> '' AND rule_instructions IS NOT NULL AND btrim(rule_instructions) <> '') NOT VALID;

COMMIT;
