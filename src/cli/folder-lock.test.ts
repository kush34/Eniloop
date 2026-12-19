import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { claimFolder } from './folder-lock.ts';

test('the background service and a terminal never hold the same folder', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'eniloop-lock-'));
  const previous = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = dir;
  t.after(async () => { if (previous === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = previous; await rm(dir, { recursive: true, force: true }); });
  // Process numbers that are certainly running: this test and the process that started it.
  const mine = process.pid, other = process.ppid;

  const terminal = claimFolder('terminal', dir, other);
  assert.ok(terminal);
  assert.equal(claimFolder('background', dir, mine), undefined);
  const second = claimFolder('terminal', dir, mine);
  assert.ok(second, 'a second terminal still opens');
  second(); terminal();

  const background = claimFolder('background', dir, other);
  assert.ok(background);
  assert.equal(claimFolder('terminal', dir, mine), undefined);
  assert.ok(claimFolder('terminal', join(dir, 'elsewhere'), mine), 'other folders are free');
  background();

  // Left behind by a process that died without cleaning up.
  assert.ok(claimFolder('background', dir, 2 ** 22 + 1));
  assert.ok(claimFolder('terminal', dir, mine));
});
