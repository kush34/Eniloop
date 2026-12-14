import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ModelSummary } from '../worker/agent/check-models.ts';
import { findModelChoice, modelLabel, topModels } from './models.ts';

const model = (name: string, overrides: object = {}): ModelSummary => ({ name, outputs: ['tokens'], capabilities: { tools: true }, ...overrides });

test('lists three distinct agent models without provider names and preserves IDs for selection', () => {
  const choices = topModels([
    model('Qwen/Qwen3.8-27B-FP8'), model('zai-org/GLM-5.4'), model('zai-org/GLM-5.3-Flash:relay'),
    model('deepseek-ai/DeepSeek-V4.1-Flash-1017'), model('zai-org/GLM-5.4:profile'),
    model('example/embedding', { outputs: ['embedding'] }), model('example/guard', { capabilities: { tools: false } })
  ]);
  assert.deepEqual(choices.map(choice => choice.name), ['GLM 5.4', 'DeepSeek V4.1 Flash 1017', 'GLM 5.3 Flash']);
  assert.equal(findModelChoice(choices, '1')?.id, 'zai-org/GLM-5.4');
  assert.equal(findModelChoice(choices, 'glm 5.4')?.id, 'zai-org/GLM-5.4');
  assert.equal(findModelChoice(choices, 'not a model'), undefined);
});

test('uses model size as a fallback and excludes failed or non-tool models', () => {
  const choices = topModels([model('vendor/example-3B'), model('vendor/example-30B'), model('vendor/example-99B', { state: 'failed' })]);
  assert.deepEqual(choices.map(choice => choice.name), ['example 30B', 'example 3B']);
  assert.equal(modelLabel('vendor/GLM-5.4'), 'GLM 5.4');
});
