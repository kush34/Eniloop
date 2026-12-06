import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { executionRepository } from './execution-repository.ts';

const connected = { id: 1, installation: 7, name: 'org/one' };
const other = { id: 2, installation: 7, name: 'org/two' };

test('execution repository is scoped to current access and marks other repositories read-only', () => {
  assert.deepEqual(executionRepository([connected, other], connected, null), { repository: connected, connected: true });
  assert.deepEqual(executionRepository([connected, other], connected, '2'), { repository: other, connected: false });
  assert.deepEqual(executionRepository([connected], connected, '2'), { repository: undefined, connected: false });
  assert.deepEqual(executionRepository([other], connected, null), { repository: undefined, connected: false });
  assert.deepEqual(executionRepository([other], null, '2'), { repository: other, connected: false });
});
