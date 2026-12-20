import { SIEClient } from '@superlinked/sie-sdk';
import { connectedInstallationToken } from '../github/github-app.ts';
import { createAgentSandbox } from '../sandbox/dependencies.ts';
import { createMachineSandbox, findMachine, type MachineTarget } from '../sandbox/machine-sandbox.ts';
import { writeSandboxContext } from '../sandbox/sandbox-context.ts';
import { checkout, WORKSPACE } from '../sandbox/checkout.ts';
import { runAgent } from '../agent/agent.ts';
import { captureProposal } from '../feedback/proposals.ts';
import { loadRules, rulesPrompt } from '../feedback/rules.ts';
import { autoMergeIssueMatches, enableAutoMerge, publish } from '../github/publish.ts';
import { executeWorkflow, outputExcerpt, replayRegression } from './workflow-runner.ts';
import { collectPatch, dig, errorField, errorMessage, type CommandSandbox, type Job, type Pool, type Sandbox } from '../runtime/shared.ts';
import { workspaceChangeReporter } from '../runtime/workspace-changes.ts';
import { parseClassifyPolicy, parseIssueLabels, validateWorkflow } from './workflows.ts';
import { classifyDecision, classifyIssue } from '../posthog/classifier.ts';
import { createPostHogIssue } from '../posthog/github-issue.ts';

export type RunState = { sandbox: Sandbox | null; lost: boolean };
export type RunLog = (kind: string, message: string) => Promise<unknown>;

export function workflowLogger(log: RunLog, assertActive: () => Promise<void>, isLost: () => boolean): (kind: string, message: string) => Promise<void> {
  return async (kind, message) => {
    if (kind === 'agent_trace' || kind === 'agent_diagnostic') {
      if (isLost()) throw new Error('Job lease lost.');
      // The underlying log still fences expired leases; diagnostics may be saved after the workflow deadline.
    } else await assertActive();
    await log(kind, message.replaceAll('\0', ''));
  };
}

export async function workspaceTree(sandbox: CommandSandbox, timeoutMs: number): Promise<string> {
  // Use a separate index so inspecting the tree does not stage the agent's files.
  const result = await sandbox.commands.run("index=$(mktemp) && trap 'rm -f \"$index\"' EXIT && cp .git/index \"$index\" && GIT_INDEX_FILE=\"$index\" git add -A && GIT_INDEX_FILE=\"$index\" git write-tree", { cwd: WORKSPACE, timeoutMs });
  const sha = result.stdout.trim();
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('Unable to inspect the workspace tree.');
  return sha;
}

