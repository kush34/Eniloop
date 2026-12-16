import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentCancelledError, runLocalAgent } from './agent.ts';
import type { ChatCompletionRequest, ChatMessage } from '@superlinked/sie-sdk';

const call = (name: string, args: Record<string, string>, id = 'call-1') => ({ id, type: 'function' as const, function: { name, arguments: JSON.stringify(args) } });
function client(replies: ChatMessage[], requests: ChatCompletionRequest[]) {
  return { chatCompletions: async (request: ChatCompletionRequest) => { requests.push(structuredClone(request)); return { choices: [{ message: replies.shift() }] }; } };
}
const final: ChatMessage = { role: 'assistant', content: 'Finished.' };

test('auto executes local commands and sends their results to the model', async () => {
  const requests: ChatCompletionRequest[] = [], commands: string[][] = [];
  const result = await runLocalAgent({ client: client([{ role: 'assistant', content: null, tool_calls: [call('shell', { command: 'pwd' })] }, final], requests), model: 'model', prompt: 'Where am I?', mode: 'auto', cwd: '/tmp', execute: async (command, cwd) => { commands.push([command, cwd]); return { exitCode: 0, stdout: '/tmp', stderr: '' }; } });
  assert.equal(result, 'Finished.');
  assert.deepEqual(commands, [['pwd', '/tmp']]);
  assert.match(String(requests[1].messages.at(-1)?.content), /\/tmp/);
});

test('supervised mode rejects a denied command and can ask for clarification', async () => {
  const requests: ChatCompletionRequest[] = [], questions: string[] = [], kinds: (string | undefined)[] = [];
  const replies: ChatMessage[] = [{ role: 'assistant', content: null, tool_calls: [call('ask_user', { question: 'Which project?' })] }, { role: 'assistant', content: null, tool_calls: [call('shell', { command: 'touch example' }, 'call-2')] }, final];
  await runLocalAgent({ client: client(replies, requests), model: 'model', prompt: 'Change it', promptUser: async (question, kind) => { questions.push(question); kinds.push(kind); return questions.length === 1 ? 'project A' : 'no'; }, execute: async () => assert.fail('Denied command ran') });
  assert.equal(requests[1].messages.at(-1)?.content, 'project A');
  assert.equal(requests[2].messages.at(-1)?.content, 'Command denied by user.');
  assert.deepEqual(kinds, ['text', 'confirm']);
});

test('recognizes explicitly marked yes/no clarification questions', async () => {
  const kinds: (string | undefined)[] = [];
  await runLocalAgent({ client: client([{ role: 'assistant', content: null, tool_calls: [call('ask_user', { question: 'Proceed?', answer_type: 'confirm' })] }, final], []), model: 'model', prompt: 'Ask', promptUser: async (_question, kind) => { kinds.push(kind); return 'yes'; } });
  assert.deepEqual(kinds, ['confirm']);
});

test('plan mode offers no tools and refuses unsolicited tool calls', async () => {
  const requests: ChatCompletionRequest[] = [];
  assert.equal(await runLocalAgent({ client: client([final], requests), model: 'model', prompt: 'Plan a change', mode: 'plan' }), 'Finished.');
  assert.equal(requests[0].tools, undefined);
  await assert.rejects(runLocalAgent({ client: client([{ role: 'assistant', content: null, tool_calls: [call('shell', { command: 'touch example' })] }], []), model: 'model', prompt: 'Plan', mode: 'plan' }), /tool in plan mode/);
});

test('switching to plan blocks a tool requested by an in-flight model response', async () => {
  let mode = 'auto', respond!: (value: { choices: { message: ChatMessage }[] }) => void, calls = 0;
  let started!: () => void;
  const waiting = new Promise<void>(resolve => { started = resolve; });
  const requests: ChatCompletionRequest[] = [];
  const backend = { chatCompletions: (request: ChatCompletionRequest) => {
    requests.push(structuredClone(request)); calls++;
    if (calls === 1) { started(); return new Promise<{ choices: { message: ChatMessage }[] }>(resolve => { respond = resolve; }); }
    return Promise.resolve({ choices: [{ message: final }] });
  } };
  const run = runLocalAgent({ client: backend, model: 'model', prompt: 'Work', getMode: () => mode, execute: async () => assert.fail('Command ran') });
  await waiting; mode = 'plan';
  respond({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [call('shell', { command: 'touch example' })] } }] });
  await run;
  assert.match(String(requests[1].messages.at(-1)?.content), /switched to plan/);
  assert.equal(requests[1].tools, undefined);
  assert.match(String(requests[1].messages[0].content), /Planning mode/);
});

test('changing to auto does not bypass an outstanding approval', async () => {
  let mode = 'supervised', answer!: (value: string) => void, prompted!: () => void;
  const waiting = new Promise<void>(resolve => { prompted = resolve; });
  const requests: ChatCompletionRequest[] = [];
  const run = runLocalAgent({ client: client([{ role: 'assistant', content: null, tool_calls: [call('shell', { command: 'touch example' })] }, final], requests), model: 'model', prompt: 'Work', getMode: () => mode, promptUser: () => { prompted(); return new Promise<string>(resolve => { answer = resolve; }); }, execute: async () => assert.fail('Denied command ran') });
  await waiting; mode = 'auto'; answer('no'); await run;
  assert.equal(requests[1].messages.at(-1)?.content, 'Command denied by user.');
});

