'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useState } from 'react';
import type { SavedWorkflow } from '../../milestone/workflows.mjs';

const loops = '/?tab=loops';

export const WorkflowEditor = dynamic(() => import('./workflow-editor').then(module => module.WorkflowEditor), {
  loading: () => <p className="loops-list" role="status">Loading workflow editor…</p>
});

export function WorkflowList({ workflows }: { workflows: SavedWorkflow[] }) {
  const [layout, setLayout] = useState<'table' | 'cards'>('table');
  const workflowLink = ({ id, name }: SavedWorkflow) => <Link className="workflow-link" href={`${loops}&workflow=${id}`}>{name}</Link>;
  return <div className="loops-list">
    <div className="loops-heading"><div><h1>Loops</h1><p>Design the workflow. Follow every execution.</p></div>
      <Link className="button" href={`${loops}&workflow=new`}>+ New workflow</Link>
    </div>
    <div className="loops-heading loops-list-heading"><h2>Your workflows</h2>
      {!!workflows.length && <div className="workflow-actions" role="group" aria-label="Workflow view">
        <button className="workflow-quiet" aria-pressed={layout === 'table'} onClick={() => setLayout('table')}>Table</button>
        <button className="workflow-quiet" aria-pressed={layout === 'cards'} onClick={() => setLayout('cards')}>Cards</button>
      </div>}
    </div>
    {!workflows.length ? <div className="workflow-empty"><p>No workflows yet. Start with an empty canvas or the issue-to-draft-PR template.</p>
      <Link href={`${loops}&workflow=new&version=starter`}>Use the issue-to-draft-PR template</Link>
    </div> : layout === 'table' ? <div className="table-scroll"><table>
      <thead><tr><th scope="col">Workflow</th><th scope="col">Steps</th><th scope="col">Connections</th><th scope="col">Version</th></tr></thead>
      <tbody>{workflows.map(workflow => <tr className="workflow-list-item" key={workflow.id}>
        <td><strong>{workflowLink(workflow)}</strong><small>{workflow.description}</small></td>
        <td>{workflow.nodes.length}</td><td>{workflow.edges.length}</td><td><span className="status">v{workflow.version}</span></td>
      </tr>)}</tbody>
    </table></div> : <div className="workflow-cards">{workflows.map(workflow => <section className="workflow-list-item" key={workflow.id}>
      <h3>{workflowLink(workflow)}</h3><p>{workflow.description}</p>
      <p>{workflow.nodes.length} steps · {workflow.edges.length} connections · v{workflow.version}</p>
    </section>)}</div>}
  </div>;
}
