import assert from 'node:assert/strict';
import test from 'node:test';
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
  const { putSession, deleteSession } = await import('../../../lib/github.ts');
  await putSession('thread-pref-test', { expires: Date.now() + 600000, token: 'test', userId: '1', csrf: 'csrf-test' });
  t.after(() => deleteSession('thread-pref-test'));
  const get = (token: string) => GET(new NextRequest('http://localhost:3000/api/thread-dispositions', { headers: { Authorization: `Bearer ${token}` } }));
  const post = (body: unknown, headers: Record<string, string>) => POST(new NextRequest('http://localhost:3000/api/thread-dispositions', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }));
  const key = `test:${Date.now()}`;
  const body = { key, disposition: { settled: true, version: 'v1' }, csrf: 'csrf-test' };
  assert.equal((await get('invalid')).status, 401);
  assert.equal((await post(body, { cookie: 'eniloo=thread-pref-test', origin: 'https://attacker.invalid' })).status, 401);
  assert.equal((await post({ ...body, csrf: 'wrong' }, { cookie: 'eniloo=thread-pref-test', origin: 'http://localhost:3000' })).status, 401);
  assert.equal((await post(body, { cookie: 'eniloo=thread-pref-test', origin: 'http://localhost:3000' })).status, 200);
  assert.deepEqual((await (await get('owner')).json()).dispositions[key], body.disposition);
  assert.equal((await (await get('other')).json()).dispositions[key], undefined);
  assert.equal((await post({ key, disposition: { settled: 'yes' } }, { Authorization: 'Bearer owner' })).status, 400);
  assert.equal((await post({ key, disposition: { until: Date.now() + 60000 } }, { Authorization: 'Bearer other' })).status, 200);
  assert.equal((await (await get('owner')).json()).dispositions[key].settled, true);
  assert.equal((await post({ key, disposition: { settled: false }, ifAbsent: true }, { Authorization: 'Bearer owner' })).status, 200);
  assert.equal((await (await get('owner')).json()).dispositions[key].settled, true);
  const migratedKey = `${key}:migrated`;
  assert.equal((await post({ key: migratedKey, disposition: { until: 123 }, ifAbsent: true }, { Authorization: 'Bearer owner' })).status, 200);
  assert.deepEqual((await (await get('owner')).json()).dispositions[migratedKey], { until: 123 });
  assert.equal((await post({ key, disposition: {}, ifAbsent: 'yes' }, { Authorization: 'Bearer owner' })).status, 400);
});
