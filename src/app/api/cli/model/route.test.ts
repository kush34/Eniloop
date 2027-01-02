import assert from 'node:assert/strict';
import test from 'node:test';
import pg from 'pg';
import { NextRequest } from 'next/server';

// Run against a disposable database containing schema.sql.
test('CLI model access needs a valid sign-in and a connected repository', async t => {
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, { GITHUB_CLIENT_ID: 'test-client', GITHUB_CLIENT_SECRET: 'test-secret', GITHUB_APP_SLUG: 'test-app', BASE_URL: 'http://localhost:3000', CREDENTIAL_ENCRYPTION_KEY: 'a'.repeat(64), SIE_BASE_URL: 'http://sie.test', SIE_API_KEY: 'server-key', SIE_CODE_MODEL: 'coder' });
  const forwarded: Record<string, unknown>[] = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith('https://api.github.com/')) {
      const { access_token } = JSON.parse(String(init?.body)) as { access_token: string };
      return access_token === 'invalid' ? new Response('', { status: 401 }) : Response.json({ user: { id: access_token === 'stranger' ? 900002 : 900001 } });
    }
    if (String(url) === 'http://sie.test/v1/models') return Response.json({ models: [
      { name: 'other', state: 'ready', outputs: ['tokens'], capabilities: { tools: true } },
      { name: 'coder', state: 'ready', outputs: ['tokens'], context_length: 100000, capabilities: { tools: true }, last_error: 'private detail' },
      { name: 'embedder', state: 'ready', outputs: ['dense'] },
    ] });
    assert.equal(String(url), 'http://sie.test/v1/chat/completions');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer server-key');
    const input = JSON.parse(String(init?.body)); forwarded.push(input);
    if (input.stream) return new Response('data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
    return Response.json({ choices: [{ message: { role: 'assistant', content: 'Ready' } }] });
  };
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  t.after(async () => { globalThis.fetch = originalFetch; await pool.query("DELETE FROM repository_connections WHERE github_user_id='900001'"); await pool.end(); });
  const { GET, POST } = await import('./route.ts');
  const { cliSessionHash } = await import('../../../../lib/cli-sessions.ts');
  const sessionDb = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const tokens = new Map<string, string>();
  for (const [name, owner] of Object.entries({ owner: '900001', stranger: '900002' })) {
    const token = crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
    await sessionDb.query('INSERT INTO cli_sessions (token_hash, owner, device_id) VALUES ($1,$2,$3)', [cliSessionHash(token), owner, crypto.randomUUID()]);
    tokens.set(name, token);
  }
  t.after(async () => {
    await sessionDb.query('DELETE FROM cli_sessions WHERE token_hash=ANY($1)', [[...tokens.values()].map(cliSessionHash)]);
    await sessionDb.end();
  });
  const cliHeaders = (token: string) => ({ Authorization: `Bearer ${token}`, 'X-Eniloop-Cli-Session': tokens.get(token) ?? '0'.repeat(64) });

  const { saveConnection } = await import('../../../../lib/connections.ts');
  await saveConnection('900001', 'someone', { id: 1, name: 'owner/repo', installation: 1 }, 'token', Date.now() + 600000);
  const url = 'http://localhost:3000/api/cli/model';
  const get = (token?: string) => GET(new NextRequest(url, { headers: token ? cliHeaders(token) : {} }));
  const post = (body: unknown, token = 'owner') => POST(new NextRequest(url, { method: 'POST', headers: cliHeaders(token), body: typeof body === 'string' ? body : JSON.stringify(body) }));
  const messages = [{ role: 'user', content: 'hello' }];

  assert.equal((await get()).status, 401);
  assert.equal((await get('invalid')).status, 401);
  assert.equal((await get('stranger')).status, 403);
  assert.equal((await post({ model: 'coder', messages }, 'stranger')).status, 403);
  const listed = await (await get('owner')).json() as { default: string; models: { name: string; last_error?: string; contextLength?: number }[] };
  assert.equal(listed.default, 'coder');
  assert.deepEqual(listed.models.map(model => model.name), ['other', 'coder']);
  assert.equal(listed.models[1].last_error, undefined);
  assert.equal(listed.models[1].contextLength, 100000);

  assert.equal((await post('not json')).status, 400);
  assert.equal((await post({ model: 'coder', messages: [] })).status, 400);
  assert.equal((await post({ model: 'embedder', messages })).status, 400);
  assert.equal((await post({ model: 'coder', messages: [{ role: 'user', content: 'x'.repeat(1024 * 1024) }] })).status, 413);
  assert.equal(forwarded.length, 0);
  const reply = await post({ model: 'coder', messages, max_completion_tokens: 10_000_000, base_url: 'http://attacker.invalid' });
  assert.equal(reply.status, 200);
  assert.equal((await reply.json()).choices[0].message.content, 'Ready');
  assert.deepEqual(forwarded, [{ model: 'coder', messages, max_completion_tokens: 32000, stream: false }]);
  const stream = await post({ model: 'coder', messages, stream: true });
  assert.equal(stream.headers.get('content-type'), 'text/event-stream');
  assert.equal(await stream.text(), 'data: [DONE]\n\n');
  assert.equal(forwarded[1].stream, true);
  assert.deepEqual((forwarded[1] as Record<string, unknown>).stream_options, { include_usage: true });
});
