import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import pg from 'pg';
import { encryptCredential, decryptCredential } from './connections.ts';
import { recentResults } from './recent-results.ts';

export type Repository = { id: number; name: string; installation: number; manageUrl?: string };
export type Session = { expires: number; refreshToken?: string; refreshExpires?: number; state?: string; token?: string; user?: string; userId?: string; csrf?: string; selected?: Repository };
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const sessionKey = (id: string) => createHash('sha256').update(id).digest('hex');
export const random = () => randomBytes(32).toString('hex');
export function equal(a: unknown, b: unknown) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
/** The GitHub user behind a CLI token that was issued to this app, or null. */
export async function bearerUser(authorization: string | null): Promise<string | null> {
  const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!token || token.length > 4096) return null;
  try {
    const { clientId, clientSecret } = config();
    const response = await fetch(`https://api.github.com/applications/${encodeURIComponent(clientId)}/token`, {
      method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', 'User-Agent': 'Eniloop' },
      body: JSON.stringify({ access_token: token }), signal: AbortSignal.timeout(15000), redirect: 'error', cache: 'no-store',
    });
    if (!response.ok) return null;
    const result = await response.json() as { user?: { id?: unknown } };
    const id = result.user?.id;
    return typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? String(id) : null;
  } catch { return null; }
}
export async function getSession(id: string | undefined): Promise<Session | null> {
  if (!id) return null;
  const result = await pool.query('SELECT data FROM auth_sessions WHERE id = $1 AND expires_at > now()', [sessionKey(id)]);
  if (!result.rows[0]) return null;
  const session = JSON.parse(decryptCredential(result.rows[0].data)) as Session;
  if (!session.refreshToken || session.expires > Date.now() + 60000) return session;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const current = await client.query('SELECT data FROM auth_sessions WHERE id = $1 AND expires_at > now() FOR UPDATE', [sessionKey(id)]);
    if (!current.rows[0]) { await client.query('COMMIT'); return null; }
    const latest = JSON.parse(decryptCredential(current.rows[0].data)) as Session;
    if (latest.expires > Date.now() + 60000) { await client.query('COMMIT'); return latest; }
    const { clientId, clientSecret } = config();
    const response = await fetch('https://github.com/login/oauth/access_token', { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, grant_type: 'refresh_token', refresh_token: latest.refreshToken }), signal: AbortSignal.timeout(15000) });
    const data = await response.json();
    if (!response.ok || !data.access_token || !data.refresh_token || !data.expires_in || !data.refresh_token_expires_in) throw new Error('Unable to refresh GitHub authorization.');
    latest.token = data.access_token; latest.refreshToken = data.refresh_token;
    latest.expires = Date.now() + data.expires_in * 1000;
    latest.refreshExpires = Date.now() + data.refresh_token_expires_in * 1000;
    await client.query('UPDATE auth_sessions SET data=$2, expires_at=to_timestamp($3 / 1000.0) WHERE id=$1', [sessionKey(id), encryptCredential(JSON.stringify(latest)), latest.refreshExpires]);
    if (latest.userId) await client.query('UPDATE repository_connections SET credential=$2, credential_expires_at=to_timestamp($3 / 1000.0), updated_at=now() WHERE github_user_id=$1', [latest.userId, encryptCredential(latest.token!), latest.expires]);
    await client.query('COMMIT');
    return latest;
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
}
export async function putSession(id: string, session: Session) {
  await pool.query('DELETE FROM auth_sessions WHERE expires_at <= now()');
  await pool.query('INSERT INTO auth_sessions (id, data, expires_at) VALUES ($1, $2, to_timestamp($3 / 1000.0)) ON CONFLICT (id) DO UPDATE SET data = $2, expires_at = to_timestamp($3 / 1000.0)', [sessionKey(id), encryptCredential(JSON.stringify(session)), session.refreshExpires ?? session.expires]);
}
export async function deleteSession(id: string | undefined) {
  if (id) await pool.query('DELETE FROM auth_sessions WHERE id = $1', [sessionKey(id)]);
}
export function config() {
  const { GITHUB_CLIENT_ID: clientId, GITHUB_CLIENT_SECRET: clientSecret, GITHUB_APP_SLUG: appSlug, BASE_URL: origin } = process.env;
  if (!clientId || !clientSecret || !appSlug || !origin) throw new Error('GitHub App configuration is missing. See the setup instructions.');
  const base = new URL(origin);
  if (base.origin !== origin || (base.protocol !== 'https:' && !(base.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(base.hostname)))) throw new Error('BASE_URL must be an HTTPS origin or localhost HTTP origin.');
  return { clientId, clientSecret, appSlug, origin };
}
export function githubAppInstallUrl(app: string) {
  const slug = /^(?:(?:https:\/\/)?github\.com\/apps\/)?([a-z0-9-]+)(?:\/installations\/new)?\/?$/i.exec(app.trim())?.[1];
  if (!slug) throw new Error('GITHUB_APP_SLUG must be a GitHub App slug or URL. See docs/SETUP.md.');
  return `https://github.com/apps/${slug}/installations/new`;
}
export const cookieOptions = (origin: string) => ({ httpOnly: true, sameSite: 'lax' as const, secure: origin.startsWith('https:'), path: '/', maxAge: 365 * 86400 });
export async function github(path: string, token: string, body?: Record<string, unknown>) {
  const response = await fetch('https://api.github.com' + path, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'EniLoo', ...(body && { 'Content-Type': 'application/json' }) },
    cache: 'no-store', signal: AbortSignal.timeout(15000),
    ...(body && { method: 'POST', body: JSON.stringify(body), redirect: 'error' }),
  });
  if (!response.ok) throw new Error(`GitHub returned ${response.status}. Check access or sign in again.`);
  return response.json();
}
async function pages<T>(path: string, token: string, key?: string, maxPages = 100) {
  const results: T[] = [];
  const separator = path.includes('?') ? '&' : '?';
  for (let page = 1; page <= maxPages; page++) {
    const data = await github(`${path}${separator}per_page=100&page=${page}`, token);
    const batch = key ? data[key] : data;
    if (!Array.isArray(batch)) throw new Error('Unexpected GitHub response.');
    results.push(...batch);
    if (batch.length < 100) return results;
  }
  throw new Error('Too many GitHub results.');
}
export async function repositories(token: string) {
  const installations = await pages<{ id: number; html_url?: string }>('/user/installations', token, 'installations');
  const repos: Repository[] = [];
  for (const installation of installations) {
    const manageUrl = typeof installation.html_url === 'string' && installation.html_url.startsWith('https://github.com/') ? installation.html_url : undefined;
    const list = await pages<{ id: number; full_name: string }>(`/user/installations/${installation.id}/repositories`, token, 'repositories');
    repos.push(...list.map(repo => ({ id: repo.id, name: repo.full_name, installation: installation.id, manageUrl })));
  }
  return repos;
}

