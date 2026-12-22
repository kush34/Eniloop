'use client';

import { ProviderLogo } from '../components/ui';
import { LoadingIndicator } from '../components/loading-indicator';

import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { Button, EmptyState, FilterChips, Notice, Page, PageHeader, StatusPill, type Tone } from '../components/ui';
import { threadState } from '../lib/threads';
import { executionsHref, type ExecutionDetail, type ExecutionIssues, type ExecutionResponse, type ExecutionSummary, type ExecutionWorkspace } from '../lib/execution-data';
import { workflowId } from '../lib/workflow-identifiers';
import { isFresh, pollInterval } from '../lib/view-cache';
import { appendEvents, eventsCursor } from '../lib/run-events';
import { RunFeedback } from './run-feedback';
import { StopRun } from './stop-run';
import { RetryRun } from './retry-run';
import { NewRunButton } from './new-run-button';
import { PagedTable } from '../components/pagination';
import { RunDetail, modelName } from './run-detail';
import { WorkspaceHeader } from './sidebar';
import { ExecutionForm, ExecutionLink, navigateExecution, useExecutionCache } from './execution-cache';
import { useHomeCache } from './thread-navigation';
import { Dropdown } from '../components/dropdown';

const issuesLifetime = 30_000;
const filters = [
  { id: 'all', label: 'All', match: () => true },
  { id: 'running', label: 'Running', match: (run: ExecutionSummary) => ['queued', 'inspecting', 'awaiting_approval'].includes(run.status) },
  { id: 'pr', label: 'PR opened', match: (run: ExecutionSummary) => run.has_pull_request },
  { id: 'failed', label: 'Failed', match: (run: ExecutionSummary) => run.status === 'failed' },
  { id: 'stopped', label: 'Stopped', match: (run: ExecutionSummary) => run.status === 'stopped' },
];
const tone = (value: string): Tone => value === 'success' ? 'success' : value === 'danger' ? 'danger' : 'neutral';
const when = (date: string) => {
  const value = new Date(date), today = new Date();
  const time = value.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return value.toDateString() === today.toDateString() ? `Today, ${time}` : `${value.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time}`;
};

