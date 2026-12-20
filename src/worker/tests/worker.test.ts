import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createCipheriv, randomBytes } from 'node:crypto';
import { SIEClient } from '@superlinked/sie-sdk';
import { Sandbox as E2BSandbox } from 'e2b';
import type { ChatMessage } from '@superlinked/sie-sdk';
import type { ChatClient, ChatReply } from '../agent/agent.ts';
import { dig, type HttpFetch, type IssueSnapshot } from '../runtime/shared.ts';
import { fakeDb, fakePool, reply } from './test-support.ts';
import { credential, generatePlan, modelGate, plan, rankFiles, renewLease, runJob, sandboxSmokeTest, scheduleWorkerTick, type Scorer, type TreeItem } from '../runtime/worker.ts';

const stop = (content: string): ChatReply => ({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }] });
const content = (message?: ChatMessage): string => typeof message?.content === 'string' ? message.content : '';
process.env.SIE_CODE_MODEL = 'test/code-model';
test('SIE produces a complete plan from the issue and inspected files', async () => {
  const client: ChatClient = { chatCompletions: async request => {
    assert.equal(request.model, 'test/code-model');
    assert.match(content(request.messages[1]), /login\.ts/);
    return stop('Inspect login and run tests.');
  } };
  assert.equal(await generatePlan({ title: 'Fix login' }, [{ path: 'login.ts', content: 'code' }], client), 'Inspect login and run tests.');
  await assert.rejects(generatePlan({}, [], { chatCompletions: async () => ({ choices: [{ finish_reason: 'length', message: { role: 'assistant', content: 'partial' } }] }) }), /complete implementation plan/);
});
test('planning retries a truncated response with more output tokens', async () => {
  const limits: (number | undefined)[] = [];
  const client: ChatClient = { chatCompletions: async request => {
    limits.push(request.max_completion_tokens);
    assert.ok(String(dig(JSON.parse(content(request.messages[1])), 'files', 0, 'content')).length <= 2000);
    return { choices: [{ finish_reason: limits.length === 1 ? 'length' : 'stop', message: { role: 'assistant', content: 'Plan' } }] };
  } };
  assert.equal(await generatePlan({ title: 'Fix' }, [{ path: 'x', content: 'x'.repeat(5000) }], client), 'Plan');
  assert.deepEqual(limits, [4096, 15000]);
});
test('a persisted webhook delivery schedules one worker tick after acknowledgment', async () => {
  const pool = fakePool(() => ({ rowCount: 0 }));
  let scheduled: (() => void | Promise<void>) | undefined;
  let runs = 0;
  scheduleWorkerTick(pool, task => { scheduled = task; }, async runPool => {
    assert.equal(runPool, pool);
    runs++;
  });
  assert.equal(runs, 0);
  assert.ok(scheduled);
  await scheduled();
  assert.equal(runs, 1);
});
test('external worker mode does not schedule a webhook worker tick', () => {
  const previous = process.env.WORKER_MODE;
  process.env.WORKER_MODE = 'external';
  try {
    let scheduled = false;
    scheduleWorkerTick(fakePool(() => ({ rowCount: 0 })), () => { scheduled = true; });
    assert.equal(scheduled, false);
  } finally {
    if (previous === undefined) delete process.env.WORKER_MODE;
    else process.env.WORKER_MODE = previous;
  }
});
test('lost lease triggers sandbox cancellation', async () => {
  let stopped = false;
  const halt = renewLease(fakeDb(() => ({ rowCount: 0 })), { id: 7, lease_token: 'token' }, 5, () => { stopped = true; });
  await new Promise(resolve => setTimeout(resolve, 15));
  await halt();
  assert.equal(stopped, true);
});
test('sandbox smoke test disables internet and cleans up on success and failure', async () => {
  let killed = 0;
  const create = async (options: { timeoutMs: number; allowInternetAccess: boolean }) => {
    assert.equal(options.allowInternetAccess, false);
    return { commands: { run: async () => ({ exitCode: 0, stdout: 'Sandbox is ready\n' }) }, kill: async () => { killed++; } };
  };
  assert.equal(await sandboxSmokeTest(create), 'Sandbox is ready');
  await assert.rejects(sandboxSmokeTest(async () => ({ commands: { run: async () => { throw new Error('failed'); } }, kill: async () => { killed++; } })), /failed/);
  assert.equal(killed, 2);
});
test('lease renewal is fenced by the job token and stops cleanly', async () => {
  const calls: [string, unknown[]][] = [];
  const halt = renewLease(fakeDb((sql, values) => { calls.push([sql, values]); return { rowCount: 1 }; }), { id: 7, lease_token: 'token' }, 5);
  await new Promise(resolve => setTimeout(resolve, 25));
  await halt();
  assert.ok(calls.length > 0);
  assert.match(calls[0][0], /lease_token=\$2 AND lease_until > now\(\)/);
  assert.deepEqual(calls[0][1], [7, 'token']);
  const count = calls.length;
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(calls.length, count);
});
test('SIE ranks eligible paths before inspection', async () => {
  const snapshot: IssueSnapshot = { title: 'Fix login' };
  const tree: TreeItem[] = [
    { type: 'blob', path: 'src/login.ts', sha: 'a', size: 100 },
    { type: 'blob', path: 'docs/auth.md', sha: 'b', size: 100 },
    { type: 'blob', path: 'large.ts', sha: 'c', size: 50001 }
  ];
  const client: Scorer = { score: async (_model, query, items) => {
    assert.match(String(query.text), /Fix login/);
    assert.equal(items.length, 2);
    return { scores: [{ itemId: '1', rank: 0, score: 2 }, { itemId: '0', rank: 1, score: 1 }] };
  } };
  const files = await rankFiles(snapshot, tree, client);
  assert.deepEqual(files.map(file => file.path), ['docs/auth.md', 'src/login.ts']);
  assert.match(plan(snapshot, [{ path: files[0].path, content: 'login' }], ['login']), /matching lines 1/);
  await assert.rejects(rankFiles(snapshot, tree, { score: async () => ({ scores: [] }) }), /invalid ranking/);
});

