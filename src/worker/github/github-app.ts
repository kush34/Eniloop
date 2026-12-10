import { createSign } from 'node:crypto';
import { dig, type Db, type Job, type HttpFetch } from '../runtime/shared.ts';

export async function installationToken(installation: number | string, request: HttpFetch = fetch): Promise<string> {
  const app = process.env.GITHUB_APP_ID, key = process.env.GITHUB_APP_PRIVATE_KEY?.replaceAll('\\n', '\n');
  if (!app || !/^\d+$/.test(app) || !key || !/^\d+$/.test(String(installation))) throw new Error('GitHub App ID or private key is not configured.');
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({ iat: now - 60, exp: now + 540, iss: app })}`;
  const sign = createSign('RSA-SHA256');
  sign.update(unsigned);
  const jwt = `${unsigned}.${sign.sign(key, 'base64url')}`;
  const response = await request(`https://api.github.com/app/installations/${installation}/access_tokens`, {
    method: 'POST', headers: { Authorization: `Bearer ${jwt}`, Accept: 'application/vnd.github+json', 'User-Agent': 'EniLoo' }, signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error('Unable to authenticate the GitHub App installation.');
  const token = dig(await response.json(), 'token');
  if (typeof token !== 'string' || !token) throw new Error('Invalid GitHub App token response.');
  return token;
}

export async function connectedInstallationToken(pool: Db, job: Pick<Job, 'requester' | 'repository' | 'issue_snapshot'>, request: HttpFetch = fetch): Promise<string> {
  const pinnedRepo = job.issue_snapshot._eniloo_repository_id;
  const installation = job.issue_snapshot._eniloo_installation_id;
  if (!installation) throw new Error('Missing GitHub installation.');
  const saved = await pool.query<{ github_login: string }>('SELECT github_login FROM repository_connections WHERE github_user_id=$1 AND repository_id=$2 AND repository_name=$3 AND installation_id=$4', [job.requester, pinnedRepo, job.repository, job.issue_snapshot._eniloo_installation_id]);
  const login = saved.rows[0]?.github_login;
  if (!login || !/^[A-Za-z0-9-]{1,39}$/.test(login)) throw new Error('Automatic workflow repository connection changed.');
  const token = await installationToken(installation, request);
  const response = await request(`https://api.github.com/repos/${job.repository}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'EniLoo-worker' }, signal: AbortSignal.timeout(15000) });
  if (!response.ok || String(dig(await response.json(), 'id')) !== String(pinnedRepo)) throw new Error('GitHub App repository access has been revoked.');
  const access = await request(`https://api.github.com/repos/${job.repository}/collaborators/${login}/permission`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'EniLoo-worker' }, signal: AbortSignal.timeout(15000) });
  if (!access.ok) throw new Error('Unable to verify workflow owner permissions.');
  const permission = await access.json();
  if (String(dig(permission, 'user', 'id')) !== job.requester || (dig(permission, 'permission') !== 'admin' && dig(permission, 'role_name') !== 'maintain')) throw new Error('Workflow owner no longer has maintainer access.');
  const requester = job.issue_snapshot._eniloo_github_requester;
  if (requester) {
    if (!Number.isSafeInteger(requester.id) || requester.id < 1 || !/^[A-Za-z0-9-]{1,39}$/.test(requester.login)) throw new Error('Invalid GitHub requester.');
    const response = await request(`https://api.github.com/repos/${job.repository}/collaborators/${requester.login}/permission`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'EniLoo-worker' }, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('Unable to verify GitHub requester permissions.');
    const current = await response.json();
    if (String(dig(current, 'user', 'id')) !== String(requester.id) || (dig(current, 'permission') !== 'admin' && dig(current, 'role_name') !== 'maintain')) throw new Error('GitHub requester no longer has maintainer access.');
  }
  return token;
}
