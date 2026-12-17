import type { ChatCompletionChunk, ChatMessage, ToolCall } from '@superlinked/sie-sdk';

/** Assemble streamed tool calls while forwarding the current text to the session. */
export async function streamCompletion(chunks: AsyncIterable<ChatCompletionChunk>, onText: (text: string) => void) {
  let text = '', finished = false, promptTokens: number | undefined;
  const calls = new Map<number, ToolCall>();
  for await (const chunk of chunks) {
    if (chunk.error) throw new Error(chunk.error.message || 'The model stream failed.');
    if (typeof chunk.usage?.prompt_tokens === 'number') promptTokens = chunk.usage.prompt_tokens;
    for (const choice of chunk.choices ?? []) {
      if (choice.index !== 0) continue;
      if (choice.delta.content) { text += choice.delta.content; onText(text); }
      for (const item of choice.delta.tool_calls ?? []) {
        const call = calls.get(item.index) ?? { id: '', type: 'function' as const, function: { name: '', arguments: '' } };
        if (item.id) call.id += item.id;
        if (item.function?.name) call.function.name += item.function.name;
        if (item.function?.arguments) call.function.arguments += item.function.arguments;
        calls.set(item.index, call);
      }
      if (choice.finish_reason) {
        if (choice.finish_reason !== 'stop' && choice.finish_reason !== 'tool_calls') throw new Error(`The model stream stopped before completion (${choice.finish_reason}).`);
        finished = true;
      }
    }
  }
  if (!finished) throw new Error('The model stream ended before completion.');
  const toolCalls = [...calls.entries()].sort(([a], [b]) => a - b).map(([, call]) => call);
  if (toolCalls.some(call => !call.id || !call.function.name)) throw new Error('The model returned an incomplete tool call.');
  const message: ChatMessage = { role: 'assistant', content: text || null, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) };
  return { choices: [{ message }], usage: { prompt_tokens: promptTokens } };
}