test('SIE batches repository paths and selects the five highest scores across requests', async t => {
  const previous = process.env.SIE_SCORE_BATCH_SIZE;
  t.after(() => {
    if (previous === undefined) delete process.env.SIE_SCORE_BATCH_SIZE;
    else process.env.SIE_SCORE_BATCH_SIZE = previous;
  });
  delete process.env.SIE_SCORE_BATCH_SIZE;

  const tree: TreeItem[] = Array.from({ length: 398 }, (_, index) => ({
    type: 'blob', path: `src/file-${index}.ts`, sha: 'a', size: 100,
  }));
  const sizes: number[] = [];
  const client: Scorer = { score: async (_model, _query, items) => {
    sizes.push(items.length);
    return { scores: [...items].reverse().map(({ id }, rank) => ({ itemId: String(id), rank, score: Number(id) })) };
  } };
  const snapshot = { title: 'Fix login' };
  const files = await rankFiles(snapshot, tree, client);
  assert.deepEqual(sizes, [100, 100, 100, 98]);
  assert.deepEqual(files.map(file => file.path), [397, 396, 395, 394, 393].map(index => `src/file-${index}.ts`));

  sizes.length = 0;
  process.env.SIE_SCORE_BATCH_SIZE = '3';
  await rankFiles(snapshot, tree.slice(0, 7), client);
  assert.deepEqual(sizes, [3, 3, 1]);
  process.env.SIE_SCORE_BATCH_SIZE = '0';
  await assert.rejects(rankFiles(snapshot, tree, client), /SIE_SCORE_BATCH_SIZE/);
});

const testCredentialKey = '02'.repeat(32);
function testCredential() {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', Buffer.from(testCredentialKey, 'hex'), iv);
  const encrypted = Buffer.concat([iv, cipher.update('token'), cipher.final()]);
  return { credential: Buffer.concat([encrypted.subarray(0, 12), cipher.getAuthTag(), encrypted.subarray(12)]).toString('base64'), installation_id: 4, repository_id: 9 };
}

test('worker checks identity and repository access before using credential', async () => {
  process.env.CREDENTIAL_ENCRYPTION_KEY = testCredentialKey;
  const pool = fakeDb(() => ({ rows: [testCredential()] }));
  const job = (requester: string) => ({ requester, repository: 'a/b', issue_snapshot: {} });
  const access = (repositories: unknown[]): HttpFetch => async url => reply(url.endsWith('/user') ? { id: 1 } : { repositories });
  assert.equal(await credential(pool, job('1'), access([{ id: 9, full_name: 'a/b' }])), 'token');
  await assert.rejects(credential(pool, job('2'), access([{ id: 9, full_name: 'a/b' }])), /authorization/);
  await assert.rejects(credential(pool, job('1'), access([])), /revoked/);
});

test('a slow plan checkpoints checkout before starting another sandbox', async t => {
  const oldSie = process.env.SIE_BASE_URL;
  const oldKey = process.env.CREDENTIAL_ENCRYPTION_KEY;
  process.env.SIE_BASE_URL = 'https://sie.example.test';
  process.env.CREDENTIAL_ENCRYPTION_KEY = testCredentialKey;
  t.after(() => {
    if (oldSie === undefined) delete process.env.SIE_BASE_URL;
    else process.env.SIE_BASE_URL = oldSie;
    if (oldKey === undefined) delete process.env.CREDENTIAL_ENCRYPTION_KEY;
    else process.env.CREDENTIAL_ENCRYPTION_KEY = oldKey;
  });
  let now = 1000000;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.endsWith('/user')) return new Response(JSON.stringify({ id: 1 }));
    assert.match(url, /\/user\/installations\/4\/repositories/);
    return new Response(JSON.stringify({ repositories: [{ id: 9, full_name: 'a/b' }] }));
  });
  t.mock.method(SIEClient.prototype, 'chatCompletions', async () => {
    now += 80000;
    return stop('Plan saved');
  });
  let checkpoint: unknown;
  const pool = fakePool((sql, values) => {
    if (sql.includes('FROM repository_connections')) return { rows: [testCredential()] };
    if (sql.includes('SET workflow_checkpoint=$3')) checkpoint = JSON.parse(String(values[2]));
    return { rowCount: 1 };
  });
  await runJob(pool, {
    id: 2, run_id: 3, lease_token: 'token', requester: '1', repository: 'a/b', base_sha: 'a'.repeat(40),
    issue_number: 1, issue_snapshot: {}, workflow_checkpoint: { agent: { phase: 'plan', files: [] } }
  }, now + 240000, true);
  assert.deepEqual(checkpoint, { agent: { phase: 'checkout' } });
});

