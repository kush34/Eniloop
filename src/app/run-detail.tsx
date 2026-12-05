import { useState, type ReactNode } from 'react';
import { Button, Card, Page, StatusPill, type Tone } from '../components/ui';
import { isPullRequestUrl, threadState } from '../lib/threads';
import type { ExecutionRun as Run } from '../lib/execution-data';
import { formatRunLogs } from '../lib/run-logs';
import { parseUnifiedDiff } from '../lib/unified-diff';
import { CopyRunLogs } from './copy-run-logs';
import type { PullRequestView } from '../lib/github';
type RunEvent = Run['events'][number];
type Step = { key: string; kind: string; title: string; tone: 'ok' | 'error' | 'pr' | 'wait'; at: Date; seconds: number | null; events: RunEvent[] };

const titles: Record<string, string> = {
  progress: 'Inspected repository', plan: 'Wrote implementation plan', agent: 'Ran coding agent', diff: 'Produced diff', pull_request: 'Opened pull request',
  check: 'Ran verification', replay: 'Replay verdict', rules: 'Applied approved rules', approval: 'Approval requested', approved: 'Approved', rejected: 'Rejected',
  step: 'Workflow step', error: 'Error', stopped: 'Stopped', steer: 'Instruction added',
  sandbox: 'Sandbox setup', agent_progress: 'Coding agent activity', publish: 'Publishing changes',
};
const progressKinds = new Set(['progress', 'sandbox', 'agent_progress', 'publish']);
const legacyProgressKinds: Record<string, string> = {
  'Creating an offline sandbox and checking out the pinned commit.': 'sandbox',
  'Running the SIE coding agent in the sandbox.': 'agent_progress',
  'Reduced earlier agent context to fit the model.': 'agent_progress',
  'Updating the pull request branch.': 'publish',
  'Publishing a branch and opening a pull request.': 'publish',
};
const hidden = new Set(['step_id', 'steer_ready', 'handoff']);
const time = (date: Date) => new Date(date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const duration = (seconds: number) => seconds >= 60 ? `${Math.floor(seconds / 60)}m ${String(Math.round(seconds % 60)).padStart(2, '0')}s` : `${Math.round(seconds)}s`;
const statusTone = (tone: string): Tone => tone === 'success' ? 'success' : tone === 'danger' ? 'danger' : 'neutral';

/** Consecutive progress notes in the same phase and attempt form a single step. */
export function groupSteps(events: RunEvent[], finishedAt?: Date): Step[] {
  const steps: Step[] = [];
  for (const event of events.filter(item => !hidden.has(item.kind))) {
    const kind = event.kind === 'progress' ? legacyProgressKinds[event.message] ?? event.kind : event.kind;
    const last = steps.at(-1);
    if (last?.kind === kind && last.events[0].attempt === event.attempt && progressKinds.has(kind)) {
      last.events.push(event);
      continue;
    }
    steps.push({
      key: event.id, kind, title: titles[kind] ?? kind, at: new Date(event.created_at), seconds: null, events: [event],
      tone: event.kind === 'error' || event.kind === 'rejected' ? 'error' : event.kind === 'pull_request' ? 'pr' : event.kind === 'approval' ? 'wait' : 'ok',
    });
  }
  steps.forEach((step, index) => {
    const next = steps[index + 1]?.at ?? finishedAt;
    if (next) step.seconds = Math.max(0, (next.getTime() - step.at.getTime()) / 1000);
  });
  return steps;
}

const Check = () => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>;
const Cross = () => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>;
const Branch = () => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true"><circle cx="6" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/><path d="M6 8v8M18 16V9a3 3 0 0 0-3-3h-3"/></svg>;

function StepBody({ step }: { step: Step }) {
  const first = step.events[0];
  if (first.kind === 'plan') return <div className="run-plan"><strong>Implementation plan</strong><p>{first.message}</p></div>;
  if (first.kind === 'diff') return <p className="run-step-note">Changes are shown in the Changes section above.</p>;
  if (first.kind === 'pull_request') return isPullRequestUrl(first.message)
    ? <p className="run-step-note"><a href={first.message} target="_blank" rel="noreferrer">{first.message.replace('https://github.com/', '').replace('/pull/', '#')}</a></p>
    : <p className="run-step-note">{first.message}</p>;
  return <>{step.events.map(event => <p key={event.id} className="run-step-note">{event.message.length > 400 ? `${event.message.slice(0, 400)}…` : event.message}</p>)}</>;
}

function Changes({ files }: { files: ReturnType<typeof parseUnifiedDiff> }) {
  if (!files.length) return null;
  const added = files.reduce((total, file) => total + file.added, 0);
  const removed = files.reduce((total, file) => total + file.removed, 0);
  return <section className="run-changes" aria-labelledby="run-changes-title">
    <div className="run-changes-head">
      <div><h2 id="run-changes-title">Changes</h2><p>Compared with the pinned default branch</p></div>
      <span>{files.length} file{files.length === 1 ? '' : 's'} <b className="run-add">+{added}</b> <b className="run-del">−{removed}</b></span>
    </div>
    <div>
        <div className="run-diff-toolbar"><span>Unified</span><span>Split</span></div>
        <div className="run-diff">{files.map((file, index) => <details className="run-diff-file" key={`${file.name}:${index}`} open>
          <summary><span>{file.name}</span><span><b className="run-add">+{file.added}</b> <b className="run-del">−{file.removed}</b></span></summary>
          {file.binary ? <p className="run-diff-binary">Binary file changed.</p> : file.hunks.map((hunk, hunkIndex) => <div key={hunkIndex}>
            <div className="run-diff-hunk">{hunk.header}</div>
            {hunk.lines.map((line, row) => <div key={row} className={`run-diff-line run-diff-${line.type === '+' ? 'add' : line.type === '-' ? 'del' : 'ctx'}`}>
              <span className="run-diff-number">{line.oldLine ?? ''}</span><span className="run-diff-number">{line.newLine ?? ''}</span>
              <span className="run-diff-marker">{line.type}</span><span className="run-diff-text">{line.text}</span>
            </div>)}
          </div>)}
        </details>)}</div>
    </div>
  </section>;
}

const checkLabel = { passed: 'Passed', failed: 'Failed', running: 'Running', queued: 'Queued' } as const;

function PullRequestAside({ pullRequest, url }: { pullRequest: PullRequestView; url?: string }) {
  const { checks } = pullRequest;
  const passed = checks.filter(check => check.status === 'passed').length;
  const running = checks.filter(check => check.status === 'running' || check.status === 'queued').length;
  const failed = checks.filter(check => check.status === 'failed').length;
  return <>
    <Card title="Pull request"><div className="run-pr-card">
      <a href={url} target="_blank" rel="noreferrer"><strong>{pullRequest.title || 'Pull request'} #{pullRequest.number}</strong></a>
      {pullRequest.head && <span className="run-pr-branch">{pullRequest.head} → {pullRequest.base}</span>}
      <span>{checks.length ? `${passed} of ${checks.length} checks passed${failed ? ` · ${failed} failed` : ''}${running ? ` · ${running} running` : ''}` : 'No checks reported'}</span>
    </div></Card>
    <Card title="CI workflows"><div className="run-ci">
      <p className="run-ci-head"><span>on push · {pullRequest.headSha.slice(0, 7)}</span></p>
      {checks.length ? <ul className="run-checks">{checks.map(check => <li key={check.name}>
        <span className={`run-check-mark run-check-${check.status}`} aria-hidden="true">{check.status === 'passed' ? '✓' : check.status === 'failed' ? '✕' : '●'}</span>
        {check.url ? <a href={check.url} target="_blank" rel="noreferrer">{check.name}</a> : <span>{check.name}</span>}
        <span className={`run-check-state run-check-${check.status}`}>{check.status === 'running' || check.status === 'queued' || check.status === 'failed' ? checkLabel[check.status] : check.duration !== null ? duration(check.duration) : checkLabel[check.status]}</span>
      </li>)}</ul> : <p className="run-step-note">No CI checks found.</p>}
    </div></Card>
  </>;
}

export function RunDetail({ run, extras, actions, details, pullRequest, onRefresh, refreshing, refreshFailed }: {
  run: Run; extras?: ReactNode; actions?: ReactNode; details?: { label: string; value: ReactNode }[];
  pullRequest?: PullRequestView | null;
  onRefresh: () => void; refreshing: boolean; refreshFailed: boolean;
}) {
  const state = threadState(run);
  const live = ['queued', 'inspecting', 'awaiting_approval'].includes(run.status);
  const last = run.events.at(-1);
  const created = new Date(run.created_at);
  const finished = live || !last ? undefined : new Date(last.created_at);
  const steps = groupSteps(run.events, finished);
  const latestStep = steps.at(-1);
  const latestKey = latestStep?.key;
  const [selection, setSelection] = useState<{ latestKey: string | undefined; openKey: string | null }>();
  const openKey = selection && selection.latestKey === latestKey ? selection.openKey : latestKey;
  const pr = run.events.findLast(event => event.kind === 'pull_request' && isPullRequestUrl(event.message));
  const diff = run.events.findLast(event => event.kind === 'diff');
  const diffs = diff ? parseUnifiedDiff(diff.message) : [];
  const added = diffs.reduce((sum, file) => sum + file.added, 0), removed = diffs.reduce((sum, file) => sum + file.removed, 0);
  const attempt = run.events.reduce((max, event) => Math.max(max, event.attempt), 1);
  const stoppedAttempts = new Set(run.events.filter(event => event.kind === 'stopped').map(event => event.attempt)).size;
  const logs = formatRunLogs(run.events);
  const took = finished ? duration((finished.getTime() - created.getTime()) / 1000) : '—';
  const progressNotes = run.events.filter(event => progressKinds.has(event.kind)).length;
  const meta = [run.issue_number === null ? 'Task' : `Issue #${run.issue_number}`, run.model, `Started ${created.toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`, finished && `Took ${took}`].filter(Boolean);
  return <Page>
    <div className="run-head">
      <div className="run-head-main">
        <div className="run-head-status"><StatusPill solid tone={pr ? 'accent' : statusTone(state.tone)}>{state.label}</StatusPill><span>Run #{run.id} · Attempt {attempt}</span></div>
        <h1>{run.title || 'Task'}</h1>
        <div className="run-meta">{meta.map((item, index) => <span key={index}>{item}</span>)}</div>
      </div>
      <div className="run-head-actions"><CopyRunLogs logs={logs} disabled={!run.events.length}/>{actions}{pr && <a className="ui-btn ui-btn-primary ui-btn-md run-view-pr" href={pr.message} target="_blank" rel="noreferrer">View pull request #{pr.message.split('/').pop()} ↗</a>}</div>
    </div>
    <dl className="run-stats">
      <div><dt>Changes</dt><dd>{diffs.length} file{diffs.length === 1 ? '' : 's'} <span className="run-add">+{added}</span> <span className="run-del">−{removed}</span></dd></div>
      <div><dt>Attempts</dt><dd>{attempt}{stoppedAttempts > 0 && <small> · {stoppedAttempts} stopped</small>}</dd></div>
      <div><dt>Steps · notes</dt><dd>{steps.length}<small> · {progressNotes} notes</small></dd></div>
      <div><dt>Duration</dt><dd>{took}</dd></div>
    </dl>
    <div className="run-layout"><div className="run-main">
    <Changes files={diffs}/>
    {extras}
      <section className="run-timeline" aria-label="Timeline">
        <div className="run-timeline-head">
          <h2>Timeline</h2>
          <div className="run-timeline-actions">
            <span className="run-live"><span className="ui-dot"/>{live ? 'Updates automatically' : 'Finished'}</span>
            <Button size="sm" onClick={onRefresh} disabled={refreshing}>{refreshing ? 'Refreshing…' : 'Refresh'}</Button>
          </div>
        </div>
        {refreshFailed && <p className="run-step-note" role="alert">Unable to refresh the timeline. Try again.</p>}
        {steps.length ? <ol>{steps.map(step => {
          const expanded = openKey === step.key;
          const active = run.status === 'inspecting' && step === latestStep && (progressKinds.has(step.kind) || step.kind === 'step');
          const panelId = `run-${run.id}-step-${step.key}`;
          return <li key={step.key}>
            <button type="button" className="run-step-toggle" aria-expanded={expanded} aria-controls={panelId}
              onClick={() => setSelection({ latestKey, openKey: expanded ? null : step.key })}>
              <span aria-hidden="true" className={`run-marker run-marker-${active ? 'wait' : step.tone}`}>{active || step.tone === 'wait' ? <span className="ui-dot"/> : step.tone === 'error' ? <Cross/> : step.tone === 'pr' ? <Branch/> : <Check/>}</span>
              <span className="run-step-title">{step.title}{active && <span className="sr-only"> in progress</span>}</span>
              <span className="run-step-time">{time(step.at)}{step.seconds !== null && ` · ${duration(step.seconds)}`}</span>
              <svg className="run-step-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>
            </button>
            <div className="run-step-body" id={panelId} hidden={!expanded}>{expanded && <StepBody step={step}/>}</div>
          </li>;
        })}</ol> : <p className="run-step-note">Waiting for worker activity.</p>}
        <details className="run-raw"><summary><span className="when-closed">Show raw log</span><span className="when-open">Hide raw log</span> ({run.events.length} events)</summary>
          <ol>{run.events.map(event => <li key={event.id}><strong>{event.kind}</strong> <span>Attempt {event.attempt} · {new Date(event.created_at).toLocaleString()}</span><pre>{event.message}</pre></li>)}</ol>
        </details>
      </section>
      </div>
      <div className="run-aside">
        {pullRequest && <PullRequestAside pullRequest={pullRequest} url={pr?.message}/>}
        <Card title="Details"><dl className="run-details">{(details ?? []).map(item => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl></Card>
      </div>
    </div>
  </Page>;
}
