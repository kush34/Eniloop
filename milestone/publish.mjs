import { execFile as execFileCallback } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFile = promisify(execFileCallback);

export async function autoMergeIssueMatches(job, token, label, request = fetch) {
  if (job.issue_number == null) return false;
  if (!/^[A-Za-z0-9_-][A-Za-z0-9_.-]*\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(job.repository) || !/^[1-9]\d*$/.test(String(job.issue_number))) throw new Error('Invalid auto-merge issue.');
  const response = await request(`https://api.github.com/repos/${job.repository}/issues/${job.issue_number}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'EniLoo-worker' }, signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('Unable to check the issue label.');
  const issue = await response.json();
  if (!Array.isArray(issue.labels)) throw new Error('Invalid issue label response.');
  return issue.state === 'open' && issue.labels.some(item => item.name === label);
}

// GitHub enforces its branch rules when auto-merge is enabled.
export async function enableAutoMerge(job, token, url, label, checkLease, request = fetch, maintainer, expectedTree) {
  if (!/^[A-Za-z0-9_-][A-Za-z0-9_.-]*\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(job.repository) || !/^[1-9]\d*$/.test(String(job.issue_number)) || typeof label !== 'string' || !label.trim()) throw new Error('Invalid auto-merge policy.');
  const prefix = `https://github.com/${job.repository}/pull/`;
  const number = url.startsWith(prefix) ? url.slice(prefix.length) : '';
  if (!/^[1-9]\d*$/.test(number)) throw new Error('Invalid pull request URL.');
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'EniLoo-worker', 'Content-Type': 'application/json' };
  const get = async path => {
    const response = await request(`https://api.github.com/repos/${job.repository}${path}`, { headers, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('Unable to verify auto-merge permissions or issue label.');
    return response.json();
  };
  const [repo, issue, pr] = await Promise.all([get(''), get(`/issues/${job.issue_number}`), get(`/pulls/${number}`)]);
  let allowed = repo.permissions?.admin || repo.permissions?.maintain;
  if (maintainer) {
    if (!/^[A-Za-z0-9-]{1,39}$/.test(maintainer)) throw new Error('Invalid maintainer identity.');
    const permission = await get(`/collaborators/${maintainer}/permission`);
    allowed = String(permission.user?.id) === String(job.requester) && (permission.permission === 'admin' || permission.role_name === 'maintain');
  }
  if (!allowed) throw new Error('Auto-merge requires current maintainer permission.');
  if (issue.state !== 'open' || !Array.isArray(issue.labels) || !issue.labels.some(item => item.name === label)) throw new Error(`Auto-merge skipped: issue must be open and have the ${label} label.`);
  if (pr.state !== 'open' || typeof pr.node_id !== 'string' || !/^[0-9a-f]{40}$/.test(pr.head?.sha || '') || pr.head?.ref !== `eniloo/run-${job.run_id}-${job.base_sha.slice(0, 12)}` || pr.head?.repo?.full_name !== job.repository || pr.base?.repo?.full_name !== job.repository || pr.base?.ref !== repo.default_branch) throw new Error('Pull request changed or is unavailable.');
  if (!/^[0-9a-f]{40}$/.test(expectedTree || '')) throw new Error('Verified workspace tree is unavailable.');
  const head = await get(`/git/commits/${pr.head.sha}`);
  if (head.tree?.sha !== expectedTree || head.parents?.length !== 1 || head.parents[0].sha !== job.base_sha) throw new Error('Pull request does not match the verified workspace.');
  const base = await get(`/branches/${encodeURIComponent(pr.base.ref)}`);
  if (base.commit?.sha !== job.base_sha) throw new Error('The base branch changed since verification; run the workflow again.');
  const method = repo.allow_merge_commit ? 'MERGE' : repo.allow_squash_merge ? 'SQUASH' : repo.allow_rebase_merge ? 'REBASE' : null;
  if (!method) throw new Error('The repository has no supported merge method enabled.');
  const graphql = async (query, variables, field) => {
    await checkLease();
    const response = await request('https://api.github.com/graphql', { method: 'POST', headers, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(15000) });
    const data = await response.json();
    if (field === 'enablePullRequestAutoMerge' && response.ok && data.errors?.length === 1 && data.errors[0].message === 'Pull request Pull request is in clean status') return false;
    if (!response.ok || data.errors?.length || data.data?.[field]?.pullRequest?.id !== pr.node_id) {
      const reason = data.errors?.map(error => error.message).filter(message => typeof message === 'string').join('; ').slice(0, 500);
      throw new Error(`GitHub could not enable auto-merge${reason ? `: ${reason}` : `. HTTP ${response.status}.`}`);
    }
    return true;
  };
  if (pr.draft) await graphql('mutation($id:ID!){markPullRequestReadyForReview(input:{pullRequestId:$id}){pullRequest{id}}}', { id: pr.node_id }, 'markPullRequestReadyForReview');
  const enabled = await graphql('mutation($id:ID!,$sha:GitObjectID!,$method:PullRequestMergeMethod!){enablePullRequestAutoMerge(input:{pullRequestId:$id,expectedHeadOid:$sha,mergeMethod:$method}){pullRequest{id}}}', { id: pr.node_id, sha: pr.head.sha, method }, 'enablePullRequestAutoMerge');
  if (!enabled) {
    const [current, branch] = await Promise.all([get(`/pulls/${number}`), get(`/branches/${encodeURIComponent(pr.base.ref)}`)]);
    if (branch.protected !== false || branch.commit?.sha !== job.base_sha || current.state !== 'open' || current.draft || current.mergeable !== true || current.mergeable_state !== 'clean' || current.head?.sha !== pr.head.sha || current.base?.ref !== pr.base.ref || current.base?.repo?.full_name !== job.repository) throw new Error('Pull request is no longer eligible for an immediate merge; the base branch may have changed.');
    await checkLease();
    const response = await request(`https://api.github.com/repos/${job.repository}/pulls/${number}/merge`, { method: 'PUT', headers, body: JSON.stringify({ sha: pr.head.sha, merge_method: method.toLowerCase() }), signal: AbortSignal.timeout(15000) });
    if (!response.ok || !(await response.json()).merged) throw new Error('GitHub could not merge the verified pull request.');
    return 'merged';
  }
  return 'enabled';
}

// Keep credentials on the worker and never expose Git's authenticated output.
export async function publish(job, token, patch, checkLease, request = fetch) {
  if (!/^[A-Za-z0-9_-][A-Za-z0-9_.-]*\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(job.repository) || !/^[0-9a-f]{40}$/.test(job.base_sha) || !/^\d+$/.test(String(job.run_id)) || (job.issue_number != null && !/^[1-9]\d*$/.test(String(job.issue_number)))) throw new Error('Invalid publication details.');
  const branch = `eniloo/run-${job.run_id}-${job.base_sha.slice(0, 12)}`;
  const message = job.issue_number == null ? `EniLoo run ${job.run_id}: implement task` : `EniLoo run ${job.run_id}: address issue #${job.issue_number}`;
  const pullUrl = pr => {
    const prefix = `https://github.com/${job.repository}/pull/`;
    if (typeof pr?.html_url !== 'string' || !pr.html_url.startsWith(prefix) || !/^\d+$/.test(pr.html_url.slice(prefix.length))) throw new Error('Unexpected pull request URL.');
    return pr.html_url;
  };
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'EniLoo-worker', 'Content-Type': 'application/json' };
  const api = async (path, options = {}) => request(`https://api.github.com/repos/${job.repository}${path}`, { ...options, headers, signal: AbortSignal.timeout(30000) });
  const findPull = async () => {
    const response = await api(`/pulls?state=${job.draft ? 'all' : 'open'}&head=${encodeURIComponent(job.repository.split('/')[0] + ':' + branch)}`);
    if (!response.ok) throw new Error(`Unable to check existing pull requests (HTTP ${response.status}).`);
    const pulls = await response.json();
    if (!Array.isArray(pulls)) throw new Error('Unexpected pull request response.');
    return pulls.find(pr => pr.head?.ref === branch && pr.head?.repo?.full_name === job.repository);
  };
  let pr = await findPull();
  if (pr) { await checkLease(); return pullUrl(pr); }
  let ref = await api(`/git/ref/heads/${branch}`);
  if (ref.status === 404) {
    const dir = await mkdtemp(join(tmpdir(), 'eniloo-publish-'));
    const env = { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader', GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}` };
    const repoDir = join(dir, 'repo');
    await mkdir(repoDir);
    const git = (...args) => execFile('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd: repoDir, env, timeout: 120000, maxBuffer: 1024 * 1024 });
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
      await git('push', '-q', `https://github.com/${job.repository}.git`, `HEAD:refs/heads/${branch}`);
    } catch (error) {
      if (error.message === 'Job lease lost.') throw error;
      throw new Error('Unable to create or push the run branch. Check GitHub Contents write permission and branch protections.');
    }
    finally { await rm(dir, { recursive: true, force: true }); }
  } else if (!ref.ok) throw new Error(`Unable to check the run branch (HTTP ${ref.status}).`);
  else {
    const data = await ref.json();
    if (!/^[0-9a-f]{40}$/.test(data.object?.sha || '')) throw new Error('Unexpected run branch response.');
    const commit = await api(`/git/commits/${data.object.sha}`);
    if (!commit.ok) throw new Error(`Unable to inspect the run branch (HTTP ${commit.status}).`);
    const details = await commit.json();
    if (details.message !== message || details.parents?.length !== 1 || details.parents[0].sha !== job.base_sha) throw new Error('Run branch already exists with unexpected contents.');
  }
  await checkLease();
  const repo = await api('');
  if (!repo.ok) throw new Error(`Unable to read repository settings (HTTP ${repo.status}).`);
  const base = (await repo.json()).default_branch;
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
