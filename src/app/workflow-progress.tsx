'use client';

import Link from 'next/link';
import type { SavedWorkflow } from '../worker/workflows/workflows.ts';
import { workflowProgress } from '../lib/workflow-progress';
import { WorkflowCanvas } from './workflow-canvas';

const noop = () => {};

export function WorkflowProgress({ workflow, events, status }: { workflow: SavedWorkflow; events: { kind: string; message: string; attempt: number }[]; status: string }) {
  const states = workflowProgress(workflow, events, status);
  return <section className="thread-workflow" aria-label="Workflow progress">
    <div className="thread-workflow-heading"><div><h2>Workflow</h2><p>{workflow.name} · v{workflow.version}</p></div><Link href={`/?tab=loops&workflow=${encodeURIComponent(workflow.id)}&version=${workflow.version}`}>View workflow</Link></div>
    <div className="thread-workflow-canvas"><WorkflowCanvas workflow={workflow} historical executionStates={Object.fromEntries(states)} onSelect={noop} onPositions={noop} onConnect={noop}/></div>
    <p className="thread-workflow-note">Reached means the step started; check the activity below for its result.</p>
    <details className="thread-workflow-text"><summary>View step states as text</summary><ul>{workflow.nodes.map(node => <li key={node.id}>{node.name}: {states.get(node.id)}</li>)}</ul></details>
  </section>;
}
