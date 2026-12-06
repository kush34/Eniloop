import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChatMessage } from '@superlinked/sie-sdk';
import { AgentHandoff, runAgent, type ChatReply, type ChatRequest } from './agent.ts';
import { checkout, WORKSPACE } from './checkout.ts';
import type { CommandSandbox, FileSandbox } from './shared.ts';
import type { StepOutput } from './workflows.ts';
process.env.SIE_CODE_MODEL = 'test/code-model';

const idle: CommandSandbox & FileSandbox = {
  commands: { run: async () => { throw new Error('No commands expected.'); } },
  files: { write: async () => { throw new Error('No files expected.'); }, read: async () => { throw new Error('No files expected.'); } }
};
const stop = (content: string): ChatReply => ({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }] });
const shell = (args: string, finishReason: 'tool_calls' | 'length' = 'tool_calls'): ChatReply => ({ choices: [{ finish_reason: finishReason, message: { role: 'assistant', content: null, tool_calls: [{ id: '1', type: 'function', function: { name: 'shell', arguments: args } }] } }] });
const text = (message: ChatMessage | undefined): string => typeof message?.content === 'string' ? message.content : '';

test('checkout rejects invalid repository and commit before executing Git', async () => {
  await assert.rejects(checkout(idle, '../bad', 'a'.repeat(40), 'token'), /Invalid repository/);
  await assert.rejects(checkout(idle, 'owner/repo', 'bad', 'token'), /Invalid repository/);
});

test('checkout reports when the worker cannot find Git', async t => {
  const path = process.env.PATH;
  const emptyPath = await mkdtemp(join(tmpdir(), 'eniloo-test-path-'));
  t.after(async () => {
    if (path === undefined) delete process.env.PATH;
    else process.env.PATH = path;
    await rm(emptyPath, { recursive: true, force: true });
  });
  process.env.PATH = emptyPath;
  await assert.rejects(checkout(idle, 'owner/repo', 'a'.repeat(40), 'token'), /Git is missing from the worker PATH/);
});

test('agent executes sandbox commands and returns the model result', async () => {
  let calls = 0;
  const client = { chatCompletions: async ({ messages, model }: ChatRequest) => {
    assert.equal(model, 'test/code-model');
    if (calls++ === 0) return shell('{"command":"npm test","description":"Run unit tests"}');
    assert.match(text(messages.at(-1)), /passed/);
    return stop('Fixed; tests passed.');
  } };
  const sandbox: CommandSandbox = { commands: { run: async (cmd, opts) => { assert.equal(cmd, 'npm test'); assert.equal(opts?.cwd, WORKSPACE); assert.equal(opts?.timeoutMs, 120000); return { exitCode: 0, stdout: 'passed' }; } } };
  const notices: string[] = [];
  assert.equal(await runAgent(client, sandbox, { title: 'Fix' }, message => notices.push(message)), 'Fixed; tests passed.');
  assert.deepEqual(notices, ['Waiting for SIE · turn 1', 'Sandbox · Run unit tests', 'Sandbox command exited with code 0.', 'Waiting for SIE · turn 2']);
});

test('agent accepts a task without an issue', async () => {
  const client = { chatCompletions: async ({ messages }: ChatRequest) => {
    assert.match(text(messages[0]), /carry out the requested task/);
    assert.match(text(messages[1]), /Add five backend tests/);
    return stop('Done');
  } };
  assert.equal(await runAgent(client, idle, { title: 'Add tests', body: 'Add five backend tests' }), 'Done');
});

test('agent receives the actual dependency setup result and bounded network guidance', async () => {
  const client = { chatCompletions: async ({ messages }: ChatRequest) => {
    assert.match(text(messages[0]), /at most one bounded retry/);
    assert.doesNotMatch(text(messages[0]), /already installed with npm ci/);
    assert.equal(JSON.parse(text(messages[1])).sandbox_setup, 'Dependencies could not be installed: npm error code ENOTFOUND');
    return stop('Done');
  } };
  await runAgent(client, idle, { title: 'Fix' }, undefined, undefined, undefined, [], '', undefined,
    'Dependencies could not be installed: npm error code ENOTFOUND');
});

test('agent rejects malformed tool calls before execution', async () => {
  const client = { chatCompletions: async () => shell('{"command":42}') };
  await assert.rejects(runAgent(client, idle, {}), /invalid shell arguments/);
});

