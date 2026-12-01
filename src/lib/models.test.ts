import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { availableModels } from './models.ts';

test('lists only tool-capable generation models and their profiles', async () => {
  const fetchBefore = globalThis.fetch, base = process.env.SIE_BASE_URL, configured = process.env.SIE_CODE_MODEL;
  try {
    process.env.SIE_BASE_URL = 'https://example.test'; process.env.SIE_CODE_MODEL = 'alias@fast';
    globalThis.fetch = async () => Response.json({ models: [
      { name: 'code', aliases: ['alias'], profiles: { fast: {} }, state: 'ready', outputs: ['tokens'], capabilities: { tools: true } },
      { name: 'no-tools', outputs: ['tokens'], capabilities: { tools: false } },
      { name: 'failed', state: 'failed', outputs: ['tokens'], capabilities: { tools: true } },
    ] });
    assert.deepEqual(await availableModels(), ['alias@fast', 'code', 'code@fast']);
  } finally {
    globalThis.fetch = fetchBefore;
    if (base === undefined) delete process.env.SIE_BASE_URL; else process.env.SIE_BASE_URL = base;
    if (configured === undefined) delete process.env.SIE_CODE_MODEL; else process.env.SIE_CODE_MODEL = configured;
  }
});
