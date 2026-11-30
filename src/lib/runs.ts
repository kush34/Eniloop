import pg from 'pg';
import type { Repository } from './github';
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

export async function enqueueRun(userId: string, repo: Repository, issue: { number: number }, sha: string, requestKey: string) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const connection = await client.query('SELECT 1 FROM repository_connections WHERE github_user_id=$1 AND repository_id=$2 AND installation_id=$3 AND repository_name=$4 AND credential_expires_at > now() FOR SHARE', [userId, repo.id, repo.installation, repo.name]);
    if (!connection.rowCount) throw new Error('Repository connection changed or expired. Reconnect and try again.');
    const run = await client.query(`INSERT INTO runs (request_key, requester, repository, issue_number, issue_snapshot, base_sha)
      VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (request_key) DO UPDATE SET request_key=EXCLUDED.request_key
      WHERE runs.requester=EXCLUDED.requester AND runs.repository=EXCLUDED.repository AND runs.issue_number=EXCLUDED.issue_number RETURNING id`,
    [requestKey, userId, repo.name, issue.number, JSON.stringify(issue), sha]);
    if (!run.rowCount) throw new Error('Run request has already been used.');
    await client.query('INSERT INTO jobs (run_id) VALUES ($1) ON CONFLICT (run_id) DO NOTHING', [run.rows[0].id]);
    await client.query('COMMIT');
    return String(run.rows[0].id);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}
