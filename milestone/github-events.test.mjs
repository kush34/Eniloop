import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { dispatchGithubIssue, processOneGithubDelivery } from './github-events.mjs';

const payload = { repoId: 7, name: 'owner/repo', installation: 3, number: 5 };
const step = (id, type, config = '') => ({ id, type, name: id, config, x: 0, y: 0 });
const definition = { name: 'Fix issue', description: '', retries: 1, minutes: 10,
  nodes: [step('issue', 'trigger', 'github:opened:7:3'), step('agent', 'agent', 'Fix it')],
  edges: [{ from: 'issue', to: 'agent', port: 'next' }] };

test('issue delivery retry preserves the first run after a workflow version changes', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const before = { id: process.env.GITHUB_APP_ID, key: process.env.GITHUB_APP_PRIVATE_KEY, model: process.env.SIE_CODE_MODEL };
  process.env.GITHUB_APP_ID = '1';
  process.env.GITHUB_APP_PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' });
  process.env.SIE_CODE_MODEL = 'test';
  let version = 1, jobs = 0;
  const runs = new Map();
  const client = {
    async query(sql, values) {
      if (sql.includes('SELECT 1 FROM repository_connections')) return { rowCount: 1 };
      if (sql.includes('INSERT INTO runs')) {
        if (runs.has(values[0])) return { rowCount: 0, rows: [] };
        runs.set(values[0], JSON.parse(values[4]));
        return { rowCount: 1, rows: [{ id: 1 }] };
      }
      if (sql.includes('INSERT INTO jobs')) jobs++;
      return { rowCount: 0, rows: [] };
    }, release() {}
  };
  const pool = {
    async query() { return { rows: [{ owner: '42', github_login: 'test', id: 'workflow', version, definition }] }; },
    async connect() { return client; }
  };
  const request = async url => {
    let body;
    if (url.includes('/access_tokens')) body = { token: 'token' };
    else if (url.endsWith('/issues/5')) body = { number: 5, state: 'open', title: 'Fix', body: '' };
    else if (url.includes('/commits/')) body = { sha: 'a'.repeat(40) };
    else if (url.includes('/collaborators/')) body = { user: { id: 42 }, permission: 'admin' };
    else body = { id: 7, default_branch: 'main' };
    return { ok: true, status: 200, json: async () => body };
  };
  try {
    await dispatchGithubIssue(pool, payload, request);
    version = 2;
    await dispatchGithubIssue(pool, payload, request);
    assert.equal(jobs, 1);
    assert.equal([...runs.values()][0]._eniloo_workflow.version, 1);
  } finally {
    for (const [key, value] of Object.entries({ GITHUB_APP_ID: before.id, GITHUB_APP_PRIVATE_KEY: before.key, SIE_CODE_MODEL: before.model })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test('a failed delivery is retained for retry', async () => {
  const calls = [];
  const pool = { async query(sql, values) {
    calls.push([sql, values]);
    if (sql.includes('WITH next AS')) return { rowCount: 1, rows: [{ delivery_id: 'delivery', payload }] };
    if (sql.includes('SELECT latest.owner')) throw new Error('temporary database error');
    return { rowCount: 1 };
  } };
  assert.equal(await processOneGithubDelivery(pool), true);
  assert.match(calls.at(-1)[0], /available_at=now/);
  assert.match(calls.at(-1)[1][2], /temporary database error/);
});
