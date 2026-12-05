import Link from 'next/link';
import { cookies } from 'next/headers';
import { Suspense, type ReactNode } from 'react';
import { getConnection } from '../lib/connections';
import { config, getSession, issueSummary, openIssues, repositoryFiles, random, repositories, type Repository, type Session } from '../lib/github';
import { getRuns } from '../lib/runs';
import { isPullRequestUrl, threadAge, threadState } from '../lib/threads';
import { CompletionNotifications } from './completion-notifications';
import { availableModels } from '../lib/models';
import { Composer } from './composer';
import { RunPoller } from './run-poller';
import { StopRun } from './stop-run';
import { ThreadPanel } from './thread-panel';
import { ThreadActions } from './thread-preferences';
import { ThreadContent } from './thread-navigation';
import { WorkflowProgress } from './workflow-progress';
import { ThreadSteer } from './thread-steer';
import { ThreadChat } from './thread-chat';
import { getChats, threadMessages, type Chat } from '../lib/thread-chat';

type Run = Awaited<ReturnType<typeof getRuns>>[number];
type Props = { runId?: string; chatId?: string; queued?: string; startError?: string; issue?: string };

const startErrors: Record<string, string> = {
  connection: 'Your repository connection changed. Check it in Connectors, then try again.',
  access: 'The repository is no longer accessible. Check the GitHub App access in Connectors.',
  config: 'Runs are not configured on this server. Set SIE_BASE_URL and SIE_CODE_MODEL, then restart the app.',
  failed: 'Unable to queue the run. Check repository access and try again.',
};
const eventLabels: Record<string, string> = { progress: 'Progress', plan: 'Plan', step: 'Workflow step', handoff: 'Step inputs', check: 'Verification', replay: 'Replay verdict', rules: 'Approved rules applied', approval: 'Approval requested', approved: 'Approved', rejected: 'Rejected', agent: 'Agent', diff: 'Changes', pull_request: 'Pull request', error: 'Error', stopped: 'Stopped' };

function Layout({ panel, children }: { panel: ReactNode; children: ReactNode }) {
  return <div className="home-layout">{panel}<ThreadContent>{children}</ThreadContent></div>;
}

function Intro({ children, description }: { children: ReactNode; description?: string }) {
  return <div className="home-compose"><h1>What are we working on?</h1>{description && <p className="home-lede">{description}</p>}{children}</div>;
}

export function HomeSkeleton() {
  return <Layout panel={<section className="home-sidebar" aria-hidden="true"><div className="skeleton skeleton-search"/>{[0, 1, 2, 3].map(item => <div key={item} className="skeleton skeleton-card"/>)}</section>}>
    <div className="home-compose" role="status" aria-busy="true" aria-label="Loading Home"><div className="skeleton skeleton-title"/><div className="skeleton skeleton-line"/><div className="skeleton skeleton-composer"/></div>
  </Layout>;
}

function Message({ event }: { event: Run['events'][number] }) {
  if (event.kind === 'steer') {
    try {
      const steer = JSON.parse(event.message);
      return <article className="message"><h2>Instruction for {steer.stage}</h2><p>{steer.text}</p></article>;
    } catch { return null; }
  }
  const long = event.kind === 'diff' || event.message.length > 600 || event.message.split('\n').length > 12;
  return <article className={`message${event.kind === 'error' ? ' message-error' : ''}`}>
    <h2>{eventLabels[event.kind] ?? event.kind} <span>· Attempt {event.attempt} · {new Date(event.created_at).toLocaleString()}</span></h2>
    {event.kind === 'pull_request' && isPullRequestUrl(event.message) ? <p><a href={event.message} target="_blank" rel="noreferrer">Open pull request ↗</a></p>
      : long ? <details><summary>{event.kind === 'diff' ? 'Show changes' : 'Show full message'}</summary><p className={['diff', 'handoff'].includes(event.kind) ? 'message-code' : undefined}>{event.message}</p></details>
        : <p>{event.message}</p>}
  </article>;
}

