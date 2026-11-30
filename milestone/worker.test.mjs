import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { plan } from './worker.mjs';
test('plan treats issue text as data and counts files', () => {
  const output = plan({ title: 'Fix login' }, [{ type: 'blob', path: 'a' }, { type: 'tree', path: 'b' }]);
  assert.match(output, /Fix login/);
  assert.match(output, /1 listed files/);
  assert.match(output, /No code or checks were run/);
});
