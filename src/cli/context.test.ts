import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChatCompletionRequest, ChatMessage } from '@superlinked/sie-sdk';
import { runLocalAgent } from './agent.ts';
import type { ContextSummary } from './context.ts';

const final: ChatMessage = { role: 'assistant', content: 'Done' };
const toolCall = (id: string): ChatMessage => ({ role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name: 'shell', arguments: JSON.stringify({ command: 'pwd' }) } }] });
const isSummary = (request: ChatCompletionRequest) => request.messages[0].content?.toString().startsWith('Summarize the conversation');

test('compacts old messages and complete tool groups while preserving full history', async () => {
  const history: ChatMessage[] = [{ role: 'user', content: 'first task' }, toolCall('old'), { role: 'tool', tool_call_id: 'old', content: 'x'.repeat(15500) }, { role: 'assistant', content: 'Earlier answer' }, { role: 'user', content: 'y'.repeat(13000) }, { role: 'assistant', content: 'Recent answer' }];
  const original = structuredClone(history), requests: ChatCompletionRequest[] = [];
  let context: ContextSummary | undefined;
  await runLocalAgent({ model: 'model', prompt: 'Continue', mode: 'plan', cwd: '/tmp', history, onContext: value => { context = value; }, client: { chatCompletions: async request => {
    requests.push(structuredClone(request));
    return { choices: [{ message: isSummary(request) ? { role: 'assistant', content: 'Summary of work and tests' } : final }] };
  } } });
  assert.ok(requests.some(isSummary));
  assert.deepEqual(history.slice(0, original.length), original);
  assert.equal(history.at(-1)?.content, 'Done');
  assert.ok(context && context.through > 0);
  const sent = requests.at(-1)!.messages;
  assert.ok(sent.some(message => typeof message.content === 'string' && message.content.includes('Summary of work and tests')));
  for (const [index, message] of sent.entries()) if (message.role === 'tool') assert.ok(sent[index - 1].tool_calls?.some(call => call.id === message.tool_call_id));
  assert.equal(sent.at(-1)?.content, 'Continue');
});

test('compacts during a running task without losing tool history', async () => {
  const requests: ChatCompletionRequest[] = [], history: ChatMessage[] = [];
  let count = 0;
  await runLocalAgent({ model: 'model', prompt: 'Long task', mode: 'auto', cwd: '/tmp', history, execute: async () => ({ exitCode: 0, stdout: 'a'.repeat(15000), stderr: '' }), client: { chatCompletions: async request => {
    requests.push(structuredClone(request));
    if (isSummary(request)) return { choices: [{ message: { role: 'assistant', content: 'Completed command checks.' } }] };
    return { choices: [{ message: count++ < 3 ? toolCall(`call-${count}`) : final }] };
  } } });
  assert.ok(requests.some(isSummary));
  assert.equal(history.filter(message => message.role === 'tool').length, 3);
  assert.equal(history.at(-1)?.content, 'Done');
});

test('summary failure leaves the original history untouched', async () => {
  const history: ChatMessage[] = [{ role: 'user', content: 'old' }, { role: 'assistant', content: 'x'.repeat(15000) }, { role: 'user', content: 'y'.repeat(12000) }, { role: 'assistant', content: 'answer' }];
  const before = structuredClone(history);
  await assert.rejects(runLocalAgent({ model: 'model', prompt: 'Continue', cwd: '/tmp', history, client: { chatCompletions: async () => { throw new Error('offline'); } } }), /compaction failed.*original conversation was retained/i);
  assert.deepEqual(history, before);
});

test('reuses saved summary on the next turn without changing the transcript', async () => {
  const history: ChatMessage[] = [{ role: 'user', content: 'old task' }, { role: 'assistant', content: 'old answer' }];
  const seen: ChatCompletionRequest[] = [];
  await runLocalAgent({ model: 'model', prompt: 'Next', cwd: '/tmp', history, context: { through: 2, summary: 'Known context' }, client: { chatCompletions: async request => { seen.push(structuredClone(request)); return { choices: [{ message: final }] }; } } });
  assert.equal(seen.length, 1);
  assert.match(String(seen[0].messages[1].content), /Known context/);
  assert.equal(history[0].content, 'old task');
});

test('compaction forwards old image attachments to the summarizer', async () => {
  const image = { type: 'image_url' as const, image_url: { url: 'data:image/png;base64,AQID' } };
  const history: ChatMessage[] = [{ role: 'user', content: [{ type: 'text', text: 'Look' }, image] }, { role: 'assistant', content: 'x'.repeat(16000) }, { role: 'user', content: 'y'.repeat(12000) }, { role: 'assistant', content: 'done' }];
  const seen: ChatCompletionRequest[] = [];
  await runLocalAgent({ model: 'model', prompt: 'Next', cwd: '/tmp', history, client: { chatCompletions: async request => { seen.push(structuredClone(request)); return { choices: [{ message: isSummary(request) ? { role: 'assistant', content: 'Image described' } : final }] }; } } });
  assert.ok(seen.some(request => isSummary(request) && JSON.stringify(request.messages).includes(image.image_url.url)));
});

