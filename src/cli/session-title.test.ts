import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateSessionTitle, smallestTitleModel } from './session-title.ts';
import type { ModelSummary } from '../worker/agent/check-models.ts';

const model = (name: string, overrides: Partial<ModelSummary> = {}): ModelSummary => ({ name, outputs: ['tokens'], ...overrides });

test('chooses the smallest available text model with a known size', () => {
  assert.equal(smallestTitleModel([model('vendor/model-7B'), model('vendor/model-1.5B'), model('vendor/model-0.5B', { state: 'failed' }), model('vendor/unknown')]), 'vendor/model-1.5B');
  assert.equal(smallestTitleModel([model('vendor/unknown')]), undefined);
});

test('generates a bounded title from the first request and falls back on failure', async () => {
  const client = {
    listModels: async () => [model('small-2B'), model('large-14B')],
    chatCompletions: async (request: { model: string; messages: { content?: unknown }[] }) => {
      assert.equal(request.model, 'small-2B');
      assert.equal(request.messages[1].content, 'Fix the login button');
      return { choices: [{ message: { role: 'assistant' as const, content: '"Fix login button"\nMore text' } }] };
    },
  };
  assert.equal(await generateSessionTitle(client, 'Fix the login button'), 'Fix login button');
  assert.equal(await generateSessionTitle({ ...client, listModels: async () => { throw new Error('offline'); } }, 'Fix'), undefined);
});