export async function runWorkflow(pool: Pool, job: Job, state: RunState, token: string, log: RunLog): Promise<'completed' | 'failed' | 'paused'> {
  const { _eniloo_workflow: workflow, _eniloo_model: model, ...issue } = job.issue_snapshot;
  const errors = validateWorkflow(workflow);
  if (errors.length || !workflow) throw new Error(errors.join(' ') || 'Workflow is missing.');
  const checkpoint = job.workflow_checkpoint && 'next' in job.workflow_checkpoint ? job.workflow_checkpoint : null;
  const deadline = Date.now() + workflow.minutes * 60000;
  const remaining = () => Math.max(1, deadline - Date.now());
  const assertActive = async () => {
    if (Date.now() >= deadline) throw new Error('Workflow time limit reached.');
    if (state.lost) throw new Error('Job lease lost.');
    const result = await pool.query('SELECT 1 FROM jobs WHERE id=$1 AND lease_token=$2 AND lease_until > now() AND finished_at IS NULL', [job.id, job.lease_token]);
    if (!result.rowCount) throw new Error('Job lease lost.');
  };
  const event = workflowLogger(log, assertActive, () => state.lost);
  const reportChanges = workspaceChangeReporter(WORKSPACE, job.base_sha, event);

  // A workflow can name one of the owner's machines. It is resolved from its stable device id on every attempt.
  const machine: MachineTarget | undefined = workflow.machine ? await findMachine(pool, job.requester, workflow.machine) : undefined;
  let workspace: Sandbox | undefined;
  let environment: string | undefined;
  async function createSandbox(sha: string): Promise<Sandbox> {
    await assertActive();
    const sandbox = machine ? await createMachineSandbox(pool, machine) : await createAgentSandbox({ timeoutMs: remaining() });
    state.sandbox = sandbox;
    try {
      await assertActive();
      const setup = await checkout(sandbox, job.repository, sha, token);
      if (sha === job.base_sha && !workspace) {
        environment = setup;
        await writeSandboxContext(sandbox, machine ? `This run executes on the owner's own machine “${machine.name}”, not in an isolated cloud sandbox: the sandbox description below does not apply, network access is not restricted by Eniloop, and every command acts on a real computer. Keep commands inside the checkout.\n${setup}` : setup, 'Workflow steps control verification, approval, and publication.');
      }
      await assertActive();
      return sandbox;
    } catch (error) {
      await sandbox.kill().catch(() => {});
      throw error;
    }
  }

  async function getWorkspace(): Promise<Sandbox> {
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

  async function snapshot(): Promise<string> {
    if (!workspace) return checkpoint?.patch ?? '';
    const patch = await collectPatch(workspace, WORKSPACE, job.base_sha, Math.min(30000, remaining()));
    if (patch.includes('\0')) throw new Error('Invalid workflow patch.');
    return patch;
  }

  async function check(sandbox: CommandSandbox, command: string, label: string): Promise<{ exitCode: number; output: string }> {
    await assertActive();
    let exitCode: number, stdout: unknown, stderr: unknown;
    try {
      ({ exitCode, stdout, stderr } = await sandbox.commands.run(`set -e\n${command}`, { cwd: WORKSPACE, timeoutMs: Math.min(120000, remaining()) }));
    } catch (error) {
      const code = errorField(error, 'exitCode');
      if (typeof code !== 'number') {
        await event('check', `${label} could not finish. ${errorMessage(error)}`);
        throw new Error(`${label} could not finish.`, { cause: error });
      }
      exitCode = code;
      stdout = errorField(error, 'stdout');
      stderr = errorField(error, 'stderr');
    }
    const output = `${stdout ?? ''}\n${stderr ?? ''}`;
    await event('check', `${label} · exit ${exitCode}\n${command}\n\n${outputExcerpt(output, 10000)}`);
    return { exitCode, output };
  }

  // Approved rules apply to workflow runs, which are the ones that know their repository id.
  const repositoryId = Number(issue._eniloo_repository_id);
  const { prompt: rules, applied } = Number.isSafeInteger(repositoryId) && repositoryId > 0 ? rulesPrompt(await loadRules(pool, repositoryId)) : rulesPrompt([]);

  const timer = setTimeout(() => {
    void Promise.allSettled([...new Set([workspace, state.sandbox].filter((item): item is Sandbox => item != null))].map(sandbox => sandbox.kill()));
  }, remaining());

  try {
    await event('steer_ready', 'Workflow worker supports stage instructions.');
    if (applied.length) await event('rules', `Applied ${applied.length} approved ${applied.length === 1 ? 'rule' : 'rules'}:\n${applied.map(rule => `${rule.title} (${rule.id}, v${rule.version})`).join('\n')}`);
    return await executeWorkflow(workflow, checkpoint, {
      assertActive,
      event,
      async classify(step) {
        const posthog = issue._eniloo_posthog_issue;
        if (!posthog) throw new Error('This workflow needs a PostHog error. Start it from a PostHog error trigger.');
        if (!process.env.SIE_BASE_URL) throw new Error('SIE_BASE_URL is required.');
        const selectedModel = model || process.env.SIE_CODE_MODEL?.trim();
        if (!selectedModel) throw new Error('SIE_CODE_MODEL is required.');
        const client = new SIEClient(process.env.SIE_BASE_URL, {
          apiKey: process.env.SIE_API_KEY, timeoutMs: Math.min(120000, remaining()), waitForCapacity: false
        });
        const assessment = await classifyIssue({ ...posthog, status: 'active' }, job.repository, client, selectedModel);
        const policy = parseClassifyPolicy(step.config);
        const outcome = classifyDecision(assessment, policy);
        const decision = outcome.pass
          ? outcome.autoMerge ? 'The agent can start. Auto-merge requires passing verification.' : 'The agent can start. Any pull request will remain a draft.'
          : outcome.verdict === 'suitable' && outcome.humanInput !== 'required'
            ? `The workflow complexity limit is ${policy.maxComplexity}/5. Start from Tickets to investigate this issue directly.`
            : 'The assessment did not recommend an automated fix.';
        await event('classify', `Verdict: ${outcome.verdict} · complexity ${outcome.complexity}/5 · human input: ${outcome.humanInput}\n${outcome.reason}${outcome.missing.length ? `\nOpen questions: ${outcome.missing.join(', ')}` : ''}\n${decision}`);
        return outcome;
      },
      async createIssue(step, _upstream, classification) {
        const posthog = issue._eniloo_posthog_issue;
        if (!posthog) throw new Error('Create GitHub issue requires a PostHog error trigger.');
        if (issue._eniloo_created_issue) {
          const existing = issue._eniloo_created_issue;
          if (!Number.isSafeInteger(existing.number) || existing.number < 1 || typeof existing.url !== 'string') throw new Error('Invalid created GitHub issue.');
          job.issue_number = existing.number;
          issue.number = existing.number;
          issue.html_url = existing.url;
          await event('github-issue', `GitHub issue #${existing.number} already exists: ${existing.url}`);
          return { number: existing.number, url: existing.url };
        }
        const labels = parseIssueLabels(step.config);
        if (classification?.autoMerge) {
          const autoLabels = [...new Set(workflow.nodes.filter(node => node.type === 'pr' && node.config.startsWith('auto-merge:')).map(node => node.config.slice(11)))];
          if (autoLabels.length === 1) labels.push(autoLabels[0]!);
        }
        const actionToken = issue._eniloo_github_requester ? await connectedInstallationToken(pool, job) : token;
        const created = await createPostHogIssue(job.repository, posthog, [...new Set(labels)], actionToken, fetch, classification);
        // shortcut: a crash between GitHub creating the issue and this run update can duplicate it on retry; add a marker search if that happens in practice.
        await assertActive();
        const saved = await pool.query(`UPDATE runs SET issue_number=$3,
          issue_snapshot=jsonb_set(issue_snapshot,'{_eniloo_created_issue}',$4::jsonb,true), updated_at=now()
          WHERE id=$1 AND EXISTS (SELECT 1 FROM jobs WHERE run_id=$1 AND id=$2 AND lease_token=$5 AND lease_until > now() AND finished_at IS NULL)`,
        [job.run_id, job.id, created.number, JSON.stringify(created), job.lease_token]);
        if (!saved.rowCount) throw new Error('Job lease lost.');
        job.issue_number = created.number;
        job.issue_snapshot._eniloo_created_issue = created;
        issue.number = created.number;
        issue.html_url = created.url;
        issue._eniloo_created_issue = created;
        await event('github-issue', `Created GitHub issue #${created.number}: ${created.url}`);
        return created;
      },
      async beginStep(step) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const claimed = await client.query<{ attempts: number }>('SELECT attempts FROM jobs WHERE id=$1 AND lease_token=$2 AND lease_until > now() AND finished_at IS NULL FOR UPDATE', [job.id, job.lease_token]);
          if (!claimed.rowCount) throw new Error('Job lease lost.');
          const instructions = await client.query<{ text: string | null }>("SELECT message::jsonb->>'text' AS text FROM run_events WHERE run_id=$1 AND kind='steer' AND message::jsonb->>'stepId'=$2 ORDER BY id", [job.run_id, step.id]);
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
        const summary = await runAgent(client, sandbox, issue, message => event('agent_progress', message), model, step, upstream, rules, undefined, environment, message => event('agent_diagnostic', message), message => event('agent_trace', message), () => reportChanges(sandbox));
        await event('agent', summary);
        if (issue._eniloo_feedback) await captureProposal(sandbox, pool, job, event);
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
      async publish(step, verified, classification) {
        const patch = await snapshot();
        if (!patch.trim()) throw new Error('The workflow produced no changes to publish.');
        await event('diff', patch);
        const publishToken = issue._eniloo_github_requester ? await connectedInstallationToken(pool, job) : token;
        const url = await publish({ ...job, draft: true }, publishToken, patch, assertActive);
        await event('pull_request', url);
        if (step.config.startsWith('auto-merge:')) {
          if (issue._eniloo_pr_branch) {
            await event('progress', 'Updated the existing PR. Automatic merge applies only to a PR created by this workflow.');
            return true;
          }
          try {
            if (issue._eniloo_posthog_issue && (!classification || !classification.autoMerge)) {
              await event('progress', 'Auto-merge skipped: the classifier did not approve automatic merge.');
              return true;
            }
            if (!await autoMergeIssueMatches(job, token, step.config.slice(11))) {
              await event('progress', 'Auto-merge skipped: the issue does not match the configured label.');
              return true;
            }
            if (!verified) { await event('error', 'Auto-merge skipped: run a passing verification that leaves the workspace unchanged after the last agent step.'); return false; }
            const current = await pool.query<{ definition: unknown }>('SELECT definition FROM workflow_versions WHERE owner=$1 AND id=$2 ORDER BY version DESC LIMIT 1', [job.requester, workflow.id]);
            const currentNodes = dig(current.rows[0]?.definition, 'nodes');
            const currentPr = Array.isArray(currentNodes) ? currentNodes.find(node => dig(node, 'id') === step.id && dig(node, 'type') === 'pr') : undefined;
            if (dig(currentPr, 'config') !== step.config) throw new Error('The workflow auto-merge policy has changed.');
            let maintainer: string | undefined;
            if (job.issue_snapshot._eniloo_installation_id) {
              const result = await pool.query<{ github_login: string }>('SELECT github_login FROM repository_connections WHERE github_user_id=$1 AND repository_id=$2 AND installation_id=$3', [job.requester, job.issue_snapshot._eniloo_repository_id, job.issue_snapshot._eniloo_installation_id]);
              maintainer = result.rows[0]?.github_login;
              if (!maintainer) throw new Error('Automatic workflow owner is no longer connected.');
            }
            const sandbox = await getWorkspace();
            const tree = await sandbox.commands.run('git add -A && git write-tree', { cwd: WORKSPACE, timeoutMs: Math.min(30000, remaining()) });
            const treeSha = tree.stdout.trim();
            const result = await enableAutoMerge(job, token, url, step.config.slice(11), assertActive, fetch, maintainer, treeSha);
            await event('progress', result === 'merged' ? 'Verified pull request merged by GitHub.' : 'GitHub auto-merge enabled; repository rules and required checks still apply.');
          } catch (error) {
            const message = errorMessage(error);
            if (message.startsWith('Auto-merge skipped:')) {
              await event('progress', message);
              return true;
            }
            await event('error', `Auto-merge was not enabled: ${message}`);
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
