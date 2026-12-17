import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { isPullRequestUrl, liveSeconds, matchesThread, threadAge, threadDescendants, threadGroup, threadParentId, threadRoots, threadTreeGroup, sidebarThreads, threadState, type ThreadSummary } from './threads.ts';

test('finds descendants across web and CLI threads without following cycles', () => {
  const base: ThreadSummary = { id: '42', title: 'Parent', issue: null, age: 'now', label: 'Done', tone: 'muted', group: 'attention', parentRunId: '43' };
  const threads: ThreadSummary[] = [base, { ...base, id: '43', parentRunId: '42' }, { ...base, id: 'remote:a:child', parentRunId: undefined, remote: { machineId: 'a', sessionId: 'child', machineName: 'Laptop', parentId: 'web:42' } }, { ...base, id: 'remote:a:grandchild', parentRunId: undefined, remote: { machineId: 'a', sessionId: 'grandchild', machineName: 'Laptop', parentId: 'child' } }, { ...base, id: 'other', parentRunId: undefined }];
  assert.deepEqual(threadDescendants(threads, '42').map(thread => thread.id), ['43', 'remote:a:child', 'remote:a:grandchild']);
});

test('identifies web and machine parents without mixing machine sessions', () => {
  const base: ThreadSummary = { id: 'child', title: 'Child', issue: null, age: 'now', label: 'Running', tone: 'muted', group: 'working' };
  assert.equal(threadParentId({ ...base, parentRunId: '42' }), '42');
  assert.equal(threadParentId({ ...base, remote: { machineId: 'a', sessionId: 'child', machineName: 'Laptop', parentId: 'parent' } }), 'remote:a:parent');
  assert.equal(threadParentId({ ...base, remote: { machineId: 'a', sessionId: 'child', machineName: 'Laptop', parentId: 'web:42' } }), '42');
  assert.equal(threadParentId(base), undefined);
});

test('groups runs into attention, working and settled threads', () => {
  const state = (status: string, kinds: string[] = []) => threadState({ status, events: kinds.map(kind => ({ kind })) });
  assert.deepEqual(state('failed'), { label: 'Failed', tone: 'danger', group: 'attention' });
  assert.equal(state('queued').group, 'working');
  assert.equal(state('inspecting').label, 'Running');
  assert.deepEqual(state('completed', ['plan', 'pull_request']), { label: 'PR opened', tone: 'success', group: 'attention' });
  assert.equal(state('completed', ['plan']).label, 'Completed');
  assert.equal(state('stopped').group, 'settled');
});

test('formats thread age', () => {
  const now = Date.parse('2026-01-02T00:00:00Z'), ago = (seconds: number) => threadAge(new Date(now - seconds * 1000), now);
  assert.deepEqual([ago(30), ago(60), ago(3599), ago(3600), ago(86399), ago(86400 * 3)], ['now', '1m', '59m', '1h', '23h', '3d']);
});

test('searches threads by title, issue, run and status', () => {
  const thread = { id: '12', issue: 42, title: 'Fix empty state', label: 'Failed', tone: 'danger' as const, group: 'attention' as const, age: '1h' };
  for (const query of ['', ' EMPTY ', '#42', 'run #12', 'failed']) assert.equal(matchesThread(thread, query), true, query);
  assert.equal(matchesThread(thread, 'pagination'), false);
});

test('links only GitHub pull request URLs', () => {
  assert.equal(isPullRequestUrl('https://github.com/owner/repo/pull/3'), true);
  for (const value of ['javascript:alert(1)', 'https://github.com.evil.test/a/b/pull/3', 'https://github.com/a/b/pull/3?x=1']) assert.equal(isPullRequestUrl(value), false, value);
});

test('a live run keeps counting while it works but stops while it waits for approval', () => {
  const created = '2026-01-01T00:00:00Z', approval = { created_at: '2026-01-01T00:02:00Z' };
  const at = (minutes: number) => Date.parse(created) + minutes * 60000;
  assert.equal(liveSeconds({ status: 'inspecting', created_at: created, events: [approval] }, at(10)), 600);
  assert.equal(liveSeconds({ status: 'queued', created_at: created, events: [] }, at(1)), 60);
  assert.equal(liveSeconds({ status: 'awaiting_approval', created_at: created, events: [approval] }, at(10)), 120);
  assert.equal(liveSeconds({ status: 'awaiting_approval', created_at: created, events: [approval] }, at(60)), 120);
  assert.equal(liveSeconds({ status: 'awaiting_approval', created_at: created, events: [] }, at(5)), 0);
});

test('settled threads return to attention when new activity arrives', () => {
  const completed = { group: 'attention' as const, version: 'reply-2' };
  assert.equal(threadGroup(completed, undefined, 100), 'attention');
  assert.equal(threadGroup(completed, { settled: true, version: 'reply-2' }, 100), 'settled');
  assert.equal(threadGroup(completed, { settled: true, version: 'reply-1' }, 100), 'attention');
  assert.equal(threadGroup({ group: 'working', version: 'reply-2' }, { settled: true, version: 'reply-2' }, 100), 'working');
  assert.equal(threadGroup(completed, { until: 200, version: 'reply-1' }, 100), 'snoozed');
  assert.equal(threadGroup(completed, { until: 200, version: 'reply-1' }, 201), 'attention');
});


test('shows orphaned threads and promotes active descendants without breaking snooze', () => {
  const base: ThreadSummary = { id: 'root', title: 'Parent', issue: null, age: 'now', label: 'Done', tone: 'muted', group: 'settled' };
  const child: ThreadSummary = { ...base, id: 'child', parentRunId: 'root' };
  const grandchild: ThreadSummary = { ...base, id: 'grandchild', parentRunId: 'child', title: 'Need input', group: 'attention' };
  const orphan: ThreadSummary = { ...base, id: 'orphan', parentRunId: 'missing' };
  const threads = [base, child, grandchild, orphan];
  assert.deepEqual(threadRoots(threads).map(thread => thread.id), ['root', 'orphan']);
  assert.equal(threadTreeGroup(threads, base), 'attention');
  assert.equal(threadTreeGroup([base, { ...child, group: 'snoozed' }, grandchild], base), 'settled');
  assert.equal(threadTreeGroup([base, child, { ...grandchild, group: 'working' }], base), 'working');
  assert.deepEqual(sidebarThreads(threads, 'need input').map(thread => thread.id), ['grandchild']);
  assert.deepEqual(sidebarThreads(threads, '').map(thread => thread.id), ['root', 'orphan']);
});
