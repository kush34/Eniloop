'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useState } from 'react';
import { ArrowRight, Bot, Bug, CalendarDays, CircleDollarSign, FileText, GitPullRequest, Headset, MessageCircle, ReceiptText, Sparkles, UserRoundCheck } from 'lucide-react';
import { LogoStack, type StackLogo } from '../components/logo-stack';
import { BrandMark, ButtonLink, ProviderLogo, Card, ChipButtons, EmptyState, Page, PageHeader, Table, Tag } from '../components/ui';
import type { SavedWorkflow } from '../worker/workflows/workflows.ts';
import { businessTemplates, softwareTemplates } from './workflow-templates';

const loops = '/?tab=loops';
const tableIcon = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>;
const cardsIcon = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/></svg>;
const softwareDetails = [
  { icon: GitPullRequest, steps: ['Issue', 'Implement', 'Verify', 'Draft PR'] },
  { icon: Bug, steps: ['Issue', 'Fix + test', 'Verify', 'Draft PR'] },
  { icon: UserRoundCheck, steps: ['Plan', 'Approval', 'Implement', 'Draft PR'] },
  { icon: FileText, steps: ['Issue', 'Update docs', 'Verify', 'Draft PR'] },
  { icon: Bug, steps: ['PostHog error', 'Classify', 'Create issue', 'Implement', 'Verify', 'Draft PR'] },
];
/** Model, SIE (always) and the platforms a workflow touches, in that order. */
function workflowLogos({ nodes }: SavedWorkflow, model?: string): StackLogo[] {
  const logos: StackLogo[] = [];
  if (model && nodes.some(node => node.type === 'agent')) logos.push({ id: 'model', label: model, logo: <ProviderLogo name={model}/> });
  logos.push({ id: 'sie', label: 'Superlinked SIE', logo: null, className: 'logo-stack-sie' });
  if (nodes.some(node => node.type === 'trigger' && node.config.startsWith('posthog:'))) logos.push({ id: 'posthog', label: 'PostHog', logo: <BrandMark slug="posthog" mono size={15}/> });
  if (nodes.some(node => ['github-issue', 'pr'].includes(node.type) || (node.type === 'trigger' && !node.config.startsWith('posthog:')))) logos.push({ id: 'github', label: 'GitHub', logo: <BrandMark slug="github" mono size={15}/> });
  return logos;
}
const businessIcons = [MessageCircle, CalendarDays, CircleDollarSign, Headset, ReceiptText];

export const WorkflowEditor = dynamic(() => import('./workflow-editor').then(module => module.WorkflowEditor), {
  loading: () => <p className="loops-list" role="status">Loading workflow editor…</p>
});

export function WorkflowList({ workflows, model }: { workflows: SavedWorkflow[]; model?: string }) {
  const [layout, setLayout] = useState<'table' | 'cards'>('table');
  const [templateCategory, setTemplateCategory] = useState<'software' | 'business'>('software');
  const workflowLink = (workflow: SavedWorkflow) => <Link className="workflow-link" href={`${loops}&workflow=${workflow.id}`}>{workflow.name}</Link>;
  return <Page>
    <PageHeader title="Loops" description="Design the workflow. Follow every execution." actions={<ButtonLink variant="primary" href={`${loops}&workflow=new`}>+ New workflow</ButtonLink>}/>
    {!!workflows.length && <ChipButtons label="Workflow view" value={layout} onChange={setLayout} items={[{ id: 'table', label: 'Table', icon: tableIcon }, { id: 'cards', label: 'Cards', icon: cardsIcon }]}/>}
    {!workflows.length ? <EmptyState title="No workflows yet" action={<ButtonLink variant="primary" href={`${loops}&workflow=new&version=starter`}>Use the issue-to-draft-PR template</ButtonLink>}>Start with an empty canvas or the issue-to-draft-PR template.</EmptyState>
      : layout === 'table' ? <Table label="Workflows"><thead><tr><th scope="col">Workflow</th><th scope="col">Steps</th><th scope="col">Connections</th><th scope="col">Version</th></tr></thead>
        <tbody>{workflows.map(workflow => <tr className="workflow-list-item" key={workflow.id}>
          <td className="workflow-name-cell"><div className="workflow-identity">
            <LogoStack logos={workflowLogos(workflow, model)}/>
            <div className="workflow-identity-text"><strong>{workflowLink(workflow)}</strong>{workflow.description && <small title={workflow.description}>{workflow.description}</small>}</div>
          </div></td>
          <td>{workflow.nodes.length}</td><td>{workflow.edges.length}</td><td><Tag>v{workflow.version}</Tag></td>
        </tr>)}</tbody></Table>
      : <div className="workflow-cards">{workflows.map(workflow => <Card className="workflow-list-item" key={workflow.id} title={<span className="workflow-model-title"><LogoStack logos={workflowLogos(workflow, model)}/>{workflowLink(workflow)}</span>}>
        <p className="muted">{workflow.description}</p><p className="muted">{workflow.nodes.length} steps · {workflow.edges.length} connections · v{workflow.version}</p>
      </Card>)}</div>}
    <section className="workflow-templates" aria-labelledby="templates-title">
      <div className="template-header">
        <div className="template-heading"><span className="template-heading-icon"><Sparkles size={17} aria-hidden="true"/></span><div><h2 id="templates-title">Start with a template</h2><p>Pick a workflow and make it your own.</p></div></div>
        <ChipButtons label="Template category" value={templateCategory} onChange={setTemplateCategory} items={[{ id: 'software', label: 'Software' }, { id: 'business', label: 'Business' }]}/>
      </div>
      {templateCategory === 'software' ? <div className="workflow-template-grid">{softwareTemplates.map((template, index) => {
        const { icon: TemplateIcon, steps } = softwareDetails[index];
        return <Link key={template.id} className="workflow-template-card" href={`${loops}&workflow=new&template=${template.id}`}>
          <div className="template-card-top"><span className="template-icon"><TemplateIcon size={17} aria-hidden="true"/></span><ArrowRight className="template-arrow" size={17} aria-hidden="true"/></div>
          <div className="template-copy"><h3>{template.name}</h3><p>{template.description}</p></div>
          <div className="template-steps" aria-label={`Steps: ${steps.join(', ')}`}>{steps.map((step, i) => <span key={step}>{i > 0 && <span className="template-step-arrow" aria-hidden="true">→</span>}{step}</span>)}</div>
          <span className="template-action">Use template <ArrowRight size={13} aria-hidden="true"/></span>
        </Link>;
      })}</div> : <>
        <div className="template-coming"><Bot size={16} aria-hidden="true"/><span>Business workflows are coming soon. They need new connectors and workflow steps.</span></div>
        <div className="workflow-template-grid">{businessTemplates.map((template, index) => {
          const TemplateIcon = businessIcons[index];
          return <div key={template.name} className="workflow-template-card template-unavailable">
            <div className="template-card-top"><span className="template-icon"><TemplateIcon size={17} aria-hidden="true"/></span><span className="template-status">Coming soon</span></div>
            <div className="template-copy"><h3>{template.name}</h3><p>{template.description}</p></div>
            <span className="template-requires">Requires {template.requires}</span>
          </div>;
        })}</div>
      </>}
    </section>
  </Page>;
}
