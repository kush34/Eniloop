import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { startRemote } from './remote.ts';

test('machine relay registers, applies queued commands, and disconnects', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'eniloop-remote-'));
  const oldConfig = process.env.XDG_CONFIG_HOME, oldFetch = globalThis.fetch;
  process.env.XDG_CONFIG_HOME = dir;
  await mkdir(join(dir, 'eniloop'));
  await writeFile(join(dir, 'eniloop', 'auth.json'), JSON.stringify({ clientId: 'client', accessToken: 'token', login: 'user', id: 1 }));
  await writeFile(join(dir, 'eniloop', 'settings.json'), JSON.stringify({ remoteUrl: 'https://example.com' }));
  t.after(async () => { globalThis.fetch = oldFetch; if (oldConfig === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = oldConfig; await rm(dir, { recursive: true, force: true }); });
  let disconnected = false;
  let received: (value: unknown) => void = () => {};
  const handled = new Promise(resolve => { received = resolve; });
  globalThis.fetch = async (url, init) => {
    if (String(url) === 'https://api.github.com/user') return Response.json({ login: 'user', id: 1 });
    assert.equal(String(url), 'https://example.com/api/remote');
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

test('a slow command handler does not stop polling or run twice', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'eniloop-remote-'));
  const oldConfig = process.env.XDG_CONFIG_HOME, oldFetch = globalThis.fetch;
  process.env.XDG_CONFIG_HOME = dir;
  await mkdir(join(dir, 'eniloop'));
  await writeFile(join(dir, 'eniloop', 'auth.json'), JSON.stringify({ clientId: 'client', accessToken: 'token', login: 'user', id: 1 }));
  await writeFile(join(dir, 'eniloop', 'settings.json'), JSON.stringify({ remoteUrl: 'https://example.com' }));
  t.after(async () => { globalThis.fetch = oldFetch; if (oldConfig === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = oldConfig; await rm(dir, { recursive: true, force: true }); });
  const acks: (string | undefined)[] = [];
  let onPoll = () => {};
  const polled = async (count: number) => { while (acks.length < count) await new Promise<void>(resolve => { onPoll = resolve; }); };
  globalThis.fetch = async (url, init) => {
    if (String(url) === 'https://api.github.com/user') return Response.json({ login: 'user', id: 1 });
    const body = JSON.parse(String(init?.body)) as { action: string; ack?: string };
    if (body.action === 'register') return Response.json({ id: 'machine', secret: 'secret' });
    if (body.action === 'disconnect') return Response.json({ ok: true });
    acks.push(body.ack); onPoll();
    return Response.json({ commands: body.ack ? [] : [{ id: '1', payload: { type: 'new' } }] });
  };
  let calls = 0, finish = () => {};
  const connection = await startRemote(() => ({}), () => { calls++; return new Promise<void>(resolve => { finish = resolve; }); }, error => { throw new Error(error); });
  t.after(() => connection.stop());
  await polled(2);
  assert.equal(calls, 1);
  assert.equal(acks[1], undefined);
  finish();
  await polled(3);
  assert.equal(acks[2], '1');
  assert.equal(calls, 1);
});

async function relay(t: TestContext, reply: (body: Record<string, unknown>, count: number) => Response) {
  const dir = await mkdtemp(join(tmpdir(), 'eniloop-remote-'));
  const oldConfig = process.env.XDG_CONFIG_HOME, oldFetch = globalThis.fetch;
  process.env.XDG_CONFIG_HOME = dir;
  await mkdir(join(dir, 'eniloop'));
  await writeFile(join(dir, 'eniloop', 'auth.json'), JSON.stringify({ clientId: 'client', accessToken: 'token', login: 'user', id: 1 }));
  await writeFile(join(dir, 'eniloop', 'settings.json'), JSON.stringify({ remoteUrl: 'https://example.com' }));
  t.after(async () => { globalThis.fetch = oldFetch; if (oldConfig === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = oldConfig; await rm(dir, { recursive: true, force: true }); });
  // Run the poll timer at once, so these tests do not wait for real intervals.
  const realTimeout = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', ((callback: () => void, delay?: number) => realTimeout(callback, delay === 2000 ? 1 : delay)) as typeof setTimeout);
  const polls: Record<string, unknown>[] = [];
  globalThis.fetch = async (url, init) => {
    if (String(url) === 'https://api.github.com/user') return Response.json({ login: 'user', id: 1 });
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    if (body.action === 'register') return Response.json({ id: 'machine', secret: 'secret' });
    if (body.action === 'disconnect') return Response.json({ ok: true });
    polls.push(body);
    return reply(body, polls.length);
  };
  return { polls, until: async (count: number) => { while (polls.length < count) await new Promise(resolve => realTimeout(resolve, 1)); } };
}
const sent = (body: Record<string, unknown>) => body.snapshot === undefined ? body.snapshotVersion : 'full';

test('an unchanged snapshot is sent once, and again when it changes or the server asks', async t => {
  let text = 'one';
  const peer = { id: 'peer', name: 'Laptop', online: true };
  const { polls, until } = await relay(t, (body, count) => {
    if (count === 3) text = 'two';
    if (count === 5) return Response.json({ needSnapshot: true });
    const held = (body.peers as Record<string, string>).peer === 'p1';
    return Response.json({ commands: [], snapshotVersion: count < 4 ? 'v1' : 'v2', machines: [{ ...peer, snapshotVersion: 'p1', ...(held ? {} : { snapshot: { project: '/repo' } }) }] });
  });
  const seen: unknown[] = [];
  const connection = await startRemote(() => ({ sessions: [], project: text }), () => {}, error => { throw new Error(error); }, machines => { seen.push(machines[0]?.snapshot); });
  await until(7);
  await connection.stop();
  assert.deepEqual(polls.slice(0, 7).map(sent), ['full', 'v1', 'v1', 'full', 'v2', 'full', 'v2']);
  assert.equal((polls[5].snapshot as { project: string }).project, 'two');
  assert.deepEqual(polls[1].peers, { peer: 'p1' });
  assert.deepEqual(seen.slice(0, 3), Array(3).fill({ project: '/repo' }));
});

test('a server without heartbeats keeps getting full snapshots', async t => {
  const { polls, until } = await relay(t, () => Response.json({ commands: [], machines: [{ id: 'peer', name: 'Laptop', online: true, snapshot: {} }] }));
  const connection = await startRemote(() => ({ sessions: [] }), () => {}, error => { throw new Error(error); });
  await until(3);
  await connection.stop();
  assert.deepEqual(polls.slice(0, 3).map(sent), ['full', 'full', 'full']);
});

test('a server rolled back to before heartbeats gets the full snapshot at once', async t => {
  const { polls, until } = await relay(t, (body, count) => {
    if (body.snapshot === undefined) return Response.json({ error: 'Invalid snapshot.' }, { status: 400 });
    return Response.json({ commands: [], ...(count === 1 ? { snapshotVersion: 'v1' } : {}) });
  });
  const errors: string[] = [];
  const connection = await startRemote(() => ({ sessions: [] }), () => {}, error => { errors.push(error); });
  await until(4);
  await connection.stop();
  assert.deepEqual(polls.slice(0, 4).map(sent), ['full', 'v1', 'full', 'full']);
  assert.deepEqual(errors, []);
});
