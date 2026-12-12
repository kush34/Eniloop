import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Columns2, Ellipsis, Rows2 } from 'lucide-react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Button, Card, Page, StatusPill, type Tone } from '../components/ui';
import { isPullRequestUrl, liveSeconds, runWorking, threadState } from '../lib/threads';
import type { ExecutionRun as Run } from '../lib/execution-data';
import { formatRunLogs, visibleRunEvents } from '../lib/run-logs';
import { useDeveloperMode } from './developer-mode';
import { useDemoMode } from './demo-mode';
import { SieModelBadge } from '../components/sie-model-badge';
import { modelLabel } from '../lib/model-options';
import { parseUnifiedDiff, sideBySideLines, type DiffLine } from '../lib/unified-diff';
import { CopyRunLogs } from './copy-run-logs';
import type { PullRequestView } from '../lib/github';
type RunEvent = Run['events'][number];
type Step = { key: string; kind: string; title: string; tone: 'ok' | 'error' | 'pr' | 'wait'; at: Date; seconds: number | null; events: RunEvent[] };

const titles: Record<string, string> = {
  progress: 'Inspected repository', plan: 'Wrote implementation plan', agent: 'Ran coding agent', diff: 'Produced diff', pull_request: 'Opened pull request',
  check: 'Ran verification', replay: 'Replay verdict', rules: 'Applied approved rules', approval: 'Approval requested', approved: 'Approved', rejected: 'Rejected',
  step: 'Workflow step', error: 'Error', stopped: 'Stopped', steer: 'Instruction added',
  sandbox: 'Sandbox setup', agent_progress: 'Coding agent activity', agent_diagnostic: 'Agent diagnostic', agent_trace: 'Agent debug record', publish: 'Publishing changes',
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
export const modelName = (model: string) => model.split('/').pop()?.replace(/[-_]/g, ' ') ?? model;
const time = (date: Date) => new Date(date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const duration = (seconds: number) => seconds >= 60 ? `${Math.floor(seconds / 60)}m ${String(Math.round(seconds % 60)).padStart(2, '0')}s` : `${Math.round(seconds)}s`;
// Re-renders every second while `active`, so a running run shows a ticking clock.
function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}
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
      tone: event.kind === 'error' || event.kind === 'agent_diagnostic' || event.kind === 'rejected' ? 'error' : event.kind === 'pull_request' ? 'pr' : event.kind === 'approval' ? 'wait' : 'ok',
    });
  }
  steps.forEach((step, index) => {
    const next = steps[index + 1]?.at ?? finishedAt;
    if (next) step.seconds = Math.max(0, (next.getTime() - step.at.getTime()) / 1000);
  });
  return steps;
}

const Check = () => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true"><path pathLength="1" d="M5 12l5 5 9-10"/></svg>;
const Cross = () => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>;
const Branch = () => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true"><circle cx="6" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/><path d="M6 8v8M18 16V9a3 3 0 0 0-3-3h-3"/></svg>;

function StepMarker({ active, requestingModel, model, step }: { active: boolean; requestingModel: boolean; model: string | null; step: Step }) {
  const wasActive = useRef(active);
  const [completing, setCompleting] = useState(false);
  useEffect(() => {
    if (wasActive.current && !active && step.tone === 'ok' && step.kind !== 'stopped' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) setCompleting(true);
    wasActive.current = active;
  }, [active, step.kind, step.tone]);
  if (requestingModel && model) return <span className="run-model-marker" aria-hidden="true"><SieModelBadge model={model}/></span>;
  return <span aria-hidden="true" className={`run-marker run-marker-${active ? 'wait' : step.kind === 'stopped' ? 'stop' : step.tone}${completing ? ' run-marker-completing' : ''}`} onAnimationEnd={event => { if (event.target === event.currentTarget) setCompleting(false); }}>{active || step.tone === 'wait' ? <span className="ui-dot"/> : step.kind === 'stopped' ? <span className="run-stop-square"/> : step.tone === 'error' ? <Cross/> : step.tone === 'pr' ? <Branch/> : <Check/>}</span>;
}

