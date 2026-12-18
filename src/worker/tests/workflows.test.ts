import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isWorkflow, validateWorkflow, type ClassifyResult, type Step, type StepType, type Workflow } from '../workflows/workflows.ts';
import { executeWorkflow, replayRegression, type Checkpoint, type RunAt, type WorkflowActions } from '../workflows/workflow-runner.ts';
import { workflowLogger } from '../workflows/run-workflow.ts';

const step = (id: string, type: StepType, config = ''): Step => ({ id, type, name: id, config, x: 0, y: 0 });
// Every action fails the test unless the case overrides it, so unexpected calls are caught.
const actions = (overrides: Partial<WorkflowActions> = {}): WorkflowActions => ({
  assertActive: async () => {},
  event: async () => {},
  classify: async () => assert.fail('Unexpected classify step'),
  createIssue: async () => assert.fail('Unexpected create issue step'),
  agent: async () => assert.fail('Unexpected agent step'),
  check: async () => assert.fail('Unexpected check step'),
  replay: async () => assert.fail('Unexpected replay step'),
  pause: async () => assert.fail('Unexpected approval'),
  publish: async () => assert.fail('Unexpected publish'),
  ...overrides
});
const workflow: Workflow = {
  name: 'Draft a fix', description: '', retries: 1, minutes: 10,
  nodes: [step('issue', 'trigger'), step('check', 'check', 'npm test'),
    step('draft', 'pr'), step('review', 'approval', 'Review the check output.')],
  edges: [{ from: 'issue', to: 'check', port: 'next' }, { from: 'check', to: 'draft', port: 'pass' },
    { from: 'check', to: 'review', port: 'fail' }]
};

test('workflow saves agent diagnostics after its deadline while honoring lost leases', async () => {
  const events: string[] = [];
  let lost = false;
  const log = workflowLogger(async (kind, message) => { events.push(`${kind}:${message}`); }, async () => { throw new Error('Workflow time limit reached.'); }, () => lost);
  await log('agent_trace', 'timeout details');
  await log('agent_diagnostic', 'timeout');
  await assert.rejects(log('agent_progress', 'later work'), /time limit/);
  lost = true;
  await assert.rejects(log('agent_trace', 'stale'), /lease lost/);
  assert.deepEqual(events, ['agent_trace:timeout details', 'agent_diagnostic:timeout']);
});

test('workflow logger passes a diff over 16000 characters through unchanged', async () => {
  const events: string[] = [];
  const log = workflowLogger(async (kind, message) => { events.push(`${kind}:${message}`); }, async () => {}, () => false);
  const patch = 'diff --git a/a b/a\n' + '+line\n'.repeat(20000);
  await log('diff', patch);
  assert.deepEqual(events, [`diff:${patch}`]);
});

test('validates reachability, branches, and cycles', () => {
  assert.deepEqual(validateWorkflow(workflow), []);
  assert.ok(validateWorkflow({ ...workflow, edges: [workflow.edges[0]] }).some(e => e.includes('reachable')));
  assert.ok(validateWorkflow({ ...workflow, edges: [...workflow.edges, { from: 'review', to: 'check', port: 'next' }] }).some(e => e.includes('cycle')));
  assert.ok(validateWorkflow({ ...workflow, edges: [...workflow.edges, { from: 'draft', to: 'check', port: 'next' }] }).length);
  assert.equal(isWorkflow(workflow), true);
  assert.equal(isWorkflow({ ...workflow, edges: [workflow.edges[0]] }), false);
  assert.equal(isWorkflow('nope'), false);
});

test('applies a stage instruction only to its agent without changing the saved workflow', async () => {
  const graph: Workflow = { ...workflow, nodes: [step('issue', 'trigger'), step('review', 'agent', 'Review the change.'), step('draft', 'pr')],
    edges: [{ from: 'issue', to: 'review', port: 'next' }, { from: 'review', to: 'draft', port: 'next' }] };
  let received: string | undefined;
  const result = await executeWorkflow(graph, null, actions({
    beginStep: async node => node.id === 'review' ? 'Do not add color tokens.' : '',
    agent: async node => { received = node.config; return 'Reviewed'; }, publish: async () => {}
  }));
  assert.equal(result, 'completed');
  assert.equal(received, 'Review the change.\n\nPS: Do not add color tokens.');
  assert.equal(graph.nodes[1].config, 'Review the change.');
});

