'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Monitor, Send, Square, Terminal } from 'lucide-react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { navigateWorkspace } from './workspace-navigation';
import { Button, ProviderLogo } from '../components/ui';
import { ModelPicker } from '../components/model-picker';
import { startRemoteThread } from '../lib/remote-thread-start';
import { MachinePicker } from './machine-picker';
import { ApprovalPrompt } from './approval-prompt';
import { remoteApprovalCommand } from '../lib/approval-choice';
import styles from './remote-machines.module.css';

type Entry = { kind: string; role?: string; text: string };
export type RemoteSession = { id: string; title: string; mode: string; modelId?: string; activity: string; busy: boolean; updatedAt?: number; question?: string; questionId?: string; idleId?: string; runId?: string; confirm?: boolean; entries: Entry[] };
export type RemoteMachine = { id: string; name: string; device_id?: string | null; online: boolean; shelved?: boolean; seen_at?: string; snapshot: { models?: { id: string; name: string }[]; sessions?: RemoteSession[]; version?: string; update?: string; updateError?: { message: string; at: number } } };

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
  const data = await response.json() as { error?: string };
  if (!response.ok) throw new Error(data.error || 'Unable to send command.');
}

type Updating = { id: string; name: string; version: string; errorAt?: number; others: string[] };
const updateTimeoutMs = 5 * 60 * 1000;

export function RemoteMachines({ csrf, data }: { csrf?: string; data: ReturnType<typeof useRemoteMachines> }) {
  const { machines, devices, loaded, error } = data;
  const deviceIds = new Set(devices.map(device => device.id));
  const rows = [...devices.map(device => {
    const session = machines.find(machine => machine.device_id === device.id && machine.online);
    return { machine: session ?? { id: device.id, name: device.name, online: false, snapshot: {} }, online: device.online, shelved: device.shelved, seen_at: device.seen_at };
  }), ...machines.filter(machine => !machine.device_id || !deviceIds.has(machine.device_id)).map(machine => ({ machine, online: machine.online, shelved: machine.shelved, seen_at: machine.seen_at }))];
  const online = machines.filter(machine => machine.online);
  const [updating, setUpdating] = useState<Updating[]>([]);
  const [sendError, setSendError] = useState('');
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

  return <section className={styles.page} aria-label="Connected machines"><div className={styles.heading}><div><span className={styles.eyebrow}>REMOTE CONTROL</span><h1>Machines</h1><p>Computers available for your threads.</p></div><span className={styles.live}><span className={styles.dot} data-active/> {rows.filter(row => row.online).length} connected</span></div>
    {(error || sendError) && <p className="notice" role="alert">{error || sendError}</p>}
    {waiting.map(item => <p className={styles.updating} role="status" key={item.id}>Updating {item.name} to v{item.version}. It steps away for a moment and comes back on its own.</p>)}
    {!csrf ? <div className={styles.empty}><Monitor size={24}/><h2>Sign in to see your machines</h2><a href="/api/auth/login">Sign in with GitHub</a></div> : !loaded ? <p className={styles.muted}>Loading machines…</p> : !rows.length ? <div className={styles.empty}><Monitor size={24}/><h2>No connected machines</h2><p>Sign in to the CLI and enable /remote on a machine to see it here.</p></div> : <div className={styles.machineList}>{rows.map(({ machine, online: machineOnline, shelved, seen_at }) => {
      const { sessions = [], version, update: latest, updateError } = machine.snapshot;
      const pending = waiting.some(item => item.id === machine.id), busy = sessions.some(session => session.busy);
      return <article className={styles.machineRow} key={machine.id}><span className={styles.machineIcon}><Monitor size={19}/></span><div><strong>{machine.name}</strong><p>{machine.online ? `${sessions.length} ${sessions.length === 1 ? 'session' : 'sessions'}` : machineOnline ? 'No active CLI session' : seen_at ? `Last seen ${new Date(seen_at).toLocaleDateString()}` : 'Not connected'}{version && ` · v${version}`}{latest && busy && ` · v${latest} is ready when the current task finishes`}</p>{updateError && !pending && <p className={styles.updateError}>Update didn’t finish. {updateError.message}</p>}</div>{machine.online && latest && <Button variant="primary" size="sm" disabled={busy || pending} onClick={() => void update(machine)}>{pending ? 'Updating…' : `Update to v${latest}`}</Button>}<span className={styles.machineState}><span className={styles.dot} data-active={machineOnline || undefined}/> {machineOnline ? 'Online' : shelved ? 'Shelved' : 'Offline'}</span></article>;
    })}</div>}
  </section>;
}