function StepBody({ step, newEvents }: { step: Step; newEvents?: ReadonlySet<string> }) {
  const first = step.events[0];
  if (first.kind === 'plan') return <div className="run-plan"><strong>Implementation plan</strong><div className="run-markdown"><Markdown remarkPlugins={[remarkGfm]}>{first.message}</Markdown></div></div>;
  if (first.kind === 'agent') return <div className="run-markdown"><Markdown remarkPlugins={[remarkGfm]}>{first.message}</Markdown></div>;
  if (first.kind === 'diff') return <p className="run-step-note">Open Diff to view the changes.</p>;
  if (first.kind === 'pull_request') return isPullRequestUrl(first.message)
    ? <p className="run-step-note"><a href={first.message} target="_blank" rel="noreferrer">{first.message.replace('https://github.com/', '').replace('/pull/', '#')}</a></p>
    : <p className="run-step-note">{first.message}</p>;
  return <>{step.events.map(event => <p key={event.id} className={`run-step-note${newEvents?.has(event.id) ? ' run-log-enter' : ''}`}>{event.message}</p>)}</>;
}

function StepLogs({ step, latest, arriving, onFollowingChange }: { step: Step; latest: boolean; arriving: ReadonlySet<string>; onFollowingChange: (following: boolean) => void }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const following = useRef(latest);
  const seen = useRef(new Set(step.events.map(event => event.id)));
  const previousContent = useRef<string | null>(null);
  const programmaticScroll = useRef(false);
  const scrollTimer = useRef<number | undefined>(undefined);
  const newEvents = new Set(step.events.filter(event => arriving.has(event.id) || !seen.current.has(event.id)).map(event => event.id));
  const [awayFromBottom, setAwayFromBottom] = useState(false);
  const content = step.events.map(event => event.message).join('\n');

  useEffect(() => { for (const event of step.events) seen.current.add(event.id); }, [step.events]);
  useEffect(() => () => window.clearTimeout(scrollTimer.current), []);
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (latest && following.current && element) {
      const smooth = previousContent.current !== null && previousContent.current !== content && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (smooth) {
        programmaticScroll.current = true;
        window.clearTimeout(scrollTimer.current);
        element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' });
        scrollTimer.current = window.setTimeout(() => { programmaticScroll.current = false; }, 500);
      } else element.scrollTop = element.scrollHeight;
    }
    previousContent.current = content;
  }, [content, latest]);

  function seeLatest() {
    const element = scrollRef.current;
    following.current = true;
    programmaticScroll.current = false;
    if (element) element.scrollTop = element.scrollHeight;
    setAwayFromBottom(false);
    onFollowingChange(true);
  }

  return <div className="run-step-content"><div className="run-step-log">
    <div className="run-step-scroll" ref={scrollRef} tabIndex={0}
      onPointerDown={() => { programmaticScroll.current = false; }}
      onWheel={() => { programmaticScroll.current = false; }}
      onTouchStart={() => { programmaticScroll.current = false; }}
      onKeyDown={event => { if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) programmaticScroll.current = false; }}
      onScroll={event => {
      if (programmaticScroll.current) return;
      const element = event.currentTarget;
      const atBottom = element.scrollHeight - element.scrollTop - element.clientHeight <= 4;
      following.current = atBottom;
      setAwayFromBottom(!atBottom);
      if (latest) onFollowingChange(atBottom);
    }}><StepBody step={step} newEvents={latest ? newEvents : undefined}/></div>
    {latest && awayFromBottom && <button type="button" className="run-latest-logs" onClick={seeLatest}>See latest logs ↓</button>}
  </div><CopyRunLogs logs={content} disabled={false} label={`${step.title} step`}/></div>;
}

const diffClass = (type: string) => type === '+' ? 'add' : type === '-' ? 'del' : 'ctx';