test('direct tasks preserve changes without publishing and complete when no changes were made', async t => {
  t.mock.method(globalThis, 'fetch', async (url: string) => url.endsWith('/user')
    ? Response.json({ id: 1 })
    : Response.json({ repositories: [{ id: 9, full_name: 'a/b' }] }));
  t.mock.method(E2BSandbox, 'connect', async () => ({
    commands: { run: async () => ({ exitCode: 0, stdout: '' }) },
    files: { read: async () => patch },
    kill: async () => {}
  }) as unknown as E2BSandbox);
  const previous = { sie: process.env.SIE_BASE_URL, key: process.env.CREDENTIAL_ENCRYPTION_KEY, e2b: process.env.E2B_API_KEY };
  process.env.SIE_BASE_URL = 'https://sie.example.test';
  process.env.CREDENTIAL_ENCRYPTION_KEY = testCredentialKey;
  process.env.E2B_API_KEY = 'test';
  t.after(() => {
    for (const [key, value] of Object.entries({ SIE_BASE_URL: previous.sie, CREDENTIAL_ENCRYPTION_KEY: previous.key, E2B_API_KEY: previous.e2b })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  let patch = 'diff --git a/a b/a\n+change';
  const events: [string, string][] = [];
  let status = '';
  const pool = fakePool((sql, values) => {
    if (sql.includes('FROM repository_connections')) return { rows: [testCredential()] };
    if (sql.includes('INSERT INTO run_events')) events.push([String(values[2]), String(values[3])]);
    if (sql.includes('WITH released AS') && sql.includes("status='failed'")) status = 'failed';
    if (sql.includes('UPDATE runs SET status=$3')) status = String(values[2]);
    return { rowCount: 1 };
  });
  const job = {
    id: 2, run_id: 3, lease_token: 'token', requester: '1', repository: 'a/b', base_sha: 'a'.repeat(40),
    issue_number: null, issue_snapshot: { _eniloo_direct_task: true },
    workflow_checkpoint: { agent: { sandboxId: 'sandbox', summary: 'Done' } }
  };
  await runJob(pool, job, undefined, true);
  assert.ok(events.some(([kind, message]) => kind === 'diff' && message === patch));
  assert.ok(events.some(([kind, message]) => kind === 'progress' && message.includes('no pull request')));
  assert.ok(!events.some(([kind]) => kind === 'pull_request'));
  patch = 'diff --git a/a b/a\n' + '+line\n'.repeat(20000);
  events.length = 0;
  await runJob(pool, job, undefined, true);
  assert.ok(events.some(([kind, message]) => kind === 'diff' && message === patch), 'a patch over 16000 characters is stored whole');
  patch = '';
  events.length = 0;
  await runJob(pool, job, undefined, true);
  assert.ok(!events.some(([kind]) => kind === 'error'));
  assert.equal(status, 'completed');
  patch = 'diff --git a/a b/a\n+change';
  events.length = 0;
  await runJob(pool, { ...job, issue_number: 42, issue_snapshot: { _eniloo_no_pr: true } }, undefined, true);
  assert.ok(events.some(([kind, message]) => kind === 'diff' && message === patch));
  assert.ok(events.some(([kind, message]) => kind === 'progress' && message.includes('no pull request')));
  assert.ok(!events.some(([kind]) => kind === 'pull_request'));
  assert.equal(status, 'completed');
});

test('planning uses the model selected for the run', async () => {
  let used: string | undefined;
  const client: ChatClient = { chatCompletions: async request => { used = request.model; return stop('Plan'); } };
  await generatePlan({ title: 'Test' }, [], client, 'test/selected');
  assert.equal(used, 'test/selected');
});

test('coding jobs wait for the models without blocking the rest of the worker', async () => {
  let clock = 0, available = false, checks = 0;
  const gate = modelGate(async () => { checks++; if (!available) throw new Error('SIE is down'); }, 30000, () => clock);
  const log = console.error;
  console.error = () => {};
  try {
    assert.equal(await gate(), false);
    assert.equal(await gate(), false);
    assert.equal(checks, 1);
    clock = 30000;
    assert.equal(await gate(), false);
    assert.equal(checks, 2);
    assert.equal(gate.ready(), false);
    available = true;
    clock = 60000;
    assert.equal(await gate(), true);
    assert.equal(gate.ready(), true);
    available = false;
    assert.equal(await gate(), true);
    assert.equal(checks, 3);
  } finally { console.error = log; }
});
