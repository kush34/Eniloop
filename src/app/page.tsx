import { Suspense } from 'react';
import Link from 'next/link';
import { HomeSkeleton, HomeView } from './home';
import { SidebarProvider, Sidebar, WorkspaceHeader, SidebarSettings } from './sidebar';
import { AppSidebar } from './sidebar-data';
import { getConnection } from '../lib/connections';
import { getProposals, getRuns } from '../lib/runs';
import { cookies } from 'next/headers';
import { RunPoller } from './run-poller';
import { RulesSkeleton, RulesView } from './rules-view';
import { Loops } from './loops';
import { RunDetail } from './run-detail';
import { ExecutionsList, RunExtras } from './executions-view';
import { ConnectorsView } from './connectors-view';
import { Page, PageHeader, Notice } from '../components/ui';
import { workflowId } from '../lib/workflows';
import { ThreadNavigation } from './thread-navigation';
import { config, getSession, repositories, openIssues, random, canReviewRepository, type Issue, type Session, type Repository } from '../lib/github';
export const dynamic = 'force-dynamic';
const tabs = ['Home', 'Loops', 'Executions', 'Tickets', 'Rules', 'Verification', 'Connectors', 'Settings'];
export default async function Home({ searchParams }: { searchParams: Promise<{ chat?: string; status?: string; q?: string; queued?: string; tab?: string; run?: string; error?: string; issue?: string; workflow?: string; version?: string; proposal?: string }> }) {
  const { chat, status: statusFilter, q: query, queued, tab, run, error: startError, issue, workflow, version, proposal } = await searchParams;
  const savedMode = (await cookies()).get('eniloo-sidebar')?.value;
  const initialMode = savedMode === 'collapsed' || savedMode === 'hidden' || savedMode === 'hover' ? savedMode : 'full';
  const activeTab = tabs.find(name => name.toLowerCase() === tab) ?? 'Home';
  // Home loads its own data inside Suspense so a skeleton shows while it does.
  // The header stays outside Suspense: hydrating it later, after the saved sidebar view has loaded, causes a mismatch.
  if (activeTab === 'Home') return <SidebarProvider initialMode={initialMode}><Suspense fallback={<Sidebar activeTab={activeTab}/>}><AppSidebar activeTab={activeTab}/></Suspense><section className="content home-content"><WorkspaceHeader activeTab={activeTab}/><ThreadNavigation><Suspense fallback={<HomeSkeleton/>}><HomeView runId={run} chatId={chat && /^[1-9]\d{0,17}$/.test(chat) ? chat : undefined} queued={queued} startError={startError} issue={issue}/></Suspense></ThreadNavigation></section></SidebarProvider>;
  if (activeTab === 'Rules') return <SidebarProvider initialMode={initialMode}>
    <Suspense fallback={<Sidebar activeTab={activeTab}/>}><AppSidebar activeTab={activeTab}/></Suspense>
    <section className="content"><WorkspaceHeader activeTab={activeTab}/>
      <Suspense fallback={<RulesSkeleton/>}><RulesView/></Suspense>
    </section>
  </SidebarProvider>;
  if (activeTab === 'Loops') return <SidebarProvider initialMode={initialMode}><Suspense fallback={<Sidebar activeTab={activeTab}/>}><AppSidebar activeTab={activeTab}/></Suspense>
    <section className="content loops-content"><WorkspaceHeader activeTab={activeTab}/><Loops id={workflow} version={version}/></section>
  </SidebarProvider>;
  const workflowFilter = workflow && workflowId.test(workflow) ? workflow : undefined;
  const execution = activeTab === 'Executions';
  const connectors = activeTab === 'Connectors';
  let app: ReturnType<typeof config> | undefined, error: string | undefined, repos: Repository[] = [], session: Session | null = null;
  try {
    if (execution || connectors) {
    app = config(); session = await getSession((await cookies()).get('eniloo')?.value);
    if (session?.token && session.userId) {
      repos = await repositories(session.token);
      session.selected = await getConnection(session.userId);
    }
    }
  } catch (err) { error = err instanceof Error ? err.message : 'Unable to load GitHub.'; }
  const saved = session?.selected;
  const selected = saved && repos.find(r => r.id === saved.id && r.installation === saved.installation && r.name === saved.name);
  let issues: Issue[] = [], issueError: string | undefined;
  if (execution && !run && !workflowFilter && selected && session?.token) {
    try { issues = await openIssues(selected, session.token); }
    catch { issueError = 'Unable to load issues. Check repository access and try again.'; }
  }
  let runs: Awaited<ReturnType<typeof getRuns>> = [], runsError = false, canApprove = false;
  if (execution && selected && session?.userId) {
    try {
      runs = await getRuns(session.userId, selected.name);
      const ownRun = runs.find(item => item.id === run);
      if (run && /^[1-9]\d{0,17}$/.test(run) && (!ownRun || ownRun.approval_step || ownRun.feedback_run) && session.token) {
        canApprove = await canReviewRepository(selected, session.token).catch(() => false);
        if (!ownRun && canApprove) runs = await getRuns(session.userId, selected.name, { id: run, repositoryId: selected.id });
      }
    }
    catch { runsError = true; }
  }
  const selectedRun = run ? runs.find(item => item.id === run) : undefined;
  // Only for a run that getRuns returned, so the access checks above apply.
  const proposals = selectedRun?.feedback_run ? await getProposals(selectedRun.id).catch(() => null) : [];
  const displayedRuns = workflowFilter ? runs.filter(item => item.workflow_id === workflowFilter) : runs;
  const requestKey = random();
  const runPage = execution && run;
  const body = activeTab === 'Settings' ? <div className="panel"><SidebarSettings/></div>
    : !execution && !connectors ? <Page><PageHeader title={activeTab} description="Coming soon."/></Page>
    : connectors ? <ConnectorsView error={error} session={session} app={app} repos={repos} selected={selected || undefined}/>
    : runPage ? (runsError ? <Page><Notice tone="danger" role="alert">Unable to load the run. Try again.</Notice></Page>
      : !selectedRun ? <Page><PageHeader title="Run unavailable" description="This run could not be found in your connected repository."/></Page>
      : <>
        <RunPoller quiet/>
        <RunDetail run={selectedRun}
          details={[
            { label: 'Repository', value: selected?.name ?? '' },
            ...(selectedRun.issue_number !== null ? [{ label: 'Issue', value: `#${selectedRun.issue_number}` }] : []),
            ...(selectedRun.model ? [{ label: 'Model', value: selectedRun.model }] : []),
            ...(selectedRun.workflow_id && selectedRun.requester === session?.userId ? [{ label: 'Workflow', value: <Link href={`/?tab=loops&workflow=${selectedRun.workflow_id}&version=${selectedRun.workflow_version}`}>{selectedRun.workflow_name} · v{selectedRun.workflow_version}</Link> }] : []),
            { label: 'Created', value: new Date(selectedRun.created_at).toLocaleString() },
          ]}
          actions={selectedRun.workflow && selectedRun.issue_number !== null && ['completed', 'failed', 'stopped'].includes(selectedRun.status) ? <Link className="ui-btn ui-btn-secondary ui-btn-md" href={`/feedback/${selectedRun.id}`}>Give feedback</Link> : undefined}
          extras={<RunExtras run={selectedRun} proposals={proposals} proposal={proposal} queued={queued} canApprove={canApprove} session={session}/>}/>
      </>)
    : <ExecutionsList error={error} selected={selected || undefined} session={session} workflowFilter={workflowFilter} issues={issues} issueError={issueError} runs={displayedRuns} runsError={runsError} queued={queued} requestKey={requestKey} statusFilter={statusFilter} query={query}/>;
  return <SidebarProvider initialMode={initialMode}>
    <Suspense fallback={<Sidebar activeTab={activeTab}/>}><AppSidebar activeTab={activeTab}/></Suspense>
    <section className="content"><WorkspaceHeader activeTab={activeTab} detail={runPage && selectedRun ? `Run #${selectedRun.id}` : undefined}/>{execution && selected && !runPage && <RunPoller/>}{body}</section>
  </SidebarProvider>;
}
