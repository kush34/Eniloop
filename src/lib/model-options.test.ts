import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { featuredModels, modelLabel } from './model-options.ts';

test('features the requested available model families without profiles', () => {
  const models = ['org/GLM-5.3', 'org/GLM-5.4@fast', 'org/GLM-5.4', 'deepseek/DeepSeek-V4.1', 'google/gemma-3-12b', 'google/gemma-3-27b', 'other/model'];
  assert.deepEqual(featuredModels(models), ['org/GLM-5.4', 'deepseek/DeepSeek-V4.1', 'google/gemma-3-27b']);
  assert.equal(modelLabel('org/GLM-5.4@fast'), 'GLM-5.4@fast');
});

test('uses available models when no requested family exists', () => {
  assert.deepEqual(featuredModels(['a/one@fast', 'a/one', 'a/two']), ['a/one', 'a/two']);
  assert.deepEqual(featuredModels(['a/one@fast']), ['a/one@fast']);
});
