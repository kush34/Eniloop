import { hostname } from 'node:os';
import { machineId } from './presence.ts';
import { credentialsForRemote } from './auth.ts';
import type { RemoteCommand } from './remote-commands.ts';
import { appUrl } from './model-client.ts';
import { validRemoteUrl } from './settings.ts';
import type { TranscriptEntry } from './session-transcript.ts';
import type { Mode } from './modes.ts';

export type RemoteSession = { parentId?: string; modelId?: string; id: string; title: string; mode: Mode; activity: string; busy: boolean; updatedAt?: number; idleId?: string; questionId?: string; question?: string; runId?: string; entries: TranscriptEntry[] };
export type RemoteMachine = { id: string; name: string; device_id?: string | null; online: boolean; snapshot: { sessions?: RemoteSession[]; project?: string; models?: { id: string; name: string }[] } };
export type RemoteParent = { session_id: string; parent_id: string; status: string; mode: Mode; repository_id?: string };
type Machine = RemoteMachine;

function server() {
  const value = appUrl();
  if (!validRemoteUrl(value)) throw new Error('The remote URL must be an HTTPS origin or localhost HTTP origin.');
  return `${value}/api/remote`;
}
async function request(body?: unknown, token?: string, path = '/api/remote', timeout = 15000) {
  const url = new URL(path, server());
  const response = await fetch(url, { method: body ? 'POST' : 'GET', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(timeout), redirect: 'error' });
  const data = await response.json() as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Remote request failed.');
  return data;
}
/** Authenticated access to the same remote relay used by the CLI. */
export async function remoteRequest(body?: unknown) {
  return request(body, (await credentialsForRemote()).accessToken);
}
export async function dispositionRequest(body?: unknown) {
  return request(body, (await credentialsForRemote()).accessToken, '/api/thread-dispositions');
}
export async function webThreadsRequest(params?: { id?: string; kind?: 'run' | 'chat'; repository_id?: string; projects?: string }, body?: unknown) {
  const query = params ? `?${new URLSearchParams(Object.entries(params).filter((entry): entry is [string, string] => entry[1] !== undefined))}` : '';
  return request(body, (await credentialsForRemote()).accessToken, `/api/cli/threads${query}`, body ? 120000 : 15000);
}
export async function remoteCommand(args: string[]) {
  const token = (await credentialsForRemote()).accessToken;
  if (args.length === 1 && args[0] === 'machines') {
    const data = await request(undefined, token);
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
    const data = await request(undefined, token);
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
  await request({ action: 'command', id, command }, token);
  process.stdout.write('Command queued. Use remote machines to inspect progress.\n');
}

export async function startRemote(snapshot: () => unknown, handle: (command: RemoteCommand, commandId: string) => void | Promise<void>, onError: (message: string) => void, onMachines: (machines: RemoteMachine[]) => void = () => {}, onParents: (parents: RemoteParent[]) => void = () => {}) {
  const token = (await credentialsForRemote()).accessToken;
  const registration = await request({ action: 'register', name: hostname(), deviceId: await machineId() }, token);
  const id = String(registration.id), secret = String(registration.secret);
  let closed = false, failed = false, ack: string | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  const poll = async () => {
    if (closed) return;
    try {
      const data = await request({ action: 'poll', id, secret, snapshot: snapshot(), ack });
      if (closed) return;
      failed = false;
      onMachines(Array.isArray(data.machines) ? data.machines as RemoteMachine[] : []);
      onParents(Array.isArray(data.parents) ? data.parents as RemoteParent[] : []);
      for (const item of data.commands as { id: string; payload: RemoteCommand }[]) {
        if (ack && BigInt(item.id) <= BigInt(ack)) continue;
        await handle(item.payload, item.id); ack = item.id;
      }
    } catch (error) { onMachines([]); onParents([]); if (!failed) onError(error instanceof Error ? error.message : 'Remote connection failed.'); failed = true; }
    if (!closed) timer = setTimeout(poll, 2000);
  };
  void poll();
  return { stop: () => { closed = true; onParents([]); if (timer) clearTimeout(timer); return request({ action: 'disconnect', id, secret }).then(() => {}, () => {}); }, send: async (machineId: string, command: RemoteCommand) => { const credential = await credentialsForRemote(); await request({ action: 'command', id: machineId, command }, credential.accessToken); } };
}
