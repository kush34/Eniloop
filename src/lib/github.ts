import { randomBytes, timingSafeEqual } from 'node:crypto';

export type Repository = { id: number; name: string; installation: number };
export type Session = { expires: number; state?: string; token?: string; user?: string; userId?: string; csrf?: string; selected?: Repository };
declare global { var enilooSessions: Map<string, Session> | undefined; }

// Development-only sessions: tokens stay on the server and disappear on restart.
const sessions = globalThis.enilooSessions ||= new Map();
export const random = () => randomBytes(32).toString('hex');
export function equal(a: unknown, b: unknown) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
export function getSession(id: string | undefined) {
  const session = id ? sessions.get(id) : undefined;
  if (session && session.expires > Date.now()) return session;
  if (id) sessions.delete(id);
  return null;
}
export const putSession = (id: string, session: Session) => sessions.set(id, session);
export const deleteSession = (id: string | undefined) => id ? sessions.delete(id) : false;
export function config() {
  const { GITHUB_CLIENT_ID: clientId, GITHUB_CLIENT_SECRET: clientSecret, GITHUB_APP_SLUG: appSlug, BASE_URL: origin } = process.env;
  if (!clientId || !clientSecret || !appSlug || !origin) throw new Error('GitHub App configuration is missing. See the setup instructions.');
  const base = new URL(origin);
  if (base.origin !== origin || (base.protocol !== 'https:' && !(base.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(base.hostname)))) throw new Error('BASE_URL must be an HTTPS origin or localhost HTTP origin.');
  return { clientId, clientSecret, appSlug, origin };
}
export const cookieOptions = (origin: string) => ({ httpOnly: true, sameSite: 'lax' as const, secure: origin.startsWith('https:'), path: '/', maxAge: 28800 });
export async function github(path: string, token: string) {
  const response = await fetch('https://api.github.com' + path, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'EniLoo' }, cache: 'no-store', signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`GitHub returned ${response.status}. Check access or sign in again.`);
  return response.json();
}
async function pages(path: string, token: string, key: string) {
  const results: { id: number; full_name: string }[] = [];
  for (let page = 1; page <= 100; page++) {
    const data = await github(`${path}?per_page=100&page=${page}`, token);
    const batch = data[key];
    if (!Array.isArray(batch)) throw new Error('Unexpected GitHub response.');
    results.push(...batch);
    if (batch.length < 100) return results;
  }
  throw new Error('Too many results; narrow the GitHub App installation.');
}
export async function repositories(token: string) {
  const installations = await pages('/user/installations', token, 'installations');
  const repos: Repository[] = [];
  for (const installation of installations) {
    const list = await pages(`/user/installations/${installation.id}/repositories`, token, 'repositories');
    repos.push(...list.map(repo => ({ id: repo.id, name: repo.full_name, installation: installation.id })));
  }
  return repos;
}

export type Issue = { number: number; title: string; body: string | null; html_url: string; state: string; pull_request?: unknown };
export async function openIssues(repo: Repository, token: string): Promise<Issue[]> {
  const data = await github(`/repos/${repo.name}/issues?state=open&per_page=100`, token);
  if (!Array.isArray(data)) throw new Error('Unexpected GitHub issue response.');
  return data.filter((issue: Issue) => !issue.pull_request);
}
export async function snapshotIssue(repo: Repository, number: number, token: string) {
  const details = await github(`/repos/${repo.name}`, token);
  if (details.id !== repo.id || typeof details.default_branch !== 'string' || !details.default_branch) throw new Error('Repository has changed or has no default branch.');
  const issue = await github(`/repos/${repo.name}/issues/${number}`, token);
  if (issue.number !== number || issue.pull_request || issue.state !== 'open' || typeof issue.title !== 'string') throw new Error('Issue is no longer available.');
  const branch = await github(`/repos/${repo.name}/commits/${encodeURIComponent(details.default_branch)}`, token);
  if (typeof branch.sha !== 'string' || !/^[0-9a-f]{40}$/.test(branch.sha)) throw new Error('Unable to pin the default branch commit.');
  return { issue: { number: issue.number, title: issue.title, body: issue.body, html_url: issue.html_url, state: issue.state, updated_at: issue.updated_at }, sha: branch.sha };
}
