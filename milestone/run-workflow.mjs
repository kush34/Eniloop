import { Sandbox } from 'e2b';
import { SIEClient } from '@superlinked/sie-sdk';
import { checkout, WORKSPACE } from './checkout.mjs';
import { runAgent } from './agent.mjs';
import { autoMergeIssueMatches, enableAutoMerge, publish } from './publish.mjs';
import { executeWorkflow, outputExcerpt, replayRegression } from './workflow-runner.mjs';
import { validateWorkflow } from './workflows.mjs';

export async function workspaceTree(sandbox, timeoutMs) {
  // Use a separate index so inspecting the tree does not stage the agent's files.
  const result = await sandbox.commands.run("index=$(mktemp) && trap 'rm -f \"$index\"' EXIT && cp .git/index \"$index\" && GIT_INDEX_FILE=\"$index\" git add -A && GIT_INDEX_FILE=\"$index\" git write-tree", { cwd: WORKSPACE, timeoutMs });
  const sha = result.stdout.trim();
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('Unable to inspect the workspace tree.');
  return sha;
}

export async function runWorkflow(pool, job, state, token, log) {
  const { _eniloo_workflow: workflow, _eniloo_model: model, ...issue } = job.issue_snapshot;
  const errors = validateWorkflow(workflow);
  if (errors.length) throw new Error(errors.join(' '));
  const checkpoint = job.workflow_checkpoint;
  const deadline = Date.now() + workflow.minutes * 60000;
  const remaining = () => Math.max(1, deadline - Date.now());
  const assertActive = async () => {
    if (Date.now() >= deadline) throw new Error('Workflow time limit reached.');
    if (state.lost) throw new Error('Job lease lost.');
    const result = await pool.query('SELECT 1 FROM jobs WHERE id=$1 AND lease_token=$2 AND lease_until > now() AND finished_at IS NULL', [job.id, job.lease_token]);
    if (!result.rowCount) throw new Error('Job lease lost.');
  };
  const event = async (kind, message) => {
    await assertActive();
    await log(kind, message.replaceAll('\0', ''));
  };

  let workspace;
  async function createSandbox(sha) {
    await assertActive();
    const sandbox = await Sandbox.create({ timeoutMs: remaining(), allowInternetAccess: false });
    state.sandbox = sandbox;
    try {
      await assertActive();
      await checkout(sandbox, job.repository, sha, token);
      await assertActive();
      return sandbox;
    } catch (error) {
      await sandbox.kill().catch(() => {});
      throw error;
    }
  }

  async function getWorkspace() {
    if (workspace) return workspace;
    workspace = await createSandbox(job.base_sha);
    if (checkpoint?.patch) {
      await workspace.files.write('/tmp/eniloo-resume.patch', checkpoint.patch);
      await workspace.commands.run('git apply --binary /tmp/eniloo-resume.patch && rm /tmp/eniloo-resume.patch', {
        cwd: WORKSPACE, timeoutMs: Math.min(30000, remaining())
      });
    }
    return workspace;
  }

  async function snapshot() {
    if (!workspace) return checkpoint?.patch ?? '';
    await workspace.commands.run(
      `git add -A && git -c core.pager=cat diff --no-ext-diff --cached --binary ${job.base_sha} > /tmp/eniloo.patch && test "$(wc -c < /tmp/eniloo.patch)" -le 16000`,
      { cwd: WORKSPACE, timeoutMs: Math.min(30000, remaining()) }
    );
    const patch = await workspace.files.read('/tmp/eniloo.patch');
    if (Buffer.byteLength(patch) > 16000 || patch.includes('\0')) throw new Error('Invalid or oversized workflow patch.');
    return patch;
  }

  async function check(sandbox, command, label) {
    await assertActive();
    let result;
    try {
      result = await sandbox.commands.run(`set -e\n${command}`, { cwd: WORKSPACE, timeoutMs: Math.min(120000, remaining()) });
    } catch (error) {
      if (typeof error.exitCode !== 'number') throw new Error(`${label} could not finish.`);
      result = error;
    }
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
    await event('check', `${label} · exit ${result.exitCode}\n${command}\n\n${outputExcerpt(output, 10000)}`);
    return { exitCode: result.exitCode, output };
  }

  const timer = setTimeout(() => {
    void Promise.allSettled([...new Set([workspace, state.sandbox].filter(Boolean))].map(sandbox => sandbox.kill()));
  }, remaining());

  try {
    await event('steer_ready', 'Workflow worker supports stage instructions.');
    return await executeWorkflow(workflow, checkpoint, {
      assertActive,
      event,
      async beginStep(step) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const claimed = await client.query('SELECT attempts FROM jobs WHERE id=$1 AND lease_token=$2 AND lease_until > now() AND finished_at IS NULL FOR UPDATE', [job.id, job.lease_token]);
          if (!claimed.rowCount) throw new Error('Job lease lost.');
          const instructions = await client.query("SELECT message::jsonb->>'text' AS text FROM run_events WHERE run_id=$1 AND kind='steer' AND message::jsonb->>'stepId'=$2 ORDER BY id", [job.run_id, step.id]);
          await client.query("INSERT INTO run_events (run_id, attempt, kind, message) VALUES ($1,$2,'step_id',$3)", [job.run_id, claimed.rows[0].attempts, step.id]);
          await client.query('COMMIT');
          return instructions.rows.map(row => row.text).join('\n\n');
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally { client.release(); }
      },
      async agent(step, upstream) {
        if (!process.env.SIE_BASE_URL) throw new Error('SIE_BASE_URL is required.');
        const client = new SIEClient(process.env.SIE_BASE_URL, {
          apiKey: process.env.SIE_API_KEY, timeoutMs: Math.min(120000, remaining()), waitForCapacity: false
        });
        const sandbox = await getWorkspace();
        if (upstream.length) {
          await event('handoff', `Inputs for ${step.name} · ${upstream.length} earlier results\n\n${JSON.stringify(upstream, null, 2)}`);
        }
        const summary = await runAgent(client, sandbox, issue, message => event('progress', message), model, step, upstream);
        await event('agent', summary);
        return summary;
      },
      async check(step) {
        const sandbox = await getWorkspace();
        const before = await workspaceTree(sandbox, Math.min(30000, remaining()));
        const result = await check(sandbox, step.config, step.name);
        return { ...result, unchanged: before === await workspaceTree(sandbox, Math.min(30000, remaining())) };
      },
      async replay(step) {
        const result = await replayRegression(step.config, async (sha, command) => {
          const sandbox = await createSandbox(sha);
          try { return await check(sandbox, command, `${step.name} · ${sha}`); }
          finally {
            await sandbox.kill().catch(() => {});
            state.sandbox = workspace ?? null;
          }
        });
        await event('replay', result.passed ? 'Expected failure reproduced and fix verified.' : 'Replay did not verify the expected failure and fix.');
        return result;
      },
      async pause(step, resume) {
        const patch = await snapshot();
        if (patch && workspace) await event('diff', patch);
        await assertActive();
        const result = await pool.query(`WITH paused AS (
          UPDATE jobs SET workflow_checkpoint=$3::jsonb, max_attempts=max_attempts+1, lease_token=NULL, lease_until=NULL
          WHERE id=$1 AND lease_token=$2 AND lease_until > now() AND finished_at IS NULL RETURNING id, run_id, attempts
        ), attempt AS (
          UPDATE job_attempts SET status='paused', finished_at=now() FROM paused
          WHERE job_attempts.job_id=paused.id AND job_attempts.attempt=paused.attempts
        ), logged AS (
          INSERT INTO run_events (run_id, attempt, kind, message)
          SELECT run_id, attempts, 'approval', $4 FROM paused
        ) UPDATE runs SET status='awaiting_approval', updated_at=now()
          FROM paused WHERE runs.id=paused.run_id RETURNING runs.id`,
        [job.id, job.lease_token, JSON.stringify({ ...resume, patch }), `${step.name}\n${step.config}`]);
        if (!result.rowCount) throw new Error('Job lease lost.');
      },
      async publish(step, verified) {
        const patch = await snapshot();
        if (!patch.trim()) throw new Error('The workflow produced no changes to publish.');
        await event('diff', patch);
        const url = await publish({ ...job, draft: true }, token, patch, assertActive);
        await event('pull_request', url);
        if (step.config.startsWith('auto-merge:')) {
          try {
            if (!await autoMergeIssueMatches(job, token, step.config.slice(11))) {
              await event('progress', 'Auto-merge skipped: the issue does not match the configured label.');
              return true;
            }
            if (!verified) { await event('error', 'Auto-merge skipped: run a passing verification that leaves the workspace unchanged after the last agent step.'); return false; }
            const current = await pool.query('SELECT definition FROM workflow_versions WHERE owner=$1 AND id=$2 ORDER BY version DESC LIMIT 1', [job.requester, workflow.id]);
            const currentPr = current.rows[0]?.definition?.nodes?.find(node => node.id === step.id && node.type === 'pr');
            if (currentPr?.config !== step.config) throw new Error('The workflow auto-merge policy has changed.');
            let maintainer;
            if (job.issue_snapshot._eniloo_installation_id) {
              const result = await pool.query('SELECT github_login FROM repository_connections WHERE github_user_id=$1 AND repository_id=$2 AND installation_id=$3', [job.requester, job.issue_snapshot._eniloo_repository_id, job.issue_snapshot._eniloo_installation_id]);
              maintainer = result.rows[0]?.github_login;
              if (!maintainer) throw new Error('Automatic workflow owner is no longer connected.');
            }
            const sandbox = await getWorkspace();
            const tree = await sandbox.commands.run('git add -A && git write-tree', { cwd: WORKSPACE, timeoutMs: Math.min(30000, remaining()) });
            const treeSha = tree.stdout.trim();
            const result = await enableAutoMerge(job, token, url, step.config.slice(11), assertActive, fetch, maintainer, treeSha);
            await event('progress', result === 'merged' ? 'Verified pull request merged by GitHub.' : 'GitHub auto-merge enabled; repository rules and required checks still apply.');
          } catch (error) {
            if (error.message?.startsWith('Auto-merge skipped:')) {
              await event('progress', error.message);
              return true;
            }
            await event('error', `Auto-merge was not enabled: ${error.message}`);
            return false;
          }
        }
        return true;
      }
    });
  } finally {
    clearTimeout(timer);
    if (workspace) await workspace.kill().catch(() => {});
  }
}
