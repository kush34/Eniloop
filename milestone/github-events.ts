import { createHash, randomUUID } from 'node:crypto';
import { installationToken } from './github-app.ts';
import { dig, errorMessage, type HttpFetch, type IssueSnapshot, type Pool } from './shared.ts';
import { isWorkflow, type SavedWorkflow } from './workflows.ts';

export type IssuePayload = { repoId: number; name: string; installation: number | string; number: number };

// One inbox record can fan out to several workflows. Each enqueue is independently idempotent.
export async function dispatchGithubIssue(pool: Pool, payload: IssuePayload, request: HttpFetch = fetch): Promise<void> {
  const { repoId, name, installation, number } = payload;
  const rows = await pool.query<{ owner: string; id: string; version: number; definition: unknown; github_login: string }>(`SELECT latest.owner, latest.id::text, latest.version, latest.definition, c.github_login FROM
    (SELECT DISTINCT ON (owner,id) owner,id,version,definition FROM workflow_versions ORDER BY owner,id,version DESC) latest
    JOIN repository_connections c ON c.github_user_id=latest.owner
    WHERE c.repository_id=$1 AND c.repository_name=$2 AND c.installation_id=$3`, [repoId, name, installation]);
  const workflows: { owner: string; login: string; workflow: SavedWorkflow }[] = [];
  for (const row of rows.rows) {
    const definition: unknown = row.definition;
    if (!isWorkflow(definition)) continue;
    const workflow: SavedWorkflow = { ...definition, id: row.id, version: row.version };
    if (workflow.nodes.some(node => node.type === 'trigger' && node.config === `github:opened:${repoId}:${installation}`)) workflows.push({ owner: row.owner, login: row.github_login, workflow });
  }
  if (!workflows.length) return;
  const model = process.env.SIE_CODE_MODEL?.trim();
  if (!model) throw new Error('Worker model not configured.');
  const token = await installationToken(installation, request);
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'EniLoo-worker' };
  const get = async (path: string, allowMissing = false): Promise<unknown> => {
    const response = await request(`https://api.github.com${path}`, { headers, signal: AbortSignal.timeout(15000) });
    if (allowMissing && response.status === 404) return null;
    if (!response.ok) throw new Error(`GitHub returned ${response.status} while processing an issue.`);
    return response.json();
  };
  const [repo, issue] = await Promise.all([get(`/repos/${name}`), get(`/repos/${name}/issues/${number}`, true)]);
  const defaultBranch = dig(repo, 'default_branch');
  if (dig(repo, 'id') !== repoId || typeof defaultBranch !== 'string' || !defaultBranch) throw new Error('Repository changed or has no default branch.');
  if (!issue || dig(issue, 'state') !== 'open' || dig(issue, 'pull_request')) return;
  const title = dig(issue, 'title');
  if (dig(issue, 'number') !== number || typeof title !== 'string') throw new Error('Invalid GitHub issue response.');
  const branchSha = dig(await get(`/repos/${name}/commits/${encodeURIComponent(defaultBranch)}`), 'sha');
  if (typeof branchSha !== 'string' || !/^[0-9a-f]{40}$/.test(branchSha)) throw new Error('Unable to pin the default branch commit.');
  for (const { owner, login, workflow } of workflows) {
    if (!/^[A-Za-z0-9-]{1,39}$/.test(login)) continue;
    const access = await get(`/repos/${name}/collaborators/${login}/permission`, true);
    if (!access || String(dig(access, 'user', 'id')) !== owner || (dig(access, 'permission') !== 'admin' && dig(access, 'role_name') !== 'maintain')) continue;
    const key = createHash('sha256').update(`github:opened:${installation}:${repoId}:${number}:${owner}:${workflow.id}`).digest('hex');
    const body = dig(issue, 'body'), htmlUrl = dig(issue, 'html_url'), updatedAt = dig(issue, 'updated_at');
    const snapshot: IssueSnapshot = { number, title, body: typeof body === 'string' ? body : undefined, html_url: typeof htmlUrl === 'string' ? htmlUrl : undefined, state: 'open', updated_at: typeof updatedAt === 'string' ? updatedAt : undefined, _eniloo_installation_id: installation, _eniloo_repository_id: repoId, _eniloo_model: model, _eniloo_workflow: workflow };
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const connected = await client.query('SELECT 1 FROM repository_connections WHERE github_user_id=$1 AND repository_id=$2 AND installation_id=$3 AND repository_name=$4 FOR SHARE', [owner, repoId, installation, name]);
      if (!connected.rowCount) { await client.query('ROLLBACK'); continue; }
      const inserted = await client.query<{ id: number | string }>(`INSERT INTO runs (request_key,requester,repository,issue_number,issue_snapshot,base_sha)
        VALUES ($1,$2,$3,$4,$5::jsonb,$6) ON CONFLICT (request_key) DO NOTHING RETURNING id`, [key, owner, name, number, JSON.stringify(snapshot), branchSha]);
      if (inserted.rowCount) await client.query('INSERT INTO jobs (run_id,max_attempts) VALUES ($1,$2)', [inserted.rows[0].id, workflow.retries + 1]);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }
}

function parseIssuePayload(value: unknown): IssuePayload {
  const repoId = dig(value, 'repoId'), name = dig(value, 'name'), installation = dig(value, 'installation'), number = dig(value, 'number');
  if (typeof repoId !== 'number' || typeof name !== 'string' || (typeof installation !== 'number' && typeof installation !== 'string') || typeof number !== 'number') throw new Error('Invalid GitHub delivery payload.');
  return { repoId, name, installation, number };
}

export async function processOneGithubDelivery(pool: Pool, request: HttpFetch = fetch): Promise<boolean> {
  const token = randomUUID();
  const claimed = await pool.query<{ delivery_id: string; payload: unknown }>(`WITH next AS (
    SELECT delivery_id FROM github_deliveries WHERE completed_at IS NULL AND available_at <= now()
      AND (lease_until IS NULL OR lease_until < now()) ORDER BY available_at FOR UPDATE SKIP LOCKED LIMIT 1
  ) UPDATE github_deliveries SET lease_token=$1,lease_until=now()+interval '10 minutes',attempts=attempts+1
    WHERE delivery_id=(SELECT delivery_id FROM next) RETURNING delivery_id,payload`, [token]);
  if (!claimed.rowCount) return false;
  const delivery = claimed.rows[0];
  try {
    await dispatchGithubIssue(pool, parseIssuePayload(delivery.payload), request);
    await pool.query('UPDATE github_deliveries SET completed_at=now(),lease_token=NULL,lease_until=NULL,last_error=NULL WHERE delivery_id=$1 AND lease_token=$2', [delivery.delivery_id, token]);
  } catch (error) {
    await pool.query(`UPDATE github_deliveries SET lease_token=NULL,lease_until=NULL,last_error=$3,
      available_at=now()+interval '1 second' * LEAST(3600, power(2, LEAST(attempts,12))::integer)
      WHERE delivery_id=$1 AND lease_token=$2`, [delivery.delivery_id, token, (errorMessage(error) || 'Unknown error').slice(0, 500)]);
  }
  return true;
}
