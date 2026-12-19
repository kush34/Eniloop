'use client';

import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { AlertCircle, ArrowDown, ArrowUp, Brain, Info, Monitor, Square, Terminal, Wrench } from 'lucide-react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { navigateWorkspace } from './workspace-navigation';
import { Button, ProviderLogo } from '../components/ui';
import { ModelPicker } from '../components/model-picker';
import { startRemoteThread } from '../lib/remote-thread-start';
import { MachinePicker } from './machine-picker';
import { ApprovalPrompt } from './approval-prompt';
import { remoteApprovalCommand } from '../lib/approval-choice';
import { remoteThreadId } from '../lib/remote-threads';
import { nearThreadBottom, remoteNoticeType } from '../lib/remote-thread-view';
import type { ThreadSummary } from '../lib/threads';
import { ChildThreads, ParentThreadLink } from './child-threads';
import { AgentModePicker } from './agent-mode-picker';
import { CopyPrompt, PendingThread, ThinkingReply, ThreadPrompt } from './thread-prompt';
import { CopyRunLogs } from './copy-run-logs';
import { agentModes, isAgentModeShortcut, nextAgentMode, type AgentMode } from '../lib/agent-mode';
import styles from './remote-machines.module.css';

type Entry = { kind: string; role?: string; text: string; tool?: string };
export type RemoteSession = { id: string; title: string; mode: string; modelId?: string; liveText?: string; activity: string; busy: boolean; updatedAt?: number; question?: string; questionId?: string; idleId?: string; runId?: string; confirm?: boolean; entries: Entry[] };
export type RemoteMachine = { id: string; name: string; device_id?: string | null; online: boolean; shelved?: boolean; seen_at?: string; snapshot: { workflows?: boolean; platform?: string; models?: { id: string; name: string }[]; sessions?: RemoteSession[]; version?: string; update?: string; updateError?: { message: string; at: number }; rejected?: { id: string; session?: string; reason: string }[] } };

export type PresenceDevice = { id: string; name: string; online: boolean; shelved: boolean; seen_at: string };

export function useRemoteMachines(enabled: boolean) {
  const [machines, setMachines] = useState<RemoteMachine[]>([]);
  const [devices, setDevices] = useState<PresenceDevice[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!enabled) return;
    let alive = true, running = false;
    async function refresh() {
      if (running) return;
      running = true;
      try {
        const response = await fetch('/api/remote', { cache: 'no-store' });
        if (!response.ok) throw new Error('Unable to load connected machines.');
        const data = await response.json() as { machines: RemoteMachine[]; devices: PresenceDevice[] };
        if (alive) { setMachines(data.machines); setDevices(data.devices ?? []); setLoaded(true); setError(''); }
      } catch (cause) { if (alive) setError(cause instanceof Error ? cause.message : 'Connection failed.'); }
      finally { running = false; }
    }
    void refresh();
    const timer = window.setInterval(refresh, 3000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [enabled]);
  return { machines, devices, loaded, error };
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
  </section>;
}

export function RemoteNewThread({ machines, csrf, onThreadCreated }: { machines: RemoteMachine[]; csrf: string; onThreadCreated: (key: string, prompt: string) => void }) {
  const [text, setText] = useState(''), [destination, setDestination] = useState('e2b'), [error, setError] = useState(''), [pending, setPending] = useState(false);
  const machine = machines.find(item => item.id === destination);
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!machine?.online || !text.trim() || text.trim().startsWith('/') || text.length > 16000 || pending) return;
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
    <div className="composer-box"><label className="sr-only" htmlFor="remote-new-task">Task</label><textarea className={styles.newTask} id="remote-new-task" value={pending ? '' : text} disabled={pending} onChange={event => setText(event.target.value)} maxLength={16000} rows={4} placeholder={pending ? 'Send a follow-up…' : 'Describe a task'}/><p className="composer-hint">{destination === 'e2b' ? 'Connect a repository to run on E2B.' : 'Uses the workspace and model selected in the machine’s CLI.'}</p><div className="composer-bar"><div className="composer-selects"><MachinePicker machines={machines} value={destination} disabled={pending} onChange={setDestination}/></div><span className="composer-spacer"/><Button type="submit" variant="primary" disabled={!machine?.online || pending || !text.trim() || text.trim().startsWith('/')}>Send message</Button></div></div>{error && <p className="notice" role="alert">{error}</p>}</form>;
}

