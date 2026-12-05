import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { dispatchGithubComment, dispatchGithubIssue, mentionedWorkflow, processOneGithubDelivery } from './github-events.ts';
import { dig, type HttpFetch } from './shared.ts';
import { fakePool, reply } from './test-support.ts';
import type { Step, StepType, Workflow } from './workflows.ts';

const payload = { repoId: 7, name: 'owner/repo', installation: 3, number: 5 };
const step = (id: string, type: StepType, config = ''): Step => ({ id, type, name: id, config, x: 0, y: 0 });
const definition: Workflow = { name: 'Fix issue', description: '', retries: 1, minutes: 10,
  nodes: [step('issue', 'trigger', 'github:opened:7:3'), step('agent', 'agent', 'Fix it')],
  edges: [{ from: 'issue', to: 'agent', port: 'next' }] };

test('workflow selection requires the exact bot mention and a workflow tag', () => {
  assert.equal(mentionedWorkflow('@eniloo[bot] please run #fix-issue', 'eniloo[bot]'), 'fix-issue');
  assert.equal(mentionedWorkflow('@other #fix-issue', 'eniloo[bot]'), undefined);
  assert.equal(mentionedWorkflow('@eniloo[bot] please investigate', 'eniloo[bot]'), undefined);
  assert.equal(mentionedWorkflow('@eniloo[bot]-other #fix-issue', 'eniloo[bot]'), undefined);
  assert.equal(mentionedWorkflow('@eniloo[bot] investigate #123 using #fix-issue', 'eniloo[bot]'), 'fix-issue');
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
