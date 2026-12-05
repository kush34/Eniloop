import pg from 'pg';
import type { Repository } from './github';
import type { SavedWorkflow } from '../../milestone/workflows.ts';
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

export async function enqueueRun(userId: string, repo: Repository, issue: { number: number | null; _eniloo_installation_id?: number }, sha: string, requestKey: string, model?: string, workflow?: SavedWorkflow, automatic = false) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const connection = await client.query('SELECT 1 FROM repository_connections WHERE github_user_id=$1 AND repository_id=$2 AND installation_id=$3 AND repository_name=$4 AND ($5 OR credential_expires_at > now()) FOR SHARE', [userId, repo.id, repo.installation, repo.name, automatic]);
    if (!connection.rowCount) throw new Error('Repository connection changed or expired. Reconnect and try again.');
    const run = await client.query(`INSERT INTO runs (request_key, requester, repository, issue_number, issue_snapshot, base_sha)
      VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (request_key) DO UPDATE SET request_key=EXCLUDED.request_key
      WHERE runs.requester=EXCLUDED.requester AND runs.repository=EXCLUDED.repository AND runs.issue_number IS NOT DISTINCT FROM EXCLUDED.issue_number
      AND (runs.issue_snapshot->'_eniloo_workflow'->'id') IS NOT DISTINCT FROM (EXCLUDED.issue_snapshot->'_eniloo_workflow'->'id')
      AND ($7::boolean OR (runs.issue_snapshot->'_eniloo_workflow'->'version') IS NOT DISTINCT FROM (EXCLUDED.issue_snapshot->'_eniloo_workflow'->'version'))
      AND (runs.issue_snapshot->'_eniloo_feedback'->'run') IS NOT DISTINCT FROM (EXCLUDED.issue_snapshot->'_eniloo_feedback'->'run') RETURNING id`,
    [requestKey, userId, repo.name, issue.number, JSON.stringify({ ...issue, ...(model ? { _eniloo_model: model } : {}), ...(workflow ? { _eniloo_workflow: workflow, _eniloo_repository_id: repo.id } : {}) }), sha, automatic]);
    if (!run.rowCount) throw new Error('Run request has already been used.');
    if (workflow) {
      await client.query('INSERT INTO jobs (run_id, max_attempts) VALUES ($1,$2) ON CONFLICT (run_id) DO NOTHING', [run.rows[0].id, workflow.retries + 1]);
    } else {
      await client.query('INSERT INTO jobs (run_id) VALUES ($1) ON CONFLICT (run_id) DO NOTHING', [run.rows[0].id]);
    }
    await client.query('COMMIT');
    return String(run.rows[0].id);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

export async function getRuns(userId: string, repository: string, review?: { id: string; repositoryId: number }) {
  const result = await pool.query(`SELECT r.id::text, r.requester, r.issue_number, r.issue_snapshot->>'title' AS title, r.issue_snapshot->>'body' AS issue_body, r.status, r.created_at,
    r.issue_snapshot->'_eniloo_workflow' AS workflow,
    r.issue_snapshot->>'_eniloo_model' AS model,
    r.issue_snapshot->'_eniloo_workflow'->>'id' AS workflow_id,
    r.issue_snapshot->'_eniloo_workflow'->>'name' AS workflow_name,
    r.issue_snapshot->'_eniloo_workflow'->>'version' AS workflow_version,
    r.issue_snapshot->'_eniloo_feedback'->>'run' AS feedback_run,
    r.issue_snapshot->'_eniloo_feedback'->>'notes' AS feedback_notes,
    r.issue_snapshot->'_eniloo_feedback'->>'source_url' AS feedback_url,
    r.issue_snapshot->'_eniloo_feedback'->>'commit' AS feedback_commit,
    r.issue_snapshot->'_eniloo_feedback'->'review'->'excerpts' AS feedback_excerpts,
    CASE WHEN r.status='awaiting_approval' THEN (SELECT workflow_checkpoint->>'approval' FROM jobs WHERE run_id=r.id) END AS approval_step,
    COALESCE((SELECT json_agg(json_build_object('id', e.id::text, 'attempt', e.attempt, 'kind', e.kind, 'message', e.message, 'created_at', e.created_at) ORDER BY e.id)
      FROM run_events e WHERE e.run_id=r.id), '[]'::json) AS events
    FROM runs r WHERE r.repository=$2 AND (
      ($3::bigint IS NULL AND r.requester=$1) OR
      (r.id=$3 AND r.issue_snapshot->>'_eniloo_repository_id'=$4
        AND EXISTS (SELECT 1 FROM run_events WHERE run_id=r.id AND kind='approval'))
    ) ORDER BY r.id DESC`, [userId, repository, review?.id ?? null, review ? String(review.repositoryId) : null]);
  return result.rows as { id: string; requester: string; issue_number: number | null; title: string | null; issue_body: string | null; status: string; created_at: Date; workflow: SavedWorkflow | null; model: string | null; workflow_id: string | null; workflow_name: string | null; workflow_version: string | null; feedback_run: string | null; feedback_notes: string | null; feedback_url: string | null; feedback_commit: string | null; feedback_excerpts: unknown; approval_step: string | null; events: { id: string; attempt: number; kind: string; message: string; created_at: string }[] }[];
}

