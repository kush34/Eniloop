import { threadTextLimit } from '../worker/limits.ts';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { dispositionRequest, remoteRequest, webThreadsRequest, type RemoteMachine } from './remote.ts';
import { threadGroup, threadPreferenceKey, type ThreadDisposition, type ThreadSummary } from '../lib/threads.ts';

const tools = [
  { name: 'list_machines', description: 'List connected machines, their online state, projects, and available models.', properties: {} },
  { name: 'list_threads', description: 'List recent CLI threads on connected machines. Optionally filter by machine, title, or pool.', properties: { machine_id: { type: 'string' }, query: { type: 'string' }, pool: { type: 'string', enum: ['working', 'attention', 'settled', 'snoozed'] } } },
  { name: 'read_thread', description: 'Read the recent snapshot and activity of a CLI thread.', properties: { machine_id: { type: 'string' }, session_id: { type: 'string' } }, required: ['machine_id', 'session_id'] },
  { name: 'start_thread', description: 'Start a task on an online machine using its configured default permissions. Project must match the connected CLI project.', properties: { machine_id: { type: 'string' }, task: { type: 'string' }, project: { type: 'string' }, model: { type: 'string' } }, required: ['machine_id', 'task'] },
  { name: 'send_thread', description: 'Queue a task for a CLI thread. This cannot answer questions or approvals.', properties: { machine_id: { type: 'string' }, session_id: { type: 'string' }, message: { type: 'string' } }, required: ['machine_id', 'session_id', 'message'] },
  { name: 'cancel_thread', description: 'Cancel the current task of a thread.', properties: { machine_id: { type: 'string' }, session_id: { type: 'string' } }, required: ['machine_id', 'session_id'] },
  { name: 'organize_thread', description: 'Settle, reopen, snooze, or wake a CLI thread. Snooze requires a future Unix timestamp in milliseconds.', properties: { machine_id: { type: 'string' }, session_id: { type: 'string' }, action: { type: 'string', enum: ['settle', 'reopen', 'snooze', 'wake'] }, until: { type: 'number' } }, required: ['machine_id', 'session_id', 'action'] },
  { name: 'list_web_projects', description: 'List accessible web repositories and available web models.', properties: {} },
  { name: 'list_web_threads', description: 'List web runs and chats, optionally filtered by repository, title, or pool.', properties: { repository_id: { type: 'string' }, query: { type: 'string' }, pool: { type: 'string', enum: ['working', 'attention', 'settled', 'snoozed'] } } },
  { name: 'read_web_thread', description: 'Read an accessible web run or chat; use the ID from list_web_threads.', properties: { repository_id: { type: 'string' }, thread_id: { type: 'string' } }, required: ['thread_id'] },
  { name: 'organize_web_thread', description: 'Settle, reopen, snooze, or wake a web thread. Snooze requires a future Unix timestamp in milliseconds.', properties: { repository_id: { type: 'string' }, thread_id: { type: 'string' }, action: { type: 'string', enum: ['settle', 'reopen', 'snooze', 'wake'] }, until: { type: 'number' } }, required: ['thread_id', 'action'] },
  { name: 'start_web_thread', description: 'Start a web coding agent in an accessible repository. Defaults to supervised mode and does not automatically create a pull request.', properties: { repository_id: { type: 'string' }, task: { type: 'string' }, model: { type: 'string' }, mode: { type: 'string', enum: ['supervised', 'plan', 'auto'] }, request_key: { type: 'string', description: 'Optional 64-character hexadecimal idempotency key for retries.' } }, required: ['task'] },
  { name: 'message_web_thread', description: 'Ask a question about a web run or send a message to a web chat. This does not steer or approve a running agent.', properties: { repository_id: { type: 'string' }, thread_id: { type: 'string' }, message: { type: 'string' } }, required: ['thread_id', 'message'] },
  { name: 'send_web_thread', description: 'Queue a message to a running web agent. It never answers an approval prompt.', properties: { repository_id: { type: 'string' }, thread_id: { type: 'string' }, message: { type: 'string' }, request_key: { type: 'string', description: 'Optional 64-character hexadecimal idempotency key for retries.' } }, required: ['thread_id', 'message'] },
  { name: 'stop_web_thread', description: 'Stop an active web run owned by this account.', properties: { repository_id: { type: 'string' }, thread_id: { type: 'string' } }, required: ['thread_id'] },
].map(({ name, description, properties, required }) => ({ name, description, inputSchema: { type: 'object', properties, required: required ?? [], additionalProperties: false } }));