const recentRepositories = recentResults<Repository[]>(Infinity);

/** Cache repository discovery for display until refreshed; access checks use repositories directly. */
export function displayedRepositories(token: string, refresh = false) {
  const key = sessionKey(token);
  if (refresh) recentRepositories.invalidate(key);
  return recentRepositories(key, () => repositories(token));
}

export async function verifyRepository(saved: Repository, token: string) {
  return (await repositories(token)).find(repo => repo.id === saved.id && repo.installation === saved.installation && repo.name === saved.name);
}

export async function repositoryLabels(repo: Repository, token: string): Promise<string[]> {
  return recentLabels(repositoryReadKey(repo, token), async () => {
    const labels = await pages<{ name: string }>(`/repos/${repo.name}/labels`, token);
    return labels.map(({ name }) => name).sort((a, b) => a.localeCompare(b));
  });
}

export type Issue = { number: number; title: string; body: string | null; html_url: string; state: string; pull_request?: unknown; labels?: ({ name?: string } | string)[]; user?: { login?: string } | null; created_at?: string; updated_at?: string };
const issueLabels = (issue: Issue) => (issue.labels ?? []).map(label => typeof label === 'string' ? label : label.name ?? '').filter(Boolean);
export type Ticket = { number: number; title: string; url: string; labels: string[]; state?: string; body?: string; author?: string; created?: string; updated?: string };
export function ticketSummary(repo: Repository, issue: Issue): Ticket {
  return { number: issue.number, title: issue.title, url: `https://github.com/${repo.name}/issues/${issue.number}`, labels: issueLabels(issue) };
}

