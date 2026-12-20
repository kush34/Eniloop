import { test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { validateWorkflow, type Workflow } from '../worker/workflows/workflows.ts';
import { createWorkflowTemplate } from '../app/workflow-templates.ts';
// The worker is JavaScript and has its own package.
const workerPath = '../worker/runtime/worker.ts';
const runtimePath = '../worker/workflows/run-workflow.ts';

test('PostHog crash template is valid and connects classification, issue creation, and publishing', () => {
  const template = createWorkflowTemplate('posthog-crash');
  assert.ok(template);
  assert.deepEqual(validateWorkflow(template), []);
  assert.deepEqual(template.nodes.map(node => node.type), ['trigger', 'classify', 'github-issue', 'agent', 'check', 'pr', 'approval']);
  assert.ok(template.nodes.some(node => node.type === 'trigger' && node.config === 'posthog:created'));
  const trigger = template.nodes.find(node => node.type === 'trigger')!;
  trigger.config = 'posthog:created:321:7';
  assert.deepEqual(validateWorkflow(template), []);
  trigger.config = 'posthog:issue:321:7';
  assert.deepEqual(validateWorkflow(template), []);
  assert.ok(template.nodes.some(node => node.type === 'classify' && node.config.includes('max_complexity=')));
  assert.equal(createWorkflowTemplate('unknown'), undefined);
});

test('workflow versions stay pinned through a durable, single-use approval', { skip: !process.env.TEST_DATABASE_URL }, async t => {
  assert.equal(process.env.DATABASE_URL, process.env.TEST_DATABASE_URL);
  const database = process.env.TEST_DATABASE_URL!;
  const admin = new pg.Pool({ connectionString: database });
  const schema = `workflow_test_${randomUUID().replaceAll('-', '')}`;
  const isolated = new URL(database);
  isolated.searchParams.set('options', `-csearch_path=${schema}`);
  await admin.query(`CREATE SCHEMA ${schema}`);
  const pool = new pg.Pool({ connectionString: isolated.href });
  process.env.DATABASE_URL = isolated.href;
  const savedKey = process.env.CREDENTIAL_ENCRYPTION_KEY;
  process.env.CREDENTIAL_ENCRYPTION_KEY = 'ab'.repeat(32);
  const { saveConnection } = await import('./connections.ts');
  const { saveWorkflow, listWorkflows, getLatestWorkflow, getWorkflow } = await import('./workflows.ts');
  const { decideRun, enqueueRun, getRuns } = await import('./runs.ts');
  const { claimJob, credential, finish } = await import(workerPath);
  const { runWorkflow } = await import(runtimePath);
  const owner = '47';
  const repo = { id: 321, name: 'test/workflows', installation: 7 };
  const definition: Workflow = {
    name: 'Review an issue', description: '', retries: 0, minutes: 1,
    nodes: [{ id: 'issue', name: 'Issue', type: 'trigger', config: '', x: 0, y: 0 },
      { id: 'review', name: 'Review', type: 'approval', config: 'Review the issue.', x: 220, y: 0 }],
    edges: [{ from: 'issue', to: 'review', port: 'next' }]
  };
  try {
    await pool.query(await readFile(new URL('../../src/worker/db/schema.sql', import.meta.url), 'utf8'));
    await saveConnection(owner, 'workflow-test', repo, 'test-token', Date.now() + 3600000);
    const first = await saveWorkflow(owner, definition);
    assert.ok(first);
    const second = await saveWorkflow(owner, { ...definition, name: 'A newer name' }, first);
    assert.equal(second?.version, 2);
    assert.equal(await saveWorkflow(owner, definition, first), undefined);
    assert.deepEqual((await listWorkflows(owner)).map(workflow => workflow.version), [2]);
    assert.equal((await getLatestWorkflow(owner, first.id))?.version, 2);
    assert.equal(await getLatestWorkflow('other-owner', first.id), undefined);
    assert.equal(await getWorkflow('other-owner', first.id, 1), undefined);
    assert.equal((await getWorkflow(owner, first.id, 1))?.name, definition.name);

    const run = await enqueueRun(owner, repo, { number: 1 }, 'a'.repeat(40), 'workflow-test-key', undefined, first);
    assert.equal(await enqueueRun(owner, repo, { number: 1 }, 'a'.repeat(40), 'workflow-test-key', undefined, first), run);
    await assert.rejects(enqueueRun(owner, repo, { number: 1 }, 'a'.repeat(40), 'workflow-test-key', undefined, second));
    const job = await claimJob(pool);
    assert.equal(String(job.run_id), run);
    assert.equal(job.issue_snapshot._eniloo_workflow.version, 1);
    const state = { lost: false, sandbox: null };
    assert.equal(await runWorkflow(pool, job, state, 'unused', async () => {}), 'paused');
    assert.equal(await claimJob(pool), undefined);
    assert.equal((await getRuns(owner, repo.name))[0].approval_step, 'review');
    assert.deepEqual(await getRuns('reviewer', repo.name), []);
    assert.equal((await getRuns('reviewer', repo.name, { id: run, repositoryId: repo.id }))[0].approval_step, 'review');
    assert.equal(await decideRun('reviewer', { ...repo, id: 322 }, run, 'review', true), false);
    assert.equal(await decideRun('reviewer', repo, run, 'stale', true), false);
    const other = { id: 322, name: 'test/other', installation: 8 };
    await saveConnection(owner, 'workflow-test', other, 'test-token', Date.now() + 3600000);
    const decisions = await Promise.all([true, true].map(approved => decideRun('reviewer', repo, run, 'review', approved)));
    assert.deepEqual(decisions.sort(), [false, true]);

    const resumed = await claimJob(pool);
    assert.equal(String(resumed.run_id), run);
    assert.equal(resumed.attempts, 2);
    let repositoryId = repo.id;
    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-token');
      switch (new URL(String(input)).pathname) {
        case '/user': return Response.json({ id: Number(owner) });
        case '/user/installations': return Response.json({ installations: [{ id: other.installation }, { id: repo.installation }] });
        case '/user/installations/8/repositories': return Response.json({ repositories: [{ id: other.id, full_name: other.name }] });
        case '/user/installations/7/repositories': return Response.json({ repositories: [{ id: repositoryId, full_name: repo.name }] });
        default: assert.fail(`Unexpected GitHub request ${String(input)}`);
      }
    });
    const token = await credential(pool, resumed);
    repositoryId = 999;
    await assert.rejects(credential(pool, resumed), /revoked/);
    assert.equal(await runWorkflow(pool, resumed, state, token, async () => {}), 'completed');
    await finish(pool, resumed, 'completed');
    const [completed] = await getRuns(owner, repo.name);
    assert.equal(completed.status, 'completed');
    assert.equal(completed.workflow_version, '1');
    assert.deepEqual(completed.events.map(event => event.kind), ['step_id', 'step_id', 'approval', 'approved']);
  } finally {
    process.env.DATABASE_URL = database;
    if (savedKey === undefined) delete process.env.CREDENTIAL_ENCRYPTION_KEY;
    else process.env.CREDENTIAL_ENCRYPTION_KEY = savedKey;
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
});