type Request = (body?: unknown) => Promise<Record<string, unknown>>;
function required(args: Record<string, unknown>, key: string) {
  const value = args[key];
  const maxChars = threadTextLimit();
  if (typeof value !== 'string' || !value.trim() || value.length > maxChars) throw new Error(`${key} is required and must be at most ${maxChars} characters.`);
  return value;
}
function dispositionFor(args: Record<string, unknown>, version?: string): ThreadDisposition {
  const action = required(args, 'action');
  if (action === 'settle') return { settled: true, version };
  if (action === 'reopen') return { settled: false, version };
  if (action === 'wake') return { version };
  if (action === 'snooze' && typeof args.until === 'number' && Number.isSafeInteger(args.until) && args.until > Date.now()) return { until: args.until, version };
  throw new Error('Invalid action or snooze time.');
}
type WebRequest = (params?: { id?: string; kind?: 'run' | 'chat'; repository_id?: string; projects?: string }, body?: unknown) => Promise<Record<string, unknown>>;
export async function callWebThreadTool(name: string, args: Record<string, unknown>, web: WebRequest = webThreadsRequest, preferences: Request = dispositionRequest): Promise<unknown> {
  if (name === 'list_web_projects') return web({ projects: '1' });
  const repository = args.repository_id === undefined ? {} : { repository_id: required(args, 'repository_id') };
  if (name === 'start_web_thread') {
    const task = required(args, 'task');
    const requestKey = args.request_key === undefined ? randomBytes(32).toString('hex') : required(args, 'request_key');
    if (!/^[a-f0-9]{64}$/.test(requestKey)) throw new Error('Invalid request key.');
    const result = await web(undefined, { action: 'start', task, request_key: requestKey, ...repository, ...(args.model !== undefined ? { model: required(args, 'model') } : {}), ...(args.mode !== undefined ? { mode: required(args, 'mode') } : {}) });
    return { ...result, request_key: requestKey };
  }
  if (name === 'message_web_thread') return web(undefined, { action: 'message', ...repository, thread_id: required(args, 'thread_id'), message: required(args, 'message') });
  if (name === 'send_web_thread') {
    const requestKey = args.request_key === undefined ? randomBytes(32).toString('hex') : required(args, 'request_key');
    if (!/^[a-f0-9]{64}$/.test(requestKey)) throw new Error('Invalid request key.');
    const result = await web(undefined, { action: 'send_agent', ...repository, thread_id: required(args, 'thread_id'), message: required(args, 'message'), request_key: requestKey });
    return { ...result, request_key: requestKey };
  }
  if (name === 'stop_web_thread') return web(undefined, { action: 'stop', ...repository, thread_id: required(args, 'thread_id') });
  if (name === 'read_web_thread') {
    const threadId = required(args, 'thread_id');
    const chat = threadId.startsWith('chat-');
    const id = chat ? threadId.slice(5) : threadId;
    if (!/^[1-9]\d{0,17}$/.test(id)) throw new Error('Invalid web thread ID.');
    return web({ id, kind: chat ? 'chat' : 'run', ...repository });
  }
  const data = await web(repository);
  const threads = Array.isArray(data.threads) ? data.threads as ThreadSummary[] : [];
  if (name === 'list_web_threads') {
    if (args.pool !== undefined && !['working', 'attention', 'settled', 'snoozed'].includes(String(args.pool))) throw new Error('Invalid pool.');
    const query = typeof args.query === 'string' ? args.query.toLowerCase() : '';
    const stored = await preferences();
    const dispositions = (stored.dispositions ?? {}) as Record<string, ThreadDisposition>;
    return { repository: data.repository, threads: threads.filter(thread => `${thread.id} ${thread.title} ${thread.parentRunId ?? ''}`.toLowerCase().includes(query)).map(thread => ({ ...thread, group: threadGroup(thread, dispositions[`${thread.scope ?? data.scope}:${thread.id}`] ?? dispositions[`${data.scope}:${thread.id}`], Date.now()) })).filter(thread => !args.pool || thread.group === args.pool) };
  }
  if (name !== 'organize_web_thread') throw new Error('Unknown tool.');
  const thread = threads.find(item => item.id === required(args, 'thread_id'));
  if (!thread || typeof data.scope !== 'string') throw new Error('Web thread not found.');
  const disposition = dispositionFor(args, thread.version);
  await preferences({ key: `${thread.scope ?? data.scope}:${thread.id}`, disposition });
  return { status: 'saved', disposition };
}
export async function callThreadTool(name: string, args: Record<string, unknown>, request: Request = remoteRequest, preferences: Request = dispositionRequest): Promise<unknown> {
  const data = await request();
  const machines = Array.isArray(data.machines) ? data.machines as RemoteMachine[] : [];
  if (name === 'list_machines') return machines.map(({ id, name, online, snapshot }) => ({ id, name, online, project: snapshot.project, models: snapshot.models ?? [] }));
  if (name === 'list_threads') {
    const query = typeof args.query === 'string' ? args.query.toLowerCase() : '';
    if (args.pool !== undefined && !['working', 'attention', 'settled', 'snoozed'].includes(String(args.pool))) throw new Error('Invalid pool.');
    const data = await preferences();
    const dispositions = (data.dispositions ?? {}) as Record<string, ThreadDisposition>;
    return machines.filter(machine => !args.machine_id || machine.id === args.machine_id).flatMap(machine => (machine.snapshot.sessions ?? []).filter(session => `${session.id} ${session.title} ${session.parentId ?? ''}`.toLowerCase().includes(query)).map(session => {
      const version = `${session.updatedAt ?? ''}:${session.busy}:${session.questionId ?? ''}:${session.activity}`;
      const id = `remote:${machine.id}:${session.id}`;
      const pool = threadGroup({ group: session.question ? 'attention' : session.busy ? 'working' : 'attention', version }, dispositions[threadPreferenceKey('', id, machine.device_id)] ?? dispositions[id], Date.now());
      return { machine_id: machine.id, machine_name: machine.name, online: machine.online, id: session.id, parent_id: session.parentId, title: session.title, busy: session.busy, activity: session.activity, mode: session.mode, model: session.modelId, pool };
    })).filter(session => !args.pool || session.pool === args.pool);
  }
  const machineId = required(args, 'machine_id');
  const machine = machines.find(item => item.id === machineId);
  if (!machine) throw new Error('Machine not found.');
  if (name === 'start_thread') {
    if (!machine.online) throw new Error('Machine is offline.');
    const task = required(args, 'task');
    if (task.trim().startsWith('/')) throw new Error('Commands are not accepted as tasks.');
    const project = args.project === undefined ? undefined : required(args, 'project');
    const model = args.model === undefined ? undefined : required(args, 'model');
    if (project && machine.snapshot.project !== project) throw new Error('Project does not match the connected CLI project.');
    if (model && machine.snapshot.models?.length && !machine.snapshot.models.some(choice => choice.id === model)) throw new Error('Model is unavailable on this machine.');
    const session = randomBytes(4).toString('hex');
    await request({ action: 'command', id: machineId, command: { type: 'new', session, text: task, ...(project ? { project } : {}), ...(model ? { model } : {}) } });
    return { session_id: session, status: 'queued' };
  }
  const sessionId = required(args, 'session_id');
  const session = machine.snapshot.sessions?.find(item => item.id === sessionId);
  if (!session) throw new Error('Thread not found in the recent machine snapshot.');
  if (name === 'read_thread') return { machine_id: machineId, online: machine.online, ...session };
  if (name === 'organize_thread') {
    const version = `${session.updatedAt ?? ''}:${session.busy}:${session.questionId ?? ''}:${session.activity}`;
    const disposition = dispositionFor(args, version);
    await preferences({ key: threadPreferenceKey('', `remote:${machineId}:${sessionId}`, machine.device_id), disposition });
    return { status: 'saved', disposition };
  }
  if (!machine.online) throw new Error('Machine is offline.');
  if (name === 'send_thread') {
    const message = required(args, 'message');
    if (message.trim().startsWith('/')) throw new Error('Commands are not accepted as messages.');
    await request({ action: 'command', id: machineId, command: { type: 'message', session: sessionId, text: message } });
  } else if (name === 'cancel_thread') {
    if (!session.runId) throw new Error('Thread has no running task.');
    await request({ action: 'command', id: machineId, command: { type: 'cancel', session: sessionId, expected: session.runId } });
  } else throw new Error('Unknown tool.');
  return { status: 'queued' };
}