test('accepts node positions beyond the original canvas bounds', () => {
  const nodes = workflow.nodes.map(node => ({ ...node, x: -80, y: -120 }));
  nodes[1] = { ...nodes[1], x: 3000, y: 2000 };
  assert.deepEqual(validateWorkflow({ ...workflow, nodes }), []);
  for (const y of [0.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.ok(validateWorkflow({ ...workflow, nodes: [{ ...nodes[0], y }, ...nodes.slice(1)] }).some(error => error.includes('position')));
  }
});

test('auto-merge accepts punctuation in a GitHub issue label', () => {
  const nodes = workflow.nodes.map(node => node.type === 'pr' ? { ...node, config: 'auto-merge:type: bug' } : node);
  assert.deepEqual(validateWorkflow({ ...workflow, nodes }), []);
});

test('validates PostHog classification policy and GitHub issue labels', () => {
  const graph: Workflow = {
    name: 'Triage a crash', description: '', retries: 1, minutes: 10,
    nodes: [
      step('error', 'trigger', 'posthog:issue:1:2'), step('classify', 'classify', 'max_complexity=2\nauto_merge=true'),
      step('issue', 'github-issue', 'bug, posthog'), step('review', 'approval', 'Review the error.')
    ],
    edges: [
      { from: 'error', to: 'classify', port: 'next' }, { from: 'classify', to: 'issue', port: 'pass' },
      { from: 'issue', to: 'review', port: 'next' }
    ]
  };
  assert.deepEqual(validateWorkflow(graph), []);
  const invalidPolicy = graph.nodes.map(node => node.id === 'classify' ? { ...node, config: 'max_complexity=6' } : node);
  assert.ok(validateWorkflow({ ...graph, nodes: invalidPolicy }).some(error => error.includes('max_complexity')));
  const invalidLabel = graph.nodes.map(node => node.id === 'issue' ? { ...node, config: 'x'.repeat(81) } : node);
  assert.ok(validateWorkflow({ ...graph, nodes: invalidLabel }).some(error => error.includes('label')));
  const githubTrigger = graph.nodes.map(node => node.id === 'error' ? { ...node, config: 'github:opened' } : node);
  assert.ok(validateWorkflow({ ...graph, nodes: githubTrigger }).some(error => error.includes('PostHog error trigger')));
});

test('classifier pass creates an issue and shares its decision with publish', async () => {
  const outcome = { verdict: 'suitable' as const, reason: 'Small fix', missing: [], complexity: 2, humanInput: 'none' as const, pass: true, autoMerge: true };
  const graph: Workflow = {
    name: 'Fix a crash', description: '', retries: 1, minutes: 10,
    nodes: [
      step('error', 'trigger', 'posthog:issue'), step('classify', 'classify', 'max_complexity=2\nauto_merge=true'),
      step('issue', 'github-issue', 'bug'), step('draft', 'pr', 'auto-merge:bug')
    ],
    edges: [
      { from: 'error', to: 'classify', port: 'next' }, { from: 'classify', to: 'issue', port: 'pass' },
      { from: 'issue', to: 'draft', port: 'next' }
    ]
  };
  let published: ClassifyResult | undefined;
  assert.equal(await executeWorkflow(graph, null, actions({
    classify: async () => outcome,
    createIssue: async (node, upstream, classification) => {
      assert.equal(node.config, 'bug');
      assert.equal(classification?.autoMerge, true);
      assert.equal(upstream.length, 1);
      assert.equal(upstream[0]?.type, 'classify');
      return { number: 12, url: 'https://github.com/o/r/issues/12' };
    },
    publish: async (_, verified, classification) => { published = classification; }
  })), 'completed');
  assert.deepEqual(published, outcome);
});

test('classifier failure pauses for review without creating an issue', async () => {
  const outcome = { verdict: 'needs_context' as const, reason: 'Missing reproduction', missing: ['reproduction'], complexity: 2, humanInput: 'required' as const, pass: false, autoMerge: false };
  const graph: Workflow = {
    name: 'Triage a crash', description: '', retries: 0, minutes: 10,
    nodes: [step('error', 'trigger', 'posthog:issue'), step('classify', 'classify', ''), step('review', 'approval', 'Review the missing context.')],
    edges: [{ from: 'error', to: 'classify', port: 'next' }, { from: 'classify', to: 'review', port: 'fail' }]
  };
  let paused: Checkpoint | undefined;
  const run = actions({
    classify: async () => outcome,
    createIssue: async () => assert.fail('Unsuitable errors must not create an issue'),
    pause: async (_, checkpoint) => { paused = structuredClone(checkpoint); },
    publish: async () => assert.fail('Unsuitable errors must not publish')
  });
  assert.equal(await executeWorkflow(graph, null, run), 'paused');
  assert.deepEqual(paused?.classification, outcome);
  assert.equal(paused?.next, null);
  assert.equal(await executeWorkflow(graph, paused, run), 'completed');
});

test('a failed check pauses for review and resuming cannot publish it', async () => {
  let paused: Checkpoint | null = null;
  const run = actions({
    check: async () => ({ exitCode: 1, output: 'Assertion failed' }),
    pause: async (_, checkpoint) => { paused = checkpoint; },
    publish: async () => assert.fail('A failed check must not publish')
  });
  assert.equal(await executeWorkflow(workflow, null, run), 'paused');
  assert.deepEqual(paused, {
    approval: 'review', next: null, workspaceFailed: true, replayFailed: false,
    outputs: [{ stepId: 'check', stepName: 'check', type: 'check', passed: false, exitCode: 1, excerpt: 'Assertion failed' }]
  });
  assert.equal(await executeWorkflow(workflow, paused, run), 'failed');
});

test('a passing replay does not clear a failed workspace check through approval', async () => {
  const config = `${'a'.repeat(40)}\n${'b'.repeat(40)}\nExpected assertion\nnpm test`;
  const graph: Workflow = {
    ...workflow,
    nodes: [...workflow.nodes, step('replay', 'replay', config)],
    edges: [{ from: 'issue', to: 'check', port: 'next' }, { from: 'check', to: 'replay', port: 'fail' },
      { from: 'replay', to: 'review', port: 'pass' }, { from: 'review', to: 'draft', port: 'next' }]
  };
  const saved: Checkpoint[] = [];
  const run = actions({
    check: async () => ({ exitCode: 1, output: 'Workspace assertion failed' }),
    replay: async () => ({ passed: true, buggy: { commit: 'a'.repeat(40), exitCode: 1, excerpt: '' }, fixed: { commit: 'b'.repeat(40), exitCode: 0, excerpt: '' } }),
    pause: async (_, checkpoint) => { saved.push(structuredClone(checkpoint)); },
    publish: async () => assert.fail('Replay did not verify the workspace')
  });
  assert.equal(await executeWorkflow(graph, null, run), 'paused');
  const [paused] = saved;
  assert.ok(paused);
  assert.equal(await executeWorkflow(graph, paused, run), 'failed');

  const { workspaceFailed, replayFailed, ...oldCheckpoint } = paused;
  assert.equal(workspaceFailed, true);
  assert.equal(replayFailed, false);
  assert.equal(await executeWorkflow(graph, { ...oldCheckpoint, failed: false }, run), 'failed');
});

test('a passing check publishes without traversing the failure branch', async () => {
  let published = 0;
  assert.equal(await executeWorkflow(workflow, null, actions({
    check: async () => ({ exitCode: 0, output: 'Passed' }),
    publish: async () => { published++; }
  })), 'completed');
  assert.equal(published, 1);
});

test('auto-merge verification is invalidated when an agent runs after a check', async () => {
  const graph: Workflow = { ...workflow, nodes: [step('issue', 'trigger'), step('check', 'check', 'npm test'), step('agent', 'agent', 'Fix'), step('draft', 'pr', 'auto-merge:basic')],
    edges: [{ from: 'issue', to: 'check', port: 'next' }, { from: 'check', to: 'agent', port: 'pass' }, { from: 'agent', to: 'draft', port: 'next' }] };
  let verified: boolean | undefined;
  await executeWorkflow(graph, null, actions({ check: async () => ({ exitCode: 0, output: '' }), agent: async () => 'done', publish: async (_, value) => { verified = value; } }));
  assert.equal(verified, false);
});

test('a check that changes the workspace does not verify it for merge', async () => {
  let verified: boolean | undefined;
  const result = await executeWorkflow(workflow, null, actions({
    check: async () => ({ exitCode: 0, output: 'updated snapshots', unchanged: false }),
    publish: async (_, value) => { verified = value; return false; }
  }));
  assert.equal(verified, false);
  assert.equal(result, 'failed');
});

test('replay requires the expected failure and the identical command passing on the fix', async () => {
  const buggy = 'a'.repeat(40), fixed = 'b'.repeat(40);
  const config = `${buggy}\n${fixed}\nExpected assertion\nnpm test`;
  const seen: [string, string][] = [];
  const run = (exitCode: number, output: string): RunAt => async (sha, command) => {
    seen.push([sha, command]);
    return sha === buggy ? { exitCode, output } : { exitCode: 0, output: '' };
  };
  assert.deepEqual(await replayRegression(config, run(1, 'Expected assertion')), {
    passed: true,
    buggy: { commit: buggy, exitCode: 1, excerpt: 'Expected assertion' },
    fixed: { commit: fixed, exitCode: 0, excerpt: '' }
  });
  assert.deepEqual(seen, [[buggy, 'npm test'], [fixed, 'npm test']]);
  assert.equal((await replayRegression(config, run(127, 'Expected assertion'))).passed, false);
  assert.equal((await replayRegression(config, run(1, 'Missing fixture'))).passed, false);
});


test('triage receives only executed steps and preserves verification evidence through approval', async () => {
  const triage: Workflow = {
    ...workflow,
    nodes: [...workflow.nodes, step('triage', 'agent', 'Summarize why verification failed.')],
    edges: [...workflow.edges, { from: 'review', to: 'triage', port: 'next' }]
  };
  let checkpoint: Checkpoint | null = null;
  let verifyCalls = 0;
  const run = actions({
    check: async () => {
      verifyCalls++;
      return { exitCode: 1, output: `Starting checks\n${'a'.repeat(20000)}\nExpected assertion failed` };
    },
    agent: async (_, upstream) => {
      assert.equal(upstream.length, 1);
      const [result] = upstream;
      assert.ok(result?.type === 'check');
      assert.equal(result.stepId, 'check');
      assert.equal(result.exitCode, 1);
      assert.ok(result.excerpt.startsWith('Starting checks'));
      assert.ok(result.excerpt.endsWith('Expected assertion failed'));
      assert.ok(result.excerpt.length <= 1200);
      return 'Failure triaged';
    },
    pause: async (_, state) => { checkpoint = structuredClone(state); },
    publish: async () => assert.fail('The passing branch did not run')
  });
  assert.equal(await executeWorkflow(triage, null, run), 'paused');
  assert.equal(await executeWorkflow(triage, checkpoint, run), 'failed');
  assert.equal(verifyCalls, 1);
});

test('a workflow may choose a connected machine by its stable device id', () => {
  const device = '3f2b8c4e-9a1d-4e6f-8b7a-1c2d3e4f5a6b';
  assert.deepEqual(validateWorkflow({ ...workflow, machine: device }), []);
  assert.deepEqual(validateWorkflow({ ...workflow, machine: '' }), []);
  assert.ok(validateWorkflow({ ...workflow, machine: 'my-laptop' }).some(error => error.includes('machine')));
  assert.ok(validateWorkflow({ ...workflow, machine: 7 as unknown as string }).some(error => error.includes('machine')));
});
