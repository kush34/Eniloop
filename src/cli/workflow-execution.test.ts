import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runLocalWorkflow } from './workflow-execution.ts';
import type { Step, StepType, Workflow } from '../worker/workflows/workflows.ts';

const step = (id: string, type: StepType, config = ''): Step => ({ id, type, name: id, config, x: 0, y: 0 });
const graph = (nodes: Step[], edges: Workflow['edges']): Workflow => ({ name: 'Local', description: '', minutes: 1, retries: 0, nodes, edges });
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
async function repo() {
  const dir = await mkdtemp(join(tmpdir(), 'eniloop-cli-test-'));
  git(dir, 'init');
  git(dir, 'config', 'user.email', 'test@example.com');
  git(dir, 'config', 'user.name', 'Test');
  await writeFile(join(dir, 'file'), 'bug\n');
  git(dir, 'add', '.'); git(dir, 'commit', '-m', 'bug');
  return dir;
}
const unused = async (): Promise<never> => { throw new Error('Unexpected callback'); };

test('pauses with a resumable checkpoint and preserves the checkout and verification state', async () => {
  const workspace = await repo();
  try {
    const workflow = graph([step('start', 'trigger'), step('agent', 'agent', 'Fix'), step('check', 'check', 'test "$(cat file)" = fixed'), step('approval', 'approval', 'Review'), step('pr', 'pr')], [
      { from: 'start', to: 'agent', port: 'next' }, { from: 'agent', to: 'check', port: 'next' }, { from: 'check', to: 'approval', port: 'pass' }, { from: 'approval', to: 'pr', port: 'next' }
    ]);
    let verified = false;
    const options = { workflow, workspace, agent: async () => { await writeFile(join(workspace, 'file'), 'fixed\n'); return 'Fixed'; }, publish: async (_step: Step, value: boolean) => { verified = value; } };
    const paused = await runLocalWorkflow(options);
    assert.equal(paused.status, 'paused');
    assert.equal(paused.checkpoint?.next, 'pr');
    assert.equal(await readFile(join(workspace, 'file'), 'utf8'), 'fixed\n');
    assert.deepEqual(await runLocalWorkflow({ ...options, checkpoint: paused.checkpoint, agent: unused }), { status: 'completed' });
    assert.equal(verified, true);
    assert.equal(git(workspace, 'diff', '--cached'), '');
  } finally { await rm(workspace, { recursive: true, force: true }); }
});

test('replays both commits in temporary worktrees without altering local changes', async () => {
  const workspace = await repo();
  try {
    const buggy = git(workspace, 'rev-parse', 'HEAD');
    await writeFile(join(workspace, 'file'), 'fixed\n');
    git(workspace, 'add', '.'); git(workspace, 'commit', '-m', 'fix');
    const fixed = git(workspace, 'rev-parse', 'HEAD');
    await writeFile(join(workspace, 'file'), 'local change\n');
    const workflow = graph([step('start', 'trigger'), step('replay', 'replay', `${buggy}\n${fixed}\nexpected failure\nif test "$(cat file)" = bug; then echo expected failure; exit 1; fi`), step('pr', 'pr')], [
      { from: 'start', to: 'replay', port: 'next' }, { from: 'replay', to: 'pr', port: 'pass' }
    ]);
    let published = false;
    assert.deepEqual(await runLocalWorkflow({ workflow, workspace, agent: unused, publish: async () => { published = true; } }), { status: 'completed' });
    assert.equal(published, true);
    assert.equal(await readFile(join(workspace, 'file'), 'utf8'), 'local change\n');
    assert.equal(git(workspace, 'worktree', 'list', '--porcelain').split('\n').filter(line => line.startsWith('worktree ')).length, 1);
  } finally { await rm(workspace, { recursive: true, force: true }); }
});

test('failed checks follow the failure branch and prevent publication after approval', async () => {
  const workspace = await repo();
  try {
    const workflow = graph([step('start', 'trigger'), step('check', 'check', 'echo broken; exit 1'), step('approval', 'approval', 'Review'), step('pr', 'pr')], [
      { from: 'start', to: 'check', port: 'next' }, { from: 'check', to: 'approval', port: 'fail' }, { from: 'approval', to: 'pr', port: 'next' }
    ]);
    const options = { workflow, workspace, agent: unused, publish: unused };
    const paused = await runLocalWorkflow(options);
    assert.equal(paused.status, 'paused');
    assert.deepEqual(await runLocalWorkflow({ ...options, checkpoint: paused.checkpoint }), { status: 'failed' });
  } finally { await rm(workspace, { recursive: true, force: true }); }
});
