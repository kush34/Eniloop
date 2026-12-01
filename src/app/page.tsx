import { Suspense } from 'react';
import Link from 'next/link';
import { HomeSkeleton, HomeView } from './home';
import { SidebarProvider, Sidebar, WorkspaceHeader, SidebarSettings } from './sidebar';
import { getConnection } from '../lib/connections';
import { getRuns } from '../lib/runs';
import { cookies } from 'next/headers';
import { StopRun } from './stop-run';
import { RunPoller } from './run-poller';
import { RulesSkeleton, RulesView } from './rules-view';
import { config, getSession, repositories, openIssues, random, type Issue, type Session, type Repository } from '../lib/github';
export const dynamic = 'force-dynamic';
const tabs = ['Home', 'Loops', 'Executions', 'Tickets', 'Rules', 'Verification', 'Connectors', 'Settings'];
export default async function Home({ searchParams }: { searchParams: Promise<{ queued?: string; tab?: string; run?: string; error?: string; issue?: string }> }) {
  const { queued, tab, run, error: startError, issue } = await searchParams;
  const savedMode = (await cookies()).get('eniloo-sidebar')?.value;
  const initialMode = savedMode === 'collapsed' || savedMode === 'hidden' ? savedMode : 'full';
  const activeTab = tabs.find(name => name.toLowerCase() === tab) ?? 'Home';
  // Home loads its own data inside Suspense so a skeleton shows while it does.
  // The header stays outside Suspense: hydrating it later, after the saved sidebar view has loaded, causes a mismatch.
  if (activeTab === 'Home') return <SidebarProvider initialMode={initialMode}><Sidebar activeTab={activeTab}/><section className="content home-content"><WorkspaceHeader activeTab={activeTab}/><Suspense key={run ?? 'new'} fallback={<HomeSkeleton/>}><HomeView runId={run} queued={queued} startError={startError} issue={issue}/></Suspense></section></SidebarProvider>;
  if (activeTab === 'Rules') return <SidebarProvider initialMode={initialMode}>
    <Sidebar activeTab={activeTab}/>
    <section className="content"><WorkspaceHeader activeTab={activeTab}/>
      <Suspense fallback={<RulesSkeleton/>}><RulesView/></Suspense>
    </section>
  </SidebarProvider>;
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
  if (execution && !run && selected && session?.token) {
    try { issues = await openIssues(selected, session.token); }
    catch { issueError = 'Unable to load issues. Check repository access and try again.'; }
  }
  let runs: Awaited<ReturnType<typeof getRuns>> = [], runsError = false;
  if (execution && selected && session?.userId) {
    try { runs = await getRuns(session.userId, selected.name); }
    catch { runsError = true; }
  }
  const selectedRun = run ? runs.find(item => item.id === run) : undefined;
  const requestKey = random();
  return <SidebarProvider initialMode={initialMode}>
    <Sidebar activeTab={activeTab}/>
    <section className="content"><WorkspaceHeader activeTab={activeTab}/><div className={`panel ${execution ? 'execution-panel' : 'connectors-panel'}`}>
      {execution && selected && <RunPoller/>}
      {activeTab === 'Settings' ? <SidebarSettings/> : !execution && !connectors ? <><h1>{activeTab}</h1><p>Coming soon.</p></> : execution && run ? <><Link href="/?tab=executions">← All executions</Link>{runsError ? <p className="notice" role="alert">Unable to load the run. Try again.</p> : !selectedRun ? <><h1>Run unavailable</h1><p>This run could not be found in your connected repository.</p></> : <><h1>Run #{selectedRun.id}</h1><p>Issue #{selectedRun.issue_number} · <span className={`status status-${selectedRun.status}`}>{selectedRun.status}</span></p><p className="muted">Created {new Date(selectedRun.created_at).toLocaleString()}</p>{['queued', 'inspecting'].includes(selectedRun.status) && session?.csrf && <StopRun id={selectedRun.id} csrf={session.csrf}/>}<section className="runs"><div className="runs-heading"><h2>Execution timeline</h2><Link href={`/?tab=executions&run=${selectedRun.id}`}>Refresh</Link></div>{selectedRun.events.length ? <ol className="timeline">{selectedRun.events.map(event => <li key={event.id}><details><summary><strong>{event.kind}</strong> <span className="muted">· Attempt {event.attempt} · {new Date(event.created_at).toLocaleString()}</span><span className="timeline-preview">{event.message.split("\n")[0]}</span></summary>{event.kind === "pull_request" && /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+$/.test(event.message) ? <p><a href={event.message} target="_blank" rel="noreferrer">Open pull request ↗</a></p> : <p>{event.message}</p>}</details></li>)}</ol> : <p className="muted">Waiting for worker activity.</p>}</section></>}</> : execution ? <><h1>Executions</h1><p>Start a run and follow its progress.</p>{error && <p className="notice" role="alert">{error}</p>}{!selected || !session?.token ? <p>Connect a repository in <Link href="/?tab=connectors">Connectors</Link> to start an execution.</p> : <><h2>Start a run</h2>{queued && /^\d+$/.test(queued) && <p className="success">Run #{queued} submitted.</p>}{issueError ? <p className="notice" role="alert">{issueError}</p> : issues.length ? <form method="post" action="/api/runs"><input type="hidden" name="csrf" value={session.csrf}/><input type="hidden" name="repository" value={selected.id}/><input type="hidden" name="request_key" value={requestKey}/><label htmlFor="issue">Open issue · {selected.name}</label><div className="row"><select id="issue" name="issue" defaultValue="" required><option value="" disabled>Select an issue</option>{issues.map(issue => <option key={issue.number} value={issue.number}>#{issue.number} {issue.title}</option>)}</select><button>Start run</button></div><p className="muted">Showing up to the first 100 open items. The worker runs an agent in an offline sandbox, then publishes a branch and opens a pull request.</p></form> : <p>No open issues found in the first 100 open items.</p>}
      <section className="runs"><div className="runs-heading"><h2>Runs</h2><Link href="/?tab=executions">Refresh</Link></div>{runsError ? <p className="notice" role="alert">Unable to load runs. Refresh to try again.</p> : <div className="table-scroll"><table><thead><tr><th scope="col">Ticket / run</th><th scope="col">Stage</th><th scope="col">Created</th></tr></thead><tbody>{runs.length === 0 ? <tr><td colSpan={3}>No runs yet.</td></tr> : runs.map(run => <tr key={run.id} className="execution-row"><td><strong><Link className="run-link" href={`/?tab=executions&run=${run.id}`}>Issue #{run.issue_number}</Link></strong><small>Run #{run.id}</small></td><td><span className={`status status-${run.status}`}>{run.status}</span></td><td>{new Date(run.created_at).toLocaleString()}</td></tr>)}</tbody></table></div>}</section></>}</> : <><h1>Connectors</h1><p>Bring tickets, code, and review feedback into the same loop.</p><div className="connector-grid"><section className="connector-card"><h2><img className="connector-icon" src="/connectors/github.svg" alt=""/>GitHub</h2><p>Connect a repository to your workspace.</p>{error && <p className="notice" role="alert">{error}</p>}{!session?.token ? <a className="button" href="/api/auth/login">Sign in with GitHub ↗</a> : <><p>Signed in as <strong>{session.user}</strong></p><p><a href={`https://github.com/apps/${encodeURIComponent(app?.appSlug ?? '')}/installations/new`}>Install or configure the GitHub App ↗</a>, then refresh this page.</p>{repos.length ? <form method="post" action="/api/repository"><input type="hidden" name="csrf" value={session.csrf}/><label htmlFor="repository">Repository</label><div className="row"><select id="repository" name="repository" defaultValue={selected ? String(selected.id) : ''}><option value="" disabled>Select a repository</option>{repos.map(r => <option key={`${r.installation}-${r.id}`} value={r.id}>{r.name}</option>)}</select><button>Connect</button></div></form> : <p className="notice">No repositories available. Install the app and grant repository access.</p>}{selected && <p className="success">Connected: <strong>{selected.name}</strong></p>}<p className="muted">Requires repository contents and pull request write access.</p><form method="post" action="/api/auth/logout"><input type="hidden" name="csrf" value={session.csrf}/><button className="secondary">Sign out</button></form></>}</section>{['ClickUp', 'Slack', 'Discord', 'Telegram', 'WhatsApp'].map(name => <section className="connector-card planned" key={name}><h2><img className="connector-icon" src={`/connectors/${name.toLowerCase()}.svg`} alt=""/>{name}</h2><p>Planned</p></section>)}</div></>}
    </div></section></SidebarProvider>;
}
