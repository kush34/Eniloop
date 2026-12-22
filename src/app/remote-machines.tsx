'use client';

import { defaultThreadTextMaxChars } from '../worker/limits';
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Monitor, Terminal } from 'lucide-react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { navigateWorkspace } from './workspace-navigation';
import { Button, ProviderLogo } from '../components/ui';
import { ModelPicker } from '../components/model-picker';
import { startRemoteThread } from '../lib/remote-thread-start';
import { snapshotCache } from '../lib/remote-snapshot-cache';
import { MachinePicker } from './machine-picker';
import { ApprovalPrompt } from './approval-prompt';
import { remoteApprovalCommand } from '../lib/approval-choice';
import { remoteSessionState, remoteThreadId } from '../lib/remote-threads';
import { nearThreadBottom, remoteNoticeType } from '../lib/remote-thread-view';
import type { ThreadSummary } from '../lib/threads';
import { ChildThreads, ParentThreadLink } from './child-threads';
import { AgentModePicker } from './agent-mode-picker';
import { PendingThread, ThinkingReply, ThreadPrompt, ThreadReply } from './thread-prompt';
import { ThreadChatLayout } from './thread-chat';
import { SieModelBadge } from '../components/sie-model-badge';
import { CopyRunLogs } from './copy-run-logs';
import { CliDownloads } from './cli-downloads';
import { agentModes, isAgentModeShortcut, nextAgentMode, type AgentMode } from '../lib/agent-mode';
import styles from './remote-machines.module.css';

type Entry = { kind: string; role?: string; text: string; tool?: string; timestamp?: number };
const attachmentMarker = '\n[Attached: ';

function renderRemoteReply(text: string) {
  return <div className="run-markdown"><Markdown remarkPlugins={[remarkGfm]} skipHtml>{text}</Markdown></div>;
}
export type RemoteSession = { id: string; title: string; mode: string; modelId?: string; liveText?: string; activity: string; busy: boolean; updatedAt?: number; question?: string; questionId?: string; idleId?: string; runId?: string; confirm?: boolean; entries: Entry[] };
export type RemoteMachine = { id: string; name: string; device_id?: string | null; online: boolean; shelved?: boolean; seen_at?: string; snapshot: { workflows?: boolean; platform?: string; models?: { id: string; name: string }[]; sessions?: RemoteSession[]; version?: string; update?: string; updateError?: { message: string; at: number }; rejected?: { id: string; session?: string; reason: string }[] } };

export type PresenceDevice = { id: string; name: string; online: boolean; shelved: boolean; seen_at: string };

export function useRemoteMachines(enabled: boolean) {
  const [machines, setMachines] = useState<RemoteMachine[]>([]);
  const [devices, setDevices] = useState<PresenceDevice[]>([]);
  const [threadTextMaxChars, setThreadTextMaxChars] = useState(defaultThreadTextMaxChars);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!enabled) return;
    let alive = true, running = false;
    const cache = snapshotCache<RemoteMachine['snapshot']>();
    async function refresh() {
      if (running) return;
      running = true;
      try {
        const known = Object.entries(cache.versions()).map(item => item.join(':')).join(',');
        const response = await fetch(`/api/remote?known=${known}`, { cache: 'no-store' });
        if (!response.ok) throw new Error('Unable to load connected machines.');
        const data = await response.json() as { machines: RemoteMachine[]; devices: PresenceDevice[]; threadTextMaxChars?: number };
        if (alive) { setMachines(cache.restore(data.machines)); setDevices(data.devices ?? []); setThreadTextMaxChars(data.threadTextMaxChars ?? defaultThreadTextMaxChars); setLoaded(true); setError(''); }
      } catch (cause) { if (alive) setError(cause instanceof Error ? cause.message : 'Connection failed.'); }
      finally { running = false; }
    }
    void refresh();
    const timer = window.setInterval(refresh, 3000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [enabled]);
  return { machines, devices, loaded, error, threadTextMaxChars };
}