// Callers must first load the run through getRuns so access control applies.
export async function getProposals(runId: string) {
  const result = await pool.query('SELECT version, test_path, test_code, test_command, rationale, created_at FROM regression_proposals WHERE run_id=$1 ORDER BY version DESC', [runId]);
  return result.rows as { version: number; test_path: string; test_code: string; test_command: string; rationale: string; created_at: Date }[];
}

export async function stopRun(userId: string, runId: string) {
  const result = await pool.query(`WITH stopped AS (
    UPDATE jobs SET finished_at=now(), lease_token=NULL, lease_until=NULL, workflow_checkpoint=NULL
    FROM runs WHERE jobs.run_id=runs.id AND runs.id=$1 AND runs.requester=$2
      AND runs.status IN ('queued', 'inspecting', 'awaiting_approval') AND jobs.finished_at IS NULL
    RETURNING jobs.id, jobs.run_id, jobs.attempts
  ), attempts AS (
    UPDATE job_attempts SET status='stopped', finished_at=now() FROM stopped
    WHERE job_attempts.job_id=stopped.id AND job_attempts.attempt=stopped.attempts AND job_attempts.status='running'
  ), logged AS (
    INSERT INTO run_events (run_id, attempt, kind, message)
    SELECT run_id, attempts, 'stopped', 'Stop requested by the run owner.' FROM stopped
  ) UPDATE runs SET status='stopped', updated_at=now() FROM stopped WHERE runs.id=stopped.run_id RETURNING runs.id`, [runId, userId]);
  return !!result.rowCount;
}

export async function decideRun(userId: string, repository: Repository, runId: string, step: string, approved: boolean) {
  const result = await pool.query(`WITH decided AS (
    UPDATE jobs SET finished_at=CASE WHEN $5 THEN NULL ELSE now() END,
      workflow_checkpoint=CASE WHEN $5 THEN workflow_checkpoint - 'approval' ELSE NULL END
    FROM runs WHERE jobs.run_id=runs.id AND runs.id=$1 AND runs.repository=$3 AND runs.issue_snapshot->>'_eniloo_repository_id'=$6
      AND runs.status='awaiting_approval' AND jobs.finished_at IS NULL
      AND jobs.lease_token IS NULL AND jobs.workflow_checkpoint->>'approval'=$4
    RETURNING jobs.run_id, jobs.attempts
  ), logged AS (
    INSERT INTO run_events (run_id, attempt, kind, message)
    SELECT run_id, attempts, CASE WHEN $5 THEN 'approved' ELSE 'rejected' END,
      CASE WHEN $5 THEN 'Approved' ELSE 'Rejected' END || ' by GitHub user ' || $2 || ' at step ' || $4 || '.'
    FROM decided
  ) UPDATE runs SET status=CASE WHEN $5 THEN 'queued' ELSE 'stopped' END, updated_at=now()
    FROM decided WHERE runs.id=decided.run_id RETURNING runs.id`, [runId, userId, repository.name, step, approved, String(repository.id)]);
  return !!result.rowCount;
}

export async function workflowRunSources(userId: string, repository: Repository, runId?: string) {
  const result = await pool.query<{ id: string; number: number; title: string | null; pull_request: string | null }>(`
    SELECT id::text, issue_number AS number, issue_snapshot->>'title' AS title,
      (SELECT message FROM run_events WHERE run_id=runs.id AND kind='pull_request' ORDER BY id DESC LIMIT 1) AS pull_request FROM runs
    WHERE requester=$1 AND repository=$2
      AND COALESCE(issue_snapshot->>'_eniloo_repository_id', $3)=$3
      AND issue_number IS NOT NULL AND status IN ('completed', 'failed', 'stopped') AND ($4::bigint IS NULL OR id=$4)
    ORDER BY runs.id DESC LIMIT 100`, [userId, repository.name, String(repository.id), runId ?? null]);
  return result.rows;
}
