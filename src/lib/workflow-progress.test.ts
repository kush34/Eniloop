import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { workflowProgress } from './workflow-progress.ts';
import type { Workflow } from '../worker/workflows/workflows.ts';

const workflow: Workflow = { name: 'Test', description: '', retries: 1, minutes: 1, nodes: [
  { id: 'start', name: 'Start', type: 'trigger', config: '', x: 0, y: 0 },
  { id: 'check', name: 'Check', type: 'check', config: '', x: 0, y: 1 },
  { id: 'other', name: 'Check', type: 'agent', config: '', x: 0, y: 2 },
], edges: [{ from: 'start', to: 'check', port: 'next' }, { from: 'check', to: 'other', port: 'fail' }] };
const event = (kind: string, message: string, attempt = 1) => ({ kind, message, attempt });

test('uses node IDs and retains unvisited branches', () => {
  const states = workflowProgress(workflow, [event('step_id', 'start'), event('step', 'Start'), event('step_id', 'check'), event('step', 'Check')], 'inspecting');
  assert.equal(states.get('start'), 'reached');
  assert.equal(states.get('check'), 'running');
  assert.equal(states.get('other'), 'not reached');
});

test('does not guess which duplicate name was reached in an older run', () => {
  const states = workflowProgress(workflow, [event('step', 'Start'), event('step', 'Check')], 'failed');
  assert.equal(states.get('start'), 'reached');
  assert.equal(states.get('check'), 'unknown');
  assert.equal(states.get('other'), 'unknown');
});

test('does not mark the previous attempt as failed before a retry starts a step', () => {
  const states = workflowProgress(workflow, [event('step', 'Start'), event('error', 'failed', 2)], 'failed');
  assert.equal(states.get('start'), 'reached');
});