async function sendCommand(csrf: string, machine: string, command: Record<string, string>) {
  const response = await fetch('/api/remote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'command', id: machine, csrf, command }) });
  const data = await response.json() as { id?: string; error?: string };
  if (!response.ok) throw new Error(data.error || 'Unable to send command.');
  return data.id;
}

type Updating = { id: string; name: string; version: string; errorAt?: number; others: string[] };
const updateTimeoutMs = 5 * 60 * 1000;

function CliCommand({ command }: { command: string }) {
  return <div className={styles.cliCommand}>
    <code>{command}</code>
    <CopyRunLogs logs={command} label={command} disabled={false} showText/>
  </div>;
}

export function RemoteMachines({ csrf, data }: { csrf?: string; data: ReturnType<typeof useRemoteMachines> }) {
  const { machines, devices, loaded, error } = data;
  const deviceIds = new Set(devices.map(device => device.id));
  const fallbackMachines = new Map<string, RemoteMachine>();
  for (const machine of machines) {
    if (machine.device_id && deviceIds.has(machine.device_id)) continue;
    const key = machine.device_id ? `device:${machine.device_id}` : `connection:${machine.id}`;
    const previous = fallbackMachines.get(key);
    // The API returns newest first. Prefer a live connection over an offline one.
    if (!previous || (!previous.online && machine.online)) fallbackMachines.set(key, machine);
  }
  const rows = [...devices.map(device => {
    const session = machines.find(machine => machine.device_id === device.id && machine.online);
    return { machine: session ?? { id: device.id, device_id: device.id, name: device.name, online: false, snapshot: {} }, online: device.online, shelved: device.shelved, seen_at: device.seen_at };
  }), ...Array.from(fallbackMachines.values(), machine => ({ machine, online: machine.online, shelved: machine.shelved, seen_at: machine.seen_at }))];
  const online = machines.filter(machine => machine.online);
  const [updating, setUpdating] = useState<Updating[]>([]);
  const [sendError, setSendError] = useState('');
  const [pendingAction, setPendingAction] = useState<{ id: string; action: 'revoke' | 'remove' }>();
  const [machineStatus, setMachineStatus] = useState('');
  // A restarted CLI registers under a new id, so match it by name, skipping others that were already connected.
  const settled = (item: Updating) => online.some(machine => machine.name === item.name && !item.others.includes(machine.id) && (
    machine.snapshot.version === item.version
    || (machine.snapshot.updateError && machine.snapshot.updateError.at !== item.errorAt)
    || (machine.id === item.id && !machine.snapshot.update)));
  const waiting = updating.filter(item => !settled(item));
  if (waiting.length !== updating.length) setUpdating(waiting);

  async function update(machine: RemoteMachine) {
    if (!csrf || !machine.snapshot.update) return;
    const item: Updating = { id: machine.id, name: machine.name, version: machine.snapshot.update, errorAt: machine.snapshot.updateError?.at, others: online.map(other => other.id).filter(id => id !== machine.id) };
    setSendError(''); setUpdating(current => [...current.filter(other => other.id !== item.id), item]);
    const forget = () => setUpdating(current => current.filter(other => other.id !== item.id));
    try { await sendCommand(csrf, machine.id, { type: 'update' }); window.setTimeout(forget, updateTimeoutMs); }
    catch (cause) { forget(); setSendError(cause instanceof Error ? cause.message : 'Unable to send command.'); }
  }

  async function manageMachine(machine: RemoteMachine, action: 'revoke' | 'remove') {
    if (!csrf || pendingAction) return;
    const confirmation = action === 'revoke'
      ? `Revoke Eniloop access for ${machine.name}? The CLI will need to sign in again.`
      : `Remove ${machine.name} from Machines? It will appear again if the CLI reconnects.`;
    if (!window.confirm(confirmation)) return;
    const id = machine.device_id ?? machine.id;
    const failure = action === 'revoke' ? 'Unable to revoke CLI access.' : 'Unable to remove the machine.';
    setPendingAction({ id, action });
    setSendError('');
    setMachineStatus('');
    try {
      const response = await fetch('/api/remote', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, id, legacy: !machine.device_id, csrf }),
      });
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(data.error || failure);
      setMachineStatus(action === 'revoke' ? `Access revoked for ${machine.name}.` : `${machine.name} was removed.`);
    } catch (cause) {
      setSendError(cause instanceof Error ? cause.message : failure);
    } finally {
      setPendingAction(undefined);
    }
  }

  return <section className={styles.page} aria-label="Connected machines"><div className={styles.heading}><div><span className={styles.eyebrow}>REMOTE CONTROL</span><h1>Machines</h1><p>Computers available for your threads.</p></div><span className={styles.live}><span className={styles.dot} data-active/> {rows.filter(row => row.machine.online).length} connected</span></div>
    {(error || sendError) && <p className="notice" role="alert">{error || sendError}</p>}
    {machineStatus && <p className={styles.updating} role="status">{machineStatus}</p>}
    {waiting.map(item => <p className={styles.updating} role="status" key={item.id}>Updating {item.name} to v{item.version}. It steps away for a moment and comes back on its own.</p>)}
    {!csrf ? <div className={styles.empty}><Monitor size={24}/><h2>Sign in to see your machines</h2><a href="/api/auth/login">Sign in with GitHub</a></div> : !loaded ? <p className={styles.muted}>Loading machines…</p> : rows.length > 0 && <div className={styles.machineList}>{rows.map(({ machine, online: machineOnline, shelved, seen_at }) => {
      const { sessions = [], version, update: latest, updateError } = machine.snapshot;
      const pending = waiting.some(item => item.id === machine.id), busy = sessions.some(session => session.busy);
      const machineKey = machine.device_id ?? machine.id;
      const activeAction = pendingAction?.id === machineKey ? pendingAction.action : undefined;
      return <article className={styles.machineRow} key={machineKey}><span className={styles.machineIcon}><Monitor size={19}/></span><div><strong>{machine.name}</strong><p>{machine.online ? `${sessions.length} ${sessions.length === 1 ? 'session' : 'sessions'}` : machineOnline ? 'Run eniloop there, then /remote, to control it' : seen_at ? `Last seen ${new Date(seen_at).toLocaleDateString()}` : 'Not connected'}{version && ` · v${version}`}{latest && busy && ` · v${latest} is ready when the current task finishes`}</p>{updateError && !pending && <p className={styles.updateError}>Update didn’t finish. {updateError.message}</p>}</div>
        {machine.online && latest && <Button variant="primary" size="sm" disabled={busy || pending} onClick={() => void update(machine)}>{pending ? 'Updating…' : `Update to v${latest}`}</Button>}
        {!machineOnline && !machine.online && <Button size="sm" disabled={!!pendingAction} aria-label={`Remove machine ${machine.name}`} onClick={() => void manageMachine(machine, 'remove')}>{activeAction === 'remove' ? 'Removing…' : 'Remove machine'}</Button>}
        <Button size="sm" disabled={!!pendingAction} aria-label={`Revoke access for ${machine.name}`} onClick={() => void manageMachine(machine, 'revoke')}>{activeAction === 'revoke' ? 'Revoking…' : 'Revoke access'}</Button>
        <span className={styles.machineState}><span className={styles.dot} data-active={machine.online || undefined}/> {machine.online ? 'Connected' : machineOnline ? 'No CLI session' : shelved ? 'Shelved' : 'Offline'}</span></article>;
    })}</div>}
    <section className={styles.cliSetup} aria-labelledby="machine-cli-setup">
      <header className={styles.cliHeading}>
        <Terminal size={19} aria-hidden="true"/>
        <h2 id="machine-cli-setup">Connect a machine</h2>
      </header>
      <div className={styles.cliSteps}>
        <section className={styles.cliStep}>
          <h3>1. In your terminal</h3>
          <p>On the machine you want to connect, use Node.js 22+ and sign in with the same GitHub account.</p>
          <div className={styles.cliCommands}>
            <CliCommand command="npm install -g eniloop"/>
            <CliCommand command="eniloop login"/>
            <CliCommand command="eniloop"/>
          </div>
        </section>
        <section className={styles.cliStep}>
          <h3>2. Inside Eniloop</h3>
          <p>Enter this command in the CLI prompt. Keep Eniloop open to stay connected.</p>
          <div className={styles.cliCommands}>
            <CliCommand command="/remote"/>
          </div>
        </section>
      </div>
    </section>
    <CliDownloads/>
  </section>;
}

