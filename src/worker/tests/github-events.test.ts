import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { dispatchGithubComment, dispatchGithubIssue, mentionedWorkflow, processOneGithubDelivery } from '../github/github-events.ts';
import { dig, type HttpFetch } from '../runtime/shared.ts';
import { fakePool, reply } from './test-support.ts';
import type { Step, StepType, Workflow } from '../workflows/workflows.ts';

const payload = { repoId: 7, name: 'owner/repo', installation: 3, number: 5 };
const step = (id: string, type: StepType, config = ''): Step => ({ id, type, name: id, config, x: 0, y: 0 });
const definition: Workflow = { name: 'Fix issue', description: '', retries: 1, minutes: 10,
  nodes: [step('issue', 'trigger', 'github:opened:7:3'), step('agent', 'agent', 'Fix it')],
  edges: [{ from: 'issue', to: 'agent', port: 'next' }] };

test('workflow selection requires the exact bot mention and a workflow tag', () => {
  assert.equal(mentionedWorkflow('@eniloo[bot] please run #fix-issue', 'eniloo[bot]'), 'fix-issue');
  assert.equal(mentionedWorkflow('@eniloo #fix-issue', 'eniloo[bot]'), 'fix-issue');
  assert.equal(mentionedWorkflow('@eniloo-other #fix-issue', 'eniloo'), undefined);
  assert.equal(mentionedWorkflow('@other #fix-issue', 'eniloo[bot]'), undefined);
  assert.equal(mentionedWorkflow('@eniloo[bot] please investigate', 'eniloo[bot]'), undefined);
  assert.equal(mentionedWorkflow('@eniloo[bot]-other #fix-issue', 'eniloo[bot]'), undefined);
  assert.equal(mentionedWorkflow('@eniloo[bot] investigate #123 using #fix-issue', 'eniloo[bot]'), 'fix-issue');
  assert.equal(mentionedWorkflow('@eniloo #fix-issue', 'eniloo,eniloo-dev'), 'fix-issue');
  assert.equal(mentionedWorkflow('@eniloo-dev #fix-issue', 'eniloo,eniloo-dev'), 'fix-issue');
  assert.equal(mentionedWorkflow('@eniloo-other #fix-issue', 'eniloo,eniloo-dev'), undefined);
});

test('a workflow mention checks the sender and queues one pinned workflow per comment', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const saved = { ...process.env };
  Object.assign(process.env, { GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), SIE_CODE_MODEL: 'test', GITHUB_BOT_LOGIN: 'eniloo[bot]' });
  const keys = new Set<string>();
  let jobs = 0, senderAllowed = false;
  const pool = fakePool(() => ({ rows: [{ owner: '42', github_login: 'owner', id: 'workflow', version: 2, definition }] }), (sql, values) => {
    if (sql.includes('SELECT 1 FROM repository_connections')) return { rowCount: 1 };
    if (sql.includes('INSERT INTO runs')) {
      if (keys.has(String(values[0]))) return { rowCount: 0 };
      keys.add(String(values[0]));
      assert.equal(dig(JSON.parse(String(values[4])), '_eniloo_workflow', 'version'), 2);
      return { rows: [{ id: 1 }] };
    }
    if (sql.includes('INSERT INTO jobs')) jobs++;
    return { rowCount: 0 };
  });
  const request: HttpFetch = async url => reply(url.includes('/access_tokens') ? { token: 'token' } :
    url.endsWith('/issues/5') ? { number: 5, state: 'open', title: 'Fix' } :
    url.includes('/commits/') ? { sha: 'a'.repeat(40) } :
    url.includes('/collaborators/owner/') ? { user: { id: 42 }, permission: 'admin' } :
    url.includes('/collaborators/reviewer/') ? { user: { id: 10 }, permission: senderAllowed ? 'admin' : 'read' } :
    { id: 7, default_branch: 'main' });
  const comment = { ...payload, kind: 'comment' as const, commentId: 9, body: '@eniloo[bot] investigate #123 using #fix-issue please', senderId: 10, senderLogin: 'reviewer', pullRequest: false };
  try {
    await dispatchGithubComment(pool, comment, request);
    assert.equal(jobs, 0);
    senderAllowed = true;
    await dispatchGithubComment(pool, comment, request);
    await dispatchGithubComment(pool, comment, request);
    assert.equal(jobs, 1);
  } finally {
    for (const key of ['GITHUB_APP_ID', 'GITHUB_APP_PRIVATE_KEY', 'SIE_CODE_MODEL', 'GITHUB_BOT_LOGIN']) {
      if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
    }
  }
});

