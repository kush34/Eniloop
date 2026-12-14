import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runLocalAgent } from './agent.ts';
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
  const requests: ChatCompletionRequest[] = [], questions: string[] = [];
  const replies: ChatMessage[] = [{ role: 'assistant', content: null, tool_calls: [call('ask_user', { question: 'Which project?' })] }, { role: 'assistant', content: null, tool_calls: [call('shell', { command: 'touch example' }, 'call-2')] }, final];
  await runLocalAgent({ client: client(replies, requests), model: 'model', prompt: 'Change it', promptUser: async question => { questions.push(question); return questions.length === 1 ? 'project A' : 'no'; }, execute: async () => assert.fail('Denied command ran') });
  assert.equal(requests[1].messages.at(-1)?.content, 'project A');
  assert.equal(requests[2].messages.at(-1)?.content, 'Command denied by user.');
});

test('plan mode offers no tools and refuses unsolicited tool calls', async () => {
  const requests: ChatCompletionRequest[] = [];
  assert.equal(await runLocalAgent({ client: client([final], requests), model: 'model', prompt: 'Plan a change', mode: 'plan' }), 'Finished.');
  assert.equal(requests[0].tools, undefined);
  await assert.rejects(runLocalAgent({ client: client([{ role: 'assistant', content: null, tool_calls: [call('shell', { command: 'touch example' })] }], []), model: 'model', prompt: 'Plan', mode: 'plan' }), /tool in plan mode/);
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
