import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { nearThreadBottom, remoteNoticeType } from './remote-thread-view.ts';

test('follows the conversation only near its bottom', () => {
  assert.equal(nearThreadBottom(1000, 436, 500), true);
  assert.equal(nearThreadBottom(1000, 435, 500), false);
});

test('distinguishes tool calls and activity from errors', () => {
  assert.equal(remoteNoticeType('npm test', 'shell'), 'tool');
  assert.equal(remoteNoticeType('$ pwd'), 'tool');
  assert.equal(remoteNoticeType('Compacting context…'), 'thinking');
  assert.equal(remoteNoticeType('Error: failed'), 'error');
});