export function RemoteThread({ machine, awake, sessionId, csrf, loaded, threads = [], previewPrompt }: { machine?: RemoteMachine; awake?: boolean; sessionId: string; csrf: string; loaded: boolean; threads?: ThreadSummary[]; previewPrompt?: string }) {
  const session = machine?.snapshot.sessions?.find(item => item.id === sessionId);
  const [text, setText] = useState(''), [error, setError] = useState(''), [pending, setPending] = useState(false);
  const [optimistic, setOptimistic] = useState<{ text: string; count: number } | null>(null);
  const [mode, setMode] = useState<AgentMode | null>(null), [model, setModel] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false), [showBottom, setShowBottom] = useState(false);
  const scroll = useRef<HTMLDivElement>(null), following = useRef(true);
  const sent = useRef(new Map<string, string>());
  const rejected = machine?.snapshot.rejected;
  const entryCount = optimistic ? (session?.entries.filter(entry => entry.role === 'user' && entry.text === optimistic.text).length ?? 0) : 0;
  useEffect(() => { if (optimistic && entryCount > optimistic.count) setOptimistic(null); }, [optimistic, entryCount]);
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
  }, [rejected, optimistic]);
  useLayoutEffect(() => {
    const element = scroll.current;
    if (element && following.current) element.scrollTop = element.scrollHeight;
  }, [session?.entries, session?.liveText, session?.activity, optimistic]);
  function scrollToBottom() {
    following.current = true; setShowBottom(false);
    scroll.current?.scrollTo({ top: scroll.current.scrollHeight });
  }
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
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!machine?.online || !session || session.confirm || !text.trim() || pending || optimistic || (session.busy && !session.questionId)) return;
    if (text.trim().startsWith('/')) { setError('CLI commands must be entered in the terminal.'); return; }
    const sentText = text, expected = session.questionId ?? session.idleId ?? '';
    if (!expected) return;
    setText(''); setOptimistic({ text: sentText, count: session.entries.filter(entry => entry.role === 'user' && entry.text === sentText).length });
    following.current = true; setShowBottom(false);
    void send({ type: 'input', session: session.id, text: sentText, expected }).then(sent => { if (!sent) { setOptimistic(null); setText(current => current || sentText); } });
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
    if (!session || !session.runId || pending || stopping) return;
    setStopping(true); void send({ type: 'cancel', session: session.id, expected: session.runId }).then(sent => { if (!sent) setStopping(false); });
  }
  const running = session.busy || !!optimistic;
  return <div className={`thread-chat ${styles.thread}`}><div className={styles.threadHeader}><div><ParentThreadLink id={remoteThreadId(machine.id, session.id)} threads={threads}/><p><Monitor size={14}/> {machine.online ? session.activity : awake ? 'No CLI session' : 'Offline'}</p></div><div className={styles.actions}><ChildThreads parentId={remoteThreadId(machine.id, session.id)} threads={threads}/></div></div>
    <div className={styles.messages} ref={scroll} onScroll={event => { const el = event.currentTarget; const atBottom = nearThreadBottom(el.scrollHeight, el.scrollTop, el.clientHeight); following.current = atBottom; setShowBottom(!atBottom); }} aria-live="polite">{previewPrompt && !session.entries.some(entry => entry.role === 'user') && <><ThreadPrompt text={previewPrompt}/><ThinkingReply/></>}{session.entries.filter(entry => !(entry.kind === 'notice' && ((session.confirm && entry.text === session.question) || /^Mode: (?:auto|plan|supervised)(?: \(applies to upcoming actions; running commands and pending approvals remain in effect\))?$/.test(entry.text)))).map((entry, index) => {
      if (entry.role === 'user') return <article className={styles.userMessage} key={index}><p>{entry.text}</p><CopyPrompt text={entry.text}/></article>;
      if (entry.role === 'assistant') return <article className={styles.assistantMessage} key={index}><div className="run-markdown"><Markdown remarkPlugins={[remarkGfm]} skipHtml>{entry.text}</Markdown></div></article>;
      const kind = remoteNoticeType(entry.text, entry.tool), Icon = kind === 'tool' ? Wrench : kind === 'thinking' ? Brain : kind === 'error' ? AlertCircle : Info;
      return <div className={styles.activity} key={index}><Icon size={15} aria-hidden="true"/><span>{entry.tool === 'shell' ? `Run command: ${entry.text}` : entry.tool ? `Tool: ${entry.text}` : entry.text}</span></div>;
    })}{optimistic && entryCount <= optimistic.count && <article className={styles.userMessage}><p>{optimistic.text}</p><span>Sending…</span><CopyPrompt text={optimistic.text}/></article>}{session.liveText && <article className={styles.assistantMessage}><div className="run-markdown"><Markdown remarkPlugins={[remarkGfm]} skipHtml>{session.liveText}</Markdown></div></article>}{running && <div className={styles.activity} role="status"><Brain size={15} aria-hidden="true"/><span>{stopping ? 'Stopping…' : optimistic && !session.busy ? 'Starting…' : session.activity}</span></div>}{session.question && !session.confirm && <div className={styles.question}><strong>Input needed</strong><pre>{session.question}</pre></div>}</div>
    {showBottom && <button className={styles.scrollBottom} type="button" onClick={scrollToBottom} aria-label="Scroll to bottom" title="Scroll to bottom"><ArrowDown size={17}/></button>}
    {session.confirm && session.question && <ApprovalPrompt key={session.questionId ?? 'local-only'} question={`${session.question}${session.mode === 'plan' && session.question.startsWith('Run this command?') ? '\n\nPlan mode skips this command, even if you continue.' : ''}`} confirmation={!session.question.startsWith('Run this command?')} disabled={!machine.online || !session.questionId || pending} retryAfterMs={15000} onDecision={answer => { const command = remoteApprovalCommand(session, answer); return command ? send(command) : Promise.resolve(false); }}/>} 
    <form className={styles.reply} onSubmit={submit}><label className="sr-only" htmlFor="remote-reply">{session.question ? 'Answer' : 'Message'}</label><textarea id="remote-reply" value={text} onChange={event => setText(event.target.value)} onKeyDown={event => { if (machine.online && !pending && agentModes.includes(shownMode as AgentMode) && isAgentModeShortcut(event)) { event.preventDefault(); changeMode(nextAgentMode(shownMode as AgentMode)); } else if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (!event.repeat) event.currentTarget.form?.requestSubmit(); } }} disabled={!!session.confirm} maxLength={16000} rows={2} placeholder={session.confirm ? 'Choose an option above' : session.question ? 'Reply to the question…' : 'Send a follow-up…'}/><div className={styles.composerFooter}>{agentModes.includes(shownMode as AgentMode) && <AgentModePicker mode={shownMode as AgentMode} disabled={!machine.online || pending} onChange={changeMode}/>}<span>{machine.online ? 'Shift+Tab to switch' : awake ? 'Run eniloop, then /remote' : 'Machine offline'}</span>{!!machine.snapshot.models?.length && <ModelPicker className="home-model-picker remote-model-picker" iconOnly models={machine.snapshot.models.map(item => ({ ...item, icon: <ProviderLogo name={item.id}/> }))} value={model ?? session.modelId} disabled={!machine.online || pending} onChange={next => { setModel(next); void send({ type: 'model', session: session.id, model: next }).then(sent => { if (!sent) setModel(null); }); }}/>}<span className={styles.composerSpacer}/>{session.busy && !!session.questionId && <button className={styles.iconButton} type="button" aria-label="Stop response" title="Stop response" disabled={!machine.online || pending || stopping || !session.runId} onClick={stop}><Square size={16} fill="currentColor"/></button>}{running && !session.questionId ? <button className={styles.iconButton} type="button" aria-label="Stop response" title="Stop response" disabled={!machine.online || pending || stopping || !session.runId} onClick={stop}><Square size={16} fill="currentColor"/></button> : <button className={styles.iconButton} type="submit" aria-label="Send message" title="Send message" disabled={!machine.online || pending || !!optimistic || !!session.confirm || !text.trim()}><ArrowUp size={18}/></button>}</div>{error && <p className="notice" role="alert">{error}</p>}</form>
  </div>;
}
