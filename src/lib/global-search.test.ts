import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { globalSearchDestinations } from './global-search.ts';

test('searches pages and settings across the app', () => {
  assert.ok(globalSearchDestinations('RUNS').some(item => item.href === '/?tab=executions'));
  assert.ok(globalSearchDestinations('issues').some(item => item.href === '/?tab=tickets'));
  assert.equal(globalSearchDestinations('theme')[0].href, '/?tab=settings&focus=theme');
  assert.equal(globalSearchDestinations('no-such-setting').length, 0);
});
