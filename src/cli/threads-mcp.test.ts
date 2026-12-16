import assert from 'node:assert/strict';
import test from 'node:test';
import { callThreadTool, callWebThreadTool, handleMcpMessage } from './threads-mcp.ts';

const snapshot = { machines: [{ id: 'machine', name: 'Laptop', online: true, snapshot: { sessions: [{ id: 'child', parentId: 'parent', title: 'Inspect', mode: 'supervised', activity: 'Done', busy: false, idleId: 'idle', entries: [{ kind: 'message', role: 'assistant', text: 'Result' }] }] } }] };
function relay() {
  const commands: unknown[] = [];
  return { commands, request: async (body?: unknown) => { if (body) commands.push(body); return body ? { id: '1' } : snapshot; } };
}
test('MCP exposes tools and lists and reads recent thread snapshots', async () => {
  const server = await handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) as { result: { tools: { name: string }[] } };
  assert.ok(server.result.tools.some(tool => tool.name === 'read_thread'));
  const { request } = relay();
  const threads = await callThreadTool('list_threads', { query: 'inspect' }, request, async () => ({ dispositions: {} })) as { parent_id: string }[];
  assert.equal(threads[0].parent_id, 'parent');
  const thread = await callThreadTool('read_thread', { machine_id: 'machine', session_id: 'child' }, request) as { entries: { text: string }[] };
  assert.equal(thread.entries[0].text, 'Result');
});
test('thread organization is shared with pool filtering', async () => {
  const { request } = relay();
  const saved: Record<string, unknown> = {};
  const preferences = async (body?: unknown) => {
    if (body) { const { key, disposition } = body as { key: string; disposition: unknown }; saved[key] = disposition; }
    return { dispositions: saved };
  };
  await callThreadTool('organize_thread', { machine_id: 'machine', session_id: 'child', action: 'settle' }, request, preferences);
  assert.equal((await callThreadTool('list_threads', { pool: 'settled' }, request, preferences) as unknown[]).length, 1);
  assert.equal((await callThreadTool('list_threads', { pool: 'attention' }, request, preferences) as unknown[]).length, 0);
  await callThreadTool('organize_thread', { machine_id: 'machine', session_id: 'child', action: 'reopen' }, request, preferences);
  assert.equal((await callThreadTool('list_threads', { pool: 'attention' }, request, preferences) as unknown[]).length, 1);
  await assert.rejects(callThreadTool('organize_thread', { machine_id: 'machine', session_id: 'child', action: 'snooze', until: 1 }, request, preferences), /snooze/);
});
test('CLI preferences survive a relay reconnect on the same device', async () => {
  const data = structuredClone(snapshot) as typeof snapshot & { machines: { device_id: string }[] };
  data.machines[0].device_id = 'device';
  const saved: Record<string, unknown> = {};
  const preferences = async (body?: unknown) => { if (body) { const value = body as { key: string; disposition: unknown }; saved[value.key] = value.disposition; } return { dispositions: saved }; };
  await callThreadTool('organize_thread', { machine_id: 'machine', session_id: 'child', action: 'settle' }, async () => data, preferences);
  data.machines[0].id = 'new-relay';
  assert.equal((await callThreadTool('list_threads', { pool: 'settled' }, async () => data, preferences) as unknown[]).length, 1);
});
test('web thread organization uses the same scoped key as the web app', async () => {
  const saved: Record<string, unknown> = {};
  const preferences = async (body?: unknown) => {
    if (body) { const { key, disposition } = body as { key: string; disposition: unknown }; saved[key] = disposition; }
    return { dispositions: saved };
  };
  const web = async (params?: { id?: string; kind?: 'run' | 'chat' }) => params?.id ? { detail: params } : { scope: '1:42', repository: { id: 42 }, threads: [{ id: 'chat-5', title: 'Example', group: 'attention', version: 'v1' }] };
  await callWebThreadTool('organize_web_thread', { thread_id: 'chat-5', action: 'settle' }, web, preferences);
  assert.deepEqual(saved['1:42:chat-5'], { settled: true, version: 'v1' });
  const listed = await callWebThreadTool('list_web_threads', { pool: 'settled' }, web, preferences) as { threads: unknown[] };
  assert.equal(listed.threads.length, 1);
  assert.deepEqual(await callWebThreadTool('read_web_thread', { thread_id: 'chat-5' }, web, preferences), { detail: { id: '5', kind: 'chat' } });
  await assert.rejects(callWebThreadTool('organize_web_thread', { thread_id: 'not-found', action: 'settle' }, web, preferences), /not found/);
});
test('send queues a distinct message even when a thread is busy', async () => {
  const { request, commands } = relay();
  await callThreadTool('send_thread', { machine_id: 'machine', session_id: 'child', message: 'Continue' }, request);
  assert.deepEqual(commands[0], { action: 'command', id: 'machine', command: { type: 'message', session: 'child', text: 'Continue' } });
  const busy = structuredClone(snapshot); busy.machines[0].snapshot.sessions[0].busy = true;
  const sent: unknown[] = [];
  await callThreadTool('send_thread', { machine_id: 'machine', session_id: 'child', message: 'yes' }, async body => { if (body) sent.push(body); return busy; });
  assert.deepEqual(sent[0], { action: 'command', id: 'machine', command: { type: 'message', session: 'child', text: 'yes' } });
});
test('start returns a session identifier and queues the requested task', async () => {
  const { request, commands } = relay();
  const result = await callThreadTool('start_thread', { machine_id: 'machine', task: 'Inspect files' }, request) as { session_id: string };
  assert.match(result.session_id, /^[a-f0-9]{8}$/);
  assert.deepEqual(commands[0], { action: 'command', id: 'machine', command: { type: 'new', session: result.session_id, text: 'Inspect files' } });
});

test('start can target the advertised project and model', async () => {
  const data = structuredClone(snapshot) as typeof snapshot & { machines: { snapshot: { project?: string; models?: { id: string; name: string }[] } }[] };
  data.machines[0].snapshot.project = '/work/project';
  data.machines[0].snapshot.models = [{ id: 'model-a', name: 'Model A' }];
  const commands: unknown[] = [];
  const request = async (body?: unknown) => { if (body) commands.push(body); return body ? { id: '1' } : data; };
  const started = await callThreadTool('start_thread', { machine_id: 'machine', task: 'Inspect', project: '/work/project', model: 'model-a' }, request) as { session_id: string };
  assert.deepEqual(commands[0], { action: 'command', id: 'machine', command: { type: 'new', session: started.session_id, text: 'Inspect', project: '/work/project', model: 'model-a' } });
  await assert.rejects(callThreadTool('start_thread', { machine_id: 'machine', task: 'Inspect', project: '/elsewhere' }, request), /Project/);
  await assert.rejects(callThreadTool('start_thread', { machine_id: 'machine', task: 'Inspect', model: 'unknown' }, request), /Model/);
});