export function RemoteNewThread({ machines, csrf, onThreadCreated, threadTextMaxChars = defaultThreadTextMaxChars }: { threadTextMaxChars?: number; machines: RemoteMachine[]; csrf: string; onThreadCreated: (key: string, prompt: string) => void }) {
  const [text, setText] = useState(''), [destination, setDestination] = useState('e2b'), [error, setError] = useState(''), [pending, setPending] = useState(false);
  const machine = machines.find(item => item.id === destination);
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!machine?.online || !text.trim() || text.trim().startsWith('/') || text.length > threadTextMaxChars || pending) return;
    const search = window.location.search;
    setPending(true); setError('');
    void startRemoteThread(csrf, machine.id, text).then(session => {
      if (window.location.search !== search) {
        setPending(false);
        return;
      }
      onThreadCreated(remoteThreadId(machine.id, session), text);
      navigateWorkspace(`/?tab=home&machine=${encodeURIComponent(machine.id)}&session=${session}`);
    }).catch(cause => {
      setPending(false);
      setError(cause instanceof Error ? cause.message : 'Unable to start thread.');
    });
  }
  return <form className="home-prompt" onSubmit={submit}>
    {pending && <div className="thread-ask-log" role="log"><ThreadPrompt text={text}/><ThinkingReply/></div>}
    <div className="composer-box"><label className="sr-only" htmlFor="remote-new-task">Task</label><textarea className={styles.newTask} id="remote-new-task" value={pending ? '' : text} disabled={pending} onChange={event => setText(event.target.value)} maxLength={threadTextMaxChars} rows={4} placeholder={pending ? 'Send a follow-up…' : 'Describe a task'}/><p className="composer-hint">{destination === 'e2b' ? 'Connect a repository to run on E2B.' : 'Uses the workspace and model selected in the machine’s CLI.'}</p><div className="composer-bar"><div className="composer-selects"><MachinePicker machines={machines} value={destination} disabled={pending} onChange={setDestination}/></div><span className="composer-spacer"/><Button type="submit" variant="primary" disabled={!machine?.online || pending || !text.trim() || text.trim().startsWith('/')}>Send message</Button></div></div>{error && <p className="notice" role="alert">{error}</p>}</form>;
}

