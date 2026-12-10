import { dig, type Db } from '../runtime/shared.ts';

// Pure decision logic for proposal replays. The worker and the web app both import it, so the
// commits the worker records and the commits the page recomputes are chosen by the same code.

export type ReplayResult = 'reproduced' | 'not_reproduced' | 'still_failing' | 'setup_failed' | 'inconclusive';
export type CaseResult = 'passed' | 'failed' | 'setup_failed' | 'inconclusive';
export type CaseName = 'buggy' | 'fixed';
export const REPLAY_LABELS: Record<ReplayResult, string> = {
  reproduced: 'Reproduced: fails before the fix, passes after',
  not_reproduced: 'Not reproduced: passes before the fix',
  still_failing: 'Still failing after the fix',
  setup_failed: 'Setup failed',
  inconclusive: 'Inconclusive'
};

// A commit plus an optional recorded patch (a run `diff` event) applied on top of it.
export type Target = { sha: string; patchEventId: number | null; ref: string };
export type Chosen = { buggy: Target | null; fixed: Target | null };
export type CommitInputs = {
  feedbackBaseSha: string; feedbackPatchEventId: number | null;
  feedbackCommit: string | null; sourceBaseSha: string | null; sourcePatchEventId: number | null;
};

const isSha = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);
const target = (sha: string, patchEventId: number | null): Target => ({ sha, patchEventId, ref: patchEventId === null ? sha : `${sha}+diff:${patchEventId}` });

// Buggy: only the commit GitHub ties the feedback to; do not guess when it is unknown.
// Fixed: this run's base commit with its latest recorded patch; null while no patch was recorded.
export function chooseReplayCommits(input: CommitInputs): Chosen {
  const buggy = isSha(input.feedbackCommit) ? target(input.feedbackCommit, null) : null;
  const fixed = isSha(input.feedbackBaseSha) && input.feedbackPatchEventId !== null ? target(input.feedbackBaseSha, input.feedbackPatchEventId) : null;
  return { buggy, fixed };
}

export type Outcome = { kind: 'ran'; exitCode: number | null; output: string } | { kind: 'setup_failed' };

// Exit codes: 0 passes; 1-125 is the test failing; 126/127 is a missing or non-executable command;
// anything else (signals, timeouts, no code) says nothing about the test.
export function classifyCase(name: CaseName, outcome: Outcome, testPath: string, expectedFailure?: string): CaseResult {
  if (outcome.kind === 'setup_failed') return 'setup_failed';
  const { exitCode, output } = outcome;
  if (exitCode === 0) return 'passed';
  if (exitCode === 126 || exitCode === 127) return 'setup_failed';
  if (exitCode === null || exitCode < 0 || exitCode > 125) return 'inconclusive';
  // A filename alone may also appear in a syntax or setup error; require an explicit expected check.
  return name === 'fixed' || (expectedFailure && output.includes(expectedFailure) && output.includes(testPath)) ? 'failed' : 'inconclusive';
}

// Precedence: setup problems, then inconclusive cases, then the expected outcome and its failures.
export function classifyReplay(buggy: CaseResult, fixed: CaseResult): ReplayResult {
  if (buggy === 'setup_failed' || fixed === 'setup_failed') return 'setup_failed';
  if (buggy === 'inconclusive' || fixed === 'inconclusive') return 'inconclusive';
  if (fixed === 'failed') return 'still_failing';
  return buggy === 'failed' ? 'reproduced' : 'not_reproduced';
}

export type ReplayRef = { version: number; buggy_ref: string | null; fixed_ref: string | null };
// Computed whenever it is read: a newer version, or different commits than would be chosen now.
export function isReplayOutOfDate(replay: ReplayRef, latestVersion: number, chosen: Chosen): boolean {
  return replay.version !== latestVersion || replay.buggy_ref !== (chosen.buggy?.ref ?? null) || replay.fixed_ref !== (chosen.fixed?.ref ?? null);
}

// Why a proposal version cannot be approved yet, or undefined when it can. Rule-only needs no replay.
export function approvalBlockReason(p: { hasTest: boolean; latestVersion: boolean; replay?: { result: ReplayResult; outOfDate: boolean } }): string | undefined {
  if (!p.latestVersion) return 'A newer proposal version exists; decide on the latest version.';
  if (!p.hasTest) return undefined;
  if (!p.replay) return 'Run a replay first: a proposal with a test needs a reproduced replay.';
  if (p.replay.outOfDate) return 'The replay is out of date: run it again for this version and its current commits.';
  if (p.replay.result !== 'reproduced') return `The latest replay is "${REPLAY_LABELS[p.replay.result]}"; only a reproduced replay allows approval.`;
}

// The inputs of chooseReplayCommits for a feedback run, read from the database.
export async function loadCommitInputs(db: Db, runId: number | string): Promise<{ inputs: CommitInputs; repository: string } | undefined> {
  const run = await db.query<{ base_sha: string; repository: string; feedback: unknown; feedback_patch: number | string | null }>(
    `SELECT r.base_sha, r.repository, r.issue_snapshot->'_eniloo_feedback' AS feedback,
       (SELECT max(id) FROM run_events WHERE run_id=r.id AND kind='diff') AS feedback_patch
     FROM runs r WHERE r.id=$1`, [runId]);
  const row = run.rows[0];
  if (!row) return;
  const sourceId = String(dig(row.feedback, 'run') ?? '');
  const source = /^[1-9]\d{0,17}$/.test(sourceId) ? (await db.query<{ base_sha: string; patch: number | string | null }>(
    `SELECT base_sha, (SELECT max(id) FROM run_events WHERE run_id=runs.id AND kind='diff') AS patch FROM runs WHERE id=$1`, [sourceId])).rows[0] : undefined;
  const id = (value: number | string | null | undefined) => value === null || value === undefined ? null : Number(value);
  const commit = dig(row.feedback, 'commit');
  return { repository: row.repository, inputs: {
    feedbackBaseSha: row.base_sha, feedbackPatchEventId: id(row.feedback_patch),
    feedbackCommit: typeof commit === 'string' ? commit : null, sourceBaseSha: source?.base_sha ?? null, sourcePatchEventId: id(source?.patch)
  } };
}
