'use client';

import Link from 'next/link';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { isPullRequestUrl, threadState } from '../lib/threads';
import { LoadingIndicator } from '../components/loading-indicator';
import type { HomeResponse, HomeRun } from '../lib/home-data';
import type { ThreadMessage } from '../lib/thread-chat';
import { isFresh, pollInterval } from '../lib/view-cache';
import { Composer } from './composer';
import { useHomeProjectData } from './home-project-data';
import { StopRun } from './stop-run';
import { RetryRun } from './retry-run';
import { ThreadPanel } from './thread-panel';
import { RemoteNewThread, RemoteThread, useRemoteMachines } from './remote-machines';
import { mergeThreads, remoteThreadId, currentConnection, remoteThreads } from '../lib/remote-threads';
import { homeHref, newThreadHref, NewThreadLink, useHomeCache } from './thread-navigation';
import { WorkflowProgress } from './workflow-progress';
import { ThreadSteer } from './thread-steer';
import { ThreadChat } from './thread-chat';
import { CopyPrompt, PendingThread, ThinkingReply, ThreadPrompt } from './thread-prompt';
import { ChildThreads, ParentThreadLink } from './child-threads';
import { WorkspaceHeader } from './sidebar';
import type { ThreadSummary } from '../lib/threads';
import { ExecutionLink, useExecutionCache } from './execution-cache';
import { AgentModePicker } from './agent-mode-picker';
import { ApprovalPrompt } from './approval-prompt';
import { isAgentModeShortcut, nextAgentMode, type AgentMode } from '../lib/agent-mode';

const startErrors: Record<string, string> = {
  connection: 'Your repository connection changed. Check it in Connectors, then try again.',
  access: 'The repository is no longer accessible. Check the GitHub App access in Connectors.',
  config: 'Runs are not configured on this server. Set SIE_BASE_URL and SIE_CODE_MODEL, then restart the app.',
  failed: 'Unable to queue the run. Check repository access and try again.',
};
const eventLabels: Record<string, string> = { progress: 'Progress', plan: 'Plan', step: 'Workflow step', classify: 'Classified PostHog error', 'github-issue': 'Created GitHub issue', handoff: 'Step inputs', check: 'Verification', replay: 'Replay verdict', rules: 'Approved rules applied', approval: 'Approval requested', approved: 'Approved', rejected: 'Rejected', agent: 'Agent', agent_diagnostic: 'Sandbox command failed', diff: 'Changes', pull_request: 'Pull request', error: 'Error', stopped: 'Stopped' };
const activeStatuses = ['queued', 'inspecting', 'awaiting_approval'];

type MobileHomePane = 'threads' | 'detail' | 'status';

function Layout({ panel, children, thread, showGradient = false, mobilePane = 'status' }: { panel: ReactNode; children: ReactNode; thread?: { project: string; title: string }; showGradient?: boolean; mobilePane?: MobileHomePane }) {
  return <>
    {!thread && <WorkspaceHeader activeTab="Home"/>}
    <div className={`home-layout${thread ? ' home-layout-thread' : ''}`} data-home-gradient={showGradient || undefined} data-mobile-pane={mobilePane}>
      {thread && <WorkspaceHeader activeTab="Home" thread={thread} mobileHome={mobilePane === 'threads' ? 'list' : 'back'}/>}
      {panel}
      <div className="home-main">{children}</div>
    </div>
  </>;
}

function Intro({ children, description }: { children: ReactNode; description?: string }) {
  return <div className="home-compose"><h1>What should we build?</h1>{description && <p className="home-lede">{description}</p>}{children}</div>;
}

function HomeSkeleton({ showGradient }: { showGradient: boolean }) {
  return <Layout showGradient={showGradient} panel={<section className="home-sidebar" aria-hidden="true"></section>}>
    <LoadingIndicator label="Loading Home"/>
  </Layout>;
}

