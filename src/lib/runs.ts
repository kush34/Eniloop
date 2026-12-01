import pg from 'pg';
import type { Repository } from './github';
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

export async function enqueueRun(userId: string, repo: Repository, issue: { number: number }, sha: string, requestKey: string, model?: string) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const connection = await client.query('SELECT 1 FROM repository_connections WHERE github_user_id=$1 AND repository_id=$2 AND installation_id=$3 AND repository_name=$4 AND credential_expires_at > now() FOR SHARE', [userId, repo.id, repo.installation, repo.name]);
    if (!connection.rowCount) throw new Error('Repository connection changed or expired. Reconnect and try again.');
    const run = await client.query(`INSERT INTO runs (request_key, requester, repository, issue_number, issue_snapshot, base_sha)
      VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (request_key) DO UPDATE SET request_key=EXCLUDED.request_key
      WHERE runs.requester=EXCLUDED.requester AND runs.repository=EXCLUDED.repository AND runs.issue_number=EXCLUDED.issue_number RETURNING id`,
    [requestKey, userId, repo.name, issue.number, JSON.stringify({ ...issue, ...(model ? { _eniloo_model: model } : {}) }), sha]);
    if (!run.rowCount) throw new Error('Run request has already been used.');
    await client.query('INSERT INTO jobs (run_id) VALUES ($1) ON CONFLICT (run_id) DO NOTHING', [run.rows[0].id]);
    await client.query('COMMIT');
    return String(run.rows[0].id);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

export async function getRuns(userId: string, repository: string) {
  const result = await pool.query(`SELECT r.id::text, r.issue_number, r.issue_snapshot->>'title' AS title, r.status, r.created_at,
    COALESCE((SELECT json_agg(json_build_object('id', e.id::text, 'attempt', e.attempt, 'kind', e.kind, 'message', e.message, 'created_at', e.created_at) ORDER BY e.id)
      FROM run_events e WHERE e.run_id=r.id), '[]'::json) AS events
    FROM runs r WHERE r.requester=$1 AND r.repository=$2 ORDER BY r.id DESC`, [userId, repository]);
  return result.rows as { id: string; issue_number: number; title: string | null; status: string; created_at: Date; events: { id: string; attempt: number; kind: string; message: string; created_at: string }[] }[];
}

export async function stopRun(userId: string, runId: string) {
  const result = await pool.query(`WITH stopped AS (
    UPDATE jobs SET finished_at=now(), lease_token=NULL, lease_until=NULL
    FROM runs WHERE jobs.run_id=runs.id AND runs.id=$1 AND runs.requester=$2
      AND runs.status IN ('queued', 'inspecting') AND jobs.finished_at IS NULL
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
