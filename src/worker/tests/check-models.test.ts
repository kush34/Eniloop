import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { checkModels } from '../agent/check-models.ts';

test('startup requires available scoring and tool-capable generation models', async () => {
  const env = { SIE_BASE_URL: 'https://example.test', SIE_MODEL: 'rank', SIE_CODE_MODEL: 'generate' };
  const models = [{ name: 'rank', outputs: ['score'] }, { name: 'generate', outputs: ['tokens'], capabilities: { tools: true } }];
  const client = { listModels: async () => models };
  await checkModels(env, client);
  await assert.rejects(checkModels({ ...env, SIE_CODE_MODEL: 'missing' }, client), /generation model 'missing'/);
  await assert.rejects(checkModels({ ...env, SIE_MODEL: 'generate' }, client), /ranking model 'generate'/);
  await assert.rejects(checkModels(env, { listModels: async () => { throw new Error('network'); } }), /Unable to list models/);
  await assert.rejects(checkModels(env, { listModels: async () => [models[0], { ...models[1], capabilities: { tools: false } }] }), /tool calling/);
});
