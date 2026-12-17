import test from 'node:test';
import assert from 'node:assert/strict';
import type { ChatCompletionChunk } from '@superlinked/sie-sdk';
import { streamCompletion } from './stream-completion.ts';

const chunk = (delta: object, finish_reason: string | null = null) => ({ choices: [{ index: 0, delta, finish_reason }] }) as ChatCompletionChunk;
async function* source(chunks: ChatCompletionChunk[]) { yield* chunks; }

test('streams text and assembles fragmented tool calls', async () => {
  const updates: string[] = [];
  const result = await streamCompletion(source([
    chunk({ content: 'Hello ' }), chunk({ content: 'world', tool_calls: [{ index: 0, id: 'call-1', function: { name: 'shell', arguments: '{"com' } }] }),
    chunk({ tool_calls: [{ index: 0, function: { arguments: 'mand":"pwd"}' } }] }, 'tool_calls'),
  ]), text => updates.push(text));
  assert.deepEqual(updates, ['Hello ', 'Hello world']);
  assert.deepEqual(result.choices[0].message.tool_calls, [{ id: 'call-1', type: 'function', function: { name: 'shell', arguments: '{"command":"pwd"}' } }]);
});

test('rejects incomplete or failed streams', async () => {
  await assert.rejects(streamCompletion(source([chunk({ content: 'partial' })]), () => {}), /before completion/);
  await assert.rejects(streamCompletion(source([{ error: { message: 'Failed' }, choices: [] } as unknown as ChatCompletionChunk]), () => {}), /Failed/);
});

test('rejects truncated and filtered output before it can be used as a final answer or tool call', async () => {
  for (const reason of ['length', 'content_filter']) {
    await assert.rejects(streamCompletion(source([chunk({ content: 'partial answer' }, reason)]), () => {}), /stopped before completion/);
    await assert.rejects(streamCompletion(source([chunk({ tool_calls: [{ index: 0, id: 'call', function: { name: 'shell', arguments: '{"command":"pwd"}' } }] }, reason)]), () => {}), /stopped before completion/);
  }
});
