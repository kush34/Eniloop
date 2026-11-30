import pg from 'pg';
import { SIEClient } from '@superlinked/sie-sdk';
import { randomUUID, createDecipheriv } from 'node:crypto';
import { pathToFileURL } from 'node:url';

// This worker reads metadata only. It never clones, executes or modifies repository code.
// Rank eligible paths before fetching bounded content; ranks are leads, not proof.
export async function rankFiles(snapshot, tree, client) {
  const files = tree.filter(item => item.type === 'blob' && item.sha && Number.isFinite(item.size) && item.size <= 50000 && /\.(js|jsx|ts|tsx|mjs|cjs|py|go|rs|java|html|css|md|json|sql)$/i.test(item.path));
  if (files.length > 500) throw new Error('Repository has more than 500 eligible files; SIE ranking limit exceeded.');
  if (!files.length) return [];
  const result = await client.score(process.env.SIE_MODEL || 'Qwen/Qwen3-Reranker-0.6B',
    { text: `${snapshot.title || ''}\n${snapshot.body || ''}`.slice(0, 4000) },
    files.map((file, i) => ({ id: String(i), text: file.path })));
  if (!Array.isArray(result.scores) || result.scores.length !== files.length || new Set(result.scores.map(entry => entry.itemId)).size !== files.length || result.scores.some(entry => !/^(0|[1-9]\d*)$/.test(entry.itemId) || !files[Number(entry.itemId)] || !Number.isFinite(entry.score) || !Number.isInteger(entry.rank))) throw new Error('SIE returned invalid ranking results.');
  return [...result.scores].sort((a, b) => a.rank - b.rank).slice(0, 5).map(entry => files[Number(entry.itemId)]);
}

export function plan(snapshot, inspected, terms) {
  const title = typeof snapshot.title === 'string' ? snapshot.title.slice(0, 300) : '(untitled issue)';
  const details = inspected.map(file => {
    const lines = file.content.split(/\r?\n/).map((line, index) => ({ line: line.trim(), number: index + 1 }))
      .filter(({ line }) => line && terms.some(term => line.toLowerCase().includes(term))).slice(0, 3);
    return `- ${file.path}${lines.length ? `: matching lines ${lines.map(({ number }) => number).join(', ')}` : ': no issue terms found in contents'}`;
  });
  return `Inspection plan for issue: ${title}\n${details.length ? `Review these SIE-ranked paths at the pinned commit:\n${details.join('\n')}` : 'No matching text files were found; identify relevant files manually.'}\nCompare the issue requirements with the listed files, identify acceptance criteria, and propose changes. Ranked paths and matching lines are leads, not confirmed affected code. No code or checks were run.`;
}

async function event(client, job, kind, message) {
  // Fence stale workers after a lease expires; their output must not overwrite a later attempt.
  await client.query(`INSERT INTO run_events (run_id, attempt, kind, message)
    SELECT run_id, attempts, $3, $4 FROM jobs WHERE id=$1 AND lease_token=$2 AND lease_until > now()`,
  [job.id, job.lease_token, kind, message.slice(0, 16000)]);
}