test('failed commands record bounded diagnostics without recording successful commands', async () => {
  let call = 0;
  const client = { chatCompletions: async () => ++call === 1 ? shell('{"command":"npm test","description":"Run tests"}') : stop('Done') };
  const sandbox: CommandSandbox = { commands: { run: async () => ({ exitCode: 1, stdout: 'x'.repeat(4000), stderr: 'npm ENOTFOUND token=secret-value' }) } };
  const diagnostics: string[] = [];
  await runAgent(client, sandbox, {}, undefined, undefined, undefined, [], '', undefined, undefined, message => diagnostics.push(message));
  assert.equal(diagnostics.length, 1);
  assert.match(diagnostics[0], /exit 1 · Run tests/);
  assert.match(diagnostics[0], /npm ENOTFOUND token=\[redacted\]/);
  assert.doesNotMatch(diagnostics[0], /secret-value/);
  assert.ok(diagnostics[0].length < 3200);
});

test('unknown command failures are recorded before a handoff sandbox is discarded', async () => {
  const client = { chatCompletions: async () => shell('{"command":"npm install","description":"Install dependencies"}') };
  const sandbox: CommandSandbox = { commands: { run: async () => { throw Object.assign(new Error('Command timed out'), { stderr: 'registry unavailable' }); } } };
  const diagnostics: string[] = [];
  await assert.rejects(runAgent(client, sandbox, {}, undefined, undefined, undefined, [], '', { deadline: Date.now() + 240000 }, undefined, message => diagnostics.push(message)), /Lost confirmation/);
  assert.match(diagnostics[0], /did not finish.*Install dependencies.*120s/);
  assert.match(diagnostics[0], /registry unavailable/);
});

test('a worker handoff keeps the transcript and a pending command without repeating completed commands', async t => {
  let now = 1000000;
  t.mock.method(Date, 'now', () => now);
  const deadline = now + 240000;
  const executed: string[] = [];
  const sandbox: CommandSandbox = { commands: { run: async command => {
    executed.push(command);
    return { exitCode: 0, stdout: command };
  } } };
  let checkpoint: AgentHandoff['checkpoint'] | undefined;
  let requests = 0;
  const client = { chatCompletions: async ({ messages }: ChatRequest) => {
    if (++requests === 1) return shell('{"command":"first"}');
    assert.match(text(messages.at(-1)), /first/);
    now = deadline - 30000;
    return shell('{"command":"second"}');
  } };
  await assert.rejects(runAgent(client, sandbox, {}, undefined, undefined, undefined, [], '', { deadline }), error => {
    assert.ok(error instanceof AgentHandoff);
    checkpoint = JSON.parse(JSON.stringify(error.checkpoint));
    return true;
  });
  assert.deepEqual(executed, ['first']);
  assert.equal(checkpoint?.turn, 1);
  const resumed = { chatCompletions: async ({ messages }: ChatRequest) => {
    assert.match(text(messages.at(-1)), /second/);
    return stop('Done');
  } };
  const events: string[] = [];
  assert.equal(await runAgent(resumed, sandbox, {}, message => events.push(message), undefined, undefined, [], '', {
    deadline: now + 240000, checkpoint
  }), 'Done');
  assert.deepEqual(executed, ['first', 'second']);
  assert.deepEqual(events, ['Running a sandbox command.', 'Sandbox command exited with code 0.', 'Waiting for SIE · turn 3']);
});

test('a slow model turn is saved before the worker deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let modelStarted!: () => void;
  const started = new Promise<void>(resolve => { modelStarted = resolve; });
  const client = { chatCompletions: async (): Promise<ChatReply> => {
    modelStarted();
    return new Promise(() => {});
  } };
  const result = runAgent(client, idle, {}, undefined, undefined, undefined, [], '', { deadline: Date.now() + 20000 });
  const paused = assert.rejects(result, error => {
    assert.ok(error instanceof AgentHandoff);
    assert.equal(error.checkpoint.turn, 0);
    assert.equal(error.checkpoint.reply, undefined);
    return true;
  });
  await started;
  t.mock.timers.tick(20000);
  await paused;
});

test('an unknown command exit discards the sandbox instead of handing it off', async () => {
  let modelCalls = 0;
  let commandsAllowed = 0;
  const client = { chatCompletions: async () => {
    modelCalls++;
    return shell('{"command":"edit file"}');
  } };
  const sandbox: CommandSandbox = { commands: { run: async () => { throw new Error('Stream closed'); } } };
  await assert.rejects(runAgent(client, sandbox, {}, undefined, undefined, undefined, [], '', {
    deadline: Date.now() + 240000,
    beforeCommand: async () => { commandsAllowed++; }
  }), /Lost confirmation that the sandbox command stopped/);
  assert.equal(modelCalls, 1);
  assert.equal(commandsAllowed, 1);
});