function DiffRatio({ added, removed }: { added: number; removed: number }) {
  const total = added + removed;
  const green = total ? Math.round(added / total * 5) : 0;
  return <span className="run-diff-ratio" aria-hidden="true">{[0, 1, 2, 3, 4].map(i => <i key={i} className={total === 0 ? '' : i < green ? 'add' : 'del'}/>)}</span>;
}

function SplitLine({ line, side }: { line: DiffLine | null; side: 'old' | 'new' }) {
  return <div className={`run-diff-split-line${line ? ` run-diff-${diffClass(line.type)}` : ''}`}>
    <span className="run-diff-number">{line ? (side === 'old' ? line.oldLine : line.newLine) : ''}</span>
    <span className="run-diff-marker">{line?.type === '-' ? '−' : line?.type === '+' ? '+' : ''}</span><span className="run-diff-text">{line?.text}</span>
  </div>;
}

function DiffFileView({ file, split }: { file: ReturnType<typeof parseUnifiedDiff>[number]; split: boolean }) {
  return <details className="run-diff-file" open>
    <summary><span className="run-diff-name">{file.name}</span><span className="run-diff-counts"><b className="run-add">+{file.added}</b><b className="run-del">−{file.removed}</b><DiffRatio added={file.added} removed={file.removed}/></span></summary>
    {file.binary ? <p className="run-diff-binary">Binary file changed.</p> : file.hunks.map((hunk, hunkIndex) =>
      <details key={hunkIndex} className="run-diff-hunk-group" open>
        <summary className="run-diff-hunk">{hunk.header}</summary>
        {split ? <div className="run-diff-split">{sideBySideLines(hunk.lines).map(([oldLine, newLine], row) => <div className="run-diff-split-row" key={row}><SplitLine line={oldLine} side="old"/><SplitLine line={newLine} side="new"/></div>)}</div> : hunk.lines.map((line, row) => <div key={row} className={`run-diff-line run-diff-${diffClass(line.type)}`}>
          <span className="run-diff-number">{line.oldLine ?? ''}</span><span className="run-diff-number">{line.newLine ?? ''}</span>
          <span className="run-diff-marker">{line.type === '-' ? '−' : line.type === '+' ? '+' : ''}</span><span className="run-diff-text">{line.text}</span>
        </div>)}
      </details>)}
  </details>;
}

function Changes({ files }: { files: ReturnType<typeof parseUnifiedDiff> }) {
  const [split, setSplit] = useState(false);
  const [selectedName, setSelectedName] = useState<string>();
  const selected = files.find(file => file.name === selectedName) ?? files[0];
  const added = files.reduce((total, file) => total + file.added, 0);
  const removed = files.reduce((total, file) => total + file.removed, 0);
  return <section className="run-changes" aria-labelledby="run-changes-title">
    <div className="run-changes-head">
      <div><h2 id="run-changes-title">Changes</h2><p>Compared with the pinned default branch</p></div>
      <div className="run-diff-controls"><span>{files.length} file{files.length === 1 ? '' : 's'} <b className="run-add">+{added}</b> <b className="run-del">−{removed}</b></span><div className="run-diff-mode" role="group" aria-label="Diff view"><button type="button" aria-label="Unified" title="Unified" aria-pressed={!split} onClick={() => setSplit(false)}><Rows2 size={16} aria-hidden="true"/></button><button type="button" aria-label="Side by side" title="Side by side" aria-pressed={split} onClick={() => setSplit(true)}><Columns2 size={16} aria-hidden="true"/></button></div></div>
    </div>
    {selected ? <div className="run-diff-browser">
      <nav className="run-diff-files" aria-label="Changed files"><div className="run-diff-files-title">Changed files <span>{files.length}</span></div>
        {files.map((file, index) => <button type="button" key={`${file.name}:${index}`} title={file.name} aria-pressed={file === selected} onClick={() => setSelectedName(file.name)}><span>{file.name}</span><span className="run-diff-file-counts"><b className="run-add">+{file.added}</b> <b className="run-del">−{file.removed}</b></span></button>)}
      </nav>
      <div className="run-diff" key={selected.name}><DiffFileView file={selected} split={split}/></div>
    </div> : <p className="run-step-note">No changes available.</p>}
  </section>;
}

