import assert from 'node:assert/strict';
import test from 'node:test';
import pg from 'pg';
import { NextRequest } from 'next/server';

// Run with DATABASE_URL pointing to a disposable database containing schema.sql.
test('thread preferences isolate accounts and enforce browser CSRF', async t => {
  const originalFetch = globalThis.fetch;
  process.env.GITHUB_CLIENT_ID = 'test-client';
  process.env.GITHUB_CLIENT_SECRET = 'test-secret';
  process.env.GITHUB_APP_SLUG = 'test-app';
  process.env.BASE_URL = 'http://localhost:3000';
  process.env.CREDENTIAL_ENCRYPTION_KEY = 'a'.repeat(64);
  globalThis.fetch = async (_url, init) => {
    const data = JSON.parse(String(init?.body)) as { access_token: string };
    return data.access_token === 'invalid' ? new Response('', { status: 401 }) : Response.json({ user: { id: data.access_token === 'other' ? 2 : 1 } });
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const { GET, POST } = await import('./route.ts');
  const { cliSessionHash } = await import('../../../lib/cli-sessions.ts');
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

  const { putSession, deleteSession } = await import('../../../lib/github.ts');
  await putSession('thread-pref-test', { expires: Date.now() + 600000, token: 'test', userId: '1', csrf: 'csrf-test' });
  t.after(() => deleteSession('thread-pref-test'));
  const get = (token: string) => GET(new NextRequest('http://localhost:3000/api/thread-dispositions', { headers: cliHeaders(token) }));
  const post = (body: unknown, headers: Record<string, string>) => POST(new NextRequest('http://localhost:3000/api/thread-dispositions', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }));
  const key = `test:${Date.now()}`;
  const body = { key, disposition: { settled: true, version: 'v1' }, csrf: 'csrf-test' };
  assert.equal((await get('invalid')).status, 401);
  assert.equal((await post(body, { cookie: 'eniloo=thread-pref-test', origin: 'https://attacker.invalid' })).status, 401);
  assert.equal((await post({ ...body, csrf: 'wrong' }, { cookie: 'eniloo=thread-pref-test', origin: 'http://localhost:3000' })).status, 401);
  assert.equal((await post(body, { cookie: 'eniloo=thread-pref-test', origin: 'http://localhost:3000' })).status, 200);
  assert.deepEqual((await (await get('owner')).json()).dispositions[key], body.disposition);
  assert.equal((await (await get('other')).json()).dispositions[key], undefined);
  assert.equal((await post({ key, disposition: { settled: 'yes' } }, cliHeaders('owner'))).status, 400);
  assert.equal((await post({ key, disposition: { until: Date.now() + 60000 } }, cliHeaders('other'))).status, 200);
  assert.equal((await (await get('owner')).json()).dispositions[key].settled, true);
  assert.equal((await post({ key, disposition: { settled: false }, ifAbsent: true }, cliHeaders('owner'))).status, 200);
  assert.equal((await (await get('owner')).json()).dispositions[key].settled, true);
  const migratedKey = `${key}:migrated`;
  assert.equal((await post({ key: migratedKey, disposition: { until: 123 }, ifAbsent: true }, cliHeaders('owner'))).status, 200);
  assert.deepEqual((await (await get('owner')).json()).dispositions[migratedKey], { until: 123 });
  assert.equal((await post({ key, disposition: {}, ifAbsent: 'yes' }, cliHeaders('owner'))).status, 400);
});
