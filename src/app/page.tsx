import { getConnection } from '../lib/connections';
import { getRuns } from '../lib/runs';
import { cookies } from 'next/headers';
import { config, getSession, repositories, openIssues, random, type Issue, type Session, type Repository } from '../lib/github';
export const dynamic = 'force-dynamic';
const tabs = ['Home', 'Loops', 'Executions', 'Tickets', 'Rules', 'Verification', 'Connectors', 'Settings'];
export default async function Home({ searchParams }: { searchParams: Promise<{ queued?: string; tab?: string }> }) {
  const { queued, tab } = await searchParams;
  const activeTab = tabs.find(name => name.toLowerCase() === tab) ?? 'Connectors';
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
  if (execution && selected && session?.token) {
    try { issues = await openIssues(selected, session.token); }
    catch { issueError = 'Unable to load issues. Check repository access and try again.'; }
  }
  let runs: Awaited<ReturnType<typeof getRuns>> = [], runsError = false;
  if (execution && selected && session?.userId) {
    try { runs = await getRuns(session.userId, selected.name); }
    catch { runsError = true; }
  }
  const requestKey = random();
  return <main>
    <aside><div className="logo" aria-label="EniLoo"><svg viewBox="0 0 673 306" role="img" aria-hidden="true"><path fill="currentColor" d="M132 0h104l92 95-50 51-94-95-93 99 98 109L433 0h107l133 150-130 156H429l-84-84 52-55 91 91 94-108-94-98L247 306H130L0 150z"/></svg></div><p>Workspace</p><nav aria-label="Workspace">{tabs.map(name => <a key={name} href={`/?tab=${name.toLowerCase()}`} aria-current={activeTab === name ? 'page' : undefined}>{name}</a>)}</nav></aside>
    <section className="content"><header>EniLoo <span> / {activeTab}</span></header><nav className="mobile-nav" aria-label="Workspace">{tabs.map(name => <a key={name} href={`/?tab=${name.toLowerCase()}`} aria-current={activeTab === name ? 'page' : undefined}>{name}</a>)}</nav><div className={`panel ${execution ? 'execution-panel' : 'connectors-panel'}`}>
      {!execution && !connectors ? <><h1>{activeTab}</h1><p>Coming soon.</p></> : execution ? <><h1>Executions</h1><p>Start a run and follow its progress.</p>{error && <p className="notice" role="alert">{error}</p>}{!selected || !session?.token ? <p>Connect a repository in <a href="/?tab=connectors">Connectors</a> to start an execution.</p> : <><h2>Start a read-only run</h2>{queued && /^\d+$/.test(queued) && <p className="success">Run #{queued} submitted.</p>}{issueError ? <p className="notice" role="alert">{issueError}</p> : issues.length ? <form method="post" action="/api/runs"><input type="hidden" name="csrf" value={session.csrf}/><input type="hidden" name="repository" value={selected.id}/><input type="hidden" name="request_key" value={requestKey}/><label htmlFor="issue">Open issue · {selected.name}</label><div className="row"><select id="issue" name="issue" defaultValue="" required><option value="" disabled>Select an issue</option>{issues.map(issue => <option key={issue.number} value={issue.number}>#{issue.number} {issue.title}</option>)}</select><button>Start run</button></div><p className="muted">Showing up to the first 100 open items. The worker inspects repository metadata without running code.</p></form> : <p>No open issues found in the first 100 open items.</p>}
      <section className="runs"><div className="runs-heading"><h2>Runs</h2><a href="/?tab=executions">Refresh</a></div>{runsError ? <p className="notice" role="alert">Unable to load runs. Refresh to try again.</p> : <div className="table-scroll"><table><thead><tr><th scope="col">Ticket / run</th><th scope="col">Stage</th><th scope="col">Created</th><th scope="col">Details</th></tr></thead><tbody>{runs.length === 0 ? <tr><td colSpan={4}>No runs yet.</td></tr> : runs.map(run => <tr key={run.id}><td><strong>Issue #{run.issue_number}</strong><small>Run #{run.id}</small></td><td><span className={`status status-${run.status}`}>{run.status}</span></td><td>{new Date(run.created_at).toLocaleString()}</td><td><details><summary>View timeline</summary>{run.events.length ? <ol className="timeline">{run.events.map(event => <li key={event.id}><div><strong>{event.kind}</strong> <span className="muted">· Attempt {event.attempt} · {new Date(event.created_at).toLocaleString()}</span></div><p>{event.message}</p></li>)}</ol> : <p className="muted">Waiting for worker activity.</p>}</details></td></tr>)}</tbody></table></div>}</section></>}</> : <><h1>Connectors</h1><p>Bring tickets, code, and review feedback into the same loop.</p><div className="connector-grid"><section className="connector-card"><h2>GitHub</h2><p>Connect a repository to your workspace.</p>{error && <p className="notice" role="alert">{error}</p>}{!session?.token ? <a className="button" href="/api/auth/login">Sign in with GitHub ↗</a> : <><p>Signed in as <strong>{session.user}</strong></p><p><a href={`https://github.com/apps/${encodeURIComponent(app?.appSlug ?? '')}/installations/new`}>Install or configure the GitHub App ↗</a>, then refresh this page.</p>{repos.length ? <form method="post" action="/api/repository"><input type="hidden" name="csrf" value={session.csrf}/><label htmlFor="repository">Repository</label><div className="row"><select id="repository" name="repository" defaultValue={selected ? String(selected.id) : ''}><option value="" disabled>Select a repository</option>{repos.map(r => <option key={`${r.installation}-${r.id}`} value={r.id}>{r.name}</option>)}</select><button>Connect</button></div></form> : <p className="notice">No repositories available. Install the app and grant repository access.</p>}{selected && <p className="success">Connected: <strong>{selected.name}</strong></p>}<p className="muted">Read-only access.</p><form method="post" action="/api/auth/logout"><input type="hidden" name="csrf" value={session.csrf}/><button className="secondary">Sign out</button></form></>}</section>{['ClickUp', 'Slack', 'Discord', 'Telegram', 'WhatsApp'].map(name => <section className="connector-card planned" key={name}><h2>{name}</h2><p>Planned</p></section>)}</div></>}
    </div></section></main>;
}
