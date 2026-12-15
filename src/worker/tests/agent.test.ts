import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChatMessage } from '@superlinked/sie-sdk';
import { AgentHandoff, runAgent, type ChatReply, type ChatRequest } from '../agent/agent.ts';
import { checkout, WORKSPACE } from '../sandbox/checkout.ts';
import type { CommandSandbox, FileSandbox } from '../runtime/shared.ts';
import type { StepOutput } from '../workflows/workflows.ts';
process.env.SIE_CODE_MODEL = 'test/code-model';

const idle: CommandSandbox & FileSandbox = {
  commands: { run: async () => { throw new Error('No commands expected.'); } },
  files: { write: async () => { throw new Error('No files expected.'); }, read: async () => { throw new Error('No files expected.'); } }
};
const stop = (content: string): ChatReply => ({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }] });
const shell = (args: string, finishReason: 'tool_calls' | 'length' = 'tool_calls'): ChatReply => ({ choices: [{ finish_reason: finishReason, message: { role: 'assistant', content: null, tool_calls: [{ id: '1', type: 'function', function: { name: 'shell', arguments: args } }] } }] });
const text = (message: ChatMessage | undefined): string => typeof message?.content === 'string' ? message.content : '';

test('web thread wait hands off and resumes with the child result', async () => {
  const threadCall = (name: string, args: object, id: string): ChatReply => ({ choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] });
  let calls = 0;
  const client = { chatCompletions: async ({ messages }: ChatRequest) => {
    if (calls++ === 0) return threadCall('spawn_thread', { task: 'Inspect' }, 'spawn-1');
    if (calls === 2) { assert.match(text(messages.at(-1)), /42/); return threadCall('wait_thread', { thread_id: '42' }, 'wait-1'); }
    assert.match(text(messages.at(-1)), /Child finished/);
    return stop('Combined report');
  } };
  let checkpoint: AgentHandoff['checkpoint'] | undefined;
  const spawnThread = async (callId: string, task: string) => { assert.equal(callId, 'spawn-1'); assert.equal(task, 'Inspect'); return '42'; };
  await assert.rejects(runAgent(client, idle, {}, undefined, undefined, undefined, [], '', { deadline: Infinity, spawnThread, readThread: async () => ({ status: 'inspecting', result: '', diff: '' }) }), error => {
    assert.ok(error instanceof AgentHandoff); assert.equal(error.waitingForChild, true); checkpoint = error.checkpoint; return true;
  });
  assert.equal(await runAgent(client, idle, {}, undefined, undefined, undefined, [], '', { deadline: Infinity, checkpoint, spawnThread, readThread: async () => ({ status: 'completed', result: 'Child finished', diff: 'patch' }) }), 'Combined report');
});

test('web agent waits for uncollected children before its final report', async () => {
  let checkpoint: AgentHandoff['checkpoint'] | undefined;
  const children = async () => [{ id: '42', status: 'inspecting', result: '', diff: '' }];
  const client = { chatCompletions: async () => stop('Initial report') };
  await assert.rejects(runAgent(client, idle, {}, undefined, undefined, undefined, [], '', { deadline: Infinity, finishThreads: children }), error => {
    assert.ok(error instanceof AgentHandoff); assert.equal(error.waitingForChild, true); checkpoint = error.checkpoint; return true;
  });
  const resumed = { chatCompletions: async ({ messages }: ChatRequest) => { assert.match(text(messages.at(-1)), /Child thread results/); return stop('Report including child'); } };
  assert.equal(await runAgent(resumed, idle, {}, undefined, undefined, undefined, [], '', { deadline: Infinity, checkpoint, finishThreads: async () => [{ id: '42', status: 'completed', result: 'Found issue', diff: '' }] }), 'Report including child');
});

