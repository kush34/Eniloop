import assert from 'node:assert/strict';
import test from 'node:test';
import { assertCanUpdate, availableUpdate, isNewer } from './update.ts';

test('only newer versions count as updates', () => {
  assert.equal(isNewer('0.2.0', '0.1.0'), true);
  assert.equal(isNewer('0.10.0', '0.9.0'), true);
  assert.equal(isNewer('1.0.0', '1.0.0-beta.1'), true);
  assert.equal(isNewer('0.1.0', '0.1.0'), false);
  assert.equal(isNewer('0.1.0', '0.2.0'), false);
});

test('a source checkout never replaces itself', async () => {
  assert.equal(await availableUpdate(), undefined);
  await assert.rejects(assertCanUpdate(), /git pull/);
});