test('changing to supervised applies to subsequent commands', async () => {
  let mode = 'auto', commands = 0, approvals = 0;
  const calls = [{ role: 'assistant' as const, content: null, tool_calls: [call('shell', { command: 'first' })] }, { role: 'assistant' as const, content: null, tool_calls: [call('shell', { command: 'second' }, 'call-2')] }, final];
  await runLocalAgent({ client: client(calls, []), model: 'model', prompt: 'Work', getMode: () => mode, execute: async () => { commands++; mode = 'supervised'; return { exitCode: 0, stdout: '', stderr: '' }; }, promptUser: async () => { approvals++; return 'yes'; } });
  assert.equal(commands, 2);
  assert.equal(approvals, 1);
});

test('supervised mode does not execute without interactive approval', async () => {
  await assert.rejects(runLocalAgent({ client: client([{ role: 'assistant', content: null, tool_calls: [call('shell', { command: 'pwd' })] }], []), model: 'model', prompt: 'Inspect', execute: async () => assert.fail('Command ran') }), /approval is unavailable/);
});

test('conversation history carries successful turns into the next request', async () => {
  const history: ChatMessage[] = [], requests: ChatCompletionRequest[] = [];
  const backend = client([final, final], requests);
  await runLocalAgent({ client: backend, model: 'model', prompt: 'First', mode: 'plan', history });
  await runLocalAgent({ client: backend, model: 'model', prompt: 'Follow up', mode: 'plan', history });
  assert.deepEqual(requests[1].messages.slice(-3).map(message => message.content), ['First', 'Finished.', 'Follow up']);
});

test('reports thinking, approval, command execution, and completion states', async () => {
  const states: string[] = [];
  await runLocalAgent({
    client: client([{ role: 'assistant', content: null, tool_calls: [call('shell', { command: 'pwd' })] }, final], []),
    model: 'model', prompt: 'Inspect', onState: state => states.push(state),
    promptUser: async () => 'yes', execute: async () => ({ exitCode: 0, stdout: '', stderr: '' })
  });
  assert.deepEqual(states, ['thinking', 'waiting', 'running', 'thinking', 'done']);
});

test('reports command exit status to the user', async () => {
  const results: number[] = [];
  await runLocalAgent({ client: client([{ role: 'assistant', content: null, tool_calls: [call('shell', { command: 'false' })] }, final], []), model: 'model', prompt: 'Inspect', mode: 'auto', execute: async () => ({ exitCode: 1, stdout: '', stderr: 'failed' }), onCommandResult: result => results.push(result.exitCode) });
  assert.deepEqual(results, [1]);
});

test('cancellation interrupts a pending model response without executing tools', async () => {
  const controller = new AbortController();
  const run = runLocalAgent({ client: { chatCompletions: () => new Promise(() => {}) }, model: 'model', prompt: 'Inspect', signal: controller.signal });
  controller.abort();
  await assert.rejects(run, AgentCancelledError);
});

test('cancellation interrupts approval without running the command', async () => {
  const controller = new AbortController();
  let approvalStarted!: () => void;
  const waiting = new Promise<void>(resolve => { approvalStarted = resolve; });
  const run = runLocalAgent({ client: client([{ role: 'assistant', content: null, tool_calls: [call('shell', { command: 'pwd' })] }], []), model: 'model', prompt: 'Inspect', signal: controller.signal, promptUser: () => { approvalStarted(); return new Promise(() => {}); }, execute: async () => assert.fail('Command ran') });
  await waiting; controller.abort();
  await assert.rejects(run, AgentCancelledError);
});

test('cancellation stops a running local command', async () => {
  const controller = new AbortController();
  let started!: () => void;
  const running = new Promise<void>(resolve => { started = resolve; });
  const run = runLocalAgent({ client: client([{ role: 'assistant', content: null, tool_calls: [call('shell', { command: 'sleep 30' })] }], []), model: 'model', prompt: 'Inspect', mode: 'auto', signal: controller.signal, onState: state => { if (state === 'running') started(); } });
  await running; controller.abort();
  await assert.rejects(run, AgentCancelledError);
});


test('loads repository and directory instructions before the user task', async () => {
  const root = await mkdtemp(join(tmpdir(), 'eniloop-instructions-'));
  try {
    await mkdir(join(root, '.git'));
    await mkdir(join(root, 'nested'));
    await writeFile(join(root, 'AGENTS.md'), 'Root guidance');
    await writeFile(join(root, 'nested', 'AGENTS.md'), 'Nested guidance');
    const requests: ChatCompletionRequest[] = [];
    await runLocalAgent({ client: client([final], requests), model: 'model', prompt: 'Do work', cwd: join(root, 'nested') });
    assert.match(String(requests[0].messages[1].content), /Root guidance[\s\S]*Nested guidance/);
  } finally { await rm(root, { recursive: true, force: true }); }
});


