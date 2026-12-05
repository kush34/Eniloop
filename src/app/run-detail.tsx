import type { ReactNode } from 'react';
import { Card, Page, StatusPill, type Tone } from '../components/ui';
import { isPullRequestUrl, threadState } from '../lib/threads';
import type { ExecutionRun as Run } from '../lib/execution-data';
import { formatRunLogs } from '../lib/run-logs';
import { CopyRunLogs } from './copy-run-logs';
type RunEvent = Run['events'][number];
type Step = { key: string; title: string; tone: 'ok' | 'error' | 'pr' | 'wait'; at: Date; seconds: number | null; events: RunEvent[] };

const titles: Record<string, string> = {
  progress: 'Inspected repository', plan: 'Wrote implementation plan', agent: 'Ran coding agent', diff: 'Produced diff', pull_request: 'Opened pull request',
  check: 'Ran verification', replay: 'Replay verdict', rules: 'Applied approved rules', approval: 'Approval requested', approved: 'Approved', rejected: 'Rejected',
  step: 'Workflow step', error: 'Error', stopped: 'Stopped', steer: 'Instruction added',
};
const hidden = new Set(['step_id', 'steer_ready', 'handoff']);
const time = (date: Date) => new Date(date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const duration = (seconds: number) => seconds >= 60 ? `${Math.floor(seconds / 60)}m ${String(Math.round(seconds % 60)).padStart(2, '0')}s` : `${Math.round(seconds)}s`;
const statusTone = (tone: string): Tone => tone === 'success' ? 'success' : tone === 'danger' ? 'danger' : 'neutral';

/** Consecutive events of one kind form a single step. */
export function groupSteps(events: RunEvent[], finishedAt?: Date): Step[] {
  const steps: Step[] = [];
  for (const event of events.filter(item => !hidden.has(item.kind))) {
    const last = steps.at(-1);
    if (last && last.events[0].kind === event.kind && event.kind === 'progress') { last.events.push(event); continue; }
    steps.push({
      key: event.id, title: titles[event.kind] ?? event.kind, at: new Date(event.created_at), seconds: null, events: [event],
      tone: event.kind === 'error' || event.kind === 'rejected' ? 'error' : event.kind === 'pull_request' ? 'pr' : event.kind === 'approval' ? 'wait' : 'ok',
    });
  }
  steps.forEach((step, index) => {
    const next = steps[index + 1]?.at ?? finishedAt;
    if (next) step.seconds = Math.max(0, (next.getTime() - step.at.getTime()) / 1000);
  });
  return steps;
}

export function parseDiff(message: string) {
  const files: { name: string; added: number; removed: number; lines: { type: '+' | '-' | ' '; text: string }[] }[] = [];
  for (const line of message.split('\n')) {
    const header = line.match(/^diff --git a\/(.+?) b\/(.+)$/) ?? line.match(/^\+\+\+ b\/(.+)$/);
    if (header && line.startsWith('diff')) { files.push({ name: header[2], added: 0, removed: 0, lines: [] }); continue; }
    if (/^(index |--- |\+\+\+ |new file|deleted file|similarity)/.test(line)) continue;
    if (!files.length) files.push({ name: 'Changes', added: 0, removed: 0, lines: [] });
    const file = files.at(-1)!;
    if (line.startsWith('+')) { file.added++; file.lines.push({ type: '+', text: line.slice(1) }); }
    else if (line.startsWith('-')) { file.removed++; file.lines.push({ type: '-', text: line.slice(1) }); }
    else if (line.startsWith('@@') || line.trim()) file.lines.push({ type: ' ', text: line });
  }
  return files.filter(file => file.lines.length);
}

const Check = () => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>;
const Cross = () => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>;
const Branch = () => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true"><circle cx="6" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/><path d="M6 8v8M18 16V9a3 3 0 0 0-3-3h-3"/></svg>;

function StepBody({ step }: { step: Step }) {
  const first = step.events[0];
  if (first.kind === 'plan') return <div className="run-plan"><strong>Implementation plan</strong><p>{first.message}</p></div>;
  if (first.kind === 'diff') {
    const files = parseDiff(first.message);
    return files.length ? <div className="run-diff">{files.map((file, index) => <div key={index}>
      <div className="run-diff-file"><span>{file.name}</span><span><b className="run-add">+{file.added}</b> <b className="run-del">−{file.removed}</b></span></div>
      {file.lines.map((line, row) => <div key={row} className={`run-diff-line run-diff-${line.type === '+' ? 'add' : line.type === '-' ? 'del' : 'ctx'}`}>{line.type === ' ' ? '  ' : `${line.type} `}{line.text}</div>)}
    </div>)}</div> : <p className="run-step-note">{first.message}</p>;
  }
  if (first.kind === 'pull_request') return isPullRequestUrl(first.message)
    ? <p className="run-step-note"><a href={first.message} target="_blank" rel="noreferrer">{first.message.replace('https://github.com/', '').replace('/pull/', '#')}</a></p>
    : <p className="run-step-note">{first.message}</p>;
  return <>{step.events.map(event => <p key={event.id} className="run-step-note">{event.message.length > 400 ? `${event.message.slice(0, 400)}…` : event.message}</p>)}</>;
}

export function RunDetail({ run, extras, actions, details }: { run: Run; extras?: ReactNode; actions?: ReactNode; details?: { label: string; value: ReactNode }[] }) {
  const state = threadState(run);
  const live = ['queued', 'inspecting', 'awaiting_approval'].includes(run.status);
  const last = run.events.at(-1);
  const created = new Date(run.created_at);
  const finished = live || !last ? undefined : new Date(last.created_at);
  const steps = groupSteps(run.events, finished);
  const pr = run.events.findLast(event => event.kind === 'pull_request' && isPullRequestUrl(event.message));
  const diffs = run.events.filter(event => event.kind === 'diff').flatMap(event => parseDiff(event.message));
  const added = diffs.reduce((sum, file) => sum + file.added, 0), removed = diffs.reduce((sum, file) => sum + file.removed, 0);
  const attempt = run.events.reduce((max, event) => Math.max(max, event.attempt), 1);
  const logs = formatRunLogs(run.events);
  const took = finished ? duration((finished.getTime() - created.getTime()) / 1000) : '—';
  const inspected = run.events.filter(event => event.kind === 'progress').length;
  const meta = [run.issue_number === null ? 'Task' : `Issue #${run.issue_number}`, run.model, `Started ${created.toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`, finished && `Took ${took}`].filter(Boolean);
  return <Page>
    <div className="run-head">
      <div className="run-head-main">
        <div className="run-head-status"><StatusPill solid tone={statusTone(state.tone)}>{state.label}</StatusPill><span>Run #{run.id} · Attempt {attempt}</span></div>
        <h1>{run.title || 'Task'}</h1>
        <div className="run-meta">{meta.map((item, index) => <span key={index}>{item}</span>)}</div>
      </div>
      <div className="run-head-actions"><CopyRunLogs logs={logs} disabled={!run.events.length}/>{actions}{pr && <a className="ui-btn ui-btn-primary ui-btn-md" href={pr.message} target="_blank" rel="noreferrer">View pull request #{pr.message.split('/').pop()} ↗</a>}</div>
    </div>
    <dl className="run-stats">
      <div><dt>Progress notes</dt><dd>{inspected}</dd></div>
      <div><dt>Lines changed</dt><dd>{diffs.length} file{diffs.length === 1 ? '' : 's'} <span className="run-add">+{added}</span> <span className="run-del">−{removed}</span></dd></div>
      <div><dt>Steps</dt><dd>{steps.length}</dd></div>
      <div><dt>Duration</dt><dd>{took}</dd></div>
    </dl>
    {extras}
    <div className="run-columns">
      <section className="run-timeline" aria-label="Timeline">
        <div className="run-timeline-head"><h2>Timeline</h2><span className="run-live"><span className="ui-dot"/>{live ? 'Running · updates automatically' : 'Finished · live updates off'}</span></div>
        {steps.length ? <ol>{steps.map(step => <li key={step.key}>
          <span className={`run-marker run-marker-${step.tone}`}>{step.tone === 'error' ? <Cross/> : step.tone === 'pr' ? <Branch/> : <Check/>}</span>
          <div><div className="run-step-title">{step.title}</div><StepBody step={step}/></div>
          <span className="run-step-time">{time(step.at)}{step.seconds !== null && ` · ${duration(step.seconds)}`}</span>
        </li>)}</ol> : <p className="run-step-note">Waiting for worker activity.</p>}
        <details className="run-raw"><summary><span className="when-closed">Show raw log</span><span className="when-open">Hide raw log</span> ({run.events.length} events)</summary>
          <ol>{run.events.map(event => <li key={event.id}><strong>{event.kind}</strong> <span>Attempt {event.attempt} · {new Date(event.created_at).toLocaleString()}</span><pre>{event.message}</pre></li>)}</ol>
        </details>
      </section>
      <div className="run-aside">
        <Card title="Details"><dl className="run-details">{(details ?? []).map(item => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl></Card>
      </div>
    </div>
  </Page>;
}
