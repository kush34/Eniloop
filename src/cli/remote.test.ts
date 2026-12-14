import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { startRemote } from './remote.ts';

test('machine relay registers, applies queued commands, and disconnects', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'eniloop-remote-'));
  const oldConfig = process.env.XDG_CONFIG_HOME, oldUrl = process.env.ENILOOP_URL, oldFetch = globalThis.fetch;
  process.env.XDG_CONFIG_HOME = dir; process.env.ENILOOP_URL = 'https://example.com';
  await mkdir(join(dir, 'eniloop'));
  await writeFile(join(dir, 'eniloop', 'auth.json'), JSON.stringify({ clientId: 'client', accessToken: 'token', login: 'user', id: 1 }));
  t.after(async () => { globalThis.fetch = oldFetch; if (oldConfig === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = oldConfig; if (oldUrl === undefined) delete process.env.ENILOOP_URL; else process.env.ENILOOP_URL = oldUrl; await rm(dir, { recursive: true, force: true }); });
  let disconnected = false;
  let received: (value: unknown) => void = () => {};
  const handled = new Promise(resolve => { received = resolve; });
  globalThis.fetch = async (url, init) => {
    if (String(url) === 'https://api.github.com/user') return Response.json({ login: 'user', id: 1 });
    const body = JSON.parse(String(init?.body)) as { action: string; snapshot?: unknown };
    if (body.action === 'register') return Response.json({ id: 'machine', secret: 'secret' });
    if (body.action === 'poll') { assert.deepEqual(body.snapshot, { sessions: [] }); return Response.json({ machines: [{ id: 'peer', name: 'Laptop', online: true, snapshot: { sessions: [] } }], commands: [{ id: '1', payload: { type: 'new' } }] }); }
    if (body.action === 'disconnect') { disconnected = true; return Response.json({ ok: true }); }
    throw new Error('Unexpected request');
  };
  let peerName = '';
  const connection = await startRemote(() => ({ sessions: [] }), command => received(command), error => { throw new Error(error); }, peers => { peerName = peers[0]?.name ?? ''; });
  assert.deepEqual(await handled, { type: 'new' });
  assert.equal(peerName, 'Laptop');
  connection.stop();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(disconnected, true);
});
