import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { newSession, SessionStore } from './sessions.ts';

test('sessions persist separately for each working directory with private permissions', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'eniloop-sessions-'));
  const previous = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = dir;
  try {
    const first = new SessionStore('/project-one'), second = new SessionStore('/project-two');
    const session = newSession();
    session.title = 'First';
    session.mode = 'auto';
    session.parentId = 'parent01';
    session.history.push({ role: 'user', content: 'hello' });
    session.messageTimings = { 0: { timestamp: 123456 } };
    session.context = { through: 1, summary: 'Earlier task' };
    first.save([session]);
    assert.deepEqual(first.load(), [session]);
    assert.deepEqual(second.load(), []);
    const path = join(dir, 'eniloop', 'sessions', (await readdir(join(dir, 'eniloop', 'sessions')))[0]);
    assert.equal((await stat(path)).mode & 0o777, 0o600);
  } finally {
    if (previous === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