export async function handleMcpMessage(message: unknown, request?: Request): Promise<unknown | undefined> {
  if (!message || typeof message !== 'object' || Array.isArray(message)) return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } };
  const input = message as Record<string, unknown>;
  if (input.jsonrpc !== '2.0' || typeof input.method !== 'string') return { jsonrpc: '2.0', id: input.id ?? null, error: { code: -32600, message: 'Invalid request' } };
  if (input.id === undefined) return undefined;
  const respond = (result: unknown) => ({ jsonrpc: '2.0', id: input.id, result });
  const params = input.params && typeof input.params === 'object' && !Array.isArray(input.params) ? input.params as Record<string, unknown> : {};
  if (input.method === 'initialize') return respond({ protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'eniloop-threads', version: '0.1.0' } });
  if (input.method === 'ping') return respond({});
  if (input.method === 'tools/list') return respond({ tools });
  if (input.method === 'tools/call') {
    try {
      if (typeof params.name !== 'string' || !tools.some(tool => tool.name === params.name)) throw new Error('Unknown tool.');
      const args = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments) ? params.arguments as Record<string, unknown> : {};
      const result = params.name.endsWith('_web_thread') || params.name === 'list_web_threads' || params.name === 'list_web_projects' ? await callWebThreadTool(params.name, args) : await callThreadTool(params.name, args, request);
      return respond({ content: [{ type: 'text', text: JSON.stringify(result) }] });
    } catch (error) { return respond({ isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : 'Thread request failed.' }] }); }
  }
  return { jsonrpc: '2.0', id: input.id, error: { code: -32601, message: 'Method not found' } };
}

export function startThreadsMcp() {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  lines.on('line', line => {
    void (async () => {
      let response: unknown;
      try { response = await handleMcpMessage(JSON.parse(line)); }
      catch { response = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }; }
      if (response !== undefined) process.stdout.write(`${JSON.stringify(response)}\n`);
    })();
  });
}
