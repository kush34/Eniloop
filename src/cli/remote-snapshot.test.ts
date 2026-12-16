import assert from 'node:assert/strict';
import test from 'node:test';
import { remoteSnapshot } from './remote-snapshot.ts';

test('remote snapshots retain recent long replies while bounding payloads and approvals', () => {
  const base = { id: 'abcd1234', title: 'Task', mode: 'supervised' as const, activity: 'Done', busy: false, updatedAt: 123, idleId: 'idle' };
  assert.equal(remoteSnapshot([{ ...base, parentId: 'parent01', entries: [] }]).sessions[0].parentId, 'parent01');
  assert.equal(remoteSnapshot([{ ...base, liveText: 'partial', entries: [] }]).sessions[0].liveText, 'partial');
  const activities = remoteSnapshot([{ ...base, entries: [{ kind: 'notice', text: 'pwd', tool: 'shell', remoteOnly: true }, { kind: 'notice', text: '$ pwd', localOnly: true }] }]).sessions[0].entries;
  assert.deepEqual(activities.map(entry => entry.text), ['pwd']);
  const answer = 'x'.repeat(12000);
  assert.equal(remoteSnapshot([{ ...base, entries: [{ kind: 'message', role: 'assistant', text: answer }] }]).sessions[0].entries[0].text, answer);
  const snapshot = remoteSnapshot(Array.from({ length: 30 }, (_, id) => ({ ...base, id: String(id), question: 'q'.repeat(4001), questionId: 'pending', entries: Array.from({ length: 20 }, () => ({ kind: 'notice' as const, text: '\\'.repeat(32000) })) })));
  assert.ok(Buffer.byteLength(JSON.stringify(snapshot)) <= 750000);
  assert.equal(snapshot.sessions[0].questionId, undefined);
  assert.ok(snapshot.sessions.every(session => session.entries.length >= 1));
  const live = remoteSnapshot(Array.from({ length: 30 }, (_, id) => ({ ...base, id: String(id), liveText: '\\'.repeat(32000), entries: [] })));
  assert.ok(Buffer.byteLength(JSON.stringify(live)) <= 750000);
});