/** What the composer needs to show an issue chip's hover card. */
export type IssueSummary = { number: number; title: string; state: string; body: string; labels: string[]; author: string; created: string; runs: number };
export function issueSummary(issue: Issue, runs: number): IssueSummary {
  return { number: issue.number, title: issue.title, state: issue.state, body: (issue.body ?? '').slice(0, 240), labels: issueLabels(issue), author: issue.user?.login ?? '', created: issue.created_at ?? '', runs };
}
const recentIssues = recentResults<Issue[]>();
const recentTickets = recentResults<Ticket[]>();
const recentAllTickets = recentResults<Ticket[]>();
const recentLabels = recentResults<string[]>();
const recentFiles = recentResults<string[]>();

function repositoryReadKey(repo: Repository, token: string) {
  return JSON.stringify([sessionKey(token), repo.installation, repo.id, repo.name]);
}

/** Issue suggestions for an already verified repository. */
export function openIssues(repo: Repository, token: string): Promise<Issue[]> {
  return recentIssues(repositoryReadKey(repo, token), async () => {
    const data = await github(`/repos/${repo.name}/issues?state=open&per_page=100`, token);
    if (!Array.isArray(data)) throw new Error('Unexpected GitHub issue response.');
    return data.filter((issue: Issue) => !issue.pull_request);
  });
}

export async function openTickets(repo: Repository, token: string): Promise<Ticket[]> {
  return recentTickets(repositoryReadKey(repo, token), async () => {
    const issues = await pages<Issue>(`/repos/${repo.name}/issues?state=open`, token);
    return issues.filter(issue => !issue.pull_request).map(issue => ticketSummary(repo, issue));
  });
}

export async function allTickets(repo: Repository, token: string): Promise<Ticket[]> {
  return recentAllTickets(repositoryReadKey(repo, token), async () => {
    const issues = await pages<Issue>(`/repos/${repo.name}/issues?state=all`, token, undefined, 10000);
    return issues.filter(issue => !issue.pull_request).map(issue => ({ ...ticketSummary(repo, issue), state: issue.state, body: issue.body ?? '', author: issue.user?.login ?? '', created: issue.created_at ?? '', updated: issue.updated_at ?? '' }));
  });
}

export async function createIssue(repo: Repository, token: string, draft: { title: string; body: string; labels: string[] }): Promise<Ticket> {
  const issue: Issue = await github(`/repos/${repo.name}/issues`, token, draft);
  if (!Number.isSafeInteger(issue?.number) || issue.number < 1 || typeof issue.title !== 'string' || issue.pull_request) {
    throw new Error('Unexpected GitHub issue response.');
  }
  recentIssues.invalidate(repositoryReadKey(repo, token));
  recentTickets.invalidate(repositoryReadKey(repo, token));
  recentAllTickets.invalidate(repositoryReadKey(repo, token));
  return ticketSummary(repo, issue);
}
/** File paths on the default branch, for `@file` suggestions in the composer. */
export function repositoryFiles(repo: Repository, token: string): Promise<string[]> {
  return recentFiles(repositoryReadKey(repo, token), async () => {
    const details = await github(`/repos/${repo.name}`, token);
    const tree = await github(`/repos/${repo.name}/git/trees/${encodeURIComponent(details.default_branch)}?recursive=1`, token);
    if (!Array.isArray(tree.tree)) throw new Error('Unexpected GitHub tree response.');
    return tree.tree.filter((item: { type: string }) => item.type === 'blob').map((item: { path: string }) => item.path);
  });
}
export async function snapshotDefaultBranch(repo: Repository, token: string): Promise<string> {
  const details = await github(`/repos/${repo.name}`, token);
  if (details.id !== repo.id || typeof details.default_branch !== 'string' || !details.default_branch) throw new Error('Repository has changed or has no default branch.');
  const branch = await github(`/repos/${repo.name}/commits/${encodeURIComponent(details.default_branch)}`, token);
  if (typeof branch.sha !== 'string' || !/^[0-9a-f]{40}$/.test(branch.sha)) throw new Error('Unable to pin the default branch commit.');
  return branch.sha;
}
export async function snapshotIssue(repo: Repository, number: number, token: string, allowClosed = false) {
  const details = await github(`/repos/${repo.name}`, token);
  if (details.id !== repo.id || typeof details.default_branch !== 'string' || !details.default_branch) throw new Error('Repository has changed or has no default branch.');
  const issue = await github(`/repos/${repo.name}/issues/${number}`, token);
  if (issue.number !== number || issue.pull_request || (issue.state !== 'open' && !(allowClosed && issue.state === 'closed')) || typeof issue.title !== 'string') throw new Error('Issue is no longer available.');
  const branch = await github(`/repos/${repo.name}/commits/${encodeURIComponent(details.default_branch)}`, token);
  if (typeof branch.sha !== 'string' || !/^[0-9a-f]{40}$/.test(branch.sha)) throw new Error('Unable to pin the default branch commit.');
  return { issue: { number: issue.number, title: issue.title, body: issue.body, html_url: issue.html_url, state: issue.state, updated_at: issue.updated_at }, sha: branch.sha };
}

