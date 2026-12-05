-- Versioned regression tests proposed by the agent for feedback runs. Rows are insert-only.
CREATE TABLE IF NOT EXISTS regression_proposals (
  run_id bigint NOT NULL REFERENCES runs(id),
  version integer NOT NULL CHECK (version > 0),
  test_path text NOT NULL,
  test_code text NOT NULL,
  test_command text NOT NULL,
  rationale text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, version)
);
