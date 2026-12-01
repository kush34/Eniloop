import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { runAgent } from './agent.mjs';
import { checkout, WORKSPACE } from './checkout.mjs';
process.env.SIE_CODE_MODEL = 'test/code-model';

test('checkout rejects invalid repository and commit before executing Git', async () => {
  await assert.rejects(checkout({}, '../bad', 'a'.repeat(40), 'token'), /Invalid repository/);
  await assert.rejects(checkout({}, 'owner/repo', 'bad', 'token'), /Invalid repository/);
});

test('agent executes sandbox commands and returns the model result', async () => {
  let calls = 0;
  const client = { chatCompletions: async ({ messages, model }) => {
    assert.equal(model, 'test/code-model');
    if (calls++ === 0) return { choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [{ id: '1', type: 'function', function: { name: 'shell', arguments: '{"command":"npm test"}' } }] } }] };
    assert.match(messages.at(-1).content, /passed/);
    return { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Fixed; tests passed.' } }] };
  } };
  const sandbox = { commands: { run: async (cmd, opts) => { assert.equal(cmd, 'npm test'); assert.equal(opts.cwd, WORKSPACE); return { exitCode: 0, stdout: 'passed' }; } } };
  const notices = [];
  assert.equal(await runAgent(client, sandbox, { title: 'Fix' }, message => notices.push(message)), 'Fixed; tests passed.');
  assert.deepEqual(notices, []);
});

test('agent rejects malformed tool calls before execution', async () => {
  const client = { chatCompletions: async () => ({ choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', tool_calls: [{ id: '1', type: 'function', function: { name: 'shell', arguments: '{"command":42}' } }] } }] }) };
  await assert.rejects(runAgent(client, {}, {}), /invalid shell arguments/);
});

test('agent shortens prior tool output and retries when the model context fills', async () => {
  let calls = 0;
  const client = { chatCompletions: async ({ messages }) => {
    calls++;
    if (calls === 1) return { choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [{ id: '1', type: 'function', function: { name: 'shell', arguments: '{"command":"cat file"}' } }] } }] };
    if (calls === 2) throw new Error('prompt_tokens (6149) + max_new_tokens (2048) exceeds context_length (8192)');
    assert.match(messages.at(-1).content, /shortened/);
    assert.equal(messages[1].role, 'user');
    return { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Done.' } }] };
  } };
  const notices = [];
  const sandbox = { commands: { run: async () => ({ exitCode: 0, stdout: 'x'.repeat(4000) }) } };
  assert.equal(await runAgent(client, sandbox, { title: 'Fix' }, message => notices.push(message)), 'Done.');
  assert.ok(notices.some(message => message.includes('Reduced earlier agent context')));
  assert.equal(calls, 3);
});

test('agent uses the model selected for the run', async () => {
  let used;
  const client = { chatCompletions: async request => { used = request.model; return { choices: [{ finish_reason: 'stop', message: { content: 'Done' } }] }; } };
  await runAgent(client, {}, { title: 'Test' }, async () => {}, 'test/selected');
  assert.equal(used, 'test/selected');
});

test('agent receives bounded workflow results as data alongside the issue', async () => {
  const issue = { title: 'Fix broken check' };
  const upstream = [{ stepId: 'verify', type: 'check', exitCode: 1, passed: false, excerpt: 'Example log text' }];
  const client = { chatCompletions: async ({ messages }) => {
    assert.equal(messages[1].role, 'user');
    assert.deepEqual(JSON.parse(messages[1].content), { issue, upstream });
    assert.doesNotMatch(messages[0].content, /Example log text/);
    return { choices: [{ finish_reason: 'stop', message: { content: 'Check triaged.' } }] };
  } };
  await runAgent(client, {}, issue, async () => {}, 'test/model', { name: 'Triage', config: 'Review verification.' }, upstream);
});