export function RemoteNewThread({ machines, csrf }: { machines: RemoteMachine[]; csrf: string }) {
  const [text, setText] = useState(''), [destination, setDestination] = useState('e2b'), [error, setError] = useState(''), [pending, setPending] = useState(false);
  const machine = machines.find(item => item.id === destination);
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!machine?.online || !text.trim() || text.trim().startsWith('/') || text.length > 16000 || pending) return;
    const search = window.location.search;
    setPending(true); setError('');
    void startRemoteThread(csrf, machine.id, text).then(session => { if (window.location.search === search) navigateWorkspace(`/?tab=home&machine=${encodeURIComponent(machine.id)}&session=${session}`); }).catch(cause => setError(cause instanceof Error ? cause.message : 'Unable to start thread.')).finally(() => setPending(false));
  }
  return <form className="home-prompt" onSubmit={submit}><div className="composer-box"><label className="sr-only" htmlFor="remote-new-task">Task</label><textarea className={styles.newTask} id="remote-new-task" value={text} onChange={event => setText(event.target.value)} maxLength={16000} rows={4} placeholder="Describe a task"/><p className="composer-hint">{destination === 'e2b' ? 'Connect a repository to run on E2B.' : 'Uses the workspace and model selected in the machine’s CLI.'}</p><div className="composer-bar"><div className="composer-selects"><MachinePicker machines={machines} value={destination} disabled={pending} onChange={setDestination}/></div><span className="composer-spacer"/><Button type="submit" variant="primary" disabled={!machine?.online || pending || !text.trim() || text.trim().startsWith('/')}>{pending ? 'Starting…' : 'Start run'}</Button></div></div>{error && <p className="notice" role="alert">{error}</p>}</form>;
}

export function RemoteThread({ machine, sessionId, csrf, loaded }: { machine?: RemoteMachine; sessionId: string; csrf: string; loaded: boolean }) {
  const session = machine?.snapshot.sessions?.find(item => item.id === sessionId);
  const [text, setText] = useState(''), [error, setError] = useState(''), [pending, setPending] = useState(false);
  async function send(command: Record<string, string>) {
    if (!machine) return false;
    setPending(true); setError('');
    try { await sendCommand(csrf, machine.id, command); return true; }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to send command.'); return false; }
    finally { setPending(false); }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!session || session.confirm || !text.trim()) return;
    const sentText = text;
    void send({ type: 'input', session: session.id, text: sentText, expected: session.questionId ?? session.idleId ?? '' }).then(sent => { if (sent) setText(current => current === sentText ? '' : current); });
  }
  if (!machine || !session) return <div className="thread-chat"><div className={styles.empty}><Terminal size={24}/><h2>{loaded ? 'Waiting for the session' : 'Loading session…'}</h2><p>{loaded ? 'The machine may be starting the thread or may be offline.' : 'Connecting to the machine.'}</p></div></div>;
  return <div className={`thread-chat ${styles.thread}`}><div className={styles.threadHeader}><div><h1>{session.title}</h1><p><Monitor size={14}/> {machine.name} <span>·</span> {machine.online ? session.activity : 'Offline'}</p></div><div className={styles.actions}><label><span className="sr-only">Permission mode</span><select value={session.mode} disabled={!machine.online || pending} onChange={event => void send({ type: 'mode', session: session.id, mode: event.target.value })}><option value="supervised">Supervised</option><option value="plan">Plan</option><option value="auto">Auto</option></select></label>{session.busy && <button type="button" disabled={!machine.online || pending} onClick={() => void send({ type: 'cancel', session: session.id, expected: session.runId ?? '' })}><Square size={13}/> Stop</button>}</div></div>
    <div className={styles.messages} aria-live="polite">{session.entries.filter(entry => !(entry.kind === 'notice' && ((session.confirm && entry.text === session.question) || /^Mode: (?:auto|plan|supervised)(?: \(applies to upcoming actions; running commands and pending approvals remain in effect\))?$/.test(entry.text)))).map((entry, index) => <article className={styles.message} data-role={entry.role ?? 'activity'} key={index}><span>{entry.role === 'user' ? 'YOU' : entry.role === 'assistant' ? 'ENILOOP' : 'ACTIVITY'}</span>{entry.role === 'assistant' ? <div className="run-markdown"><Markdown remarkPlugins={[remarkGfm]} skipHtml>{entry.text}</Markdown></div> : <p>{entry.text}</p>}</article>)}{session.question && !session.confirm && <div className={styles.question}><strong>Input needed</strong><pre>{session.question}</pre></div>}</div>
    {session.confirm && session.question && <ApprovalPrompt key={session.questionId ?? 'local-only'} question={`${session.question}${session.mode === 'plan' && session.question.startsWith('Run this command?') ? '\n\nPlan mode skips this command, even if you continue.' : ''}`} confirmation={!session.question.startsWith('Run this command?')} disabled={!machine.online || !session.questionId || pending} retryAfterMs={15000} onDecision={answer => { const command = remoteApprovalCommand(session, answer); return command ? send(command) : Promise.resolve(false); }}/>} 
    <form className={styles.reply} onSubmit={submit}><label className="sr-only" htmlFor="remote-reply">{session.question ? 'Answer' : 'Message'}</label><textarea id="remote-reply" value={text} onChange={event => setText(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (!event.repeat) event.currentTarget.form?.requestSubmit(); } }} disabled={!!session.confirm} maxLength={16000} rows={2} placeholder={session.confirm ? 'Choose an option above' : session.question ? 'Reply to the question…' : 'Send a follow-up…'}/><div className={styles.composerFooter}><span>{machine.online ? `${session.mode} mode` : 'Machine offline'}</span>{!!machine.snapshot.models?.length && <ModelPicker className="home-model-picker remote-model-picker" iconOnly models={machine.snapshot.models.map(model => ({ ...model, icon: <ProviderLogo name={model.id}/> }))} value={session.modelId} disabled={!machine.online || pending} onChange={model => void send({ type: 'model', session: session.id, model })}/>}<button type="submit" disabled={!machine.online || pending || !!session.confirm || !text.trim() || (session.busy && !session.questionId)}><Send size={16}/> Send</button></div>{error && <p className="notice" role="alert">{error}</p>}</form>
  </div>;
}
