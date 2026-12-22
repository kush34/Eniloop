import { createHash } from 'node:crypto';
import { hostname } from 'node:os';
import { snapshotCache } from '../lib/remote-snapshot-cache.ts';
import { machineId } from './presence.ts';
import { cliHeaders, credentialsForRemote } from './auth.ts';
import type { RemoteCommand } from './remote-commands.ts';
import { appUrl } from './model-client.ts';
import { validRemoteUrl } from './settings.ts';
import type { TranscriptEntry } from './session-transcript.ts';
import type { Mode } from './modes.ts';
import { createExecutor, type ExecItem } from './machine-exec.ts';

export type RemoteSession = { parentId?: string; modelId?: string; id: string; title: string; mode: Mode; activity: string; busy: boolean; updatedAt?: number; idleId?: string; questionId?: string; question?: string; runId?: string; entries: TranscriptEntry[] };
export type RemoteMachine = { id: string; name: string; device_id?: string | null; online: boolean; snapshot: { sessions?: RemoteSession[]; project?: string; models?: { id: string; name: string }[] } };
export type RemoteParent = { session_id: string; parent_id: string; status: string; mode: Mode; repository_id?: string };
type Machine = RemoteMachine;

function server() {
  const value = appUrl();
  if (!validRemoteUrl(value)) throw new Error('The remote URL must be an HTTPS origin or localhost HTTP origin.');
  return `${value}/api/remote`;
}
class RemoteRequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request(body?: unknown, credentials?: Awaited<ReturnType<typeof credentialsForRemote>>, path = '/api/remote', timeout = 15000) {
  const url = new URL(path, server());
  const response = await fetch(url, { method: body ? 'POST' : 'GET', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(credentials ? cliHeaders(credentials) : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(timeout), redirect: 'error' });
  const data = await response.json() as Record<string, unknown>;
  if (response.status === 401 && credentials) throw new RemoteRequestError('CLI sign-in is no longer valid. Run eniloop login again.', 401);
  if (!response.ok) throw new RemoteRequestError(typeof data.error === 'string' ? data.error : 'Remote request failed.', response.status);
  return data;
}
/** Authenticated access to the same remote relay used by the CLI. */
export async function remoteRequest(body?: unknown) {
  return request(body, await credentialsForRemote());
}
export async function dispositionRequest(body?: unknown) {
  return request(body, await credentialsForRemote(), '/api/thread-dispositions');
}
export async function webThreadsRequest(params?: { id?: string; kind?: 'run' | 'chat'; repository_id?: string; projects?: string }, body?: unknown) {
  const query = params ? `?${new URLSearchParams(Object.entries(params).filter((entry): entry is [string, string] => entry[1] !== undefined))}` : '';
  return request(body, await credentialsForRemote(), `/api/cli/threads${query}`, body ? 120000 : 15000);
}
export async function remoteCommand(args: string[]) {
  const credentials = await credentialsForRemote();
  if (args.length === 1 && args[0] === 'machines') {
    const data = await request(undefined, credentials);
    for (const machine of data.machines as Machine[]) process.stdout.write(`${machine.id}  ${machine.online ? 'online ' : 'offline'}  ${machine.name}\n${JSON.stringify(machine.snapshot, null, 2)}\n`);
    return;
  }
  const [action, id, session, ...rest] = args;
  let command: RemoteCommand;
  if (action === 'new' && id && !session) command = { type: 'new' };
  else if (action === 'send' && id && session && rest.join(' ').trim()) command = { type: 'input', session, text: rest.join(' ') };
  else if (action === 'cancel' && id && session && !rest.length) command = { type: 'cancel', session };
  else if (action === 'mode' && id && session && rest.length === 1 && ['auto', 'plan', 'supervised'].includes(rest[0])) command = { type: 'mode', session, mode: rest[0] };
  else throw new Error('Use remote machines | new <machine> | send <machine> <session> <text> | cancel <machine> <session> | mode <machine> <session> <mode>.');
  if (command.type === 'input' || command.type === 'cancel') {
    const data = await request(undefined, credentials);
    const target = (data.machines as Machine[]).find(machine => machine.id === id && machine.online)?.snapshot.sessions?.find(item => item.id === session);
    if (!target) throw new Error('Online session not found.');
    if (command.type === 'input') {
      if (target.busy && !target.questionId) throw new Error('Session is busy and is not awaiting input.');
      command.expected = target.questionId ?? target.idleId;
      if (!command.expected) throw new Error('Session is not ready for remote input.');
    } else {
      if (!target.runId) throw new Error('Session has no active task.');
      command.expected = target.runId;
    }
  }
  await request({ action: 'command', id, command }, credentials);
  process.stdout.write('Command queued. Use remote machines to inspect progress.\n');
}

export async function startRemote(snapshot: () => unknown, handle: (command: RemoteCommand, commandId: string) => void | Promise<void>, onError: (message: string, ended?: boolean) => void, onMachines: (machines: RemoteMachine[]) => void = () => {}, onParents: (parents: RemoteParent[]) => void = () => {}) {
  const credentials = await credentialsForRemote();
  const registration = await request({ action: 'register', name: hostname(), deviceId: await machineId() }, credentials);
  const id = String(registration.id), secret = String(registration.secret);
  // Workflow steps run in the background so a long command never delays the heartbeat or other commands.
  const executor = createExecutor(async (op, result) => {
    try { await request({ action: 'exec-result', id, secret, op, result }); }
    catch { await new Promise(resolve => setTimeout(resolve, 1000)); await request({ action: 'exec-result', id, secret, op, result }).catch(() => {}); }
    // The workflow usually queues its next step right away, so look for it soon instead of at the idle interval.
    lastExec = Date.now();
    if (!polling && !closed) { if (timer) clearTimeout(timer); timer = setTimeout(poll, 100); }
  });
  let lastExec = 0, polling = false;
  let closed = false, failed = false, failures = 0, ack: string | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  let handling = false;
  // Handlers can wait on the network, so they run beside polling and the machine stays online meanwhile.
  // Unacknowledged commands come back with every poll, and are ignored while a batch is still running.
  const run = async (commands: { id: string; payload: RemoteCommand }[]) => {
    if (handling) return;
    handling = true;
    try {
      for (const item of commands) {
        if (closed) break;
        if (ack && BigInt(item.id) <= BigInt(ack)) continue;
        await handle(item.payload, item.id); ack = item.id;
      }
    } catch { /* Left unacknowledged, so the next poll delivers it again. */ }
    handling = false;
  };
  // The hash of the snapshot the server last stored, and the server's name for it.
  let stored: { hash: string; version: string } | undefined;
  const peers = snapshotCache<RemoteMachine['snapshot']>();
  // While the snapshot is unchanged only its version is sent, so an idle poll stays small.
  const exchange = async (): Promise<Record<string, unknown>> => {
    const value = snapshot(), hash = createHash('sha256').update(JSON.stringify(value) ?? '').digest('hex');
    const unchanged = stored?.hash === hash ? stored.version : undefined;
    let data: Record<string, unknown>;
    try {
      // A stuck request must give up well inside the 20 seconds the server treats a machine as online.
      data = await request({ action: 'poll', id, secret, ...(unchanged ? { snapshotVersion: unchanged } : { snapshot: value }), peers: peers.versions(), ack }, undefined, '/api/remote', 10000);
    } catch (error) {
      // A server rolled back to before heartbeats rejects a poll without a snapshot.
      if (!unchanged || closed || !(error instanceof RemoteRequestError) || error.status !== 400) throw error;
      stored = undefined;
      return exchange();
    }
    if (data.needSnapshot && !closed) { stored = undefined; return exchange(); }
    if (!unchanged) stored = typeof data.snapshotVersion === 'string' ? { hash, version: data.snapshotVersion } : undefined;
    return data;
  };
  const poll = async () => {
    if (closed || polling) return;
    polling = true;
    try {
      const data = await exchange();
      if (closed) return;
      failed = false; failures = 0;
      onMachines(Array.isArray(data.machines) ? peers.restore(data.machines as RemoteMachine[]) : []);
      onParents(Array.isArray(data.parents) ? data.parents as RemoteParent[] : []);
      const exec = Array.isArray(data.exec) ? data.exec as ExecItem[] : [];
      if (exec.length) { lastExec = Date.now(); executor.submit(exec); }
      void run(data.commands as { id: string; payload: RemoteCommand }[]);
    } catch (error) {
      if (error instanceof RemoteRequestError && error.status === 404 && !closed) {
        closed = true;
        onMachines([]);
        onParents([]);
        await executor.stopAll();
        onError('Remote access ended. Run eniloop login again to reconnect.', true);
      } else {
        failures++;
        if (failures >= 3) {
          onMachines([]);
          onParents([]);
          if (!failed) onError(`${error instanceof Error ? error.message : 'Remote connection failed.'} Retrying in the background.`);
          failed = true;
        }
      }
    }
    polling = false;
    if (!closed) timer = setTimeout(poll, failures ? Math.min(2000 * 2 ** failures, 8000) : Date.now() - lastExec < 10000 ? 400 : 2000);
  };
  void poll();
  return { stopWorkflows: () => executor.stopAll(), stop: () => { closed = true; onParents([]); if (timer) clearTimeout(timer); return Promise.all([executor.stopAll(), request({ action: 'disconnect', id, secret }).then(() => {}, () => {})]).then(() => {}); }, send: async (machineId: string, command: RemoteCommand) => { const credential = await credentialsForRemote(); await request({ action: 'command', id: machineId, command }, credential); } };
}