test('web agent receives queued thread messages as context and can send a reply', async () => {
  let calls = 0;
  const sent: string[] = [];
  const client = { chatCompletions: async ({ messages }: ChatRequest) => {
    assert.ok(messages.some(message => text(message).includes('Check the tests')));
    if (calls++ === 0) return { choices: [{ finish_reason: 'tool_calls' as const, message: { role: 'assistant' as const, content: null, tool_calls: [{ id: 'send-1', type: 'function' as const, function: { name: 'send_thread', arguments: JSON.stringify({ thread_id: '42', message: 'Will do' }) } }] } }] };
    return stop('Done');
  } };
  let delivered = false;
  const result = await runAgent(client, idle, {}, undefined, undefined, undefined, [], '', { deadline: Infinity,
    receiveMessages: async () => { if (delivered) return []; delivered = true; return [{ id: '3', sender: '42', content: 'Check the tests' }]; },
    sendThread: async (callId, id, message) => { sent.push(`${callId}:${id}:${message}`); },
  });
  assert.equal(result, 'Done');
  assert.deepEqual(sent, ['send-1:42:Will do']);
});

test('web agent can request a supervised child on a selected machine', async () => {
  let calls = 0;
  const client = { chatCompletions: async ({ messages }: ChatRequest) => {
    if (calls++ === 0) return { choices: [{ finish_reason: 'tool_calls' as const, message: { role: 'assistant' as const, content: null, tool_calls: [{ id: 'remote-1', type: 'function' as const, function: { name: 'spawn_cli_thread', arguments: JSON.stringify({ machine_id: 'machine', task: 'Inspect' }) } }] } }] };
    assert.match(text(messages.at(-1)), /cli:machine:abc12345/);
    return stop('Started');
  } };
  const result = await runAgent(client, idle, {}, undefined, undefined, undefined, [], '', { deadline: Infinity, spawnCliThread: async (callId, machine, task) => { assert.deepEqual([callId, machine, task], ['remote-1', 'machine', 'Inspect']); return 'cli:machine:abc12345'; } });
  assert.equal(result, 'Started');
});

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

test('agent asks for a final report without tools once the turn budget is spent', async () => {
  const requests: ChatRequest[] = [];
  const client = { chatCompletions: async (request: ChatRequest) => {
    requests.push(request);
    return request.tools ? shell('{"command":"true","description":"Check"}') : stop('Final report');
  } };
  const sandbox: CommandSandbox = { commands: { run: async () => ({ exitCode: 0, stdout: '' }) } };
  const notices: string[] = [];
  assert.equal(await runAgent(client, sandbox, {}, message => notices.push(message)), 'Final report');
  assert.equal(requests.length, 61);
  assert.ok(requests.slice(0, 60).every(request => request.tools));
  const last = requests[60];
  assert.equal(last.tools, undefined);
  assert.equal(last.parallel_tool_calls, undefined);
  assert.match(text(last.messages.at(-1)), /Turn budget reached/);
  assert.ok(notices.includes('Turn limit reached · asking SIE for a final report (turn 61)'));
});

test('agent tells the model to stop after a passing check and not to hide failures', async () => {
  const client = { chatCompletions: async ({ messages }: ChatRequest) => {
    assert.match(text(messages[0]), /stop and report instead of polishing/);
    assert.match(text(messages[0]), /do not hide failures with "\|\| true"/);
    return stop('Done');
  } };
  await runAgent(client, idle, {});
});

