import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createExecutor, redirect, type ExecResult } from './machine-exec.ts';

const box = '3f2b8c4e-9a1d-4e6f-8b7a-1c2d3e4f5a6b';
async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'eniloop-exec-'));
  const results = new Map<string, ExecResult>();
  const waiting = new Map<string, () => void>();
  const executor = createExecutor(async (id, result) => { results.set(id, result); waiting.get(id)?.(); }, root);
  let next = 0;
  const send = async (op: unknown, target = box) => {
    const id = String(++next);
    const done = new Promise<void>(resolve => { waiting.set(id, resolve); });
    executor.submit([{ id, box: target, op }]);
    await done;
    return results.get(id)!;
  };
  return { root, send, executor, cleanup: () => rm(root, { recursive: true, force: true }) };
}

test('worker paths are redirected into the workflow directory', () => {
  assert.equal(redirect('git clone /tmp/repo.bundle /tmp/eniloo-workspace/repo && cat /tmp/other', '/d'), 'git clone /d/tmp/repo.bundle /d/tmp/eniloo-workspace/repo && cat /tmp/other');
});

test('commands run in the redirected workspace and report exit codes and output', async t => {
  const { send, cleanup } = await setup(); t.after(cleanup);
  assert.equal((await send({ type: 'run', command: 'mkdir -p /tmp/eniloo-workspace/repo', timeoutMs: 5000 })).exitCode, 0);
  const result = await send({ type: 'run', command: 'pwd; echo err >&2; exit 4', cwd: '/tmp/eniloo-workspace/repo', timeoutMs: 5000 });
  assert.equal(result.exitCode, 4);
  assert.match(result.stdout ?? '', /tmp\/eniloo-workspace\/repo\n$/);
  assert.equal(result.stderr, 'err\n');
});

test('a command that exceeds its timeout is killed with its children', async t => {
  const { send, cleanup } = await setup(); t.after(cleanup);
  const started = Date.now();
  const result = await send({ type: 'run', command: 'sleep 30 & sleep 30', timeoutMs: 300 });
  assert.equal(result.timedOut, true);
  assert.ok(Date.now() - started < 5000);
});

test('secrets in the CLI environment are not passed to commands', async t => {
  process.env.ENILOOP_TEST_TOKEN = 'secret';
  t.after(() => { delete process.env.ENILOOP_TEST_TOKEN; });
  const { send, cleanup } = await setup(); t.after(cleanup);
  assert.equal((await send({ type: 'run', command: 'echo -n "$ENILOOP_TEST_TOKEN"', timeoutMs: 5000 })).stdout, '');
});

test('files are written in chunks, read back, and confined to the workflow directory', async t => {
  const { send, cleanup, root } = await setup(); t.after(cleanup);
  await send({ type: 'write', path: '/tmp/repo.bundle', append: false, data: Buffer.from('hello ').toString('base64') });
  await send({ type: 'write', path: '/tmp/repo.bundle', append: true, data: Buffer.from('world').toString('base64') });
  assert.equal(await readFile(join(root, box, 'tmp', 'repo.bundle'), 'utf8'), 'hello world');
  const first = await send({ type: 'read', path: '/tmp/repo.bundle', offset: 0, length: 5 });
  assert.deepEqual([Buffer.from(first.data!, 'base64').toString(), first.eof], ['hello', false]);
  const rest = await send({ type: 'read', path: '/tmp/repo.bundle', offset: 5, length: 100 });
  assert.deepEqual([Buffer.from(rest.data!, 'base64').toString(), rest.eof], [' world', true]);
  assert.match((await send({ type: 'read', path: '/tmp/eniloo-missing', offset: 0, length: 10 })).error ?? '', /not found/);
  assert.match((await send({ type: 'read', path: '/etc/passwd', offset: 0, length: 10 })).error ?? '', /outside/);
  assert.match((await send({ type: 'write', path: '/tmp/eniloo-x/../../../escape', append: false, data: '' })).error ?? '', /outside/);
});

test('invalid boxes and operations are rejected, and kill removes the directory and stops commands', async t => {
  const { send, cleanup, root, executor } = await setup(); t.after(cleanup);
  assert.match((await send({ type: 'run', command: 'true', timeoutMs: 1000 }, '../escape')).error ?? '', /Invalid/);
  assert.match((await send({ type: 'nope' })).error ?? '', /Unsupported/);
  const running = send({ type: 'run', command: 'sleep 30', timeoutMs: 60000 });
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(executor.pending(), 1);
  assert.deepEqual(await send({ type: 'kill' }), {});
  assert.equal((await running).exitCode !== 0, true);
  await assert.rejects(stat(join(root, box)));
});

test('operations queued behind a kill fail instead of recreating the directory', async t => {
  const { send, cleanup, root, executor } = await setup(); t.after(cleanup);
  const running = send({ type: 'run', command: 'sleep 30', timeoutMs: 60000 });
  const queued = send({ type: 'write', path: '/tmp/eniloo-late', append: false, data: '' });
  await new Promise(resolve => setTimeout(resolve, 300));
  await send({ type: 'kill' });
  assert.match((await queued).error ?? '', /stopped/);
  assert.notEqual((await running).exitCode, 0);
  assert.match((await send({ type: 'write', path: '/tmp/eniloo-later', append: false, data: '' })).error ?? '', /stopped/);
  await assert.rejects(stat(join(root, box)));
  assert.equal(executor.pending(), 0);
});

test('stopAll kills running commands and removes their directories', async t => {
  const { send, cleanup, root, executor } = await setup(); t.after(cleanup);
  const running = send({ type: 'run', command: 'sleep 30', timeoutMs: 60000 });
  await new Promise(resolve => setTimeout(resolve, 300));
  await executor.stopAll();
  assert.notEqual((await running).exitCode, 0);
  await assert.rejects(stat(join(root, box)));
});