// Pin feedback work to the reviewed PR rather than the repository default branch.
export async function feedbackPullHead(repo: Repository, pullUrl: string, token: string): Promise<string> {
  const prefix = `https://github.com/${repo.name}/pull/`;
  if (!pullUrl.startsWith(prefix) || !/^[1-9]\d*$/.test(pullUrl.slice(prefix.length))) throw new Error('Invalid source pull request.');
  const number = Number(pullUrl.slice(prefix.length));
  if (!Number.isSafeInteger(number)) throw new Error('Invalid source pull request.');
  const pull = await github(`/repos/${repo.name}/pulls/${number}`, token);
  if (pull.number !== number || pull.base?.repo?.id !== repo.id || pull.head?.repo?.id !== repo.id || typeof pull.head?.sha !== 'string' || !/^[0-9a-f]{40}$/.test(pull.head.sha)) throw new Error('Source pull request head is unavailable in the connected repository.');
  return pull.head.sha;
}

export async function canReviewRepository(repo: Repository, token: string) {
  const details = await github(`/repos/${repo.name}`, token);
  return details.id === repo.id && (details.permissions?.admin === true || details.permissions?.maintain === true);
}

const recentReviewerAccess = recentResults<boolean>();
/** Cache the display state only; rule changes still verify access directly. */
export function displayedCanReviewRepository(repo: Repository, token: string) {
  return recentReviewerAccess(repositoryReadKey(repo, token), () => canReviewRepository(repo, token));
}

export type PullRequestCheck = {
  id: string;
  name: string;
  status: 'queued' | 'running' | 'passed' | 'failed';
  duration: number | null;
  url?: string;
};
export type PullRequestView = {
  number: number;
  title: string;
  head: string;
  base: string;
  state: 'open' | 'closed' | 'merged';
  headSha: string;
  mergeable: boolean;
  mergeStatus: PullRequestMergeStatus;
  checks: PullRequestCheck[];
};

export type PullRequestMergeStatus = 'merged' | 'closed' | 'draft' | 'clean' | 'conflicts' | 'blocked' | 'behind' | 'unstable' | 'unmergeable' | 'unknown';

export function pullRequestMergeStatus(pr: { merged?: boolean; state?: string; draft?: boolean; mergeable?: boolean | null; mergeable_state?: string }): PullRequestMergeStatus {
  if (pr.merged) return 'merged';
  if (pr.state === 'closed') return 'closed';
  if (pr.draft) return 'draft';
  if (pr.mergeable == null) return 'unknown';
  if (pr.mergeable_state === 'dirty') return 'conflicts';
  if (pr.mergeable_state === 'blocked' || pr.mergeable_state === 'behind' || pr.mergeable_state === 'unstable') return pr.mergeable_state;
  if (pr.mergeable === false) return 'unmergeable';
  return pr.mergeable_state === 'clean' ? 'clean' : 'unknown';
}

const outcome = (status: unknown, conclusion: unknown): PullRequestCheck['status'] =>
  status === 'completed' ? (conclusion === 'success' || conclusion === 'neutral' || conclusion === 'skipped' ? 'passed' : 'failed') : status === 'in_progress' ? 'running' : 'queued';
const seconds = (start: unknown, end: unknown) => {
  const from = typeof start === 'string' ? Date.parse(start) : NaN;
  const to = typeof end === 'string' ? Date.parse(end) : NaN;
  return Number.isFinite(from) ? Math.max(0, (Number.isFinite(to) ? to : Date.now()) - from) / 1000 : null;
};
const jobBookkeeping = (name: string) => name === 'Set up job' || name === 'Complete job' || name.startsWith('Post ') || name.startsWith('Run actions/checkout@');

