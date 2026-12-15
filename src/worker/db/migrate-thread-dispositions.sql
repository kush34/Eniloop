-- Account-scoped thread organization shared by web and CLI clients.
CREATE TABLE IF NOT EXISTS thread_dispositions (
  owner text NOT NULL,
  thread_key text NOT NULL,
  disposition jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner, thread_key)
);
