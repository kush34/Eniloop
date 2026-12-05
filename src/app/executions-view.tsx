import Link from 'next/link';
import type { ReactNode } from 'react';
import { Button, EmptyState, FilterChips, Notice, Page, PageHeader, StatusPill, type Tone } from '../components/ui';
import { threadState } from '../lib/threads';
import type { getProposals, getRuns } from '../lib/runs';
import type { Issue, Repository, Session } from '../lib/github';
import { RunFeedback } from './run-feedback';
import { StopRun } from './stop-run';
import { NewRunButton } from './new-run-button';
import { PagedTable } from '../components/pagination';

type Run = Awaited<ReturnType<typeof getRuns>>[number];
const filters = [
  { id: 'all', label: 'All', match: () => true },
  { id: 'running', label: 'Running', match: (run: Run) => ['queued', 'inspecting', 'awaiting_approval'].includes(run.status) },
  { id: 'pr', label: 'PR opened', match: (run: Run) => run.events.some(event => event.kind === 'pull_request') },
  { id: 'failed', label: 'Failed', match: (run: Run) => run.status === 'failed' },
  { id: 'stopped', label: 'Stopped', match: (run: Run) => run.status === 'stopped' },
];
const tone = (value: string): Tone => value === 'success' ? 'success' : value === 'danger' ? 'danger' : 'neutral';
const when = (date: Date) => {
  const value = new Date(date), today = new Date();
  const time = value.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return value.toDateString() === today.toDateString() ? `Today, ${time}` : `${value.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time}`;
};