const checkLabel = { passed: 'Passed', failed: 'Failed', running: 'Running', queued: 'Queued' } as const;
const mergeLabel: Record<PullRequestView['mergeStatus'], string> = {
  merged: 'Merged', closed: 'Closed without merging', draft: 'Draft', clean: 'Ready to merge',
  conflicts: 'Merge conflicts', blocked: 'Requirements pending', behind: 'Branch is behind',
  unstable: 'Checks pending or failing', unmergeable: 'Cannot merge', unknown: 'Unavailable or still calculating',
};

function PullRequestAside({ pullRequest, url }: { pullRequest: PullRequestView; url?: string }) {
  const { checks } = pullRequest;
  const passed = checks.filter(check => check.status === 'passed').length;
  const running = checks.filter(check => check.status === 'running' || check.status === 'queued').length;
  const failed = checks.filter(check => check.status === 'failed').length;
  return <>
    <Card title="Pull request"><div className="run-pr-card">
      <a href={url} target="_blank" rel="noreferrer"><strong>{pullRequest.title || 'Pull request'} #{pullRequest.number}</strong></a>
      {pullRequest.head && <span className="run-pr-branch">{pullRequest.head} → {pullRequest.base}</span>}
      <span className="run-pr-merge-status">Merge status: <strong>{mergeLabel[pullRequest.mergeStatus] ?? mergeLabel.unknown}</strong></span>
      <span>{checks.length ? `${passed} of ${checks.length} checks passed${failed ? ` · ${failed} failed` : ''}${running ? ` · ${running} running` : ''}` : 'No checks reported'}</span>
    </div></Card>
    <Card title="CI workflows"><div className="run-ci">
      <p className="run-ci-head"><span>on push · {pullRequest.headSha.slice(0, 7)}</span></p>
      {checks.length ? <ul className="run-checks">{checks.map(check => <li key={check.id}>
        <span className={`run-check-mark run-check-${check.status}`} aria-hidden="true">{check.status === 'passed' ? '✓' : check.status === 'failed' ? '✕' : '●'}</span>
        {check.url ? <a href={check.url} target="_blank" rel="noreferrer">{check.name}</a> : <span>{check.name}</span>}
        <span className={`run-check-state run-check-${check.status}`}>{check.status === 'running' || check.status === 'queued' || check.status === 'failed' ? checkLabel[check.status] : check.duration !== null ? duration(check.duration) : checkLabel[check.status]}</span>
      </li>)}</ul> : <p className="run-step-note">No CI checks found.</p>}
    </div></Card>
  </>;
}

function DemoReplay({ run, steps, onClose }: { run: Run; steps: Step[]; onClose: () => void }) {
  const [count, setCount] = useState(1);
  const [playing, setPlaying] = useState(true);
  const finished = count >= steps.length;
  useEffect(() => {
    if (!playing || finished) return;
    const timer = window.setInterval(() => setCount(value => Math.min(value + 1, steps.length)), 45000 / Math.max(steps.length - 1, 1));
    return () => window.clearInterval(timer);
  }, [playing, finished, steps.length]);
  const state = threadState(run);
  const pr = run.events.findLast(event => event.kind === 'pull_request' && isPullRequestUrl(event.message));
  return <Page>
    <div className="run-head"><div className="run-head-main"><div className="run-head-status"><StatusPill solid tone="accent">Recorded demo replay</StatusPill><span>Run #{run.id}</span></div><h1>{run.title || 'Task'}</h1><p className="run-step-note">Replaying recorded activity at an accelerated pace. No agent is running.</p></div>
      <div className="run-head-actions"><Button onClick={onClose}>Exit replay</Button></div></div>
    <section className="run-timeline" aria-label="Demo replay timeline">
      <div className="run-timeline-head"><h2>Recorded timeline</h2><div className="run-timeline-actions">
        {!finished && <><Button onClick={() => setPlaying(value => !value)}>{playing ? 'Pause' : 'Resume'}</Button><Button onClick={() => setCount(steps.length)}>Show outcome</Button></>}
        {finished && <Button onClick={() => { setCount(1); setPlaying(true); }}>Replay again</Button>}
      </div></div>
      <ol className="demo-replay-steps">{steps.slice(0, count).map(step => <li key={step.key}><strong>{step.title}</strong><StepBody step={step}/></li>)}</ol>
      {finished && <div className="demo-replay-outcome" role="status"><h2>Recorded outcome: {state.label}</h2>{pr && <p><a href={pr.message} target="_blank" rel="noreferrer">View recorded pull request ↗</a></p>}<Button onClick={onClose}>View full execution and diff</Button></div>}
    </section>
  </Page>;
}