export function RemoteThread({ machine, awake, sessionId, csrf, loaded, threads = [], previewPrompt, threadTextMaxChars = defaultThreadTextMaxChars }: { threadTextMaxChars?: number; machine?: RemoteMachine; awake?: boolean; sessionId: string; csrf: string; loaded: boolean; threads?: ThreadSummary[]; previewPrompt?: string }) {
  const session = machine?.snapshot.sessions?.find(item => item.id === sessionId);
  const [text, setText] = useState(''), [error, setError] = useState(''), [pending, setPending] = useState(false);
  const [optimistic, setOptimistic] = useState<{ text: string; count: number; timestamp?: number } | null>(null);
  const [mode, setMode] = useState<AgentMode | null>(null), [model, setModel] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const headingId = useId();
  const scroll = useRef<HTMLDivElement>(null), following = useRef(true);
  const sent = useRef(new Map<string, string>());
  const rejected = machine?.snapshot.rejected;
  const matches = optimistic ? session?.entries.filter(entry => entry.role === 'user' && (entry.text === optimistic.text || entry.text.startsWith(optimistic.text + attachmentMarker))) ?? [] : [];
  const latestMatch = matches.at(-1)?.timestamp;
  const delivered = !!optimistic && (matches.length > optimistic.count || (latestMatch !== undefined && optimistic.timestamp !== undefined && latestMatch > optimistic.timestamp));
  useEffect(() => { if (delivered) setOptimistic(null); }, [delivered]);
  useEffect(() => { if (mode && session?.mode === mode) setMode(null); }, [mode, session?.mode]);
  useEffect(() => { if (model && session?.modelId === model) setModel(null); }, [model, session?.modelId]);
  useEffect(() => { if (stopping && !session?.busy) setStopping(false); }, [stopping, session?.busy]);
  useEffect(() => {
    if (!optimistic) return;
    const timer = window.setTimeout(() => { setOptimistic(null); setError('The machine has not confirmed the message. Check the thread before sending it again.'); }, 30000);
    return () => window.clearTimeout(timer);
  }, [optimistic]);
  useEffect(() => {
    if (!mode && !model && !stopping) return;
    const timer = window.setTimeout(() => { setMode(null); setModel(null); setStopping(false); setError('The machine has not confirmed the change.'); }, 30000);
    return () => window.clearTimeout(timer);
  }, [mode, model, stopping]);
  useEffect(() => {
    for (const item of rejected ?? []) {
      const type = sent.current.get(item.id);
      if (!type) continue;
      sent.current.delete(item.id);
      setError(item.reason);
      if (type === 'mode') setMode(null);
      if (type === 'model') setModel(null);
      if (type === 'cancel') setStopping(false);
      if (type === 'input' && optimistic) { setText(current => current || optimistic.text); setOptimistic(null); }
    }
  }, [machine, rejected, optimistic]);
  useLayoutEffect(() => {
    const element = scroll.current;
    if (element && following.current) element.scrollTop = element.scrollHeight;
  }, [session?.entries, session?.liveText, session?.activity, optimistic, error]);
  async function send(command: Record<string, string>) {
    if (!machine) return false;
    setPending(true); setError('');
    try {
      const id = await sendCommand(csrf, machine.id, command);
      if (id) sent.current.set(id, command.type);
      return true;
    }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to send command.'); return false; }
    finally { setPending(false); }
  }
  function submit(prompt: string) {
    const expected = session?.questionId ?? session?.idleId;
    if (!machine?.online || !session || !expected || session.confirm || pending || optimistic || (session.busy && !session.questionId)) {
      setText(prompt);
      return;
    }
    if (prompt.trimStart().startsWith('/')) { setText(prompt); setError('CLI commands must be entered in the terminal.'); return; }
    const prior = session.entries.filter(entry => entry.role === 'user' && (entry.text === prompt || entry.text.startsWith(prompt + attachmentMarker)));
    setText('');
    setOptimistic({ text: prompt, count: prior.length, timestamp: prior.at(-1)?.timestamp });
    following.current = true;
    void send({ type: 'input', session: session.id, text: prompt, expected }).then(sent => {
      if (!sent) { setOptimistic(null); setText(current => current || prompt); }
    });
  }
  if (!machine || !session) {
    const turnedDown = rejected?.find(item => item.session === sessionId)?.reason;
    const away = !!machine && !machine.online;
    if (previewPrompt && !turnedDown && !away) return <PendingThread prompt={previewPrompt}/>;
    const [title, detail] = turnedDown ? ['This thread didn’t start', turnedDown]
      : away ? [awake ? 'No CLI session right now' : 'This computer is offline', `Run eniloop on ${machine.name}, then /remote, to carry on with this thread.`]
      : loaded ? ['Waiting for the session', 'The machine may be starting the thread or may be offline.']
      : ['Loading session…', 'Connecting to the machine.'];
    return <div className="thread-chat">{previewPrompt && <ThreadPrompt text={previewPrompt}/>}<div className={styles.empty}><Terminal size={24}/><h2>{title}</h2><p>{detail}</p></div></div>;
  }
  const shownMode = mode ?? session.mode;
  function changeMode(next: AgentMode) {
    if (!machine?.online || !session || pending) return;
    setMode(next); void send({ type: 'mode', session: session.id, mode: next }).then(sent => { if (!sent) setMode(null); });
  }
  function stop() {
    if (!machine?.online || !session?.runId || pending || stopping) return;
    setStopping(true); void send({ type: 'cancel', session: session.id, expected: session.runId }).then(sent => { if (!sent) setStopping(false); });
  }
  const id = remoteThreadId(machine.id, session.id);
  const modeAvailable = agentModes.includes(shownMode as AgentMode);
  const activeModel = model ?? session.modelId;
  const connecting = !!previewPrompt && !session.entries.length && session.activity === 'Ready';
  const sending = !!optimistic && !delivered;
  const running = session.busy || sending || connecting;
  const waitingForText = !!session.questionId && !session.confirm && !sending;
  const canStop = !!(machine.online && session.runId && !pending && !stopping);
  const lastMessage = session.entries.findLastIndex(entry => !!entry.role);
  const lastPrompt = session.entries.findLast(entry => entry.role === 'user')?.text;
  const retry = lastPrompt && !lastPrompt.includes(attachmentMarker) && machine.online && session.idleId && !running && !pending
    ? () => submit(lastPrompt)
    : undefined;
  const state = remoteSessionState(session);
  const status = machine.online ? (stopping ? 'Stopping…' : running && !session.busy ? 'Starting…' : state.label) : awake ? 'No CLI session' : 'Offline';
  const activity = session.entries.filter(entry => entry.kind === 'notice' &&
    entry.text !== session.question &&
    !/^Mode: (?:auto|plan|supervised)(?: \(applies to upcoming actions; running commands and pending approvals remain in effect\))?$/.test(entry.text));

  return <div className="thread-chat" onKeyDown={event => {
    if (machine.online && !pending && modeAvailable && isAgentModeShortcut(event)) {
      event.preventDefault();
      changeMode(nextAgentMode(shownMode as AgentMode));
    }
  }}>
    <div className="thread-header">
      <div><ParentThreadLink id={id} threads={threads}/><p><span className={`thread-status tone-${state.tone}`}>{status}</span></p></div>
      <div className="thread-actions"><ChildThreads parentId={id} threads={threads}/></div>
    </div>
    <ThreadChatLayout headingId={headingId} title="Chat"
      scroll={{ ref: scroll, onScroll: event => {
        const element = event.currentTarget;
        following.current = nearThreadBottom(element.scrollHeight, element.scrollTop, element.clientHeight);
      } }}
      aboveInput={session.question && (session.confirm
        ? <ApprovalPrompt key={session.questionId ?? 'local-only'} question={`${session.question}${session.mode === 'plan' && session.question.startsWith('Run this command?') ? '\n\nPlan mode skips this command, even if you continue.' : ''}`} confirmation={!session.question.startsWith('Run this command?')} disabled={!machine.online || !session.questionId || pending} retryAfterMs={15000} onDecision={answer => { const command = remoteApprovalCommand(session, answer); return command ? send(command) : Promise.resolve(false); }}/>
        : <article className="message"><h2>Input needed</h2><p>{session.question}</p></article>)}
      composer={{
        value: text, onValueChange: setText, onSubmit: submit, preserveWhitespace: waitingForText,
        disabled: !machine.online || !!session.confirm || (!session.questionId && !session.idleId) || (pending && (!running || waitingForText)),
        status: running && !waitingForText ? 'streaming' : 'idle', stopDisabled: !canStop, onStop: stop,
        placeholder: session.confirm ? 'Choose an option above' : waitingForText ? 'Reply to the question…' : 'Ask a follow-up…',
        inputProps: { 'aria-label': waitingForText ? 'Answer' : 'Chat', maxLength: threadTextMaxChars },
        actions: <>
          {modeAvailable && <AgentModePicker mode={shownMode as AgentMode} disabled={!machine.online || pending} onChange={changeMode}/>}
          {!!machine.snapshot.models?.length && <ModelPicker className="home-model-picker thread-model-picker" iconOnly models={machine.snapshot.models.map(item => ({ ...item, icon: <ProviderLogo name={item.id}/> }))} value={activeModel} disabled={!machine.online || pending} onChange={next => { setModel(next); void send({ type: 'model', session: session.id, model: next }).then(sent => { if (!sent) setModel(null); }); }}/>}
          {session.busy && waitingForText && <Button variant="secondary" size="sm" disabled={!canStop} onClick={stop}>Stop</Button>}
        </>,
      }}>
      <div className="thread-ask-log" role="log" aria-live="polite">
        {connecting && <ThreadPrompt text={previewPrompt}/>}
        {session.entries.map((entry, index) => entry.role && <div className="thread-message-group" key={entry.timestamp === undefined ? index : `${entry.role}-${entry.timestamp}`}>
          {entry.role === 'user' ? <ThreadPrompt text={entry.text}/> : <ThreadReply className="thread-ask-answer" status="done" text={entry.text}
            renderSnapshot={renderRemoteReply} onRetry={index === lastMessage ? retry : undefined}/>}
        </div>)}
        {sending && <ThreadPrompt text={optimistic.text} status="Sending…"/>}
        {session.liveText ? <ThreadReply className="thread-ask-answer" text={session.liveText} status={running ? 'streaming' : 'done'} renderSnapshot={renderRemoteReply} caretContent={activeModel ? <SieModelBadge model={activeModel}/> : undefined}/>
          : running && (!session.question || sending) && <ThinkingReply/>}
      </div>
      {!!activity.length && <details className="thread-activity"><summary>Execution activity</summary>{activity.map((entry, index) => {
        const kind = remoteNoticeType(entry.text, entry.tool);
        return <article key={index} className={`message${kind === 'error' ? ' message-error' : ''}`}><h2>{entry.tool === 'shell' ? 'Run command' : kind === 'tool' ? 'Tool' : kind === 'error' ? 'Error' : 'Progress'}</h2><p>{entry.text}</p></article>;
      })}</details>}
      {error && <p className="notice" role="alert">{error}</p>}
    </ThreadChatLayout>
  </div>;
}