export async function pullRequestView(repo: Repository, pullUrl: string, token: string): Promise<PullRequestView | null> {
  const prefix = `https://github.com/${repo.name}/pull/`;
  if (!pullUrl.startsWith(prefix)) return null;
  const number = pullUrl.slice(prefix.length);
  if (!/^[1-9]\d*$/.test(number)) return null;
  const pr = await github(`/repos/${repo.name}/pulls/${number}`, token);
  if (pr.number !== Number(number) || pr.base?.repo?.id !== repo.id || pr.head?.repo?.id !== repo.id ||
      typeof pr.head?.sha !== 'string' || !/^[0-9a-f]{40}$/.test(pr.head.sha)) return null;
  const headSha = pr.head.sha;
  const [runs, combined] = await Promise.all([
    github(`/repos/${repo.name}/commits/${headSha}/check-runs?per_page=100`, token),
    github(`/repos/${repo.name}/commits/${headSha}/status`, token),
  ]);
  const workflowNames = new Map<string, Promise<string | null>>();
  const workflowName = (runId: string) => {
    if (!workflowNames.has(runId)) workflowNames.set(runId, github(`/repos/${repo.name}/actions/runs/${runId}`, token).then(run => typeof run.name === 'string' ? run.name : null, () => null));
    return workflowNames.get(runId)!;
  };
  const entries = await Promise.all((Array.isArray(runs.check_runs) ? runs.check_runs : []).map(async (check: { id?: number; name?: unknown; status?: unknown; conclusion?: unknown; started_at?: unknown; completed_at?: unknown; details_url?: unknown; html_url?: unknown }, index: number): Promise<PullRequestCheck[]> => {
    if (typeof check.name !== 'string') return [];
    const id = `check:${check.id ?? `index:${index}`}`;
    const url = typeof check.details_url === 'string' ? check.details_url : typeof check.html_url === 'string' ? check.html_url : undefined;
    const whole: PullRequestCheck = { id, name: check.name, status: outcome(check.status, check.conclusion), duration: seconds(check.started_at, check.completed_at), url };
    // An Actions job is expanded into its named steps, so lint, type check and tests show separately.
    const job = typeof check.details_url === 'string' ? /^https:\/\/github\.com\/[^/]+\/[^/]+\/actions\/runs\/(\d+)\/job\/(\d+)/.exec(check.details_url) : null;
    if (!job) return [whole];
    const [workflow, detail] = await Promise.all([workflowName(job[1]), github(`/repos/${repo.name}/actions/jobs/${job[2]}`, token).catch(() => null)]);
    const jobName = check.name.toLowerCase();
    const workflowLabel = workflow?.toLowerCase();
    const group = workflowLabel && workflowLabel !== jobName ? `${workflowLabel} / ${jobName}` : jobName;
    const steps: PullRequestCheck[] = [];
    for (const [stepIndex, step] of (Array.isArray(detail?.steps) ? detail.steps : []).entries()) {
      if (typeof step.name !== 'string') continue;
      const status = outcome(step.status, step.conclusion);
      if (status === 'passed' && jobBookkeeping(step.name)) continue;
      const number = Number.isInteger(step.number) ? step.number : undefined;
      steps.push({
        id: `${id}:step:${number ?? `index:${stepIndex}`}`, name: `${group} / ${step.name.toLowerCase()}`,
        status, duration: seconds(step.started_at, step.completed_at), url: url && number !== undefined ? `${url}#step:${number}:1` : url,
      });
    }
    if (!steps.length || (whole.status !== 'passed' && !steps.some(step => step.status === whole.status))) steps.push(whole);
    return steps;
  }));
  const checks = entries.flat();
  if (Array.isArray(combined.statuses)) for (const check of combined.statuses) {
    if (typeof check.context !== 'string') continue;
    checks.push({
      id: `status:${check.context}`,
      name: check.context.startsWith('Vercel') ? 'preview / deploy' : check.context,
      status: check.state === 'success' ? 'passed' : check.state === 'failure' || check.state === 'error' ? 'failed' : 'running',
      duration: null,
      url: typeof check.target_url === 'string' ? check.target_url : undefined,
    });
  }
  return {
    number: Number(number),
    title: typeof pr.title === 'string' ? pr.title : '',
    head: typeof pr.head?.ref === 'string' ? pr.head.ref : '',
    base: typeof pr.base?.ref === 'string' ? pr.base.ref : '',
    state: pr.merged === true ? 'merged' : pr.state === 'closed' ? 'closed' : 'open',
    headSha,
    mergeable: pr.mergeable === true && pr.mergeable_state === 'clean',
    mergeStatus: pullRequestMergeStatus(pr),
    checks,
  };
}

