import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { mergeThreads, remoteThreadId, remoteThreads } from './remote-threads.ts';
import { matchesThread, threadHref } from './threads.ts';

test('machine sessions join normal threads with searchable machine names and stable links', () => {
  const now = Date.parse('2026-01-01T12:00:00Z');
  const threads = remoteThreads([{ id: 'machine-a', name: 'Workstation', online: true, snapshot: { sessions: [
    { id: 'abcd1234', parentId: 'parent01', title: 'Fix login', activity: 'Thinking', busy: true, updatedAt: now - 1000 },
    { id: 'abcd5678', title: 'Review', activity: 'Waiting', busy: true, question: 'Approve?', questionId: 'question', updatedAt: now - 2000 },
  ] } }, { id: 'offline', name: 'Offline', online: false, snapshot: { sessions: [{ id: 'unused', title: 'Hidden', activity: 'Done', busy: false }] } }], now);
  assert.equal(threads.length, 2);
  assert.equal(threads[0].group, 'working');
  assert.equal(threads[1].group, 'attention');
  assert.equal(threads[1].indicator, 'input');
  assert.equal(threads[0].id, remoteThreadId('machine-a', 'abcd1234'));
  assert.equal(threadHref(threads[0]), '/?tab=home&machine=machine-a&session=abcd1234');
  assert.equal(matchesThread(threads[0], 'workstation'), true);
  assert.equal(threads[0].remote?.parentId, 'parent01');
  assert.equal(matchesThread(threads[0], 'parent01'), true);
  const web = { id: '42', title: 'Cloud task', issue: null, age: 'now', label: 'Queued', tone: 'muted' as const, group: 'working' as const, updatedAt: now };
  assert.deepEqual(mergeThreads([web], threads).map(thread => thread.title), ['Cloud task', 'Fix login', 'Review']);
  assert.equal(matchesThread(web, 'e2b'), true);
  const legacy = [{ id: 'old', name: 'Laptop', online: true, snapshot: { sessions: [{ id: 's', title: 'Old CLI', activity: 'Done', busy: false }] } }];
  assert.equal(remoteThreads(legacy, now)[0].version, remoteThreads(legacy, now + 3000)[0].version);
});