function RunConversation({ run }: { run: Run }) {
  const replies = run.events.filter(event => event.kind === 'agent');
  const activity = run.events.filter(event => event.kind !== 'agent' && event.kind !== 'step_id' && event.kind !== 'steer_ready');
  return <div className="conversation" aria-label="Run conversation">
    <article className="thread-request"><h2>{run.issue_number === null ? 'Task request' : `Issue request · #${run.issue_number}`}</h2><strong>{run.title || 'Task'}</strong>{run.issue_body && <p>{run.issue_body}</p>}{run.prompt && <><h2>Your instructions</h2><p>{run.prompt}</p></>}</article>
    {replies.map(event => <article className="thread-reply" key={event.id}><h2>Agent <span>· Attempt {event.attempt}</span></h2><p>{event.message}</p></article>)}
    {!replies.length && <p className="muted">{['queued', 'inspecting'].includes(run.status) ? 'Waiting for the agent response.' : 'No agent response was recorded for this run.'}</p>}
    {!!activity.length && <details className="thread-activity"><summary>Execution activity</summary>{activity.map(event => <Message key={event.id} event={event}/>)}</details>}
  </div>;
}

async function ThreadComposer({ repository, repositories: availableRepos, token, csrf, issue, counts }: { counts: Record<number, number>; repository: Repository; repositories: Repository[]; token: string; csrf: string; issue: number | null }) {
  const [issues, models, files] = await Promise.allSettled([openIssues(repository, token), availableModels(), repositoryFiles(repository, token)]);
  const open = issues.status === 'fulfilled' ? issues.value : [];
  return <div className="thread-steer"><p>Start another run</p>
    <Composer models={models.status === 'fulfilled' ? models.value : []} defaultModel={process.env.SIE_CODE_MODEL?.trim() ?? ''} csrf={csrf} repository={repository} repositories={availableRepos.map(({ id, name }) => ({ id, name }))} requestKey={random()} issues={open.map(item => issueSummary(item, counts[item.number] ?? 0))} files={files.status === 'fulfilled' ? files.value : []} defaultIssue={open.some(item => item.number === issue) ? String(issue) : undefined}/>
    {issues.status === 'rejected' && <p className="notice" role="alert">Unable to load issues. Check repository access and try again.</p>}
  </div>;
}