// Resolve credentials at execution time and verify that the requester still has access.
export async function credential(pool, job) {
  const result = await pool.query(`SELECT * FROM repository_connections WHERE github_user_id=$1 AND repository_name=$2 AND credential_expires_at > now()`, [job.requester, job.repository]);
  const connection = result.rows[0];
  if (!connection) throw new Error('Repository connection is missing or expired. Sign in and reconnect.');
  const key = process.env.CREDENTIAL_ENCRYPTION_KEY;
  if (!key || !/^[0-9a-f]{64}$/i.test(key)) throw new Error('CREDENTIAL_ENCRYPTION_KEY must be 32 bytes encoded as hex.');
  const bytes = Buffer.from(connection.credential, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(key, 'hex'), bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  const token = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'EniLoo-worker' };
  const user = await fetch('https://api.github.com/user', { headers, signal: AbortSignal.timeout(15000) });
  if (!user.ok || String((await user.json()).id) !== job.requester) throw new Error('GitHub user authorization is no longer valid.');
  for (let page = 1; page <= 100; page++) {
    const response = await fetch(`https://api.github.com/user/installations/${connection.installation_id}/repositories?per_page=100&page=${page}`, { headers, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('Unable to verify GitHub repository access.');
    const data = await response.json();
    if (!Array.isArray(data.repositories)) throw new Error('Unexpected GitHub response.');
    if (data.repositories.some(repo => String(repo.id) === String(connection.repository_id) && repo.full_name === job.repository)) return token;
    if (data.repositories.length < 100) break;
  }
  throw new Error('GitHub repository access has been revoked.');
}

async function inspect(pool, job) {
  try {
    const token = await credential(pool, job);
    await event(pool, job, 'progress', 'Fetching the pinned repository tree from GitHub.');
    const response = await fetch(`https://api.github.com/repos/${job.repository}/git/trees/${job.base_sha}?recursive=1`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'EniLoo-worker' },
      signal: AbortSignal.timeout(30000)
    });
    if (!response.ok) throw new Error(`GitHub tree request failed (HTTP ${response.status}). Check repository access and the pinned commit.`);
    const data = await response.json();
    if (!Array.isArray(data.tree) || data.truncated) throw new Error('GitHub returned an incomplete repository tree; inspection stopped.');
    if (!process.env.SIE_BASE_URL) throw new Error('SIE_BASE_URL is required for file ranking.');
    await event(pool, job, 'progress', 'Ranking eligible file, test, and documentation paths with SIE.');
    const files = await rankFiles(job.issue_snapshot, data.tree, new SIEClient(process.env.SIE_BASE_URL, { apiKey: process.env.SIE_API_KEY, timeoutMs: 30000, waitForCapacity: false }));
    const terms = [...new Set(`${job.issue_snapshot.title || ''} ${job.issue_snapshot.body || ''}`.toLowerCase().match(/[a-z][a-z0-9_-]{2,}/g) || [])];
    await event(pool, job, 'progress', `Inspecting ${files.length} SIE-ranked text files (up to 50 KB each).`);
    const inspected = [];
    for (const file of files) {
      const blob = await fetch(`https://api.github.com/repos/${job.repository}/git/blobs/${file.sha}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'EniLoo-worker' },
        signal: AbortSignal.timeout(15000)
      });
      if (!blob.ok) throw new Error(`GitHub blob request failed (HTTP ${blob.status}) for ${file.path}.`);
      const content = await blob.json();
      if (content.encoding !== 'base64' || typeof content.content !== 'string' || content.size > 50000) throw new Error(`Unable to inspect ${file.path}: unsupported or oversized content.`);
      const bytes = Buffer.from(content.content, 'base64');
      if (bytes.length > 50000 || bytes.includes(0)) continue;
      inspected.push({ path: file.path, content: bytes.toString('utf8') });
    }
    await event(pool, job, 'plan', plan(job.issue_snapshot, inspected, terms));
    await pool.query(`WITH finished AS (UPDATE jobs SET finished_at=now(), lease_until=NULL WHERE id=$1 AND lease_token=$2 AND lease_until > now() RETURNING run_id) UPDATE runs SET status='completed', updated_at=now() WHERE id IN (SELECT run_id FROM finished)`, [job.id, job.lease_token]);
  } catch (error) {
    await event(pool, job, 'error', error.message || 'Inspection failed.');
    await pool.query(`WITH released AS (UPDATE jobs SET lease_until=NULL, lease_token=NULL, finished_at=CASE WHEN attempts >= 3 THEN now() ELSE NULL END WHERE id=$1 AND lease_token=$2 AND lease_until > now() RETURNING run_id, attempts) UPDATE runs SET status=CASE WHEN released.attempts >= 3 THEN 'failed' ELSE 'queued' END, updated_at=now() FROM released WHERE runs.id=released.run_id`, [job.id, job.lease_token]);
  }
}

async function main() {
  if (!process.env.DATABASE_URL || !process.env.CREDENTIAL_ENCRYPTION_KEY) throw new Error('DATABASE_URL and CREDENTIAL_ENCRYPTION_KEY are required.');
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  for (;;) {
    await pool.query(`WITH expired AS (UPDATE jobs SET finished_at=now(), lease_token=NULL WHERE finished_at IS NULL AND attempts >= 3 AND lease_until < now() RETURNING run_id, attempts), logged AS (INSERT INTO run_events (run_id, attempt, kind, message) SELECT run_id, attempts, 'error', 'Worker lease expired after the final attempt.' FROM expired) UPDATE runs SET status='failed', updated_at=now() WHERE id IN (SELECT run_id FROM expired)`);
    const token = randomUUID();
    const result = await pool.query(`WITH candidate AS (
      SELECT id FROM jobs WHERE finished_at IS NULL AND attempts < 3 AND (lease_until IS NULL OR lease_until < now()) ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1
    ), claimed AS (
      UPDATE jobs SET lease_token=$1, lease_until=now()+interval '2 minutes', attempts=attempts+1
      WHERE id=(SELECT id FROM candidate) RETURNING *
    ) SELECT claimed.*, runs.requester, runs.repository, runs.base_sha, runs.issue_snapshot FROM claimed JOIN runs ON runs.id=claimed.run_id`, [token]);
    if (!result.rowCount) { await new Promise(resolve => setTimeout(resolve, 2000)); continue; }
    const job = result.rows[0];
    await pool.query("UPDATE runs SET status='inspecting', updated_at=now() WHERE id=$1 AND EXISTS (SELECT 1 FROM jobs WHERE id=$2 AND lease_token=$3 AND lease_until > now())", [job.run_id, job.id, job.lease_token]);
    await event(pool, job, 'progress', 'Inspection started.');
    await inspect(pool, job);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => { console.error(error.message); process.exitCode = 1; });
