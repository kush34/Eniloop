import type { Workflow } from '../worker/workflows/workflows.ts';

type Event = { kind: string; message: string; attempt: number };
export type NodeState = 'not reached' | 'unknown' | 'reached' | 'running' | 'awaiting approval' | 'failed' | 'stopped' | 'completed';

export function workflowProgress(workflow: Workflow, events: Event[], status: string) {
  const states = new Map(workflow.nodes.map(node => [node.id, 'not reached' as NodeState]));
  let current: string | undefined;
  let identified = false;
  let attempt = 0;
  for (const event of events) {
    if (event.attempt !== attempt) {
      // Approval resumes in a new attempt; retries start from the trigger.
      attempt = event.attempt;
      identified = false;
      current = undefined;
    }
    if (event.kind === 'step_id') {
      identified = true;
      if (states.has(event.message)) { current = event.message; states.set(current, 'reached'); }
      else current = undefined;
    } else if (event.kind === 'step' && !identified) {
      const matches = workflow.nodes.filter(node => node.name === event.message);
      current = matches.length === 1 ? matches[0].id : undefined;
      if (current) states.set(current, 'reached');
      else if (matches.length > 1) matches.forEach(node => { if (states.get(node.id) === 'not reached') states.set(node.id, 'unknown'); });
    } else if (event.kind === 'step') {
      identified = false;
    }
  }
  if (current) {
    const state = status === 'awaiting_approval' ? 'awaiting approval' : status === 'inspecting' ? 'running' : status === 'failed' ? 'failed' : status === 'stopped' ? 'stopped' : status === 'completed' ? 'completed' : 'reached';
    states.set(current, state);
  }
  return states;
}
