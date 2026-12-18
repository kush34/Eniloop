import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { NextRequest } from 'next/server';

test('CLI web thread API checks account and live repository access', async t => {
  const originalFetch = globalThis.fetch;
  process.env.GITHUB_CLIENT_ID = 'test-client';
  process.env.GITHUB_CLIENT_SECRET = 'test-secret';
  process.env.GITHUB_APP_SLUG = 'test-app';
  process.env.BASE_URL = 'http://localhost:3000';
  process.env.CREDENTIAL_ENCRYPTION_KEY = 'a'.repeat(64);
  process.env.SIE_BASE_URL = 'http://sie.test';
  process.env.SIE_CODE_MODEL = 'model';
  let repositoryAvailable = true;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('/applications/')) {
      const { access_token: token } = JSON.parse(String(init?.body)) as { access_token: string };
      return token === 'invalid' ? new Response('', { status: 401 }) : Response.json({ user: { id: token === 'other' ? 2 : 1 } });
    }
    if (url.includes('/user/installations/7/repositories')) return Response.json({ repositories: repositoryAvailable ? [{ id: 42, full_name: 'owner/repo' }] : [] });
    if (url.includes('/user/installations')) return Response.json({ installations: [{ id: 7 }] });
    if (url.endsWith('/repos/owner/repo/commits/main')) return Response.json({ sha: 'a'.repeat(40) });
    if (url.endsWith('/repos/owner/repo')) return Response.json({ id: 42, default_branch: 'main' });
    if (url.endsWith('/v1/models')) return Response.json({ models: [{ name: 'model', outputs: ['tokens'], capabilities: { tools: true } }] });
    if (url.endsWith('/v1/chat/completions')) return new Response('data: {"choices":[{"delta":{"content":"Test answer"}}]}\n\ndata: [DONE]\n\n');
    throw new Error(`Unexpected request: ${url}`);
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const { saveConnection } = await import('../../../../lib/connections.ts');
  const { createChat } = await import('../../../../lib/thread-chat.ts');
  const { GET, POST } = await import('./route.ts');
  const { cliSessionHash } = await import('../../../../lib/cli-sessions.ts');
  const sessionDb = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const tokens = new Map<string, string>();
  for (const [name, owner] of Object.entries({ owner: '1', other: '2' })) {
    const token = crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
    await sessionDb.query('INSERT INTO cli_sessions (token_hash, owner, device_id) VALUES ($1,$2,$3)', [cliSessionHash(token), owner, crypto.randomUUID()]);
    tokens.set(name, token);
  }
  t.after(async () => {
    await sessionDb.query('DELETE FROM cli_sessions WHERE token_hash=ANY($1)', [[...tokens.values()].map(cliSessionHash)]);
    await sessionDb.end();
  });
  const cliHeaders = (token: string) => ({ Authorization: `Bearer ${token}`, 'X-Eniloop-Cli-Session': tokens.get(token) ?? '0'.repeat(64) });

  const repo = { id: 42, name: 'owner/repo', installation: 7 };
  await saveConnection('1', 'owner', repo, 'token', Date.now() + 600000);
  await saveConnection('2', 'other', repo, 'token', Date.now() + 600000);
  const own = await createChat('1', repo, 'model', 'Private chat');
  const other = await createChat('2', repo, 'model', 'Other chat');
  const get = (token: string, query = '') => GET(new NextRequest(`http://localhost:3000/api/cli/threads${query}`, { headers: cliHeaders(token) }));
  const post = (token: string, body: unknown) => POST(new NextRequest('http://localhost:3000/api/cli/threads', { method: 'POST', headers: { ...cliHeaders(token), 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  assert.equal((await get('invalid')).status, 401);
  const list = await (await get('owner')).json() as { scope: string; threads: { id: string }[] };
  assert.equal(list.scope, '1:42');
  assert.ok(list.threads.some(thread => thread.id === `chat-${own}`));
  assert.ok(!list.threads.some(thread => thread.id === `chat-${other}`));
  assert.equal((await get('owner', `?kind=chat&id=${other}`)).status, 404);
  assert.equal((await get('owner', `?kind=chat&id=${own}`)).status, 200);
  assert.equal((await get('owner', `?repository_id=43`)).status, 403);
  assert.equal((await get('owner', `?repository_id=42&kind=chat&id=${own}`)).status, 200);
  assert.deepEqual((await (await get('owner', '?projects=1')).json()).projects, [{ id: 42, name: 'owner/repo' }]);
  assert.equal((await post('owner', { action: 'message', thread_id: `chat-${other}`, message: 'Hello' })).status, 404);
  const message = await post('owner', { action: 'message', thread_id: `chat-${own}`, message: 'Hello' });
  assert.equal((await message.json()).answer, 'Test answer');
  const detail = await (await get('owner', `?kind=chat&id=${own}`)).json() as { detail: { messages: { content: string }[] } };
  assert.deepEqual(detail.detail.messages.map(item => item.content), ['Hello', 'Test answer']);
  const requestKey = randomBytes(32).toString('hex');
  const started = await post('owner', { action: 'start', task: 'Inspect the project', request_key: requestKey });
  assert.equal(started.status, 200);
  const run = await started.json() as { id: string };
  const repeated = await post('owner', { action: 'start', task: 'Inspect the project', request_key: requestKey });
  assert.equal((await repeated.json()).id, run.id);
  assert.equal((await post('owner', { action: 'start', task: 'Different task', request_key: requestKey })).status, 409);
  const messageKey = randomBytes(32).toString('hex');
  assert.equal((await post('other', { action: 'send_agent', thread_id: run.id, message: 'hello', request_key: messageKey })).status, 404);
  assert.equal((await post('owner', { action: 'send_agent', thread_id: run.id, message: 'hello', request_key: messageKey })).status, 200);
  assert.equal((await post('owner', { action: 'send_agent', thread_id: run.id, message: 'hello', request_key: messageKey })).status, 200);
  assert.equal((await post('owner', { action: 'send_agent', thread_id: run.id, message: 'different', request_key: messageKey })).status, 409);
  assert.equal((await post('other', { action: 'stop', thread_id: run.id })).status, 409);
  const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const child = await db.query<{ id: string }>(`WITH child AS (INSERT INTO runs (request_key,requester,repository,issue_snapshot,base_sha)
    VALUES ($1,'1','owner/repo',$2,$3) RETURNING id) INSERT INTO jobs (run_id) SELECT id FROM child RETURNING run_id::text AS id`, [randomBytes(32).toString('hex'), JSON.stringify({ _eniloo_parent_run: run.id }), 'a'.repeat(40)]);
  assert.equal((await post('owner', { action: 'stop', thread_id: run.id })).status, 200);
  assert.equal((await db.query('SELECT status FROM runs WHERE id=$1', [child.rows[0].id])).rows[0].status, 'stopped');
  await db.end();
  repositoryAvailable = false;
  assert.equal((await get('owner')).status, 403);
});