type ReviewMessage = { body?: string | null; path?: string; line?: number | null; pull_request_url?: string; issue_url?: string; commit_id?: string | null; original_commit_id?: string | null };
const sha = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value) ? value : 'unknown';

// Reads a PR review, PR comment or bug report (issue) link from the connected repository.
// `commit` is the commit GitHub ties the feedback to, or "unknown" when it can't be identified.
export async function reviewFeedback(repo: Repository, notes: string, token: string) {
  const link = notes.match(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:pull|issues)\/[^\s<>)\]]+/i)?.[0];
  if (!link) return;
  const url = new URL(link.replace(/[.,;]+$/, ''));
  const match = url.pathname.match(/^\/([\w.-]+\/[\w.-]+)\/(pull|issues)\/([1-9]\d{0,17})(?:\/[\w-]+)*\/?$/);
  if (!match || match[1].toLowerCase() !== repo.name.toLowerCase()) throw new Error('Use a pull request or issue link from the connected repository.');

  const repositoryPath = `/repos/${repo.name}`;
  const isPull = match[2] === 'pull';
  const pull = `${repositoryPath}/pulls/${match[3]}`;
  const issue = `${repositoryPath}/issues/${match[3]}`;
  const [, anchor, id] = /^#(pullrequestreview-|discussion_r|issuecomment-)([1-9]\d{0,17})$/.exec(url.hash) ?? [];
  if (!isPull && anchor && anchor !== 'issuecomment-') throw new Error('Unsupported issue link.');
  let messages: ReviewMessage[];
  let commit = 'unknown';
  if (anchor === 'pullrequestreview-') {
    const review = `${pull}/reviews/${id}`;
    const [summary, comments]: [ReviewMessage, ReviewMessage[]] = await Promise.all([github(review, token), github(`${review}/comments?per_page=30`, token)]);
    messages = [summary, ...comments];
    commit = sha(summary.commit_id);
  } else if (anchor === 'discussion_r' || anchor === 'issuecomment-') {
    const inline = anchor === 'discussion_r';
    const comment: ReviewMessage = await github(`${repositoryPath}/${inline ? 'pulls' : 'issues'}/comments/${id}`, token);
    const parent = inline ? comment.pull_request_url : comment.issue_url;
    if (parent?.toLowerCase() !== `https://api.github.com${inline ? pull : issue}`.toLowerCase()) throw new Error(`The comment belongs to a different ${isPull ? 'pull request' : 'issue'}.`);
    messages = [comment];
    if (inline) commit = sha(comment.original_commit_id ?? comment.commit_id);
  } else if (!isPull) {
    const [report, comments]: [ReviewMessage, ReviewMessage[]] = await Promise.all([github(issue, token), github(`${issue}/comments?per_page=30`, token)]);
    messages = [report, ...comments.slice(-2)];
  } else {
    const [reviews, inline, discussion]: ReviewMessage[][] = await Promise.all([
      github(`${pull}/reviews?per_page=100`, token),
      github(`${pull}/comments?sort=created&direction=desc&per_page=30`, token),
      github(`${issue}/comments?per_page=30`, token)
    ]);
    messages = [...reviews.filter(review => review.body?.trim()).slice(-3), ...inline.slice(0, 3), ...discussion.slice(-2)];
  }

  const excerpts = messages.flatMap(message => {
    const body = message.body?.replaceAll('\0', '').trim().slice(0, 800).toWellFormed();
    if (!body) return [];
    const path = message.path?.replaceAll('\0', '').slice(0, 300).toWellFormed();
    return [{ body, ...(path ? { path, line: message.line ?? undefined } : {}) }];
  }).slice(0, 8);
  if (!excerpts.length) throw new Error(`The linked ${isPull ? 'pull request has no readable review' : 'issue has no readable'} text.`);
  return { url: url.href, ...(isPull ? { pull: `https://github.com/${match[1]}/pull/${match[3]}` } : {}), commit, excerpts };
}
