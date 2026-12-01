import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { generatePlan, plan, rankFiles, renewLease, sandboxSmokeTest } from './worker.mjs';
process.env.SIE_CODE_MODEL = 'test/code-model';
test('SIE produces a complete plan from the issue and inspected files', async () => {
  const client = { chatCompletions: async request => {
    assert.equal(request.model, 'test/code-model');
    assert.match(request.messages[1].content, /login\.ts/);
    return { choices: [{ finish_reason: 'stop', message: { content: 'Inspect login and run tests.' } }] };
  } };
  assert.equal(await generatePlan({ title: 'Fix login' }, [{ path: 'login.ts', content: 'code' }], client), 'Inspect login and run tests.');
  await assert.rejects(generatePlan({}, [], { chatCompletions: async () => ({ choices: [{ finish_reason: 'length', message: { content: 'partial' } }] }) }), /complete implementation plan/);
});
test('planning retries a truncated response with more output tokens', async () => {
  const limits = [];
  const client = { chatCompletions: async request => {
    limits.push(request.max_completion_tokens);
    assert.ok(JSON.parse(request.messages[1].content).files[0].content.length <= 2000);
    return { choices: [{ finish_reason: limits.length === 1 ? 'length' : 'stop', message: { content: 'Plan' } }] };
  } };
  assert.equal(await generatePlan({ title: 'Fix' }, [{ path: 'x', content: 'x'.repeat(5000) }], client), 'Plan');
  assert.deepEqual(limits, [2048, 4096]);
});
test('lost lease triggers sandbox cancellation', async () => {
  let stopped = false;
  const stop = renewLease({ query: async () => ({ rowCount: 0 }) }, { id: 7, lease_token: 'token' }, 5, () => { stopped = true; });
  await new Promise(resolve => setTimeout(resolve, 15));
  await stop();
  assert.equal(stopped, true);
});
test('sandbox smoke test disables internet and cleans up on success and failure', async () => {
  let killed = 0;
  const create = async options => {
    assert.equal(options.allowInternetAccess, false);
    return { commands: { run: async () => ({ stdout: 'Sandbox is ready\n' }) }, kill: async () => { killed++; } };
  };
  assert.equal(await sandboxSmokeTest(create), 'Sandbox is ready');
  await assert.rejects(sandboxSmokeTest(async () => ({ commands: { run: async () => { throw new Error('failed'); } }, kill: async () => { killed++; } })), /failed/);
  assert.equal(killed, 2);
});
test('lease renewal is fenced by the job token and stops cleanly', async () => {
  const calls = [];
  const stop = renewLease({ query: async (...args) => { calls.push(args); return { rowCount: 1 }; } }, { id: 7, lease_token: 'token' }, 5);
  await new Promise(resolve => setTimeout(resolve, 25));
  await stop();
  assert.ok(calls.length > 0);
  assert.match(calls[0][0], /lease_token=\$2 AND lease_until > now\(\)/);
  assert.deepEqual(calls[0][1], [7, 'token']);
  const count = calls.length;
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(calls.length, count);
});
test('SIE ranks eligible paths before inspection', async () => {
  const snapshot = { title: 'Fix login' };
  const tree = [
    { type: 'blob', path: 'src/login.ts', sha: 'a', size: 100 },
    { type: 'blob', path: 'docs/auth.md', sha: 'b', size: 100 },
    { type: 'blob', path: 'large.ts', sha: 'c', size: 50001 }
  ];
  const client = { score: async (_model, query, items) => {
    assert.match(query.text, /Fix login/);
    assert.equal(items.length, 2);
    return { scores: [{ itemId: '1', rank: 0, score: 2 }, { itemId: '0', rank: 1, score: 1 }] };
  } };
  const files = await rankFiles(snapshot, tree, client);
  assert.deepEqual(files.map(file => file.path), ['docs/auth.md', 'src/login.ts']);
  assert.match(plan(snapshot, [{ path: files[0].path, content: 'login' }], ['login']), /matching lines 1/);
  await assert.rejects(rankFiles(snapshot, tree, { score: async () => ({ scores: [] }) }), /invalid ranking/);
});

test('worker checks identity and repository access before using credential', async () => {
  const { credential } = await import('./worker.mjs');
  const { createCipheriv, randomBytes } = await import('node:crypto');
  process.env.CREDENTIAL_ENCRYPTION_KEY = '02'.repeat(32);
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', Buffer.from(process.env.CREDENTIAL_ENCRYPTION_KEY, 'hex'), iv);
  const encrypted = Buffer.concat([iv, cipher.update('token'), cipher.final()]);
  const value = Buffer.concat([encrypted.subarray(0, 12), cipher.getAuthTag(), encrypted.subarray(12)]).toString('base64');
  const pool = { query: async () => ({ rows: [{ credential: value, installation_id: 4, repository_id: 9 }] }) };
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async url => ({ ok: true, json: async () => url.endsWith('/user') ? { id: 1 } : { repositories: [{ id: 9, full_name: 'a/b' }] } });
    assert.equal(await credential(pool, { requester: '1', repository: 'a/b' }), 'token');
    await assert.rejects(credential(pool, { requester: '2', repository: 'a/b' }), /authorization/);
    globalThis.fetch = async url => ({ ok: true, json: async () => url.endsWith('/user') ? { id: 1 } : { repositories: [] } });
    await assert.rejects(credential(pool, { requester: '1', repository: 'a/b' }), /revoked/);
  } finally { globalThis.fetch = original; }
});

test('planning uses the model selected for the run', async () => {
  let used;
  const client = { chatCompletions: async request => { used = request.model; return { choices: [{ finish_reason: 'stop', message: { content: 'Plan' } }] }; } };
  await generatePlan({ title: 'Test' }, [], client, 'test/selected');
  assert.equal(used, 'test/selected');
});