test('agent retries a truncated turn before processing tool calls', async () => {
  const limits: (number | undefined)[] = [];
  const client = { chatCompletions: async (request: ChatRequest): Promise<ChatReply> => {
    limits.push(request.max_completion_tokens);
    if (limits.length === 3) {
      assert.match(text(request.messages.at(-1)), /passed/);
      return stop('Done.');
    }
    assert.equal(request.messages.length, 2);
    return shell('{"command":"npm test"}', limits.length === 1 ? 'length' : 'tool_calls');
  } };
  let commands = 0;
  const sandbox: CommandSandbox = { commands: { run: async () => { commands++; return { exitCode: 0, stdout: 'passed' }; } } };
  assert.equal(await runAgent(client, sandbox, {}), 'Done.');
  assert.deepEqual(limits, [4096, 15000, 4096]);
  assert.equal(commands, 1);
});

test('agent reports the completion limit when the retry is also truncated', async () => {
  const limits: (number | undefined)[] = [];
  const client = { chatCompletions: async (request: ChatRequest): Promise<ChatReply> => {
    limits.push(request.max_completion_tokens);
    return { choices: [{ finish_reason: 'length' }] };
  } };
  await assert.rejects(runAgent(client, idle, {}), /15000-token completion limit/);
  assert.deepEqual(limits, [4096, 15000]);
});

test('agent shortens prior tool output and retries when the model context fills', async () => {
  let calls = 0;
  const client = { chatCompletions: async ({ messages }: ChatRequest) => {
    calls++;
    if (calls === 1) return shell('{"command":"cat file"}');
    if (calls === 2) throw new Error('prompt_tokens (5000) + max_new_tokens (4096) exceeds context_length (8192)');
    assert.match(text(messages.at(-1)), /shortened/);
    assert.equal(messages[1].role, 'user');
    return stop('Done.');
  } };
  const notices: string[] = [];
  const sandbox: CommandSandbox = { commands: { run: async () => ({ exitCode: 0, stdout: 'x'.repeat(4000) }) } };
  assert.equal(await runAgent(client, sandbox, { title: 'Fix' }, message => notices.push(message)), 'Done.');
  assert.ok(notices.some(message => message.includes('Reduced earlier agent context')));
  assert.equal(calls, 3);
});

test('agent uses the model selected for the run', async () => {
  let used = '';
  const client = { chatCompletions: async (request: ChatRequest) => { used = request.model; return stop('Done'); } };
  await runAgent(client, idle, { title: 'Test' }, async () => {}, 'test/selected');
  assert.equal(used, 'test/selected');
});

test('agent receives bounded workflow results as data alongside the issue', async () => {
  const issue = { title: 'Fix broken check' };
  const upstream: StepOutput[] = [{ stepId: 'verify', stepName: 'Verify', type: 'check', exitCode: 1, passed: false, excerpt: 'Example log text' }];
  const client = { chatCompletions: async ({ messages }: ChatRequest) => {
    assert.equal(messages[1].role, 'user');
    assert.deepEqual(JSON.parse(text(messages[1])), { issue, upstream });
    assert.doesNotMatch(text(messages[0]), /Example log text/);
    return stop('Check triaged.');
  } };
  await runAgent(client, idle, issue, async () => {}, 'test/model', { name: 'Triage', config: 'Review verification.' }, upstream);
});

test('agent asks for a regression test and manifest only when the run has feedback', async () => {
  const prompts: string[] = [];
  const client = { chatCompletions: async ({ messages }: ChatRequest) => { prompts.push(text(messages[0])); return stop('Done.'); } };
  await runAgent(client, idle, { title: 'Fix' });
  await runAgent(client, idle, { title: 'Fix', _eniloo_feedback: { run: '1', notes: 'Crashes on empty input', source_url: 'unknown', commit: 'unknown' } });
  assert.doesNotMatch(prompts[0], /regression test/);
  assert.match(prompts[1], /regression test/);
  assert.match(prompts[1], /\/tmp\/eniloo-proposal\.json/);
});

test('requester instructions sent with an issue reach the agent', async () => {
  const sent: ChatRequest['messages'][] = [];
  const client = { chatCompletions: async ({ messages }: ChatRequest) => { sent.push(messages); return stop('Done.'); } };
  await runAgent(client, idle, { title: 'Fix' });
  await runAgent(client, idle, { title: 'Fix', _eniloo_prompt: 'Add unit tests for the parser.' });
  assert.doesNotMatch(text(sent[0][0]), /_eniloo_prompt/);
  assert.match(text(sent[1][0]), /issue\._eniloo_prompt/);
  assert.match(text(sent[1][1]), /Add unit tests for the parser\./);
});
