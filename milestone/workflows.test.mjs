import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWorkflow } from './workflows.mjs';
import { executeWorkflow, replayRegression } from './workflow-runner.mjs';

const step = (id, type, config = '') => ({ id, type, name: id, config, x: 0, y: 0 });
const workflow = {
  name: 'Draft a fix', description: '', retries: 1, minutes: 10,
  nodes: [step('issue', 'trigger'), step('check', 'check', 'npm test'),
    step('draft', 'pr'), step('review', 'approval', 'Review the check output.')],
  edges: [{ from: 'issue', to: 'check', port: 'next' }, { from: 'check', to: 'draft', port: 'pass' },
    { from: 'check', to: 'review', port: 'fail' }]
};

test('validates reachability, branches, and cycles', () => {
  assert.deepEqual(validateWorkflow(workflow), []);
  assert.ok(validateWorkflow({ ...workflow, edges: [workflow.edges[0]] }).some(e => e.includes('reachable')));
  assert.ok(validateWorkflow({ ...workflow, edges: [...workflow.edges, { from: 'review', to: 'check', port: 'next' }] }).some(e => e.includes('cycle')));
  assert.ok(validateWorkflow({ ...workflow, edges: [...workflow.edges, { from: 'draft', to: 'check', port: 'next' }] }).length);
});

test('applies a stage instruction only to its agent without changing the saved workflow', async () => {
  const graph = { ...workflow, nodes: [step('issue', 'trigger'), step('review', 'agent', 'Review the change.'), step('draft', 'pr')],
    edges: [{ from: 'issue', to: 'review', port: 'next' }, { from: 'review', to: 'draft', port: 'next' }] };
  let received;
  const result = await executeWorkflow(graph, null, {
    assertActive: async () => {}, event: async () => {},
    beginStep: async node => node.id === 'review' ? 'Do not add color tokens.' : '',
    agent: async node => { received = node.config; return 'Reviewed'; }, publish: async () => {}
  });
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

test('a failed check pauses for review and resuming cannot publish it', async () => {
  let paused;
  const actions = {
    assertActive: async () => {}, event: async () => {}, check: async () => ({ exitCode: 1, output: 'Assertion failed' }),
    pause: async (_, checkpoint) => { paused = checkpoint; },
    publish: async () => assert.fail('A failed check must not publish')
  };
  assert.equal(await executeWorkflow(workflow, null, actions), 'paused');
  assert.deepEqual(paused, {
    approval: 'review', next: null, workspaceFailed: true, replayFailed: false,
    outputs: [{ stepId: 'check', stepName: 'check', type: 'check', passed: false, exitCode: 1, excerpt: 'Assertion failed' }]
  });
  assert.equal(await executeWorkflow(workflow, paused, actions), 'failed');
});

test('a passing replay does not clear a failed workspace check through approval', async () => {
  const config = `${'a'.repeat(40)}\n${'b'.repeat(40)}\nExpected assertion\nnpm test`;
  const graph = {
    ...workflow,
    nodes: [...workflow.nodes, step('replay', 'replay', config)],
    edges: [{ from: 'issue', to: 'check', port: 'next' }, { from: 'check', to: 'replay', port: 'fail' },
      { from: 'replay', to: 'review', port: 'pass' }, { from: 'review', to: 'draft', port: 'next' }]
  };
  let paused;
  const actions = {
    assertActive: async () => {}, event: async () => {},
    check: async () => ({ exitCode: 1, output: 'Workspace assertion failed' }),
    replay: async () => ({ passed: true, buggy: {}, fixed: {} }),
    pause: async (_, checkpoint) => { paused = JSON.parse(JSON.stringify(checkpoint)); },
    publish: async () => assert.fail('Replay did not verify the workspace')
  };
  assert.equal(await executeWorkflow(graph, null, actions), 'paused');
  assert.equal(await executeWorkflow(graph, paused, actions), 'failed');

  const { workspaceFailed, replayFailed, ...oldCheckpoint } = paused;
  assert.equal(await executeWorkflow(graph, { ...oldCheckpoint, failed: false }, actions), 'failed');
});

test('a passing check publishes without traversing the failure branch', async () => {
  let published = 0;
  assert.equal(await executeWorkflow(workflow, null, {
    assertActive: async () => {}, event: async () => {}, check: async () => ({ exitCode: 0, output: 'Passed' }),
    publish: async () => { published++; }, pause: async () => assert.fail('Unexpected approval')
  }), 'completed');
  assert.equal(published, 1);
});

test('auto-merge verification is invalidated when an agent runs after a check', async () => {
  const graph = { ...workflow, nodes: [step('issue', 'trigger'), step('check', 'check', 'npm test'), step('agent', 'agent', 'Fix'), step('draft', 'pr', 'auto-merge:basic')],
    edges: [{ from: 'issue', to: 'check', port: 'next' }, { from: 'check', to: 'agent', port: 'pass' }, { from: 'agent', to: 'draft', port: 'next' }] };
  let verified;
  await executeWorkflow(graph, null, { assertActive: async () => {}, event: async () => {}, check: async () => ({ exitCode: 0, output: '' }), agent: async () => 'done', publish: async (_, value) => { verified = value; } });
  assert.equal(verified, false);
});

test('a check that changes the workspace does not verify it for merge', async () => {
  let verified;
  const result = await executeWorkflow(workflow, null, {
    assertActive: async () => {}, event: async () => {},
    check: async () => ({ exitCode: 0, output: 'updated snapshots', unchanged: false }),
    publish: async (_, value) => { verified = value; return false; }
  });
  assert.equal(verified, false);
  assert.equal(result, 'failed');
});

test('replay requires the expected failure and the identical command passing on the fix', async () => {
  const buggy = 'a'.repeat(40), fixed = 'b'.repeat(40);
  const config = `${buggy}\n${fixed}\nExpected assertion\nnpm test`;
  const seen = [];
  const run = (exitCode, output) => (sha, command) => {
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
  const triage = {
    ...workflow,
    nodes: [...workflow.nodes, step('triage', 'agent', 'Summarize why verification failed.')],
    edges: [...workflow.edges, { from: 'review', to: 'triage', port: 'next' }]
  };
  let checkpoint;
  let verifyCalls = 0;
  const actions = {
    assertActive: async () => {},
    event: async () => {},
    check: async () => {
      verifyCalls++;
      return { exitCode: 1, output: `Starting checks\n${'a'.repeat(20000)}\nExpected assertion failed` };
    },
    agent: async (_, upstream) => {
      assert.equal(upstream.length, 1);
      const [result] = upstream;
      assert.equal(result.stepId, 'check');
      assert.equal(result.exitCode, 1);
      assert.ok(result.excerpt.startsWith('Starting checks'));
      assert.ok(result.excerpt.endsWith('Expected assertion failed'));
      assert.ok(result.excerpt.length <= 1200);
      return 'Failure triaged';
    },
    pause: async (_, state) => { checkpoint = JSON.parse(JSON.stringify(state)); },
    publish: async () => assert.fail('The passing branch did not run')
  };
  assert.equal(await executeWorkflow(triage, null, actions), 'paused');
  assert.equal(await executeWorkflow(triage, checkpoint, actions), 'failed');
  assert.equal(verifyCalls, 1);
});
