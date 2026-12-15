import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import pg from 'pg';

// Run against a disposable database containing migrate-remote-control.sql.
test('remote relay isolates owners and acknowledges commands', async t => {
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
  await putSession('test-cookie', { expires: Date.now() + 600000, token: 'test', userId: '1', csrf: 'csrf-test' });
  t.after(() => deleteSession('test-cookie'));
  const get = (token: string) => GET(new NextRequest('http://localhost:3000/api/remote', { headers: { Authorization: `Bearer ${token}` } }));
  const post = (body: object, token?: string) => POST(new NextRequest('http://localhost:3000/api/remote', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }));
  assert.equal((await get('invalid')).status, 401);
  const registered = await (await post({ action: 'register', name: 'test machine' }, 'owner')).json() as { id: string; secret: string };
  const { id, secret } = registered;
  const peer = await (await post({ action: 'register', name: 'second machine' }, 'owner')).json() as { id: string; secret: string };
  const outsider = await (await post({ action: 'register', name: 'other account' }, 'other')).json() as { id: string; secret: string };
  await post({ action: 'poll', id: peer.id, secret: peer.secret, snapshot: { sessions: [{ id: 'abcdef34', title: 'Peer session' }] } });
  assert.match(secret, /^[a-f0-9]{64}$/);
  const poll = (extra = {}) => post({ action: 'poll', id, secret, snapshot: { sessions: [{ id: 'abcdef12' }] }, ...extra });
  assert.equal((await poll({ secret: '0'.repeat(64) })).status, 404);
  assert.deepEqual((await (await get('other')).json()).machines.map((item: { id: string }) => item.id), [outsider.id]);
  const command = { type: 'input', session: 'abcdef12', text: 'hello', expected: '11111111-1111-4111-8111-111111111111' };
  const webPost = (origin: string, csrf: string) => POST(new NextRequest('http://localhost:3000/api/remote', { method: 'POST', headers: { cookie: 'eniloo=test-cookie', origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'command', id, command, csrf }) }));
  assert.equal((await webPost('https://attacker.invalid', 'csrf-test')).status, 401);
  assert.equal((await webPost('http://localhost:3000', 'wrong')).status, 401);
  assert.equal((await post({ action: 'command', id, command }, 'other')).status, 404);
  const queued = await (await post({ action: 'command', id, command }, 'owner')).json() as { id: string };
  const first = await (await poll()).json() as { commands: { id: string; payload: unknown }[]; machines: { id: string; snapshot: { sessions: { title: string }[] } }[] };
  assert.deepEqual(first.commands, [{ id: queued.id, payload: command }]);
  assert.deepEqual(first.machines.map(machine => machine.id), [peer.id]);
  assert.equal(first.machines[0].snapshot.sessions[0].title, 'Peer session');
  assert.equal((await (await poll()).json()).commands.length, 1);
  assert.equal((await (await poll({ ack: queued.id })).json()).commands.length, 0);
  assert.equal((await post({ action: 'command', id, command: { type: 'new', session: 'abcd1234', text: '/exit' } }, 'owner')).status, 400);
  const newTask = { type: 'new', session: 'abcd1234', text: 'Inspect this project' };
  const newQueued = await (await post({ action: 'command', id, command: newTask }, 'owner')).json() as { id: string };
  assert.deepEqual((await (await poll()).json()).commands, [{ id: newQueued.id, payload: newTask }]);
  for (const extra of [{ version: '9.9.9' }, { session: 'abcd1234' }]) assert.equal((await post({ action: 'command', id, command: { type: 'update', ...extra } }, 'owner')).status, 400);
  assert.equal((await post({ action: 'command', id, command: { type: 'update' } }, 'other')).status, 404);
  const updateQueued = await (await post({ action: 'command', id, command: { type: 'update' } }, 'owner')).json() as { id: string };
  assert.deepEqual((await (await poll({ ack: newQueued.id })).json()).commands, [{ id: updateQueued.id, payload: { type: 'update' } }]);
  await poll({ ack: updateQueued.id });
  const message = { type: 'message', session: 'abcdef12', text: 'continue later' };
  assert.equal((await post({ action: 'command', id, command: { ...message, text: '/exit' } }, 'owner')).status, 400);
  const queuedMessage = await (await post({ action: 'command', id, command: message }, 'owner')).json() as { id: string };
  const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try { await db.query("UPDATE remote_commands SET created_at=now() - interval '1 minute' WHERE id=$1", [queuedMessage.id]); }
  finally { await db.end(); }
  assert.deepEqual((await (await poll()).json()).commands, [{ id: queuedMessage.id, payload: message }]);
  assert.equal((await post({ action: 'disconnect', id, secret })).status, 200);
  assert.equal((await poll()).status, 404);
  await post({ action: 'disconnect', id: peer.id, secret: peer.secret });
  await post({ action: 'disconnect', id: outsider.id, secret: outsider.secret });
});
