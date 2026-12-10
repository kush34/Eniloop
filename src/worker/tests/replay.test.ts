import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { approvalBlockReason, chooseReplayCommits, classifyCase, classifyReplay, isReplayOutOfDate, loadCommitInputs, type CaseResult, type CommitInputs } from '../feedback/replay.ts';
import { fakeDb } from './test-support.ts';

const A = 'a'.repeat(40), B = 'b'.repeat(40), C = 'c'.repeat(40);
const inputs = (extra: Partial<CommitInputs> = {}): CommitInputs => ({ feedbackBaseSha: A, feedbackPatchEventId: 7, feedbackCommit: B, sourceBaseSha: C, sourcePatchEventId: 3, ...extra });
const path = 'tests/a.test.ts';
const ran = (exitCode: number | null, output = '') => ({ kind: 'ran' as const, exitCode, output });

test('buggy is the feedback commit only when known', () => {
  assert.deepEqual(chooseReplayCommits(inputs()).buggy, { sha: B, patchEventId: null, ref: B });
  assert.equal(chooseReplayCommits(inputs({ feedbackCommit: 'unknown' })).buggy, null);
  assert.equal(chooseReplayCommits(inputs({ feedbackCommit: null, sourcePatchEventId: null })).buggy, null);
  assert.equal(chooseReplayCommits(inputs({ feedbackCommit: 'unknown', sourceBaseSha: null })).buggy, null);
});

test('fixed is this run base with its latest recorded patch, unknown without one', () => {
  assert.deepEqual(chooseReplayCommits(inputs()).fixed, { sha: A, patchEventId: 7, ref: `${A}+diff:7` });
  assert.equal(chooseReplayCommits(inputs({ feedbackPatchEventId: null })).fixed, null);
});

test('a buggy failure needs the test path and the expected check in the output', () => {
  assert.equal(classifyCase('buggy', ran(1, `FAIL ${path} expected value`), path, 'expected value'), 'failed');
  assert.equal(classifyCase('buggy', ran(1, `FAIL ${path}`), path), 'inconclusive');
  assert.equal(classifyCase('buggy', ran(1, 'TypeError: boom'), path), 'inconclusive');
  assert.equal(classifyCase('buggy', ran(0, path), path), 'passed');
});

test('exit codes: 126/127 are setup, signals and timeouts are inconclusive', () => {
  assert.equal(classifyCase('buggy', ran(127, `${path}: not found`), path), 'setup_failed');
  assert.equal(classifyCase('fixed', ran(126), path), 'setup_failed');
  assert.equal(classifyCase('fixed', ran(137), path), 'inconclusive');
  assert.equal(classifyCase('buggy', ran(null, path), path), 'inconclusive');
  assert.equal(classifyCase('fixed', { kind: 'setup_failed' }, path), 'setup_failed');
});

test('a fixed failure needs no marker', () => {
  assert.equal(classifyCase('fixed', ran(2, 'segfault'), path), 'failed');
});

test('overall classification covers every pair with an explicit precedence', () => {
  const expected: Record<string, string> = {
    'failed,passed': 'reproduced', 'passed,passed': 'not_reproduced', 'failed,failed': 'still_failing', 'passed,failed': 'still_failing',
    'setup_failed,passed': 'setup_failed', 'passed,setup_failed': 'setup_failed', 'failed,setup_failed': 'setup_failed', 'setup_failed,inconclusive': 'setup_failed',
    'inconclusive,passed': 'inconclusive', 'failed,inconclusive': 'inconclusive', 'inconclusive,failed': 'inconclusive', 'inconclusive,inconclusive': 'inconclusive'
  };
  for (const [pair, result] of Object.entries(expected)) {
    const [buggy, fixed] = pair.split(',') as CaseResult[];
    assert.equal(classifyReplay(buggy, fixed), result, pair);
  }
});

test('a replay is out of date for a newer version or when the chosen commits changed', () => {
  const chosen = chooseReplayCommits(inputs());
  const replay = { version: 2, buggy_ref: B, fixed_ref: `${A}+diff:7` };
  assert.equal(isReplayOutOfDate(replay, 2, chosen), false);
  assert.equal(isReplayOutOfDate(replay, 3, chosen), true);
  assert.equal(isReplayOutOfDate(replay, 2, chooseReplayCommits(inputs({ feedbackPatchEventId: 8 }))), true);
  assert.equal(isReplayOutOfDate(replay, 2, chooseReplayCommits(inputs({ feedbackCommit: C }))), true);
  assert.equal(isReplayOutOfDate(replay, 2, chooseReplayCommits(inputs({ feedbackPatchEventId: null }))), true);
  assert.equal(isReplayOutOfDate({ version: 2, buggy_ref: B, fixed_ref: null }, 2, chooseReplayCommits(inputs({ feedbackPatchEventId: null }))), false);
});

test('approval is blocked for a test without a fresh reproduced replay, never for rule-only', () => {
  const ok = { result: 'reproduced' as const, outOfDate: false };
  assert.equal(approvalBlockReason({ hasTest: true, latestVersion: true, replay: ok }), undefined);
  assert.equal(approvalBlockReason({ hasTest: false, latestVersion: true }), undefined);
  assert.match(approvalBlockReason({ hasTest: true, latestVersion: true }) ?? '', /Run a replay/);
  assert.match(approvalBlockReason({ hasTest: true, latestVersion: true, replay: { ...ok, outOfDate: true } }) ?? '', /out of date/);
  for (const result of ['not_reproduced', 'still_failing', 'setup_failed', 'inconclusive'] as const) {
    assert.match(approvalBlockReason({ hasTest: true, latestVersion: true, replay: { result, outOfDate: false } }) ?? '', /only a reproduced replay/, result);
  }
  assert.match(approvalBlockReason({ hasTest: false, latestVersion: false }) ?? '', /newer proposal version/);
});

test('loadCommitInputs reads both runs and tolerates a missing source', async () => {
  const db = fakeDb(sql => sql.includes('AS feedback')
    ? { rows: [{ base_sha: A, repository: 'o/r', feedback: { run: '4', commit: B }, feedback_patch: '7' }] }
    : { rows: [{ base_sha: C, patch: null }] });
  assert.deepEqual(await loadCommitInputs(db, 9), { repository: 'o/r', inputs: { feedbackBaseSha: A, feedbackPatchEventId: 7, feedbackCommit: B, sourceBaseSha: C, sourcePatchEventId: null } });
  assert.equal(await loadCommitInputs(fakeDb(() => ({ rows: [] })), 9), undefined);
});