function Message({ event }: { event: HomeRun['events'][number] }) {
  if (event.kind === 'steer') {
    try {
      const steer = JSON.parse(event.message);
      return <article className="message"><h2>Instruction for {steer.stage}</h2><p>{steer.text}</p><CopyPrompt text={steer.text}/></article>;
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

function RunConversation({ run }: { run: HomeRun }) {
  const replies = run.events.filter(event => event.kind === 'agent');
  const activity = run.events.filter(event => event.kind !== 'agent' && event.kind !== 'step_id' && event.kind !== 'steer_ready');
  return <div className="conversation" aria-label="Run conversation">
    <article className="thread-request"><h2>{run.issue_number === null ? 'Task request' : `Issue request · #${run.issue_number}`}</h2><strong>{run.title || 'Task'}</strong>{run.issue_body && <p>{run.issue_body}</p>}{run.prompt && <><h2>Your instructions</h2><p>{run.prompt}</p><CopyPrompt text={run.prompt}/></>}</article>
    {replies.map(event => <article className="thread-reply" key={event.id}><h2>Agent <span>· Attempt {event.attempt}</span></h2><div className="run-markdown"><Markdown remarkPlugins={[remarkGfm]} skipHtml>{event.message}</Markdown></div></article>)}
    {!replies.length && (['queued', 'inspecting'].includes(run.status) ? <ThinkingReply/> : <p className="muted">No agent response was recorded for this run.</p>)}
    {!!activity.length && <details className="thread-activity"><summary>Execution activity</summary>{activity.map(event => <Message key={event.id} event={event}/>)}</details>}
  </div>;
}

function Thread({ run, csrf, queued, repository, messages, workingKey, onChanged, defaultModel, refresh, threads, canFeedback }: { canFeedback: boolean; run: HomeRun; csrf: string; queued: boolean; repository: string; messages: ThreadMessage[]; workingKey: string; onChanged: (change?: { exchange: ThreadMessage[]; previousCount: number }) => void; defaultModel: string; refresh: () => void; threads: ThreadSummary[] }) {
  const state = threadState(run);
  const [pendingControl, setPendingControl] = useState(false);
  const [controlError, setControlError] = useState('');
  const [chosenMode, setChosenMode] = useState<AgentMode | null>(null);
  const control = run.agent_control;
  const active = activeStatuses.includes(run.status);
  useEffect(() => { setChosenMode(null); }, [control?.mode]);
  async function updateControl(change: { mode: AgentMode } | { callId: string; decision: 'approve' | 'reject' }) {
    if (pendingControl) return false;
    if ('mode' in change) setChosenMode(change.mode);
    setPendingControl(true); setControlError('');
    try {
      const response = await fetch('/api/runs/agent-control', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csrf, run: run.id, ...change }) });
      if (!response.ok) throw new Error(await response.text());
      refresh(); return true;
    } catch (error) { setChosenMode(null); setControlError(error instanceof Error ? error.message : 'Unable to update the agent.'); return false; }
    finally { setPendingControl(false); }
  }
  const shownMode = chosenMode ?? control?.mode;
  return <div className="thread-chat" onKeyDown={event => { if (active && shownMode && !pendingControl && isAgentModeShortcut(event)) { event.preventDefault(); void updateControl({ mode: nextAgentMode(shownMode) }); } }}>
    <div className="thread-header">
      <div><ParentThreadLink id={run.id} threads={threads}/><p>Run #{run.id}{run.issue_number !== null && ` · Issue #${run.issue_number}`} · <span className={`thread-status tone-${state.tone}`}>{state.label}</span></p></div>
      <div className="thread-actions"><ChildThreads parentId={run.id} threads={threads}/><ExecutionLink className="button secondary" href={`/?tab=executions&run=${run.id}`}>Inspect execution</ExecutionLink>{canFeedback && run.workflow && run.issue_number !== null && ['completed', 'failed', 'stopped'].includes(run.status) && <Link href={`/feedback/${run.id}`}>Give feedback</Link>}</div>
    </div>
    <ThreadChat endpoint={`/api/runs/${run.id}/chat`} title="Ask about this run" suggestions={['Why did this run fail?', 'What changed in this run?', 'Summarize the agent’s progress']} csrf={csrf} initial={messages} workingKey={workingKey} onChanged={onChanged} composerAction={shownMode && <AgentModePicker mode={shownMode} disabled={!active || pendingControl} onChange={mode => void updateControl({ mode })}/>} notification={{ title: run.title || 'Task', href: `/?tab=home&run=${run.id}`, id: `run-${run.id}` }} aboveInput={<>{controlError && <p className="notice" role="alert">{controlError}</p>}{run.status === 'awaiting_approval' && control?.callId && control.command && !control.decision && <ApprovalPrompt key={control.callId} question={`${control.command}${shownMode === 'plan' ? '\n\nPlan mode skips this command, even if you continue.' : ''}`} disabled={pendingControl} onDecision={answer => updateControl({ callId: control.callId!, decision: answer === 'yes' ? 'approve' : 'reject' })}/>}</>}>
    {queued && run.status === 'queued' && <p className="success" role="status">Run #{run.id} queued. This thread updates as the worker reports progress.</p>}
    {state.group === 'working' && csrf && <StopRun key={run.id} id={run.id} csrf={csrf} onChanged={refresh}/>}
    {run.retry_finished_at && csrf && <RetryRun key={run.retry_finished_at} id={run.id} finishedAt={run.retry_finished_at} csrf={csrf} onChanged={refresh}/>}
    {run.workflow ? <>{run.prompt && <ThreadPrompt text={run.prompt}/>}<WorkflowProgress workflow={run.workflow} events={run.events} status={run.status}/><div className="conversation" aria-label="Worker activity">{run.events.length ? run.events.filter(event => event.kind !== 'step_id' && event.kind !== 'steer_ready').map(event => <Message key={event.id} event={event}/>) : <p className="muted">Waiting for worker activity.</p>}</div></> : <RunConversation run={run}/>}
    {run.workflow && csrf && activeStatuses.includes(run.status) && <ThreadSteer key={run.id} runId={run.id} workflow={run.workflow} csrf={csrf} repository={repository} issue={run.issue_number} model={run.model ?? defaultModel} status={run.status} onChanged={refresh}/>}
    </ThreadChat>
  </div>;
}

const validId = /^[1-9]\d{0,17}$/;
const emptyMessages: ThreadMessage[] = [];

async function requestHome(params: URLSearchParams, signal: AbortSignal): Promise<HomeResponse> {
  const response = await fetch(`/api/home?${params}`, { signal, cache: 'no-store' });
  if (!response.ok) throw new Error('Unable to load your workspace.');
  return response.json();
}

export function HomeView({ csrfToken, remoteData }: { csrfToken?: string; remoteData: ReturnType<typeof useRemoteMachines> }) {
  const params = useSearchParams();
  const remoteMachineId = params.get('machine'), remoteSessionId = params.get('session');
  const remoteThread = !!(remoteMachineId && remoteSessionId);
  const { machines, devices, loaded: machinesLoaded, threadTextMaxChars } = remoteData;
  const machineThreads = remoteThreads(machines);
  const remoteMachine = remoteThread ? currentConnection(machines, remoteMachineId!, remoteSessionId!) : undefined;
  const remoteActiveId = remoteThread ? remoteThreadId(remoteMachine?.id ?? remoteMachineId!, remoteSessionId!) : undefined;
  const chat = params.get('chat');
  const chatId = chat && validId.test(chat) ? chat : null;
  const runId = chatId ? null : params.get('run');
  const key = chatId ? `chat-${chatId}` : runId ?? undefined;
  const { cache, revision, setLastHref, store, storeExchange, refresh, workingThreads } = useHomeCache();
  const { workspace, status } = cache;
  const list = cache.list?.data;
  const allThreads = mergeThreads(list?.threads ?? [], machineThreads);
  const [createdThread, setCreatedThread] = useState<{ key: string; prompt: string; scope?: string; chatModel?: string }>();
  const rememberPrompt = (key: string, prompt: string, chatModel?: string) => setCreatedThread({ key, prompt, scope: workspace?.scope, chatModel });
  const created = createdThread?.key === (remoteActiveId ?? key) && (remoteThread || createdThread?.scope === workspace?.scope) ? createdThread : undefined;
  const previewPrompt = created?.prompt;
  const remoteSession = remoteMachine?.snapshot.sessions?.find(session => session.id === remoteSessionId);
  const remoteView = remoteThread && csrfToken ? <RemoteThread threadTextMaxChars={threadTextMaxChars} key={`${remoteMachineId}:${remoteSessionId}`} machine={remoteMachine} awake={devices.some(device => device.id === remoteMachine?.device_id && device.online)} sessionId={remoteSessionId!} csrf={csrfToken} loaded={machinesLoaded} threads={allThreads} previewPrompt={previewPrompt}/> : null;
  const showGradient = !key && !remoteThread;
  const composing = params.get('new') === '1' || params.has('issue') || params.has('error');
  const mobilePane = key || remoteThread || composing ? 'detail' : 'threads';
  const detail = key ? cache.details.get(key)?.data : undefined;
  const summary = list?.threads.find(thread => thread.id === key);
  const threadTitle = detail?.kind === 'chat' ? detail.chat.title : detail?.kind === 'run' ? detail.run.title : summary?.title;
  const breadcrumb = remoteView
    ? { project: remoteMachine?.name ?? 'Remote', title: remoteSession?.title || previewPrompt || 'Thread' }
    : {
      project: (detail?.kind === 'run' ? detail.repository.name : summary ? summary.project?.name : workspace?.repository?.name)?.split('/').pop() || 'EniLoop',
      title: key ? threadTitle || previewPrompt || (chatId ? 'Chat' : 'Thread') : 'New thread',
    };
  const foreground = useRef(false);
  const composerBusy = useRef(false);
  const setComposerBusy = useCallback((busy: boolean) => { composerBusy.current = busy; }, []);
  const [result, setResult] = useState<{ key?: string; error?: boolean }>({});
  const latest = useRef(cache);
  const { refresh: refreshExecutions } = useExecutionCache();
  const refreshRun = () => { refresh(); refreshExecutions(); };

  useEffect(() => { latest.current = cache; }, [cache]);
  useEffect(() => {
    const href = remoteThread ? `${homeHref}&machine=${encodeURIComponent(remoteMachineId!)}&session=${encodeURIComponent(remoteSessionId!)}` : chatId ? `${homeHref}&chat=${encodeURIComponent(chatId)}`
      : runId && validId.test(runId) ? `${homeHref}&run=${encodeURIComponent(runId)}` : composing ? newThreadHref : homeHref;
    setLastHref(href);
  }, [chatId, runId, remoteThread, remoteMachineId, remoteSessionId, composing, setLastHref]);

  useEffect(() => {
    const controller = new AbortController();
    let pending = false;
    const load = async () => {
      if (pending) return;
      const current = latest.current;
      const entry = key ? current.details.get(key) : undefined;
      // An empty chat needs a current server read before sending its opening prompt.
      const needsDetail = key && (!isFresh(entry, revision) || (entry?.data?.kind === 'chat' && !entry.data.messages.length));
      const needsList = !isFresh(current.list, revision);
      if (!needsDetail && !needsList) return;
      pending = true;
      foreground.current = true;
      const read = { revision, readAt: Date.now() };
      const query = new URLSearchParams();
      if (current.workspace) query.set('scope', current.workspace.scope);
      if (needsList) query.set('list', '1');
      if (needsDetail && chatId) query.set('chat', chatId);
      if (needsDetail && runId) query.set('run', runId);
      try {
        const data = await requestHome(query, controller.signal);
        if (controller.signal.aborted) return;
        store(data, key, read, current.workspace?.scope);
        if (data.status === 'ready' && !data.list && data.workspace.csrf !== current.workspace?.csrf) {
          query.delete('chat');
          query.delete('run');
          query.set('list', '1');
          const workspaceData = await requestHome(query, controller.signal);
          if (controller.signal.aborted) return;
          store(workspaceData, undefined, read, data.workspace.scope);
        }
        setResult({ key });
      } catch {
        if (!controller.signal.aborted) setResult({ key, error: true });
      } finally {
        pending = false;
        if (!controller.signal.aborted) foreground.current = false;
      }
    };
    setResult({});
    void load();
    const poll = () => { if (document.visibilityState === 'visible') void load(); };
    const timer = window.setInterval(poll, pollInterval);
    document.addEventListener('visibilitychange', poll);
    return () => {
      controller.abort();
      foreground.current = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [chatId, runId, key, revision, store, workspace?.scope]);

  const needsComposer = !!workspace && !remoteThread && (!key || !!chatId);
  const projectData = useHomeProjectData(workspace, needsComposer, foreground, composerBusy, revision);

  const failed = result.key === key && result.error;
  const retry = <button className="secondary" type="button" onClick={refresh}>Retry</button>;
  if (!workspace) {
    if (remoteView) return <Layout panel={<ThreadPanel threads={machineThreads} activeId={remoteActiveId} message={machineThreads.length ? undefined : "Web threads are unavailable."}/>} thread={breadcrumb} mobilePane="detail">{remoteView}</Layout>;
    if (failed) return <Layout panel={<ThreadPanel threads={machineThreads} activeId={remoteActiveId} message={machineThreads.length ? undefined : "Threads are unavailable."}/>}><Intro><p className="notice" role="alert">Unable to load your workspace. Check the server setup and your GitHub access, then try again.</p>{retry}</Intro></Layout>;
    if (status === 'signed-out') return <Layout showGradient={showGradient} panel={<ThreadPanel threads={[]} message="Sign in to see your threads."/>}><Intro><p>Sign in to chat with a model or start a coding run.</p><p><a className="button" href="/api/auth/login">Sign in with GitHub ↗</a></p></Intro></Layout>;
    return <HomeSkeleton showGradient={showGradient}/>;
  }

  const panel = <ThreadPanel threads={allThreads} activeId={remoteActiveId ?? key} scope={workspace.scope} workingThreads={workingThreads} message={!list ? (failed ? "Unable to load threads." : "Loading threads…") : undefined}>
    {failed && !list && retry}
    {list?.runs.some(run => activeStatuses.includes(run.status)) && <p className="thread-live"><span className="muted">Updates automatically</span></p>}
  </ThreadPanel>;
  const options = projectData.data;
  const refreshMessages = (change?: { exchange: ThreadMessage[]; previousCount: number }) => {
    if (key && change) storeExchange(workspace, key, change.exchange, change.previousCount);
    refresh();
  };
  const counts: Record<number, number> = {};
  for (const thread of list?.threads ?? []) if (thread.issue !== null && thread.project?.id === workspace.repository?.id) counts[thread.issue] = (counts[thread.issue] ?? 0) + 1;
  const renderContent = () => {
    if (remoteView) return remoteView;
    const chatDetail = detail?.kind === 'chat' ? detail : undefined;
    if (chatId && (chatDetail || (detail === undefined && created?.chatModel))) {
      const current = chatDetail?.chat;
      const opening = created?.chatModel ? created.prompt : result.key === key && !result.error ? current?.prompt : undefined;
      const title = current?.title || previewPrompt || 'Chat';
      return <div className="thread-chat" key={key}>
        <ThreadChat endpoint={`/api/chats/${chatId}/messages`} title="Chat" suggestions={['Ask a follow-up…']} csrf={workspace.csrf} initial={chatDetail?.messages ?? emptyMessages} workingKey={key!}
          opening={opening} onChanged={refreshMessages} model={current?.model ?? created?.chatModel} models={projectData.chatModels} notification={{ title, href: `/?tab=home&chat=${chatId}`, id: `chat-${chatId}` }}/>
      </div>;
    }
    if (detail?.kind === 'run') {
      const { run, messages } = detail;
      return <Thread key={key} run={run} csrf={workspace.csrf} repository={detail.repository.name} canFeedback={detail.repository.id === workspace.repository?.id} messages={messages} workingKey={key!} onChanged={refreshMessages}
        queued={params.get('queued') === run.id} defaultModel={workspace.defaultModel} refresh={refreshRun} threads={allThreads}/>;
    }
    if (key) {
      if (failed) return <div className="thread-chat"><p className="notice" role="alert">Unable to load this thread.</p>{retry}</div>;
      if (detail === null) return <div className="thread-chat"><h1>{chatId ? 'Chat' : 'Thread'} not found</h1><p>This thread is unavailable in your current workspace.</p><NewThreadLink>New thread</NewThreadLink></div>;
      return previewPrompt ? <PendingThread prompt={previewPrompt}/> : <div className="thread-chat"><LoadingIndicator label="Loading thread"/></div>;
    }
    const error = params.get('error');
    return <Composer threadTextMaxChars={threadTextMaxChars} key={workspace.csrf} models={projectData.models ?? []} chatModels={projectData.chatModels ?? []} defaultModel={workspace.defaultModel} csrf={workspace.csrf} repository={workspace.repository}
      repositories={workspace.repositories} issues={(options?.issues ?? []).map(item => ({ ...item, runs: counts[item.number] ?? 0 }))}
      files={options?.files} defaultIssue={workspace.repository ? params.get('issue') ?? undefined : undefined} machines={machines}
      projectLoading={!!workspace.repository && !options && !projectData.failed} modelsLoading={!projectData.models && !projectData.modelFailed}
      onBusyChange={setComposerBusy} onThreadCreated={rememberPrompt}
      beforeComposer={error && Object.hasOwn(startErrors, error) && <p className="notice" role="alert">{startErrors[error]}</p>}>
      {(projectData.failed || options?.issueError || options?.fileError || projectData.modelFailed) &&
        <p className="notice" role="status">Some composer options couldn’t be loaded. {retry}</p>}
      {!workspace.repository && <p>Connect a repository in <Link href="/?tab=connectors">Connectors</Link> to start a cloud run.</p>}
      {!workspace.repository && machines.length > 0 && <RemoteNewThread threadTextMaxChars={threadTextMaxChars} machines={machines} csrf={workspace.csrf} onThreadCreated={rememberPrompt}/>}
    </Composer>;
  };
  return <Layout showGradient={showGradient} panel={panel} thread={breadcrumb} mobilePane={mobilePane}>{renderContent()}</Layout>;
}
