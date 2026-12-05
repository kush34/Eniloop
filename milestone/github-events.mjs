import { createHash, randomUUID } from 'node:crypto';
import { installationToken } from './github-app.mjs';
import { validateWorkflow } from './workflows.mjs';

// One inbox record can fan out to several workflows. Each enqueue is independently idempotent.
export async function dispatchGithubIssue(pool, payload, request = fetch) {
  const { repoId, name, installation, number } = payload;
  const rows = await pool.query(`SELECT latest.owner, latest.id::text, latest.version, latest.definition, c.github_login FROM
    (SELECT DISTINCT ON (owner,id) owner,id,version,definition FROM workflow_versions ORDER BY owner,id,version DESC) latest
    JOIN repository_connections c ON c.github_user_id=latest.owner
    WHERE c.repository_id=$1 AND c.repository_name=$2 AND c.installation_id=$3`, [repoId, name, installation]);
  const workflows = rows.rows.map(row => ({ owner: row.owner, login: row.github_login, workflow: { ...row.definition, id: row.id, version: row.version } }))
    .filter(({ workflow }) => !validateWorkflow(workflow).length && workflow.nodes.some(node => node.type === 'trigger' && node.config === `github:opened:${repoId}:${installation}`));
  if (!workflows.length) return;
  const model = process.env.SIE_CODE_MODEL?.trim();
  if (!model) throw new Error('Worker model not configured.');
  const token = await installationToken(installation, request);
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'EniLoo-worker' };
  const get = async (path, allowMissing = false) => {
    const response = await request(`https://api.github.com${path}`, { headers, signal: AbortSignal.timeout(15000) });
    if (allowMissing && response.status === 404) return null;
    if (!response.ok) throw new Error(`GitHub returned ${response.status} while processing an issue.`);
    return response.json();
  };
  const [repo, issue] = await Promise.all([get(`/repos/${name}`), get(`/repos/${name}/issues/${number}`, true)]);
  if (repo.id !== repoId || typeof repo.default_branch !== 'string' || !repo.default_branch) throw new Error('Repository changed or has no default branch.');
  if (!issue || issue.state !== 'open' || issue.pull_request) return;
  if (issue.number !== number || typeof issue.title !== 'string') throw new Error('Invalid GitHub issue response.');
  const branch = await get(`/repos/${name}/commits/${encodeURIComponent(repo.default_branch)}`);
  if (!/^[0-9a-f]{40}$/.test(branch.sha || '')) throw new Error('Unable to pin the default branch commit.');
  for (const { owner, login, workflow } of workflows) {
    if (!/^[A-Za-z0-9-]{1,39}$/.test(login)) continue;
    const access = await get(`/repos/${name}/collaborators/${login}/permission`, true);
    if (!access || String(access.user?.id) !== owner || (access.permission !== 'admin' && access.role_name !== 'maintain')) continue;
    const key = createHash('sha256').update(`github:opened:${installation}:${repoId}:${number}:${owner}:${workflow.id}`).digest('hex');
    const snapshot = { number: issue.number, title: issue.title, body: issue.body, html_url: issue.html_url, state: issue.state, updated_at: issue.updated_at, _eniloo_installation_id: installation, _eniloo_repository_id: repoId, _eniloo_model: model, _eniloo_workflow: workflow };
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const connected = await client.query('SELECT 1 FROM repository_connections WHERE github_user_id=$1 AND repository_id=$2 AND installation_id=$3 AND repository_name=$4 FOR SHARE', [owner, repoId, installation, name]);
      if (!connected.rowCount) { await client.query('ROLLBACK'); continue; }
      const inserted = await client.query(`INSERT INTO runs (request_key,requester,repository,issue_number,issue_snapshot,base_sha)
        VALUES ($1,$2,$3,$4,$5::jsonb,$6) ON CONFLICT (request_key) DO NOTHING RETURNING id`, [key, owner, name, number, JSON.stringify(snapshot), branch.sha]);
      if (inserted.rowCount) await client.query('INSERT INTO jobs (run_id,max_attempts) VALUES ($1,$2)', [inserted.rows[0].id, workflow.retries + 1]);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }
}

export async function processOneGithubDelivery(pool, request = fetch) {
  const token = randomUUID();
  const claimed = await pool.query(`WITH next AS (
    SELECT delivery_id FROM github_deliveries WHERE completed_at IS NULL AND available_at <= now()
      AND (lease_until IS NULL OR lease_until < now()) ORDER BY available_at FOR UPDATE SKIP LOCKED LIMIT 1
  ) UPDATE github_deliveries SET lease_token=$1,lease_until=now()+interval '10 minutes',attempts=attempts+1
    WHERE delivery_id=(SELECT delivery_id FROM next) RETURNING delivery_id,payload`, [token]);
  if (!claimed.rowCount) return false;
  const delivery = claimed.rows[0];
  try {
    await dispatchGithubIssue(pool, delivery.payload, request);
    await pool.query('UPDATE github_deliveries SET completed_at=now(),lease_token=NULL,lease_until=NULL,last_error=NULL WHERE delivery_id=$1 AND lease_token=$2', [delivery.delivery_id, token]);
  } catch (error) {
    await pool.query(`UPDATE github_deliveries SET lease_token=NULL,lease_until=NULL,last_error=$3,
      available_at=now()+interval '1 second' * LEAST(3600, power(2, LEAST(attempts,12))::integer)
      WHERE delivery_id=$1 AND lease_token=$2`, [delivery.delivery_id, token, String(error.message || 'Unknown error').slice(0, 500)]);
  }
  return true;
}