test('direct and workflow requests use the current issue or PR, referenced issues, and one result reply per run', async t => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const env = { GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), SIE_CODE_MODEL: 'test', GITHUB_BOT_LOGIN: 'eniloo' };
  for (const [key, value] of Object.entries(env)) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
  const rows = [{ owner: '10', github_login: 'reviewer', id: 'workflow', version: 3, definition }];
  const runs: { snapshot: Record<string, unknown>; sha: unknown }[] = [];
  let replies = 0, isPr = true, fork = false;
  const pool = fakePool(() => ({ rows }), (sql, args) => {
    if (sql.includes('SELECT 1 FROM repository_connections')) return { rowCount: 1 };
    if (sql.includes('INSERT INTO runs')) {
      runs.push({ snapshot: JSON.parse(String(args[4])), sha: args[5] });
      return { rows: [{ id: runs.length }] };
    }
    if (sql.includes('INSERT INTO github_deliveries')) replies++;
    return { rowCount: 1 };
  });
  const request: HttpFetch = async url => {
    if (url.includes('/access_tokens')) return reply({ token: 'token' });
    if (url.includes('/permission')) return reply({ user: { id: 10 }, permission: 'admin' });
    if (url.endsWith('/issues/5')) return reply({ number: 5, title: 'README', state: 'open', ...(isPr ? { pull_request: {} } : {}) });
    if (url.endsWith('/issues/123')) return reply({ number: 123, title: 'Header design', body: 'Add the logo' });
    if (url.endsWith('/pulls/5')) return reply({ state: 'open', base: { ref: 'main' }, head: { ref: 'docs/header', sha: 'b'.repeat(40), repo: { id: fork ? 8 : 7 } } });
    if (url.includes('/commits/')) return reply({ sha: 'a'.repeat(40) });
    return reply({ id: 7, default_branch: 'main' });
  };
  const comment = { ...payload, kind: 'comment' as const, commentId: 9, body: '@eniloo can you make the README header like the example in #123?', senderId: 10, senderLogin: 'reviewer', pullRequest: true };
  await dispatchGithubComment(pool, { ...comment, body: '@someone fix it' }, request);
  fork = true;
  await dispatchGithubComment(pool, comment, request);
  assert.equal(runs.length, 0);
  fork = false;
  await dispatchGithubComment(pool, comment, request);
  assert.equal(runs[0].sha, 'b'.repeat(40));
  assert.equal(runs[0].snapshot._eniloo_pr_branch, 'docs/header');
  assert.equal(runs[0].snapshot._eniloo_prompt, comment.body);
  assert.equal(runs[0].snapshot._eniloo_workflow, undefined);
  assert.deepEqual(runs[0].snapshot._eniloo_referenced_issues, [{ number: 123, title: 'Header design', body: 'Add the logo' }]);
  await dispatchGithubComment(pool, { ...comment, inline: true, path: 'README.md', body: '@eniloo #fix-issue' }, request);
  assert.equal(dig(runs[1].snapshot, '_eniloo_workflow', 'version'), 3);
  assert.equal(runs[1].snapshot._eniloo_comment_url, 'https://github.com/owner/repo/pull/5#discussion_r9');
  isPr = false;
  await dispatchGithubComment(pool, { ...comment, commentId: 10, pullRequest: false }, request);
  assert.equal(runs[2].sha, 'a'.repeat(40));
  assert.equal(runs[2].snapshot._eniloo_pr_branch, undefined);
  assert.equal(replies, 3);
});

