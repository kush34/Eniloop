BEGIN;

CREATE TABLE IF NOT EXISTS approved_rules (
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
  UNIQUE (repository_id, rule_key, version)
);

ALTER TABLE approved_rules
  ALTER COLUMN source_run_id DROP NOT NULL,
  ALTER COLUMN replay_summary DROP NOT NULL,
  DROP CONSTRAINT IF EXISTS rule_replay_pair;
ALTER TABLE approved_rules
  ADD CONSTRAINT rule_replay_pair CHECK ((source_run_id IS NULL) = (replay_summary IS NULL));

CREATE TABLE IF NOT EXISTS rule_activation_events (
  rule_id uuid NOT NULL REFERENCES approved_rules(id),
  revision integer NOT NULL CHECK (revision > 0),
  actor text NOT NULL,
  enabled boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (rule_id, revision)
);

COMMIT;