export function ExecutionsList({ error, selected, session, workflowFilter, issues, issueError, runs, runsError, queued, requestKey, statusFilter, query }: {
  error?: string; selected?: Repository; session: Session | null; workflowFilter?: string; issues: Issue[]; issueError?: string; runs: Run[]; runsError: boolean; queued?: string; requestKey: string; statusFilter?: string; query?: string;
}) {
  if (!selected || !session?.token) return <Page><PageHeader title="Executions" description="Start a run and follow its progress."/>
    {error && <Notice tone="danger" role="alert">{error}</Notice>}
    <EmptyState title="No repository connected" action={<Link className="ui-btn ui-btn-primary ui-btn-md" href="/?tab=connectors">Open Connectors</Link>}>Connect a repository to start an execution.</EmptyState></Page>;
  const active = filters.find(item => item.id === statusFilter) ?? filters[0];
  const search = query?.trim().toLowerCase() ?? '';
  const shown = runs.filter(active.match).filter(run => !search || `#${run.id} ${run.title ?? ''} ${run.issue_number === null ? '' : `#${run.issue_number}`} ${run.workflow_name ?? ''}`.toLowerCase().includes(search));
  const base = (id: string) => `/?tab=executions${workflowFilter ? `&workflow=${workflowFilter}` : ''}${id === 'all' ? '' : `&status=${id}`}${search ? `&q=${encodeURIComponent(search)}` : ''}`;
  return <Page>
    <PageHeader title="Executions" description={`Every agent run on ${selected.name}.`} actions={<>
      <form className="ui-search" action="/" method="get" role="search"><input type="hidden" name="tab" value="executions"/>{workflowFilter && <input type="hidden" name="workflow" value={workflowFilter}/>}{statusFilter && <input type="hidden" name="status" value={statusFilter}/>}
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
        <input name="q" placeholder="Search runs" aria-label="Search runs" defaultValue={query}/></form>
      {!workflowFilter && <NewRunButton/>}</>}/>
    {workflowFilter && <p className="muted"><Link href={`/?tab=loops&workflow=${workflowFilter}`}>Back to workflow</Link> · <Link href="/?tab=executions">All executions</Link></p>}
    {queued && /^\d+$/.test(queued) && <Notice tone="success">Run #{queued} submitted.</Notice>}
    <FilterChips label="Filter runs" items={filters.map(item => ({ label: item.label, count: runs.filter(item.match).length, href: base(item.id), active: item.id === active.id }))}/>
    {runsError ? <Notice tone="danger" role="alert">Unable to load runs. Refresh to try again.</Notice>
      : !shown.length ? <EmptyState title={runs.length ? 'No matching runs' : 'No runs yet'}>{runs.length ? 'Try another filter or search.' : 'Start a run from an open issue below.'}</EmptyState>
      : <PagedTable key={`${active.id}:${search}`} label="Runs" head={<thead><tr><th scope="col">Run</th><th scope="col">Issue</th><th scope="col">Workflow</th><th scope="col">Status</th><th scope="col" className="ui-num">Started</th></tr></thead>}
        rows={shown.map(run => { const state = threadState(run); return <tr className="execution-row" key={run.id}>
          <td><Link className="run-link" href={`/?tab=executions&run=${run.id}`}>#{run.id}</Link></td>
          <td>{run.issue_number === null ? <span className="muted">{run.title || 'Task'}</span> : <>#{run.issue_number} <span className="muted">{run.title}</span></>}</td>
          <td className="muted">{run.workflow_name ? `${run.workflow_name} · v${run.workflow_version}` : 'Default'}</td>
          <td><StatusPill tone={tone(state.tone)}>{state.label}</StatusPill></td>
          <td className="ui-num">{when(run.created_at)}</td></tr>; })}/>}
    <p className="ui-footnote">Updates automatically</p>
    {!workflowFilter && <details id="new-run" className="ui-card exec-new" open={!!issueError || undefined}><summary>New run</summary>
      {issueError ? <Notice tone="danger" role="alert">{issueError}</Notice> : issues.length ? <form method="post" action="/api/runs">
        <input type="hidden" name="csrf" value={session.csrf}/><input type="hidden" name="repository" value={selected.id}/><input type="hidden" name="request_key" value={requestKey}/>
        <label htmlFor="issue">Open issue · {selected.name}</label>
        <div className="row"><select id="issue" name="issue" defaultValue="" required><option value="" disabled>Select an issue</option>{issues.map(issue => <option key={issue.number} value={issue.number}>#{issue.number} {issue.title}</option>)}</select><Button type="submit" variant="primary">Start run</Button></div>
        <p className="muted">Showing up to the first 100 open items. The worker runs an agent in an offline sandbox, then publishes a branch and opens a pull request.</p>
      </form> : <p className="muted">No open issues found in the first 100 open items.</p>}
    </details>}
  </Page>;
}

export function RunExtras({ run, proposals, proposal, queued, canApprove, session }: { run: Run; proposals: Awaited<ReturnType<typeof getProposals>> | null; proposal?: string; queued?: string; canApprove: boolean; session: Session | null }): ReactNode {
  return <>
    <RunFeedback run={run} proposals={proposals} selected={proposal} csrf={canApprove ? session?.csrf : undefined}/>
    {queued === run.id && <Notice tone="success">Run #{queued} submitted.</Notice>}
    {run.approval_step && !canApprove && <Notice>Share this execution link with a repository maintainer for approval.</Notice>}
    {run.approval_step && canApprove && session?.csrf && <form method="post" action="/api/runs/decision" className="ui-card workflow-approval">
      <h2>Awaiting approval</h2><p>{run.events.findLast(event => event.kind === 'approval')?.message}</p>
      <p className="muted">A repository maintainer can approve and resume this run or reject it.</p>
      <input type="hidden" name="csrf" value={session.csrf}/><input type="hidden" name="run" value={run.id}/><input type="hidden" name="step" value={run.approval_step}/>
      <div className="workflow-actions"><Button type="submit" variant="primary" name="decision" value="approve">Approve and resume</Button><Button type="submit" name="decision" value="reject">Reject</Button></div>
    </form>}
    {['queued', 'inspecting', 'awaiting_approval'].includes(run.status) && run.requester === session?.userId && session?.csrf && <StopRun id={run.id} csrf={session.csrf}/>}
  </>;
}