test('issue delivery retry preserves the first run after a workflow version changes', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const before = { id: process.env.GITHUB_APP_ID, key: process.env.GITHUB_APP_PRIVATE_KEY, model: process.env.SIE_CODE_MODEL };
  process.env.GITHUB_APP_ID = '1';
  process.env.GITHUB_APP_PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  process.env.SIE_CODE_MODEL = 'test';
  let version = 1, jobs = 0;
  const runs = new Map<string, unknown>();
  const pool = fakePool(
    () => ({ rows: [{ owner: '42', github_login: 'test', id: 'workflow', version, definition }] }),
    (sql, values) => {
      if (sql.includes('SELECT 1 FROM repository_connections')) return { rowCount: 1 };
      if (sql.includes('INSERT INTO runs')) {
        const key = String(values[0]);
        if (runs.has(key)) return { rowCount: 0 };
        runs.set(key, JSON.parse(String(values[4])));
        return { rows: [{ id: 1 }] };
      }
      if (sql.includes('INSERT INTO jobs')) jobs++;
      return { rowCount: 0 };
    }
  );
  const request: HttpFetch = async url => {
    let body: unknown;
    if (url.includes('/access_tokens')) body = { token: 'token' };
    else if (url.endsWith('/issues/5')) body = { number: 5, state: 'open', title: 'Fix', body: '' };
    else if (url.includes('/commits/')) body = { sha: 'a'.repeat(40) };
    else if (url.includes('/collaborators/')) body = { user: { id: 42 }, permission: 'admin' };
    else body = { id: 7, default_branch: 'main' };
    return reply(body);
  };
  try {
    await dispatchGithubIssue(pool, payload, request);
    version = 2;
    await dispatchGithubIssue(pool, payload, request);
    assert.equal(jobs, 1);
    assert.equal(dig([...runs.values()][0], '_eniloo_workflow', 'version'), 1);
  } finally {
    for (const [key, value] of Object.entries({ GITHUB_APP_ID: before.id, GITHUB_APP_PRIVATE_KEY: before.key, SIE_CODE_MODEL: before.model })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test('a completed comment run replies once and skips a redelivery', async t => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const env = { GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() };
  for (const [key, value] of Object.entries(env)) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
  let posts = 0, completed = 0, posted = '', existing = false;
  const run = {
    requester: '42', repository: 'owner/repo', issue_number: 5, status: 'completed',
    issue_snapshot: { _eniloo_installation_id: 3, _eniloo_repository_id: 7, _eniloo_comment_url: 'https://github.com/owner/repo/pull/5#issuecomment-9' },
    summary: 'Updated the header.', pull: 'https://github.com/owner/repo/pull/5'
  };
  const pool = fakePool((sql) => {
    if (sql.includes('WITH next AS')) return { rowCount: 1, rows: [{ delivery_id: 'delivery', payload: { kind: 'comment-result', runId: 12 } }] };
    if (sql.includes('FROM runs r')) return { rows: [run] };
    if (sql.includes('repository_connections')) return { rows: [{ github_login: 'owner' }] };
    if (sql.includes('UPDATE github_deliveries SET completed_at')) { completed++; return { rowCount: 1 }; }
    return { rowCount: 1 };
  });
  const request: HttpFetch = async (url, options) => {
    if (url.includes('/access_tokens')) return reply({ token: 'token' });
    if (url.includes('/collaborators/')) return reply({ user: { id: 42 }, permission: 'admin' });
    if (url.endsWith('/owner/repo')) return reply({ id: 7 });
    if (options?.method === 'POST') { posts++; posted = String(JSON.parse(String(options.body)).body); return reply({}); }
    return reply(existing ? [{ performed_via_github_app: { id: 1 }, body: 'Updated the header.\n\n<!-- eniloo-run-12 -->' }] : []);
  };
  assert.equal(await processOneGithubDelivery(pool, request), true);
  assert.equal(posts, 1);
  assert.match(posted, /Updated the header\./);
  assert.match(posted, /https:\/\/github\.com\/owner\/repo\/pull\/5/);
  assert.match(posted, /<!-- eniloo-run-12 -->/);
  existing = true;
  assert.equal(await processOneGithubDelivery(pool, request), true);
  assert.equal(posts, 1);
  assert.equal(completed, 2);
});

test('a failed delivery is retained for retry', async () => {
  const calls: [string, unknown[]][] = [];
  const pool = fakePool((sql, values) => {
    calls.push([sql, values]);
    if (sql.includes('WITH next AS')) return { rowCount: 1, rows: [{ delivery_id: 'delivery', payload }] };
    if (sql.includes('SELECT latest.owner')) throw new Error('temporary database error');
    return { rowCount: 1 };
  });
  assert.equal(await processOneGithubDelivery(pool), true);
  const last = calls.at(-1);
  assert.ok(last);
  assert.match(last[0], /available_at=now/);
  assert.match(String(last[1][2]), /temporary database error/);
});
