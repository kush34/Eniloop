-- Workflow steps that run on a connected CLI machine. The worker queues operations; the CLI claims them on its poll and posts results.
CREATE TABLE IF NOT EXISTS machine_exec (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  machine_id uuid NOT NULL REFERENCES remote_machines(id) ON DELETE CASCADE,
  box text NOT NULL,
  op jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','done','cancelled')),
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS machine_exec_machine ON machine_exec (machine_id, status, id);
CREATE INDEX IF NOT EXISTS machine_exec_box ON machine_exec (machine_id, box);