test('agent keeps up to 12000 characters of command output', async () => {
  let calls = 0;
  const client = { chatCompletions: async ({ messages }: ChatRequest) => {
    if (calls++ === 0) return shell('{"command":"cat big","description":"Read"}');
    const output = text(messages.at(-1));
    assert.ok(output.includes('y'.repeat(11000)));
    assert.match(output, /Output truncated/);
    return stop('Done');
  } };
  const sandbox: CommandSandbox = { commands: { run: async () => ({ exitCode: 0, stdout: 'y'.repeat(13000) }) } };
  assert.equal(await runAgent(client, sandbox, {}), 'Done');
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

test('invalid shell arguments record the validation reason without command contents', async () => {
  const diagnostics: string[] = [];
  const client = { chatCompletions: async () => shell(JSON.stringify({ command: 'x'.repeat(10001), extra: true })) };
  await assert.rejects(runAgent(client, idle, {}, undefined, undefined, undefined, [], '', undefined, undefined, message => diagnostics.push(message)), /invalid shell arguments/);
  assert.match(diagnostics[0], /unexpected keys: extra/);
  assert.doesNotMatch(diagnostics[0], /x{20}/);
});

test('agent passes shell commands longer than 10000 characters to the sandbox', async () => {
  const command = 'x'.repeat(12005);
  let calls = 0;
  const client = { chatCompletions: async () => ++calls === 1 ? shell(JSON.stringify({ command })) : stop('Done') };
  const sandbox: CommandSandbox = { commands: { run: async cmd => { assert.equal(cmd, command); return { exitCode: 0, stdout: '' }; } } };
  assert.equal(await runAgent(client, sandbox, {}), 'Done');
});

test('malformed shell JSON records a diagnostic without its contents', async () => {
  const diagnostics: string[] = [];
  const client = { chatCompletions: async () => shell('{"command":"secret') };
  await assert.rejects(runAgent(client, idle, {}, undefined, undefined, undefined, [], '', undefined, undefined, message => diagnostics.push(message)), /invalid tool arguments/);
  assert.match(diagnostics[0], /malformed JSON/);
  assert.doesNotMatch(diagnostics[0], /secret/);
});

test('agent records commands before execution and complete failure output', async () => {
  const records: Record<string, unknown>[] = [];
  let calls = 0;
  const client = { chatCompletions: async () => ++calls === 1 ? shell('{"command":"npm test","description":"Run tests"}') : stop('Done') };
  const sandbox: CommandSandbox = { commands: { run: async () => {
    assert.equal(records[0].type, 'command_start');
    return { exitCode: 1, stdout: 'x'.repeat(20000), stderr: 'failed' };
  } } };
  await runAgent(client, sandbox, {}, undefined, undefined, undefined, [], '', undefined, undefined, undefined, message => records.push(JSON.parse(message)));
  assert.equal(records[0].command, 'npm test');
  assert.equal(records[1].type, 'command_result');
  assert.equal(records[1].callId, records[0].callId);
  assert.equal(records[1].exitCode, 1);
  assert.equal(records[1].disposition, 'nonzero_exit');
  assert.equal(records[1].command, 'npm test');
  assert.equal(records[1].timeoutMs, 120000);
  assert.equal(records[1].modelOutputTruncated, true);
  assert.equal(records[1].stdoutLength, 20000);
  assert.equal((records[1].stdout as string).length, 20000);
  assert.equal(records[1].stderr, 'failed');
});

test('agent records rejected model responses with credentials redacted', async () => {
  const records: Record<string, unknown>[] = [];
  const client = { chatCompletions: async () => shell(JSON.stringify({ command: 'echo token=private-value', extra: true })) };
  await assert.rejects(runAgent(client, idle, {}, undefined, undefined, undefined, [], '', undefined, undefined, undefined, message => records.push(JSON.parse(message))), /invalid shell arguments/);
  assert.equal(records[0].type, 'model_error');
  assert.match(JSON.stringify(records[0]), /unexpected keys: extra/);
  assert.doesNotMatch(JSON.stringify(records[0]), /private-value/);
});

test('agent redacts database URLs, credential variables and private keys in command output', async () => {
  const records: string[] = [];
  let calls = 0;
  const client = { chatCompletions: async () => ++calls === 1 ? shell('{"command":"cat config"}') : stop('Done') };
  const sandbox: CommandSandbox = { commands: { run: async () => ({ exitCode: 0, stdout: 'DATABASE_URL=postgresql://user:dbpass@host/db\nAWS_ACCESS_KEY_ID=AKIAEXAMPLE\nhttps://user:webpass@host\n-----BEGIN PRIVATE KEY-----\nprivate-material\n-----END PRIVATE KEY-----' }) } };
  await runAgent(client, sandbox, {}, undefined, undefined, undefined, [], '', undefined, undefined, undefined, message => records.push(message));
  for (const secret of ['dbpass', 'AKIAEXAMPLE', 'webpass', 'private-material']) assert.doesNotMatch(records.join('\n'), new RegExp(secret));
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
  const sandbox: CommandSandbox = { commands: { run: async () => { throw Object.assign(new Error('Command timed out'), { code: 'ETIMEDOUT', signal: 'SIGTERM', stdout: 'partial output', stderr: 'registry unavailable', cause: new Error('connection dropped') }); } } };
  const diagnostics: string[] = [];
  const records: Record<string, unknown>[] = [];
  await assert.rejects(runAgent(client, sandbox, {}, undefined, undefined, undefined, [], '', { deadline: Date.now() + 240000 }, undefined, message => diagnostics.push(message), message => records.push(JSON.parse(message))), /Lost confirmation/);
  assert.match(diagnostics[0], /did not finish.*Install dependencies.*120s/);
  assert.match(diagnostics[0], /registry unavailable/);
  assert.equal(records[1].disposition, 'sandbox_discarded_unknown_exit');
  assert.equal(records[1].timeoutReported, true);
  assert.equal(records[1].exitCode, null);
  assert.equal(records[1].stdout, 'partial output');
  assert.equal(records[1].stderr, 'registry unavailable');
  assert.equal((records[1].errorDetails as Record<string, unknown>).code, 'ETIMEDOUT');
  assert.equal((records[1].errorDetails as Record<string, unknown>).signal, 'SIGTERM');
  assert.equal((records[1].errorDetails as Record<string, unknown>).cause, 'connection dropped');
  assert.match(String((records[1].errorDetails as Record<string, unknown>).stack), /Command timed out/);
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
  assert.deepEqual(limits, [32000, 250000, 32000]);
  assert.equal(commands, 1);
});

test('agent reports the completion limit when the retry is also truncated', async () => {
  const limits: (number | undefined)[] = [];
  const client = { chatCompletions: async (request: ChatRequest): Promise<ChatReply> => {
    limits.push(request.max_completion_tokens);
    return { choices: [{ finish_reason: 'length' }] };
  } };
  await assert.rejects(runAgent(client, idle, {}), /250000-token completion limit/);
  assert.deepEqual(limits, [32000, 250000]);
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

test('agent lowers completion limits for smaller models and retains the working ceiling', async () => {
  const limits: (number | undefined)[] = [];
  const client = { chatCompletions: async (request: ChatRequest) => {
    limits.push(request.max_completion_tokens);
    if ((request.max_completion_tokens ?? 0) > 8000) throw new Error('max_completion_tokens exceeds maximum output tokens');
    return limits.length === 3 ? shell('{"command":"true"}') : stop('Done');
  } };
  const sandbox: CommandSandbox = { commands: { run: async () => ({ exitCode: 0, stdout: '' }) } };
  assert.equal(await runAgent(client, sandbox, {}), 'Done');
  assert.deepEqual(limits, [32000, 16000, 8000, 8000]);
});

test('agent lowers completion limit when a small context cannot fit the initial request', async () => {
  const limits: (number | undefined)[] = [];
  const client = { chatCompletions: async (request: ChatRequest) => {
    limits.push(request.max_completion_tokens);
    if ((request.max_completion_tokens ?? 0) > 8000) throw new Error('request exceeds context length');
    return stop('Done');
  } };
  assert.equal(await runAgent(client, idle, {}), 'Done');
  assert.deepEqual(limits, [32000, 16000, 8000]);
});

test('agent does not repeatedly retry a completion limit the model rejected', async () => {
  const limits: (number | undefined)[] = [];
  const client = { chatCompletions: async (request: ChatRequest): Promise<ChatReply> => {
    limits.push(request.max_completion_tokens);
    if (request.max_completion_tokens === 250000) throw new Error('max_completion_tokens exceeds maximum output tokens');
    return { choices: [{ finish_reason: 'length' }] };
  } };
  await assert.rejects(runAgent(client, idle, {}), /125000-token completion limit/);
  assert.deepEqual(limits, [32000, 250000, 125000]);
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

test('an old-format checkpoint resumes with the identical transcript and still shortens long tool output', async () => {
  const call = (id: string, command: string) => ({ id, type: 'function' as const, function: { name: 'shell', arguments: JSON.stringify({ command, description: 'Inspect' }) } });
  const messages: ChatMessage[] = [
    { role: 'system', content: 'Saved instructions' },
    { role: 'user', content: '{"issue":{}}' },
    { role: 'assistant', content: 'Looking around first.', tool_calls: [call('a', 'ls')] },
    { role: 'tool', tool_call_id: 'a', content: 'x'.repeat(500) },
    { role: 'assistant', content: null, tool_calls: [call('b', 'pwd')] },
    { role: 'tool', tool_call_id: 'b', content: 'Exit code: 0\n/work' }
  ];
  const seen: ChatMessage[][] = [];
  const client = { chatCompletions: async ({ messages: sent }: ChatRequest) => {
    seen.push(JSON.parse(JSON.stringify(sent)));
    if (seen.length === 1) throw new Error('maximum context length exceeded');
    return stop('Done');
  } };
  const checkpoint = { model: 'test/code-model', turn: 2, messages, maxCompletionTokens: 32000 };
  assert.equal(await runAgent(client, idle, {}, undefined, undefined, undefined, [], '', { deadline: Date.now() + 240000, checkpoint }), 'Done');
  assert.deepEqual(seen[0], messages);
  assert.equal(seen[1][3].content, `${'x'.repeat(200)}\n[Earlier output shortened to fit the model context.]`);
  assert.equal(seen[1].length, messages.length);
});

test('a shell call without a description still runs', async () => {
  let calls = 0;
  const client = { chatCompletions: async () => ++calls === 1 ? shell('{"command":"ls"}') : stop('Done') };
  const sandbox: CommandSandbox = { commands: { run: async () => ({ exitCode: 0, stdout: 'ok' }) } };
  const events: string[] = [];
  assert.equal(await runAgent(client, sandbox, {}, message => events.push(message)), 'Done');
  assert.ok(events.includes('Running a sandbox command.'));
});


test('includes repository AGENTS.md in the agent input', async () => {
  const sandbox = { ...idle, files: { ...idle.files, read: async (path: string) => { assert.equal(path, `${WORKSPACE}/AGENTS.md`); return 'Repository guidance'; } } };
  const client = { chatCompletions: async ({ messages }: ChatRequest) => {
    assert.match(text(messages[1]), /Repository guidance/);
    return stop('Done');
  } };
  assert.equal(await runAgent(client, sandbox, {}), 'Done');
});

test('plan mode requests an answer without sandbox tools', async () => {
  const client = { chatCompletions: async (request: ChatRequest) => {
    assert.equal(request.tools, undefined);
    assert.match(text(request.messages.at(-1)), /Plan mode is active/);
    return stop('Plan: inspect and test.');
  } };
  assert.equal(await runAgent(client, idle, {}, undefined, undefined, undefined, [], '', { deadline: Infinity, getMode: async () => 'plan' }), 'Plan: inspect and test.');
});

test('a supervised command is checkpointed before execution and resumes only after approval', async () => {
  const executed: string[] = [];
  const sandbox: CommandSandbox = { commands: { run: async command => { executed.push(command); return { exitCode: 0, stdout: 'done' }; } } };
  let checkpoint: AgentHandoff['checkpoint'] | undefined;
  const client = { chatCompletions: async () => shell('{"command":"npm test","description":"Run tests"}') };
  await assert.rejects(runAgent(client, sandbox, {}, undefined, undefined, undefined, [], '', { deadline: Infinity, authorizeCommand: async () => 'pause' }), error => {
    assert.ok(error instanceof AgentHandoff);
    checkpoint = error.checkpoint;
    return true;
  });
  assert.deepEqual(executed, []);
  const resumed = { chatCompletions: async () => stop('Finished') };
  assert.equal(await runAgent(resumed, sandbox, {}, undefined, undefined, undefined, [], '', { deadline: Infinity, checkpoint, authorizeCommand: async () => 'run' }), 'Finished');
  assert.deepEqual(executed, ['npm test']);
});
