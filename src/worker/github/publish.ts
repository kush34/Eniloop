import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dig, errorMessage, type HttpFetch, type HttpResponse, type Job } from '../runtime/shared.ts';
import { execWorkerGit } from '../sandbox/worker-git.ts';

// Git errors may contain credentials; expose only a safe message.
function branchPushError(): Error {
  return new Error('Unable to create or push the run branch. Check GitHub Contents write permission and branch protections.');
}

export async function autoMergeIssueMatches(job: Pick<Job, 'repository' | 'issue_number'>, token: string, label: string, request: HttpFetch = fetch): Promise<boolean> {
  if (job.issue_number == null) return false;
  if (!/^[A-Za-z0-9_-][A-Za-z0-9_.-]*\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(job.repository) || !/^[1-9]\d*$/.test(String(job.issue_number))) throw new Error('Invalid auto-merge issue.');
  const response = await request(`https://api.github.com/repos/${job.repository}/issues/${job.issue_number}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'EniLoo-worker' }, signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('Unable to check the issue label.');
  const issue = await response.json();
  const labels = dig(issue, 'labels');
  if (!Array.isArray(labels)) throw new Error('Invalid issue label response.');
  return dig(issue, 'state') === 'open' && labels.some(item => dig(item, 'name') === label);
}

// GitHub enforces its branch rules when auto-merge is enabled.
export async function enableAutoMerge(
  job: Pick<Job, 'repository' | 'issue_number' | 'run_id' | 'base_sha' | 'requester'>,
  token: string,
  url: string,
  label: string | null,
  checkLease: () => Promise<void>,
  request: HttpFetch = fetch,
  maintainer?: string,
  expectedTree?: string
): Promise<'merged' | 'enabled'> {
  if (!/^[A-Za-z0-9_-][A-Za-z0-9_.-]*\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(job.repository) || (job.issue_number === null ? label !== null : !/^[1-9]\d*$/.test(String(job.issue_number))) || (label !== null && (typeof label !== 'string' || !label.trim()))) throw new Error('Invalid auto-merge policy.');
  const prefix = `https://github.com/${job.repository}/pull/`;
  const number = url.startsWith(prefix) ? url.slice(prefix.length) : '';
  if (!/^[1-9]\d*$/.test(number)) throw new Error('Invalid pull request URL.');
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'EniLoo-worker', 'Content-Type': 'application/json' };
  const get = async (path: string): Promise<unknown> => {
    const response = await request(`https://api.github.com/repos/${job.repository}${path}`, { headers, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('Unable to verify auto-merge permissions or issue label.');
    return response.json();
  };
  const [repo, issue, pr] = await Promise.all([get(''), job.issue_number === null ? Promise.resolve(null) : get(`/issues/${job.issue_number}`), get(`/pulls/${number}`)]);
  let allowed = Boolean(dig(repo, 'permissions', 'admin') || dig(repo, 'permissions', 'maintain'));
  if (maintainer) {
    if (!/^[A-Za-z0-9-]{1,39}$/.test(maintainer)) throw new Error('Invalid maintainer identity.');
    const permission = await get(`/collaborators/${maintainer}/permission`);
    allowed = String(dig(permission, 'user', 'id')) === String(job.requester) && (dig(permission, 'permission') === 'admin' || dig(permission, 'role_name') === 'maintain');
  }
  if (!allowed) throw new Error('Auto-merge requires current maintainer permission.');
  const issueLabels = dig(issue, 'labels');
  if (job.issue_number !== null && (dig(issue, 'state') !== 'open' || (label !== null && (!Array.isArray(issueLabels) || !issueLabels.some(item => dig(item, 'name') === label))))) throw new Error(`Auto-merge skipped: issue must be open${label === null ? '' : ` and have the ${label} label`}.`);
  const nodeId = dig(pr, 'node_id'), headSha = dig(pr, 'head', 'sha'), baseRef = dig(pr, 'base', 'ref');
  if (dig(pr, 'state') !== 'open' || typeof nodeId !== 'string' || typeof headSha !== 'string' || !/^[0-9a-f]{40}$/.test(headSha) || dig(pr, 'head', 'ref') !== `eniloo/run-${job.run_id}-${job.base_sha.slice(0, 12)}` || dig(pr, 'head', 'repo', 'full_name') !== job.repository || dig(pr, 'base', 'repo', 'full_name') !== job.repository || typeof baseRef !== 'string' || baseRef !== dig(repo, 'default_branch')) throw new Error('Pull request changed or is unavailable.');
  if (!/^[0-9a-f]{40}$/.test(expectedTree || '')) throw new Error('Verified workspace tree is unavailable.');
  const head = await get(`/git/commits/${headSha}`);
  const parents = dig(head, 'parents');
  if (dig(head, 'tree', 'sha') !== expectedTree || !Array.isArray(parents) || parents.length !== 1 || dig(parents, 0, 'sha') !== job.base_sha) throw new Error('Pull request does not match the verified workspace.');
  const base = await get(`/branches/${encodeURIComponent(baseRef)}`);
  if (dig(base, 'commit', 'sha') !== job.base_sha) throw new Error('The base branch changed since verification; run the workflow again.');
  if (label === null && dig(base, 'protected') !== true) throw new Error('Automatic merge requires a protected base branch.');
  const method = dig(repo, 'allow_merge_commit') ? 'MERGE' : dig(repo, 'allow_squash_merge') ? 'SQUASH' : dig(repo, 'allow_rebase_merge') ? 'REBASE' : null;
  if (!method) throw new Error('The repository has no supported merge method enabled.');
  const graphql = async (query: string, variables: Record<string, string>, field: string): Promise<boolean> => {
    await checkLease();
    const response = await request('https://api.github.com/graphql', { method: 'POST', headers, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(15000) });
    const data = await response.json();
    const errors = dig(data, 'errors');
    const errorCount = Array.isArray(errors) ? errors.length : 0;
    if (field === 'enablePullRequestAutoMerge' && response.ok && Array.isArray(errors) && errors.length === 1 && dig(errors, 0, 'message') === 'Pull request Pull request is in clean status') return false;
    if (!response.ok || errorCount || dig(data, 'data', field, 'pullRequest', 'id') !== nodeId) {
      const reason = Array.isArray(errors) ? errors.map(error => dig(error, 'message')).filter(message => typeof message === 'string').join('; ').slice(0, 500) : '';
      throw new Error(`GitHub could not enable auto-merge${reason ? `: ${reason}` : `. HTTP ${response.status}.`}`);
    }
    return true;
  };
  if (dig(pr, 'draft')) await graphql('mutation($id:ID!){markPullRequestReadyForReview(input:{pullRequestId:$id}){pullRequest{id}}}', { id: nodeId }, 'markPullRequestReadyForReview');
  const enabled = await graphql('mutation($id:ID!,$sha:GitObjectID!,$method:PullRequestMergeMethod!){enablePullRequestAutoMerge(input:{pullRequestId:$id,expectedHeadOid:$sha,mergeMethod:$method}){pullRequest{id}}}', { id: nodeId, sha: headSha, method }, 'enablePullRequestAutoMerge');
  if (!enabled) {
    if (label === null) throw new Error('GitHub did not enable auto-merge; no direct merge was attempted.');
    const [current, branch] = await Promise.all([get(`/pulls/${number}`), get(`/branches/${encodeURIComponent(baseRef)}`)]);
    if (dig(branch, 'protected') !== false || dig(branch, 'commit', 'sha') !== job.base_sha || dig(current, 'state') !== 'open' || dig(current, 'draft') || dig(current, 'mergeable') !== true || dig(current, 'mergeable_state') !== 'clean' || dig(current, 'head', 'sha') !== headSha || dig(current, 'base', 'ref') !== baseRef || dig(current, 'base', 'repo', 'full_name') !== job.repository) throw new Error('Pull request is no longer eligible for an immediate merge; the base branch may have changed.');
    await checkLease();
    const response = await request(`https://api.github.com/repos/${job.repository}/pulls/${number}/merge`, { method: 'PUT', headers, body: JSON.stringify({ sha: headSha, merge_method: method.toLowerCase() }), signal: AbortSignal.timeout(15000) });
    if (!response.ok || !dig(await response.json(), 'merged')) throw new Error('GitHub could not merge the verified pull request.');
    return 'merged';
  }
  return 'enabled';
}

export async function mergePullRequest(
  repository: string,
  pullRequestUrl: string,
  token: string,
  maintainer: string,
  requesterId: string,
  request: HttpFetch = fetch,
): Promise<{ headSha: string }> {
  if (!/^[A-Za-z0-9_-][A-Za-z0-9_.-]*\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(repository)) throw new Error('Invalid repository.');
  const prefix = `https://github.com/${repository}/pull/`;
  const number = pullRequestUrl.startsWith(prefix) ? pullRequestUrl.slice(prefix.length) : '';
  if (!/^[1-9]\d*$/.test(number)) throw new Error('Invalid pull request URL.');
  if (!/^[A-Za-z0-9-]{1,39}$/.test(maintainer)) throw new Error('Invalid maintainer identity.');
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'EniLoo-worker', 'Content-Type': 'application/json' };
  const get = async (path: string): Promise<unknown> => {
    const response = await request(`https://api.github.com/repos/${repository}${path}`, { headers, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Unable to verify pull request (HTTP ${response.status}).`);
    return response.json();
  };
  const [repo, pr, permission] = await Promise.all([
    get(''), get(`/pulls/${number}`), get(`/collaborators/${maintainer}/permission`),
  ]);
  const allowed = String(dig(permission, 'user', 'id')) === requesterId &&
    (dig(permission, 'permission') === 'admin' || dig(permission, 'role_name') === 'maintain');
  if (!allowed) throw new Error('Only a repository maintainer can merge this pull request.');
  const headSha = dig(pr, 'head', 'sha'), baseRef = dig(pr, 'base', 'ref');
  if (dig(pr, 'state') !== 'open' || dig(pr, 'draft') || typeof headSha !== 'string' ||
      !/^[0-9a-f]{40}$/.test(headSha) || dig(pr, 'head', 'repo', 'full_name') !== repository ||
      dig(pr, 'base', 'repo', 'full_name') !== repository || typeof baseRef !== 'string') {
    throw new Error('Pull request is closed, draft, or unavailable.');
  }
  if (dig(pr, 'mergeable') !== true || dig(pr, 'mergeable_state') !== 'clean') {
    throw new Error('Pull request is not mergeable or required checks are not passing.');
  }
  const method = dig(repo, 'allow_merge_commit') ? 'MERGE' : dig(repo, 'allow_squash_merge') ? 'SQUASH' : dig(repo, 'allow_rebase_merge') ? 'REBASE' : null;
  if (!method) throw new Error('The repository has no supported merge method enabled.');
  const response = await request(`https://api.github.com/repos/${repository}/pulls/${number}/merge`, {
    method: 'PUT', headers, body: JSON.stringify({ sha: headSha, merge_method: method.toLowerCase() }), signal: AbortSignal.timeout(15000),
  });
  const data = await response.json();
  if (!response.ok || !dig(data, 'merged')) throw new Error('GitHub could not merge the pull request.');
  return { headSha };
}

// Keep credentials on the worker and never expose Git's authenticated output.
export async function publish(job: Job, token: string, patch: string, checkLease: () => Promise<void>, request: HttpFetch = fetch): Promise<string> {
  if (!/^[A-Za-z0-9_-][A-Za-z0-9_.-]*\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(job.repository) || !/^[0-9a-f]{40}$/.test(job.base_sha) || !/^\d+$/.test(String(job.run_id)) || (job.issue_number != null && !/^[1-9]\d*$/.test(String(job.issue_number)))) throw new Error('Invalid publication details.');
  const branch = job.issue_snapshot._eniloo_pr_branch ?? `eniloo/run-${job.run_id}-${job.base_sha.slice(0, 12)}`;
  const message = job.issue_snapshot._eniloo_pr_branch ? `EniLoo run ${job.run_id}: update PR #${job.issue_number}` : job.issue_number == null ? `EniLoo run ${job.run_id}: implement task` : `EniLoo run ${job.run_id}: address issue #${job.issue_number}`;
  const pullUrl = (pr: unknown): string => {
    const prefix = `https://github.com/${job.repository}/pull/`;
    const htmlUrl = dig(pr, 'html_url');
    if (typeof htmlUrl !== 'string' || !htmlUrl.startsWith(prefix) || !/^\d+$/.test(htmlUrl.slice(prefix.length))) throw new Error('Unexpected pull request URL.');
    return htmlUrl;
  };
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'EniLoo-worker', 'Content-Type': 'application/json' };
  const api = async (path: string, options: { method?: string; body?: string } = {}): Promise<HttpResponse> => request(`https://api.github.com/repos/${job.repository}${path}`, { ...options, headers, signal: AbortSignal.timeout(30000) });
  const findPull = async (): Promise<unknown> => {
    const response = await api(`/pulls?state=${job.draft ? 'all' : 'open'}&head=${encodeURIComponent(job.repository.split('/')[0] + ':' + branch)}`);
    if (!response.ok) throw new Error(`Unable to check existing pull requests (HTTP ${response.status}).`);
    const pulls = await response.json();
    if (!Array.isArray(pulls)) throw new Error('Unexpected pull request response.');
    return pulls.find(pr => dig(pr, 'head', 'ref') === branch && dig(pr, 'head', 'repo', 'full_name') === job.repository);
  };
  const verifyTarget = async () => {
    const [result, repo] = await Promise.all([api(`/pulls/${job.issue_number}`), api('')]);
    if (!result.ok || !repo.ok) throw new Error('Unable to verify the target pull request.');
    const target = await result.json(), defaultBranch = dig(await repo.json(), 'default_branch');
    if (dig(target, 'state') !== 'open' || dig(target, 'head', 'ref') !== branch || dig(target, 'head', 'repo', 'full_name') !== job.repository ||
        typeof defaultBranch !== 'string' || branch === defaultBranch || branch === dig(target, 'base', 'ref')) throw new Error('The target pull request or its branch changed.');
    return target;
  };
  const push = async (expectedHead?: string) => {
    const dir = await mkdtemp(join(tmpdir(), 'eniloo-publish-'));
    const env = { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader', GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}` } as unknown as NodeJS.ProcessEnv;
    const repoDir = join(dir, 'repo');
    await mkdir(repoDir);
    const git = (...args: string[]) => execWorkerGit(['-c', 'core.hooksPath=/dev/null', ...args], { cwd: repoDir, env, timeout: 120000, maxBuffer: 1024 * 1024 });
    try {
      await git('init', '-q');
      await git('fetch', '-q', `https://github.com/${job.repository}.git`, job.base_sha);
      await git('checkout', '-q', '--detach', job.base_sha);
      const patchPath = join(dir, 'change.patch');
      await writeFile(patchPath, patch);
      await git('apply', '--index', '--binary', patchPath);
      await rm(patchPath);
      await git('-c', 'user.name=EniLoo', '-c', 'user.email=eniloo@users.noreply.github.com', 'commit', '-q', '-m', message);
      await checkLease();
      if (expectedHead) await verifyTarget();
      await git('push', '-q', ...(expectedHead ? [`--force-with-lease=refs/heads/${branch}:${expectedHead}`] : []), `https://github.com/${job.repository}.git`, `HEAD:refs/heads/${branch}`);
    } catch (error) {
      if (errorMessage(error) === 'Job lease lost.') throw error;
      throw branchPushError();
    }
    finally { await rm(dir, { recursive: true, force: true }); }
  };
  if (job.issue_snapshot._eniloo_pr_branch) {
    const target = await verifyTarget();
    const head = dig(target, 'head', 'sha');
    if (head === job.base_sha) {
      await push(job.base_sha);
    } else {
      if (typeof head !== 'string' || !/^[0-9a-f]{40}$/.test(head)) throw new Error('Invalid pull request head.');
      const result = await api(`/git/commits/${head}`);
      const commit = result.ok ? await result.json() : null;
      if (dig(commit, 'message') !== message || dig(commit, 'parents', 0, 'sha') !== job.base_sha || dig(commit, 'parents', 1)) throw new Error('The pull request head changed since the comment was queued.');
    }
    return pullUrl(target);
  }
  let pr: unknown = await findPull();
  if (pr) { await checkLease(); return pullUrl(pr); }
  const ref = await api(`/git/ref/heads/${branch}`);
  if (ref.status === 404) {
    await push();
  } else if (!ref.ok) throw new Error(`Unable to check the run branch (HTTP ${ref.status}).`);
  else {
    const objectSha = dig(await ref.json(), 'object', 'sha');
    if (typeof objectSha !== 'string' || !/^[0-9a-f]{40}$/.test(objectSha)) throw new Error('Unexpected run branch response.');
    const commit = await api(`/git/commits/${objectSha}`);
    if (!commit.ok) throw new Error(`Unable to inspect the run branch (HTTP ${commit.status}).`);
    const details = await commit.json();
    const parents = dig(details, 'parents');
    if (dig(details, 'message') !== message || !Array.isArray(parents) || parents.length !== 1 || dig(parents, 0, 'sha') !== job.base_sha) throw new Error('Run branch already exists with unexpected contents.');
  }
  await checkLease();
  const repo = await api('');
  if (!repo.ok) throw new Error(`Unable to read repository settings (HTTP ${repo.status}).`);
  const base = dig(await repo.json(), 'default_branch');
  if (typeof base !== 'string' || !base) throw new Error('Repository has no default branch.');
  await checkLease();
  const title = String(job.issue_snapshot?.title || 'Task').replace(/[\r\n]+/g, ' ').slice(0, 180);
  const created = await api('/pulls', { method: 'POST', body: JSON.stringify({ title: job.issue_number == null ? title : `Address issue #${job.issue_number}: ${title}`, head: branch, base, ...(job.draft ? { draft: true } : {}), body: `${job.issue_number == null ? '' : `Fixes #${job.issue_number}.\n\n`}Generated by EniLoo run ${job.run_id}. Please review the changes and checks.` }) });
  if (!created.ok) {
    pr = await findPull();
    if (pr) { await checkLease(); return pullUrl(pr); }
    throw new Error(`Unable to create pull request (HTTP ${created.status}). Check Pull requests write permission.`);
  }
  pr = await created.json();
  return pullUrl(pr);
}
