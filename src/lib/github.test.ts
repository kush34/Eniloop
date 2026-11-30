import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { equal, getSession, putSession, deleteSession } from './github.ts';
test('session expiry and state comparison', () => {
  assert.ok(equal('abc', 'abc')); assert.ok(!equal('abc', 'abd')); assert.ok(!equal(null, 'a'));
  putSession('test', { expires: Date.now() - 1 }); assert.equal(getSession('test'), null);
  putSession('test', { expires: Date.now() + 10000 }); assert.ok(getSession('test')); deleteSession('test'); assert.equal(getSession('test'), null);
});
