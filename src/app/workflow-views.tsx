'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useState } from 'react';
import { SieModelBadge } from '../components/sie-model-badge';
import { ButtonLink, Card, ChipButtons, EmptyState, Page, PageHeader, Table, Tag } from '../components/ui';
import type { SavedWorkflow } from '../worker/workflows/workflows.ts';

const loops = '/?tab=loops';
const tableIcon = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>;
const cardsIcon = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/></svg>;

export const WorkflowEditor = dynamic(() => import('./workflow-editor').then(module => module.WorkflowEditor), {
  loading: () => <p className="loops-list" role="status">Loading workflow editor…</p>
});

export function WorkflowList({ workflows, model }: { workflows: SavedWorkflow[]; model?: string }) {
  const [layout, setLayout] = useState<'table' | 'cards'>('table');
  const workflowLink = ({ id, name, nodes }: SavedWorkflow) => <Link className="workflow-link workflow-model-title" href={`${loops}&workflow=${id}`}>
    {model && nodes.some(node => node.type === 'agent') && <SieModelBadge model={model}/>}
    <span>{name}</span>
  </Link>;
  return <Page>
    <PageHeader title="Loops" description="Design the workflow. Follow every execution." actions={<ButtonLink variant="primary" href={`${loops}&workflow=new`}>+ New workflow</ButtonLink>}/>
    {!!workflows.length && <ChipButtons label="Workflow view" value={layout} onChange={setLayout} items={[{ id: 'table', label: 'Table', icon: tableIcon }, { id: 'cards', label: 'Cards', icon: cardsIcon }]}/>}
    {!workflows.length ? <EmptyState title="No workflows yet" action={<ButtonLink variant="primary" href={`${loops}&workflow=new&version=starter`}>Use the issue-to-draft-PR template</ButtonLink>}>Start with an empty canvas or the issue-to-draft-PR template.</EmptyState>
      : layout === 'table' ? <Table label="Workflows"><thead><tr><th scope="col">Workflow</th><th scope="col">Steps</th><th scope="col">Connections</th><th scope="col">Version</th></tr></thead>
        <tbody>{workflows.map(workflow => <tr className="workflow-list-item" key={workflow.id}>
          <td><strong>{workflowLink(workflow)}</strong><small>{workflow.description}</small></td>
          <td>{workflow.nodes.length}</td><td>{workflow.edges.length}</td><td><Tag>v{workflow.version}</Tag></td>
        </tr>)}</tbody></Table>
      : <div className="workflow-cards">{workflows.map(workflow => <Card className="workflow-list-item" key={workflow.id} title={workflowLink(workflow)}>
        <p className="muted">{workflow.description}</p><p className="muted">{workflow.nodes.length} steps · {workflow.edges.length} connections · v{workflow.version}</p>
      </Card>)}</div>}
  </Page>;
}