function ExecutionsList({ workspace, workflowFilter, options, runs: allRuns, queued, statusFilter, query, projectFilter }: {
  workspace: ExecutionWorkspace; workflowFilter?: string; options?: ExecutionIssues; runs: ExecutionSummary[];
  queued?: string; statusFilter?: string; query?: string; projectFilter?: string;
}) {
  const { repository, csrf } = workspace;
  const active = filters.find(item => item.id === statusFilter) ?? filters[0];
  const search = query?.trim().toLowerCase() ?? '';
  const projects = [...new Set(allRuns.map(run => run.repository))].sort();
  const project = projectFilter && projects.includes(projectFilter) ? projectFilter : '';
  const runs = project ? allRuns.filter(run => run.repository === project) : allRuns;
  const shown = runs.filter(active.match).filter(run => !search || `#${run.id} ${run.repository} ${run.title ?? ''} ${run.issue_number === null ? '' : `#${run.issue_number}`} ${run.workflow_name ?? ''}`.toLowerCase().includes(search));
  const base = (id: string, text: string, only = project) => `${executionsHref}${workflowFilter ? `&workflow=${workflowFilter}` : ''}${only ? `&project=${encodeURIComponent(only)}` : ''}${id === 'all' ? '' : `&status=${id}`}${text ? `&q=${encodeURIComponent(text)}` : ''}`;
  return <Page>
    <PageHeader title="Executions" description="Every agent run across your projects." actions={<>
      {projects.length > 1 && <Dropdown className="exec-projects" aria-label="Filter by project" value={project} onChange={event => navigateExecution(base(active.id, search, event.target.value))}>
        <option value="">All projects</option>
        {projects.map(name => <option key={name} value={name}>{name}</option>)}
      </Dropdown>}
      <form key={query} className="ui-search" role="search" onSubmit={event => {
        event.preventDefault();
        const text = new FormData(event.currentTarget).get('q');
        navigateExecution(base(active.id, typeof text === 'string' ? text.trim() : ''));
      }}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
        <input name="q" placeholder="Search runs" aria-label="Search runs" defaultValue={query}/></form>
      {!workflowFilter && repository && <NewRunButton/>}</>}/>
    {workflowFilter && <p className="muted"><Link href={`/?tab=loops&workflow=${workflowFilter}`}>Back to workflow</Link> · <ExecutionLink href={executionsHref}>All executions</ExecutionLink></p>}
    {queued && /^\d+$/.test(queued) && <Notice tone="success">Run #{queued} submitted.</Notice>}
    <FilterChips label="Filter runs" navigate={navigateExecution} items={filters.map(item => ({ label: item.label, count: runs.filter(item.match).length, href: base(item.id, search), active: item.id === active.id }))}/>
    {!shown.length ? <EmptyState title={runs.length ? 'No matching runs' : 'No runs yet'}>{runs.length ? 'Try another filter or search.' : repository ? 'Start a run from an open issue below.' : 'Connect a repository in Connectors to start a run.'}</EmptyState>
      : <PagedTable key={`${project}:${active.id}:${search}`} label="Runs" head={<thead><tr><th scope="col">Run</th><th scope="col">Project</th><th scope="col">Issue</th><th scope="col">Workflow</th><th scope="col">Status</th><th scope="col" className="ui-num">Started</th></tr></thead>}
        rows={shown.map(run => { const state = threadState({ status: run.status, events: run.has_pull_request ? [{ kind: 'pull_request' }] : [] }); return <tr className="execution-row" key={run.id}>
          <td><ExecutionLink className="run-link" href={`${executionsHref}&run=${run.id}`}>#{run.id}</ExecutionLink></td>
          <td className="muted" title={run.repository}>{run.repository.split('/').pop()}</td>
          <td>{run.issue_number === null ? <span className="muted">{run.title || 'Task'}</span> : <>#{run.issue_number} <span className="muted">{run.title}</span></>}</td>
          <td className="muted">{run.workflow_name ? `${run.workflow_name} · v${run.workflow_version}` : 'Default'}</td>
          <td><StatusPill tone={tone(state.tone)}>{state.label}</StatusPill></td>
          <td className="ui-num">{when(run.created_at)}</td></tr>; })}/>}
    <p className="ui-footnote">Updates automatically</p>
    {!workflowFilter && repository && (!options || !!options.error || options.issues.length > 0) && <details id="new-run" className="ui-card exec-new" open={!!options?.error || undefined}><summary>New run</summary>
      {!options ? <LoadingIndicator label="Loading issues" compact/> : options.error ? <Notice tone="danger" role="alert">{options.error}</Notice> : options.issues.length ? <ExecutionForm action="/api/runs" newRun>
        <input type="hidden" name="csrf" value={csrf}/><input type="hidden" name="repository" value={repository.id}/>
        <label htmlFor="issue">Open issue · {repository.name}</label>
        <div className="row"><Dropdown id="issue" name="issue" defaultValue="" required><option value="" disabled>Select an issue</option>{options.issues.map(issue => <option key={issue.number} value={issue.number}>#{issue.number} {issue.title}</option>)}</Dropdown><Button type="submit" variant="primary">Start run</Button></div>
        <p className="muted">Showing up to the first 100 open items. The worker runs an agent in an offline sandbox, then publishes a branch and opens a pull request.</p>
      </ExecutionForm> : null}
    </details>}
  </Page>;
}

function RunExtras({ detail, proposal, queued, workspace }: {
  detail: ExecutionDetail; proposal?: string; queued?: string; workspace: ExecutionWorkspace;
}): ReactNode {
  const { run, proposals, canApprove } = detail;
  const { csrf } = workspace;
  return <>
    <RunFeedback run={run} proposals={proposals} selected={proposal} csrf={canApprove ? csrf : undefined}/>
    {queued === run.id && <Notice tone="success">Run #{queued} submitted.</Notice>}
    {run.approval_step && !canApprove && <Notice>Share this execution link with a repository maintainer for approval.</Notice>}
    {run.approval_step && canApprove && <ExecutionForm action="/api/runs/decision" className="ui-card workflow-approval">
      <h2>Awaiting approval</h2><p>{run.events.findLast(event => event.kind === 'approval')?.message}</p>
      <p className="muted">A repository maintainer can approve and resume this run or reject it.</p>
      <input type="hidden" name="csrf" value={csrf}/><input type="hidden" name="run" value={run.id}/><input type="hidden" name="step" value={run.approval_step}/>
      <div className="workflow-actions"><Button type="submit" variant="primary" name="decision" value="approve">Approve and resume</Button><Button type="submit" name="decision" value="reject">Reject</Button></div>
    </ExecutionForm>}
  </>;
}

function MergePullRequest({ run, csrf, onChanged }: { run: ExecutionDetail['run']; csrf: string; onChanged: () => void }) {
  const [state, setState] = useState<'idle' | 'merging' | 'error'>('idle');
  const [error, setError] = useState('');
  async function merge() {
    setState('merging');
    setError('');
    try {
      const body = new FormData();
      body.set('run', run.id);
      body.set('csrf', csrf);
      const response = await fetch('/api/runs/merge', { method: 'POST', body });
      if (!response.ok) throw new Error(await response.text() || 'Unable to merge the pull request.');
      onChanged();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to merge the pull request.');
      setState('error');
    }
  }
  return <div>
    <Button type="button" variant="primary" className="run-merge" onClick={merge} disabled={state === 'merging'}>{state === 'merging' ? 'Merging…' : 'Merge'}</Button>
    {state === 'error' && <Notice tone="danger" role="alert">{error}</Notice>}
  </div>;
}

export function ExecutionsView() {
  const params = useSearchParams();
  const runId = params.get('run') || null;
  const repositoryId = runId ? params.get('repo') : null;
  const workflow = params.get('workflow') ?? '';
  const workflowFilter = workflowId.test(workflow) ? workflow : undefined;
  const proposal = params.get('proposal') ?? undefined;
  const queued = params.get('queued') ?? undefined;
  const statusFilter = params.get('status') ?? undefined;
  const projectFilter = params.get('project') ?? undefined;
  const query = params.get('q') ?? undefined;
  const { cache, store, revision, refresh, setLastHref } = useExecutionCache();
  const { refresh: refreshHome } = useHomeCache();
  const [failedId, setFailedId] = useState<string | null>();
  const [refreshingId, setRefreshingId] = useState<string>();
  const detail = runId ? cache.details.get(runId)?.data : undefined;
  const list = cache.list?.data;
  const latest = useRef(cache);
  const refreshRun = () => { refresh(); refreshHome(); };
  const includeIssues = !runId && !workflowFilter;
  const remember = new URLSearchParams(params);
  remember.delete('queued');
  remember.set('tab', 'executions');
  const lastHref = `/?${remember}`;

  useEffect(() => { latest.current = cache; }, [cache]);
  useEffect(() => { setLastHref(lastHref); }, [lastHref, setLastHref]);

  useEffect(() => {
    const controller = new AbortController();
    let pending = false;
    async function load() {
      if (pending) return;
      const current = latest.current;
      const entry = runId ? current.details.get(runId) : current.list;
      const needsIssues = includeIssues && !isFresh(current.options, revision, issuesLifetime);
      if (isFresh(entry, revision) && !needsIssues) return;
      pending = true;
      const read = { revision, readAt: Date.now() };
      const request = new URLSearchParams();
      if (runId) request.set('run', runId);
      if (repositoryId) request.set('repo', repositoryId);
      if (needsIssues) request.set('issues', '1');
      const held = runId ? current.details.get(runId)?.data?.run.events : undefined;
      const cursor = eventsCursor(held);
      if (cursor) {
        request.set('after', cursor.after);
        request.set('have', String(cursor.have));
      }
      try {
        const response = await fetch(`/api/executions?${request}`, { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('Unable to load executions.');
        const data: ExecutionResponse = await response.json();
        if (controller.signal.aborted) return;
        if (data.status === 'ready' && data.detail?.eventsAfter && held) data.detail.run.events = appendEvents(held, data.detail.run.events);
        store(data, runId, read);
        setFailedId(undefined);
      } catch {
        if (!controller.signal.aborted) setFailedId(runId);
      } finally {
        pending = false;
        if (!controller.signal.aborted && runId) setRefreshingId(id => id === runId ? undefined : id);
      }
    }
    setFailedId(undefined);
    void load();
    const poll = () => { if (document.visibilityState === 'visible') void load(); };
    const timer = window.setInterval(poll, pollInterval);
    document.addEventListener('visibilitychange', poll);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [runId, repositoryId, includeIssues, revision, store]);

  const loadedRun = detail?.run.id;
  useEffect(() => {
    if (!loadedRun) return;
    if (window.location.hash === '#proposal' || window.location.hash === '#linked-feedback') {
      document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
    }
  }, [loadedRun]);

  const workspace = cache.workspace;
  const failed = failedId === runId;
  const summary = runId ? list?.find(run => run.id === runId) : undefined;
  const body = () => {
    if (runId && detail && workspace) {
      const { run, repository } = detail;
      return <RunDetail key={run.id} run={run} refreshing={refreshingId === run.id} refreshFailed={failed}
        pullRequest={detail.pullRequest}
        onRefresh={() => { setRefreshingId(run.id); refresh(); }}
        details={[
          { label: 'Repository', value: <a href={`https://github.com/${repository.name}`} target="_blank" rel="noreferrer">{repository.name}</a> },
          ...(run.issue_number !== null ? [{ label: 'Issue', value: <a href={`https://github.com/${repository.name}/issues/${run.issue_number}`} target="_blank" rel="noreferrer">#{run.issue_number}</a> }] : []),
          ...(run.model ? [{ label: 'Model', value: <span className="run-model"><span>{modelName(run.model)}</span><ProviderLogo name={run.model}/></span> }] : []),
          ...(detail.connected && run.workflow_id && run.requester === workspace.userId ? [{ label: 'Workflow', value: <Link href={`/?tab=loops&workflow=${run.workflow_id}&version=${run.workflow_version}`}>{run.workflow_name} · v{run.workflow_version}</Link> }] : []),
          { label: 'Created', value: new Date(run.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) },
        ]}
        actions={<>
          {run.requester === workspace.userId && <StopRun key={run.id} id={run.id} csrf={workspace.csrf} onChanged={refreshRun} disabled={!['queued', 'inspecting', 'awaiting_approval'].includes(run.status)} iconOnly/>}
          {detail.canMerge && detail.pullRequest?.state === 'open' && detail.pullRequest.mergeable &&
            <MergePullRequest run={run} csrf={workspace.csrf} onChanged={refreshRun}/>}
          {run.retry_finished_at && <RetryRun key={run.retry_finished_at} id={run.id} finishedAt={run.retry_finished_at} csrf={workspace.csrf} onChanged={refreshRun}/>}
          {detail.connected && run.workflow && run.issue_number !== null && ['completed', 'failed', 'stopped'].includes(run.status) && <Link className="ui-btn ui-btn-secondary ui-btn-md" href={`/feedback/${run.id}`}>Give feedback</Link>}
        </>}
        extras={<RunExtras detail={detail} proposal={proposal} queued={queued} workspace={workspace}/>}/>;
    }
    if (!runId && workspace && list) return <ExecutionsList workspace={workspace} workflowFilter={workflowFilter} options={cache.options?.data}
      runs={workflowFilter ? list.filter(run => run.workflow_id === workflowFilter) : list} queued={queued} statusFilter={statusFilter} query={query} projectFilter={projectFilter}/>;
    if (failed) return <Page><Notice tone="danger" role="alert">Unable to load {runId ? 'the run' : 'executions'}. Try again.</Notice><Button onClick={refresh}>Retry</Button></Page>;
    if (runId && (cache.status === 'disconnected' || detail === null)) {
      return <Page><PageHeader title="Run unavailable" description="This run could not be found in your repositories."/></Page>;
    }
    if (cache.status === 'disconnected') return <Page><PageHeader title="Executions" description="Start a run and follow its progress."/>
      <EmptyState title="No accessible repositories" action={<Link className="ui-btn ui-btn-primary ui-btn-md" href="/?tab=connectors">Open Connectors</Link>}>Check GitHub App repository access to start an execution.</EmptyState></Page>;
    const state = summary && threadState({ status: summary.status, events: summary.has_pull_request ? [{ kind: 'pull_request' }] : [] });
    return <Page>
      {summary && state && <PageHeader title={summary.title || 'Task'} description={`Run #${summary.id}`} actions={<StatusPill tone={tone(state.tone)}>{state.label}</StatusPill>}/>}
      <LoadingIndicator label={runId ? 'Loading run' : 'Loading executions'}/>
    </Page>;
  };
  return <><WorkspaceHeader activeTab="Executions" detail={loadedRun ? `Run #${loadedRun}` : undefined}/>{body()}</>;
}