function Thread({ run, csrf, queued, threadKey, repository, composer, chat }: { run: Run; csrf?: string; queued: boolean; threadKey: string; repository: string; composer: ReactNode; chat: ReactNode }) {
  const state = threadState(run);
  return <div className="thread-chat">
    <div className="thread-header">
      <div><h1>{run.title || 'Task'}</h1><p>Run #{run.id}{run.issue_number !== null && ` · Issue #${run.issue_number}`} · <span className={`thread-status tone-${state.tone}`}>{state.label}</span></p></div>
      <div className="thread-actions"><Link className="button secondary" href={`/?tab=executions&run=${run.id}`}>Inspect execution</Link>{run.workflow && run.issue_number !== null && ['completed', 'failed', 'stopped'].includes(run.status) && <Link href={`/feedback/${run.id}`}>Give feedback</Link>}<Link href="/?tab=home">New thread</Link></div>
    </div>
    <ThreadActions id={threadKey} naturallySettled={state.group === 'settled'}/>
    {queued && run.status === 'queued' && <p className="success" role="status">Run #{run.id} queued. This thread updates as the worker reports progress.</p>}
    {state.group === 'working' && csrf && <StopRun key={run.id} id={run.id} csrf={csrf}/>}
    {run.workflow ? <><WorkflowProgress workflow={run.workflow} events={run.events} status={run.status}/><div className="conversation" aria-label="Worker activity">{run.events.length ? run.events.filter(event => event.kind !== 'step_id' && event.kind !== 'steer_ready').map(event => <Message key={event.id} event={event}/>) : <p className="muted">Waiting for worker activity.</p>}</div></> : <RunConversation run={run}/>}
    {chat}
    {run.workflow && csrf && ['queued', 'inspecting', 'awaiting_approval'].includes(run.status) ? <ThreadSteer key={run.id} runId={run.id} workflow={run.workflow} csrf={csrf} repository={repository} issue={run.issue_number} model={run.model ?? process.env.SIE_CODE_MODEL?.trim() ?? ''} status={run.status}/> : composer}
  </div>;
}

export async function HomeView({ runId, chatId, queued, startError, issue }: Props) {
  const sessionId = (await cookies()).get('eniloo')?.value;
  const here = runId ? `/?tab=home&run=${encodeURIComponent(runId)}` : chatId ? `/?tab=home&chat=${encodeURIComponent(chatId)}` : '/?tab=home';
  let session: Session | null = null, selected: Repository | undefined, availableRepos: Repository[] = [];
  try {
    config();
    session = await getSession(sessionId);
    if (session?.token && session.userId) {
      const [saved, repos] = await Promise.all([getConnection(session.userId), repositories(session.token)]);
      availableRepos = repos;
      selected = saved && repos.find(repo => repo.id === saved.id && repo.installation === saved.installation && repo.name === saved.name);
    }
  } catch {
    return <Layout panel={<ThreadPanel threads={[]} message="Threads are unavailable."/>}><Intro><p className="notice" role="alert">Unable to load your workspace. Check the server setup and your GitHub access, then try again.</p><p><a href={here}>Retry</a> · <Link href="/?tab=connectors">Open Connectors</Link></p></Intro></Layout>;
  }
  if (!session?.token || !session.userId) return <Layout panel={<ThreadPanel threads={[]} message="Sign in to see your threads."/>}><Intro><p>Sign in and connect a repository to start a thread.</p><p><a className="button" href="/api/auth/login">Sign in with GitHub ↗</a></p></Intro></Layout>;
  if (!selected) return <Layout panel={<ThreadPanel threads={[]} message="Connect a repository to see threads."/>}><Intro><p>Connect a repository in <Link href="/?tab=connectors">Connectors</Link> to start a thread.</p></Intro></Layout>;

  const thread = runId || chatId;
  const [runsResult, issuesResult, modelsResult, filesResult, chatsResult] = await Promise.allSettled([getRuns(session.userId, selected.name), thread ? Promise.resolve([]) : openIssues(selected, session.token), thread ? Promise.resolve([]) : availableModels(), thread ? Promise.resolve([]) : repositoryFiles(selected, session.token), getChats(session.userId, selected.name)]);
  const runs = runsResult.status === 'fulfilled' ? runsResult.value : [];
  const runsFailed = runsResult.status === 'rejected';
  const now = Date.now();
  // A missing chats table (database not migrated) only hides chats.
  const chats: Chat[] = chatsResult.status === 'fulfilled' ? chatsResult.value : [];
  const threads = [
    ...runs.map(run => ({ at: new Date(run.created_at).getTime(), summary: { ...threadState(run), id: run.id, issue: run.issue_number, title: run.title || 'Task', age: threadAge(new Date(run.created_at), now) } })),
    ...chats.map(chat => ({ at: new Date(chat.created_at).getTime(), summary: { label: chat.model.split('/').pop()!.slice(0, 24), tone: 'muted' as const, group: 'settled' as const, id: `chat-${chat.id}`, chat: true, issue: null, title: chat.title, age: threadAge(new Date(chat.created_at), now) } })),
  ].sort((a, b) => b.at - a.at).map(item => item.summary);
  const currentChat = chatId ? chats.find(chat => chat.id === chatId) : undefined;
  const counts: Record<number, number> = {};
  for (const run of runs) if (run.issue_number !== null) counts[run.issue_number] = (counts[run.issue_number] ?? 0) + 1;
  const current = runs.find(run => run.id === runId);
  const notifications = <CompletionNotifications scope={`${session.userId}:${selected.id}`} runs={runs.map(run => ({ id: run.id, status: run.status, title: run.title || 'Task' }))}/>;
  const panel = <ThreadPanel threads={threads} repository={selected.name} activeId={currentChat ? `chat-${currentChat.id}` : current?.id} scope={`${session.userId}:${selected.id}`} message={runsFailed ? 'Unable to load threads.' : undefined}>
    {runsFailed ? <p className="thread-live"><a href={here}>Retry</a></p> : runs.some(run => ['queued', 'inspecting', 'awaiting_approval'].includes(run.status)) && <p className="thread-live"><RunPoller/></p>}
  </ThreadPanel>;

  const history = current && session.csrf ? await threadMessages({ run: current.id }).catch(() => []) : [];
  if (chatId) {
    const chatHistory = currentChat && session.csrf ? await threadMessages({ chat: currentChat.id }).catch(() => null) : [];
    return <Layout panel={panel}>{notifications}
      {currentChat && session.csrf && chatHistory ? <div className="thread-chat">
        <div className="thread-header"><div><h1>{currentChat.title}</h1><p>Chat · {currentChat.model}</p></div><div className="thread-actions"><Link href="/?tab=home">New thread</Link></div></div>
        <ThreadChat key={currentChat.id} endpoint={`/api/chats/${currentChat.id}/messages`} title="Chat" suggestions={['Ask a follow-up…']} csrf={session.csrf} initial={chatHistory} opening={currentChat.prompt}/>
      </div>
        : chatHistory === null || chatsResult.status === 'rejected' ? <div className="thread-chat"><p className="notice" role="alert">Unable to load this chat.</p><p><a href={here}>Retry</a></p></div>
          : <div className="thread-chat"><h1>Chat not found</h1><p>This chat is not part of your connected repository. Choose a thread from the list.</p><p><Link href="/?tab=home">New thread</Link></p></div>}
    </Layout>;
  }
  if (runId) return <Layout panel={panel}>{notifications}
    {current ? <Thread key={current.id} chat={session.csrf && <ThreadChat key={current.id} endpoint={`/api/runs/${current.id}/chat`} title="Ask about this run" suggestions={['Why did this run fail?', 'What changed in this run?', 'Summarize the agent’s progress']} csrf={session.csrf} initial={history}/>} threadKey={`${session.userId}:${selected.id}:${current.id}`} run={current} csrf={session.csrf} repository={selected.name} queued={queued === current.id} composer={session.csrf && <Suspense fallback={<p role="status">Loading composer…</p>}><ThreadComposer counts={counts} repository={selected} repositories={availableRepos} token={session.token} csrf={session.csrf} issue={current.issue_number}/></Suspense>}/>
      : runsFailed ? <div className="thread-chat"><p className="notice" role="alert">Unable to load this thread.</p><p><a href={here}>Retry</a></p></div>
        : <div className="thread-chat"><h1>Thread not found</h1><p>This run is not part of your connected repository. Choose a thread from the list.</p><p><Link href="/?tab=home">New thread</Link></p></div>}
  </Layout>;

  const failure = startError && Object.hasOwn(startErrors, startError) ? startErrors[startError] : undefined;
  return <Layout panel={panel}>{notifications}<Intro description="Chat with a model, or tag an open GitHub issue to start the agent.">
    {failure && <p className="notice" role="alert">{failure}</p>}
    <Composer models={modelsResult.status === 'fulfilled' ? modelsResult.value : []} defaultModel={process.env.SIE_CODE_MODEL?.trim() ?? ''} csrf={session.csrf ?? ''} repository={selected} repositories={availableRepos.map(({ id, name }) => ({ id, name }))} requestKey={random()} issues={issuesResult.status === 'fulfilled' ? issuesResult.value.map(item => issueSummary(item, counts[item.number] ?? 0)) : []} files={filesResult.status === 'fulfilled' ? filesResult.value : []} defaultIssue={issue}/>
    {issuesResult.status === 'rejected' ? <p className="notice" role="alert">Unable to load issues. Check repository access and try again.</p> : !issuesResult.value.length && <p className="notice">No open issues found in the first 100 open items of {selected.name}.</p>}
  </Intro></Layout>;
}
