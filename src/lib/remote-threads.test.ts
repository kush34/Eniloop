import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { currentConnection, mergeThreads, remoteThreadId, remoteThreads } from './remote-threads.ts';
import { matchesThread, threadGroup, threadHref, threadPreferenceKey } from './threads.ts';

test('CLI settlement follows the device and session across reconnects', () => {
  const session = { id: 'abcd1234', title: 'Task', activity: 'Done', busy: false, updatedAt: 123 };
  const first = remoteThreads([{ id: 'relay-one', device_id: 'device', name: 'Laptop', online: true, snapshot: { sessions: [session] } }])[0];
  const second = remoteThreads([{ id: 'relay-two', device_id: 'device', name: 'Laptop', online: true, snapshot: { sessions: [{ ...session, activity: 'Ready' }] } }])[0];
  const key = (thread: typeof first) => threadPreferenceKey('1:42', thread.id, thread.remote?.deviceId);
  assert.equal(key(first), key(second));
  assert.equal(first.indicator, 'completed');
  assert.equal(first.label, 'Completed');
  assert.equal(threadGroup(second, { settled: true, version: first.version }, Date.now()), 'settled');
  assert.equal(threadGroup({ ...second, version: '124:false::Ready' }, { settled: true, version: first.version }, Date.now()), 'attention');
});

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

test('an open thread follows its computer to the newest connection', () => {
  const conn = (id: string, online: boolean, sessions: string[], device_id = 'device') => ({ id, device_id, name: 'Laptop', online, snapshot: { sessions: sessions.map(session => ({ id: session, title: 'Task', activity: 'Ready', busy: false })) } });
  const old = conn('old', false, []), next = conn('new', true, ['abcd1234']);
  assert.equal(currentConnection([next, old], 'old', 'abcd1234'), next);
  // Another computer, or a connection without this session, is never picked up.
  assert.equal(currentConnection([conn('other', true, ['abcd1234'], 'other'), old], 'old', 'abcd1234'), old);
  assert.equal(currentConnection([conn('empty', true, []), old], 'old', 'abcd1234'), old);
  assert.equal(currentConnection([next], 'unknown', 'abcd1234'), undefined);
});