test('delegation is offered only when available and returns the child identifier', async () => {
  const requests: ChatCompletionRequest[] = [];
  const tasks: string[] = [];
  await runLocalAgent({ client: client([{ role: 'assistant', content: null, tool_calls: [call('spawn_thread', { task: 'Inspect' })] }, final], requests), model: 'model', prompt: 'Work', mode: 'auto', spawnThread: async task => { tasks.push(task); return 'Started thread abc.'; } });
  assert.deepEqual(tasks, ['Inspect']);
  assert.match(String(requests[1].messages.at(-1)?.content), /thread abc/);
  const childRequests: ChatCompletionRequest[] = [];
  await runLocalAgent({ client: client([final], childRequests), model: 'model', prompt: 'Child', mode: 'auto' });
  assert.ok(!childRequests[0].tools?.some(tool => tool.function.name === 'spawn_thread'));
});

test('wait_thread returns a child result to the model and is omitted when unavailable', async () => {
  const requests: ChatCompletionRequest[] = [];
  await runLocalAgent({ client: client([{ role: 'assistant', content: null, tool_calls: [call('wait_thread', { session_id: 'child' })] }, final], requests), model: 'model', prompt: 'Work', mode: 'auto', waitThread: async id => `Result from ${id}` });
  assert.equal(requests[1].messages.at(-1)?.content, 'Result from child');
  const withoutWait: ChatCompletionRequest[] = [];
  await runLocalAgent({ client: client([final], withoutWait), model: 'model', prompt: 'Work', mode: 'auto' });
  assert.ok(!withoutWait[0].tools?.some(tool => tool.function.name === 'wait_thread'));
});

test('cancellation interrupts waiting for a child result', async () => {
  const controller = new AbortController();
  let started!: () => void;
  const waiting = new Promise<void>(resolve => { started = resolve; });
  const run = runLocalAgent({ client: client([{ role: 'assistant', content: null, tool_calls: [call('wait_thread', { session_id: 'child' })] }], []), model: 'model', prompt: 'Work', mode: 'auto', signal: controller.signal, waitThread: () => { started(); return new Promise(() => {}); } });
  await waiting; controller.abort();
  await assert.rejects(run, AgentCancelledError);
});

test('unreported child results are supplied before the parent completes', async () => {
  const requests: ChatCompletionRequest[] = [];
  let finishCalls = 0;
  const result = await runLocalAgent({ client: client([final, { role: 'assistant', content: 'Combined result.' }], requests), model: 'model', prompt: 'Work', mode: 'auto', finishThreads: async () => ++finishCalls === 1 ? 'Thread child: Found it.' : undefined });
  assert.equal(result, 'Combined result.');
  assert.match(String(requests[1].messages.at(-1)?.content), /Thread child: Found it/);
});


test('includes the local machine context in the agent instructions', async () => {
  const requests: ChatCompletionRequest[] = [];
  await runLocalAgent({ client: client([final], requests), model: 'model', prompt: 'Inspect', mode: 'plan' });
  assert.match(String(requests[0].messages[0].content), /local coding agent on machine .+\(.+, .+\)/);
});

test('child instructions include thread identity for messaging', async () => {
  const requests: ChatCompletionRequest[] = [];
  await runLocalAgent({ client: client([final], requests), model: 'model', prompt: 'Inspect', mode: 'auto', threadContext: { id: 'child', parentId: 'parent' } });
  assert.match(String(requests[0].messages[0].content), /thread ID is child.*parent thread ID is parent/);
});


test('hands an active task and tool results to the newly selected model', async () => {
  const requests: ChatCompletionRequest[] = [];
  let selected = 'first';
  const backend = client([{ role: 'assistant', content: null, tool_calls: [call('shell', { command: 'pwd' })] }, final], requests);
  const modelRequests: string[] = [];
  const result = await runLocalAgent({ client: backend, model: selected, getModel: () => selected, onModelRequest: model => modelRequests.push(model), prompt: 'Inspect', mode: 'auto', execute: async () => { selected = 'second'; return { exitCode: 0, stdout: '/tmp', stderr: '' }; } });
  assert.equal(result, 'Finished.');
  assert.deepEqual(requests.map(request => request.model), ['first', 'second']);
  assert.deepEqual(modelRequests, ['first', 'second']);
  assert.ok(requests[1].messages.some(message => message.role === 'tool' && String(message.content).includes('/tmp')));
});

test('hands off a final response when the model changes during a request', async () => {
  const requests: ChatCompletionRequest[] = [];
  let selected = 'first';
  const backend = { chatCompletions: async (request: ChatCompletionRequest) => { requests.push(structuredClone(request)); if (requests.length === 1) { selected = 'second'; return { choices: [{ message: { role: 'assistant' as const, content: 'First answer' } }] }; } return { choices: [{ message: final }] }; } };
  await runLocalAgent({ client: backend, model: selected, getModel: () => selected, prompt: 'Work' });
  assert.deepEqual(requests.map(request => request.model), ['first', 'second']);
  assert.ok(requests[1].messages.some(message => message.content === 'First answer'));
});
