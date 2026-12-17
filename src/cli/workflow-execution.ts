import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { executeWorkflow, outputExcerpt, replayRegression, type Checkpoint } from '../worker/workflows/workflow-runner.ts';
import type { Step, StepOutput, Workflow } from '../worker/workflows/workflows.ts';

const exec = promisify(execFile);

type Context = { workspace: string; deadline: number };
export type LocalWorkflowOptions = {
  workflow: Workflow;
  /** An existing Git checkout. Keep it intact between a pause and resume. */
  workspace: string;
  checkpoint?: Checkpoint | null;
  event?: (kind: string, message: string) => Promise<void> | void;
  assertActive?: () => Promise<void> | void;
  agent: (step: Step, upstream: StepOutput[], context: Context) => Promise<string>;
  publish: (step: Step, verified: boolean, context: Context) => Promise<boolean | void>;
};
export type LocalWorkflowResult = { status: 'completed' | 'failed' | 'paused'; checkpoint?: Checkpoint };

/**
 * Execute or resume a workflow in a caller-owned checkout. Approval returns a checkpoint;
 * the caller must persist it and retain the same workspace until resuming. Agent and
 * publication callbacks own those integrations, and must respect the supplied deadline.
 * Checks run locally; replay checks run in temporary detached worktrees. Errors throw.
 */
export async function runLocalWorkflow(options: LocalWorkflowOptions): Promise<LocalWorkflowResult> {
  const workspace = resolve(options.workspace);
  const deadline = Date.now() + options.workflow.minutes * 60000;
  const context = { workspace, deadline };
  const assertActive = async () => {
    if (Date.now() >= deadline) throw new Error('Workflow time limit reached.');
    await options.assertActive?.();
    if (Date.now() >= deadline) throw new Error('Workflow time limit reached.');
  };
  const remaining = (limit: number) => Math.max(1, Math.min(limit, deadline - Date.now()));
  const event = async (kind: string, message: string) => {
    await assertActive();
    await options.event?.(kind, message.replaceAll('\0', ''));
  };
  const git = async (cwd: string, args: string[], env?: Record<string, string | undefined>) => {
    await assertActive();
    return exec('git', args, { cwd, env: env ? { ...process.env, ...env } : process.env, timeout: remaining(30000), maxBuffer: 10 * 1024 * 1024 });
  };
  const tree = async () => {
    const dir = await mkdtemp(join(tmpdir(), 'eniloop-index-'));
    const env = { GIT_INDEX_FILE: join(dir, 'index') };
    try {
      await git(workspace, ['read-tree', 'HEAD'], env);
      await git(workspace, ['add', '-A'], env);
      return (await git(workspace, ['write-tree'], env)).stdout.trim();
    } finally { await rm(dir, { recursive: true, force: true }); }
  };
  const check = async (cwd: string, command: string, label: string) => {
    await assertActive();
    let exitCode = 0, stdout: string, stderr: string;
    try {
      ({ stdout, stderr } = await exec('sh', ['-c', `set -e\n${command}`], { cwd, timeout: remaining(120000), maxBuffer: 10 * 1024 * 1024 }));
    } catch (error) {
      const failure = error as { code?: unknown; killed?: boolean; stdout?: string; stderr?: string };
      if (typeof failure.code !== 'number' || failure.killed) throw error;
      exitCode = failure.code;
      stdout = failure.stdout ?? '';
      stderr = failure.stderr ?? '';
    }
    const output = `${stdout}\n${stderr}`;
    await event('check', `${label} · exit ${exitCode}\n${command}\n\n${outputExcerpt(output, 10000)}`);
    return { exitCode, output };
  };
  let checkpoint: Checkpoint | undefined;
  const status = await executeWorkflow(options.workflow, options.checkpoint ?? null, {
    assertActive, event,
    classify: async () => { throw new Error('PostHog error classification runs in the hosted worker, not the CLI.'); },
    createIssue: async () => { throw new Error('Creating GitHub issues runs in the hosted worker, not the CLI.'); },
    agent: (step, upstream) => options.agent(step, upstream, context),
    async check(step) {
      const before = await tree();
      const result = await check(workspace, step.config, step.name);
      return { ...result, unchanged: before === await tree() };
    },
    async replay(step) {
      const result = await replayRegression(step.config, async (sha, command) => {
        const dir = await mkdtemp(join(tmpdir(), 'eniloop-replay-'));
        const path = join(dir, 'workspace');
        let added = false;
        try {
          await git(workspace, ['worktree', 'add', '--detach', path, sha]);
          added = true;
          return await check(path, command, `${step.name} · ${sha}`);
        } finally {
          // Cleanup must still run after cancellation or a deadline.
          if (added) await exec('git', ['worktree', 'remove', '--force', path], { cwd: workspace, timeout: 30000 });
          await rm(dir, { recursive: true, force: true });
        }
      });
      await event('replay', result.passed ? 'Expected failure reproduced and fix verified.' : 'Replay did not verify the expected failure and fix.');
      return result;
    },
    async pause(_step, resume) { checkpoint = resume; },
    publish: (step, verified) => options.publish(step, verified, context)
  });
  return checkpoint ? { status, checkpoint } : { status };
}