test('summarizes large older messages in bounded fragments', async () => {
  const history: ChatMessage[] = [{ role: 'user', content: 'α'.repeat(30000) }, { role: 'assistant', content: 'Earlier answer' }];
  const requests: ChatCompletionRequest[] = [];
  await runLocalAgent({ model: 'model', prompt: 'Next', cwd: '/tmp', history, client: { chatCompletions: async request => {
    requests.push(structuredClone(request));
    return { choices: [{ message: isSummary(request) ? { role: 'assistant', content: 'Summary' } : final }] };
  } } });
  assert.ok(requests.filter(isSummary).length > 1);
  assert.ok(requests.every(request => Buffer.byteLength(JSON.stringify(request)) < 850 * 1024));
  assert.equal((history[0].content as string).length, 30000);
});

test('reports context usage and one start and finish event per compaction', async () => {
  const history: ChatMessage[] = [{ role: 'user', content: 'a'.repeat(15000) }, { role: 'assistant', content: 'b'.repeat(15000) }];
  const events: string[] = [], usages: import('./context.ts').ContextUsage[] = [];
  await runLocalAgent({ model: 'model', prompt: 'Continue', cwd: '/tmp', history,
    onContextUsage: usage => { usages.push(usage); }, onCompacted: () => events.push('done'), onState: state => { if (state === 'compacting') events.push('start'); },
    client: { chatCompletions: async request => ({ choices: [{ message: isSummary(request) ? { role: 'assistant', content: 'Summary' } : final }] }) }
  });
  assert.deepEqual(events, ['start', 'done']);
  assert.ok(usages[0].textBytes > usages[0].textLimit);
  assert.ok(usages.at(-1)!.textBytes <= usages.at(-1)!.textLimit);
  assert.equal(usages.at(-1)!.requestLimit, 850 * 1024);
});

test('labels budgets without claiming token usage', async () => {
  const { contextUsageLabel } = await import('./context.ts');
  assert.match(contextUsageLabel(), /waiting/);
  assert.equal(contextUsageLabel({ textBytes: 100, textLimit: 200, requestBytes: 60, requestLimit: 100 }), 'Context budget (est.): text 50% · request 60%');
});

test('displays the reported prompt token count and known model window', async () => {
  const { contextTokenLabel } = await import('./context.ts');
  assert.equal(contextTokenLabel(), 'Context: token usage unavailable');
  assert.equal(contextTokenLabel(12500, 100000), 'Context: 12.5k / 100k tokens (last request)');
  assert.equal(contextTokenLabel(42), 'Context: 42 tokens (last request)');
  const tokens: (number | undefined)[] = [];
  await runLocalAgent({ model: 'model', prompt: 'Hello', cwd: '/tmp', onPromptTokens: value => tokens.push(value), client: { chatCompletions: async () => ({ choices: [{ message: final }], usage: { prompt_tokens: 12500 } }) } });
  assert.deepEqual(tokens, [12500]);
});

test('does not report summary request tokens as the agent context', async () => {
  const history: ChatMessage[] = [{ role: 'user', content: 'a'.repeat(15000) }, { role: 'assistant', content: 'b'.repeat(15000) }];
  const tokens: (number | undefined)[] = [];
  await runLocalAgent({ model: 'model', prompt: 'Continue', cwd: '/tmp', history, onPromptTokens: value => tokens.push(value), client: { chatCompletions: async request => ({ choices: [{ message: isSummary(request) ? { role: 'assistant', content: 'Summary' } : final }], usage: { prompt_tokens: isSummary(request) ? 999 : 123 } }) } });
  assert.deepEqual(tokens, [123]);
});

test('sizes the text budget from the model window', async () => {
  const { textBudgetFor } = await import('./context.ts');
  assert.equal(textBudgetFor(), 24 * 1024);
  assert.equal(textBudgetFor(8192), 24 * 1024);
  assert.equal(textBudgetFor(131072), (131072 - 16000) * 2);
  assert.equal(textBudgetFor(1000000), 400 * 1024);
});

test('a large model window keeps history that a small one compacts', async () => {
  const history = (): ChatMessage[] => Array.from({ length: 10 }, (_, index) => ({ role: index % 2 ? 'assistant' as const : 'user' as const, content: 'x'.repeat(15000) }));
  const summaries = async (window?: number) => {
    let count = 0;
    await runLocalAgent({ model: 'model', prompt: 'Continue', cwd: '/tmp', history: history(), getContextLength: () => window, client: { chatCompletions: async request => { if (isSummary(request)) count++; return { choices: [{ message: isSummary(request) ? { role: 'assistant', content: 'Summary' } : final }] }; } } });
    return count;
  };
  assert.equal(await summaries(1000000), 0);
  assert.ok(await summaries() > 0);
});

test('compaction frees about half the budget in one pass', async () => {
  const history: ChatMessage[] = Array.from({ length: 30 }, (_, index) => ({ role: index % 2 ? 'assistant' : 'user', content: 'x'.repeat(15000) }));
  const usages: import('./context.ts').ContextUsage[] = [], requests: ChatCompletionRequest[] = [];
  await runLocalAgent({ model: 'model', prompt: 'Continue', cwd: '/tmp', history, getContextLength: () => 1000000, onContextUsage: usage => { usages.push(usage); }, client: { chatCompletions: async request => { requests.push(request); return { choices: [{ message: isSummary(request) ? { role: 'assistant', content: 'Summary' } : final }] }; } } });
  assert.ok(requests.filter(isSummary).length <= 3);
  assert.ok(usages.at(-1)!.textBytes < usages.at(-1)!.textLimit * 0.6);
  assert.ok(usages.at(-1)!.textBytes > usages.at(-1)!.textLimit * 0.3);
});