export function RunDetail({ run, extras, actions, details, pullRequest, onRefresh, refreshing, refreshFailed }: {
  run: Run; extras?: ReactNode; actions?: ReactNode; details?: { label: string; value: ReactNode }[];
  pullRequest?: PullRequestView | null;
  onRefresh: () => void; refreshing: boolean; refreshFailed: boolean;
}) {
  const [showDiff, setShowDiff] = useState(false);
  const developerMode = useDeveloperMode();
  const seenRunEvents = useRef(new Set(run.events.map(event => event.id)));
  const arrivingEvents = new Set(run.events.filter(event => !seenRunEvents.current.has(event.id)).map(event => event.id));
  useEffect(() => { for (const event of run.events) seenRunEvents.current.add(event.id); }, [run.events]);
  const demoMode = useDemoMode();
  const [replaying, setReplaying] = useState(false);
  const visibleEvents = visibleRunEvents(run.events, developerMode);
  const state = threadState(run);
  const live = ['queued', 'inspecting', 'awaiting_approval'].includes(run.status);
  const last = run.events.at(-1);
  const created = new Date(run.created_at);
  const finished = live || !last ? undefined : new Date(last.created_at);
  const now = useNow(runWorking(run.status));
  const steps = groupSteps(visibleEvents, finished);
  const latestStep = steps.at(-1);
  const attempts = [...new Set(steps.map(step => step.events[0].attempt))].map(number => {
    const own = steps.filter(step => step.events[0].attempt === number);
    return { attempt: number, steps: own, stop: own.find(step => step.kind === 'stopped'), opened: own.some(step => step.kind === 'pull_request') };
  });
  const latestKey = latestStep?.key;
  const [selection, setSelection] = useState<{ openKey: string | null }>();
  const [collapsedState, setCollapsedState] = useState<{ runId: Run['id']; attempts: number[] }>({ runId: run.id, attempts: [] });
  const collapsedAttempts = collapsedState.runId === run.id ? collapsedState.attempts : [];
  const openKey = selection ? selection.openKey : latestKey;
  const pr = run.events.findLast(event => event.kind === 'pull_request' && isPullRequestUrl(event.message));
  const diff = run.events.findLast(event => event.kind === 'diff');
  const diffs = diff ? parseUnifiedDiff(diff.message) : [];
  const added = diffs.reduce((sum, file) => sum + file.added, 0), removed = diffs.reduce((sum, file) => sum + file.removed, 0);
  const attempt = run.events.reduce((max, event) => Math.max(max, event.attempt), 1);
  const stoppedAttempts = new Set(run.events.filter(event => event.kind === 'stopped').map(event => event.attempt)).size;
  const logs = formatRunLogs(visibleEvents);
  const took = finished ? duration((finished.getTime() - created.getTime()) / 1000) : live ? duration(liveSeconds(run, now)) : '—';
  const progressNotes = run.events.filter(event => progressKinds.has(event.kind)).length;
  const usedModel = run.events.some(event => event.kind === 'agent' || /waiting for sie|asking sie for a final report|generating an implementation plan with sie|running the sie coding agent/i.test(event.message));
  const meta = [run.issue_number === null ? 'Task' : `Issue #${run.issue_number}`, run.model && modelName(run.model), `Started ${created.toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`, finished ? `Took ${took}` : live && `${runWorking(run.status) ? 'Running for' : 'Paused after'} ${took}`].filter(Boolean);
  function openRawLogs(download: boolean) {
    const url = URL.createObjectURL(new Blob([formatRunLogs(run.events)], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    if (download) link.download = `run-${run.id}-logs.txt`;
    else { link.target = '_blank'; link.rel = 'noopener'; }
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  if (demoMode && replaying && !live && steps.length) return <DemoReplay key={run.id} run={run} steps={steps} onClose={() => setReplaying(false)}/>;
  return <Page>
    <div className="run-head">
      <div className="run-head-main">
        <div className="run-head-status"><StatusPill solid tone={pr ? 'accent' : statusTone(state.tone)}>{state.label}</StatusPill><span>Run #{run.id} · Attempt {attempt}</span></div>
        <h1>{run.title || 'Task'}</h1>
        <div className="run-meta">{meta.map((item, index) => <span key={index}>{item}</span>)}</div>
      </div>
      <div className="run-head-actions">{demoMode && !live && steps.length > 0 && <Button onClick={() => setReplaying(true)}>Play demo replay</Button>}<CopyRunLogs logs={logs} disabled={!visibleEvents.length}/><Button className="run-icon-btn" onClick={onRefresh} disabled={refreshing} aria-label={refreshing ? 'Refreshing timeline' : 'Refresh timeline'} title={refreshing ? 'Refreshing…' : 'Refresh'}><svg className={refreshing ? 'run-spin' : undefined} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/></svg></Button><details className="run-log-menu" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }} onKeyDown={event => { if (event.key === 'Escape') { event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus(); } }}><summary className="ui-btn ui-btn-secondary ui-btn-md run-icon-btn" aria-label="Log options" title="Log options"><Ellipsis size={16} aria-hidden="true"/></summary><div className="run-log-menu-items"><button type="button" onClick={event => { openRawLogs(false); event.currentTarget.closest('details')!.open = false; }}>View raw logs ({run.events.length} events) ↗</button><button type="button" onClick={event => { openRawLogs(true); event.currentTarget.closest('details')!.open = false; }}>Download logs ↓</button></div></details>{actions}{pr && <a className="ui-btn ui-btn-primary ui-btn-md run-view-pr" href={pr.message} target="_blank" rel="noreferrer">View pull request #{pr.message.split('/').pop()} ↗</a>}</div>
    </div>
    <dl className="run-stats">
      <div><dt>Changes</dt><dd>{diffs.length} file{diffs.length === 1 ? '' : 's'} <span className="run-add">+{added}</span> <span className="run-del">−{removed}</span></dd></div>
      <div><dt>Attempts</dt><dd>{attempt}{stoppedAttempts > 0 && <small> · {stoppedAttempts} stopped</small>}</dd></div>
      <div><dt>Steps · notes</dt><dd>{steps.length}<small> · {progressNotes} notes</small></dd></div>
      <div><dt>Duration</dt><dd>{took}</dd></div>
    </dl>
    <div className="run-layout"><div className="run-main">
    {showDiff ? <Changes files={diffs}/> : <>
    {extras}
      <section className="run-timeline" aria-label="Timeline">
        <div className="run-timeline-head">
          <h2>Timeline</h2>
          <div className="run-timeline-actions">
            {latestKey && (openKey !== latestKey || collapsedAttempts.includes(latestStep.events[0].attempt)) && <button type="button" className="run-latest-logs" onClick={() => { setSelection(undefined); setCollapsedState({ runId: run.id, attempts: collapsedAttempts.filter(number => number !== latestStep.events[0].attempt) }); }}>See latest logs ↓</button>}
            <span className="run-live"><span className="ui-dot"/>{live ? 'Updates automatically' : 'Finished'}</span>
          </div>
        </div>
        {refreshFailed && <p className="run-step-note" role="alert">Unable to refresh the timeline. Try again.</p>}
        {steps.length ? <div className="run-attempts">{attempts.map(group => {
          const stopped = group.stop !== undefined && group.attempt < attempt;
          const span = group.steps.length ? (group.stop?.at ?? finished ?? new Date(group.steps.at(-1)!.at)).getTime() - group.steps[0].at.getTime() : 0;
          const expanded = !collapsedAttempts.includes(group.attempt);
          const attemptId = `run-${run.id}-attempt-${group.attempt}`;
          return <div key={group.attempt} className={`run-attempt${stopped ? ' run-attempt-stopped' : ''}`}>
            <button type="button" className="run-attempt-head" aria-expanded={expanded} aria-controls={attemptId} onClick={() => setCollapsedState({ runId: run.id, attempts: expanded ? [...collapsedAttempts, group.attempt] : collapsedAttempts.filter(number => number !== group.attempt) })}>
              <span>Attempt {group.attempt}</span>
              {stopped ? <span className="run-attempt-warn">Stopped after {duration(span / 1000)}</span> : group.opened ? <span className="run-attempt-ok">Opened PR in {duration(span / 1000)}</span> : null}
              <svg className="run-attempt-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>
            </button>
            <ol id={attemptId} hidden={!expanded}>{group.steps.map(step => {
              const expanded = !stopped && openKey === step.key;
              const active = run.status === 'inspecting' && step === latestStep && (progressKinds.has(step.kind) || step.kind === 'step');
              const panelId = `run-${run.id}-step-${step.key}`;
              const requestingModel = active && !!run.model && /waiting for sie|asking sie for a final report|generating an implementation plan with sie/i.test(step.events.at(-1)?.message ?? '');
              const marker = <StepMarker active={active} requestingModel={requestingModel} model={run.model} step={step}/>;
              const when = <span className="run-step-time">{time(step.at)}{step.seconds !== null && ` · ${duration(step.seconds)}`}</span>;
              if (stopped) return <li key={step.key} className="run-step-compact">
                {marker}
                <span className="run-step-title">{step.kind === 'stopped' ? `Stopped by user — retried as Attempt ${group.attempt + 1}` : step.title}</span>{when}
              </li>;
              return <li key={step.key}>
                <button type="button" className="run-step-toggle" aria-expanded={expanded} aria-controls={panelId}
                  onClick={() => setSelection(!expanded && step.key === latestKey ? undefined : { openKey: expanded ? null : step.key })}>
                  {marker}
                  <span className="run-step-title">{step.title}{active && <span className="sr-only"> in progress</span>}</span>
                  {when}
                  <svg className="run-step-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>
                </button>
                <div className="run-step-body" id={panelId} hidden={!expanded}>{expanded && <StepLogs step={step} latest={step.key === latestKey} arriving={arrivingEvents} onFollowingChange={following => setSelection(current => following ? (current?.openKey === step.key ? undefined : current) : (current?.openKey === step.key ? current : { openKey: step.key }))}/>}</div>
              </li>;
            })}</ol>
          </div>;
        })}</div> : <p className="run-step-note">Waiting for worker activity.</p>}
        {!live && usedModel && run.model && <div className="run-model-attribution"><SieModelBadge model={run.model}/><span>Model <strong>{modelLabel(run.model)}</strong> via Superlinked SIE</span></div>}
      </section></>}
      </div>
      <div className="run-aside">
        <button type="button" className="run-diff-tab" aria-pressed={showDiff} onClick={() => setShowDiff(open => !open)}><span>{showDiff ? '← Timeline' : 'Diff'}</span><span>{diffs.length} file{diffs.length === 1 ? '' : 's'} · <b className="run-add">+{added}</b> <b className="run-del">−{removed}</b> {showDiff ? '' : '→'}</span></button>
        {pullRequest && <PullRequestAside pullRequest={pullRequest} url={pr?.message}/>}
        <Card title="Details"><dl className="run-details">{(details ?? []).map(item => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl></Card>
      </div>
    </div>
  </Page>;
}
