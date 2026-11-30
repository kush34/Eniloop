import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

// This worker reads metadata only. It never clones, executes or modifies repository code.
export function plan(snapshot, tree) {
  const title = typeof snapshot.title === 'string' ? snapshot.title.slice(0, 300) : '(untitled issue)';
  const files = tree.filter(item => item.type === 'blob').map(item => item.path);
  return `Inspection plan for issue: ${title}\nReview the pinned issue and ${files.length} listed files. Identify affected files and acceptance criteria before proposing changes. No code or checks were run.`;
}

async function event(client, job, kind, message) {
  // Fence stale workers after a lease expires; their output must not overwrite a later attempt.
  await client.query(`INSERT INTO run_events (run_id, attempt, kind, message)
    SELECT run_id, attempts, $3, $4 FROM jobs WHERE id=$1 AND lease_token=$2 AND lease_until > now()`,
  [job.id, job.lease_token, kind, message.slice(0, 16000)]);
}

async function inspect(pool, job, token) {
  try {
    await event(pool, job, 'progress', 'Fetching the pinned repository tree from GitHub.');
    const response = await fetch(`https://api.github.com/repos/${job.repository}/git/trees/${job.base_sha}?recursive=1`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'EniLoo-worker' },
      signal: AbortSignal.timeout(30000)
    });
    if (!response.ok) throw new Error(`GitHub tree request failed (HTTP ${response.status}). Check repository access and the pinned commit.`);
    const data = await response.json();
    if (!Array.isArray(data.tree) || data.truncated) throw new Error('GitHub returned an incomplete repository tree; inspection stopped.');
    await event(pool, job, 'plan', plan(job.issue_snapshot, data.tree));
    await pool.query(`WITH finished AS (UPDATE jobs SET finished_at=now(), lease_until=NULL WHERE id=$1 AND lease_token=$2 AND lease_until > now() RETURNING run_id) UPDATE runs SET status='completed', updated_at=now() WHERE id IN (SELECT run_id FROM finished)`, [job.id, job.lease_token]);
  } catch (error) {
    await event(pool, job, 'error', error.message || 'Inspection failed.');
    await pool.query(`WITH released AS (UPDATE jobs SET lease_until=NULL, lease_token=NULL, finished_at=CASE WHEN attempts >= 3 THEN now() ELSE NULL END WHERE id=$1 AND lease_token=$2 AND lease_until > now() RETURNING run_id, attempts) UPDATE runs SET status=CASE WHEN released.attempts >= 3 THEN 'failed' ELSE 'queued' END, updated_at=now() FROM released WHERE runs.id=released.run_id`, [job.id, job.lease_token]);
  }
}

async function main() {
  if (!process.env.DATABASE_URL || !process.env.GITHUB_TOKEN) throw new Error('DATABASE_URL and a read-only GITHUB_TOKEN are required.');
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  for (;;) {
    await pool.query(`WITH expired AS (UPDATE jobs SET finished_at=now(), lease_token=NULL WHERE finished_at IS NULL AND attempts >= 3 AND lease_until < now() RETURNING run_id, attempts), logged AS (INSERT INTO run_events (run_id, attempt, kind, message) SELECT run_id, attempts, 'error', 'Worker lease expired after the final attempt.' FROM expired) UPDATE runs SET status='failed', updated_at=now() WHERE id IN (SELECT run_id FROM expired)`);
    const token = randomUUID();
    const result = await pool.query(`WITH candidate AS (
      SELECT id FROM jobs WHERE finished_at IS NULL AND attempts < 3 AND (lease_until IS NULL OR lease_until < now()) ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1
    ), claimed AS (
      UPDATE jobs SET lease_token=$1, lease_until=now()+interval '2 minutes', attempts=attempts+1
      WHERE id=(SELECT id FROM candidate) RETURNING *
    ) SELECT claimed.*, runs.repository, runs.base_sha, runs.issue_snapshot FROM claimed JOIN runs ON runs.id=claimed.run_id`, [token]);
    if (!result.rowCount) { await new Promise(resolve => setTimeout(resolve, 2000)); continue; }
    const job = result.rows[0];
    await pool.query("UPDATE runs SET status='inspecting', updated_at=now() WHERE id=$1 AND EXISTS (SELECT 1 FROM jobs WHERE id=$2 AND lease_token=$3 AND lease_until > now())", [job.run_id, job.id, job.lease_token]);
    await event(pool, job, 'progress', 'Inspection started.');
    await inspect(pool, job, process.env.GITHUB_TOKEN);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => { console.error(error.message); process.exitCode = 1; });
