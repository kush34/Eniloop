import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Activity, ArrowLeft, BookOpen, Box, Check, ChevronDown, Clock3, Columns2, Cpu, Ellipsis,
  FileDiff, FileText, Filter, Folder, GitBranch, GitPullRequest, Hash, List, MessageSquare, Pencil,
  RotateCcw, Rows2, ShieldCheck, ShieldQuestion, Square, Terminal, Upload, Workflow, X, type LucideIcon,
} from 'lucide-react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Button, Card, Page, StatusPill, type Tone } from '../components/ui';
import { isPullRequestUrl, liveSeconds, runWorking, threadState } from '../lib/threads';
import type { ExecutionRun as Run } from '../lib/execution-data';
import { formatRunLogs, visibleRunEvents } from '../lib/run-logs';
import { useDeveloperMode } from './developer-mode';
import { useAttemptStepOrder } from './attempt-step-order';
import { SieModelBadge } from '../components/sie-model-badge';
import { modelLabel } from '../lib/model-options';
import { parseUnifiedDiff, sideBySideLines, type DiffFile, type DiffLine } from '../lib/unified-diff';
import { CopyRunLogs } from './copy-run-logs';
import type { PullRequestView } from '../lib/github';
import { readWorkspaceChanges, workspaceChangesKind, type WorkspaceChanges } from '../worker/runtime/workspace-changes';
type RunEvent = Run['events'][number];
type Step = { key: string; kind: string; title: string; tone: 'ok' | 'error' | 'pr' | 'wait'; at: Date; seconds: number | null; events: RunEvent[] };

const titles: Record<string, string> = {
  progress: 'Inspected repository', plan: 'Wrote implementation plan', agent: 'Ran coding agent', diff: 'Produced diff', pull_request: 'Opened pull request',
  check: 'Ran verification', replay: 'Replay verdict', rules: 'Applied approved rules', approval: 'Approval requested', approved: 'Approved', rejected: 'Rejected',
  step: 'Workflow step', classify: 'Classified PostHog error', 'github-issue': 'Created GitHub issue', error: 'Error', stopped: 'Stopped', steer: 'Instruction added',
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
const hidden = new Set(['step_id', 'steer_ready', 'handoff', workspaceChangesKind]);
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
// Owns the tick, so a working run re-renders only its duration text each second.
function LiveDuration({ run }: { run: Run }) {
  const now = useNow(runWorking(run.status));
  return duration(liveSeconds(run, now));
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

const stepIcons: Partial<Record<string, LucideIcon>> = {
  progress: BookOpen,
  sandbox: Box,
  plan: List,
  agent: Pencil,
  agent_progress: Pencil,
  agent_trace: Terminal,
  diff: FileDiff,
  publish: Upload,
  pull_request: GitPullRequest,
  check: ShieldCheck,
  replay: RotateCcw,
  rules: ShieldCheck,
  approval: ShieldQuestion,
  approved: Check,
  steer: MessageSquare,
  step: Workflow,
};

function StepMarker({ active, requestingModel, model, step }: { active: boolean; requestingModel: boolean; model: string | null; step: Step }) {
  const wasActive = useRef(active);
  const [completing, setCompleting] = useState(false);
  useEffect(() => {
    if (wasActive.current && !active && step.tone === 'ok' && step.kind !== 'stopped' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) setCompleting(true);
    wasActive.current = active;
  }, [active, step.kind, step.tone]);
  const tone = active ? 'wait' : step.kind === 'stopped' ? 'stop' : step.tone;
  const Icon = tone === 'stop' ? Square : tone === 'error' ? X : stepIcons[step.kind] ?? Activity;

  return <span aria-hidden="true" className={`run-marker run-marker-${tone}${completing ? ' run-marker-completing' : ''}`}
    onAnimationEnd={event => { if (event.target === event.currentTarget) setCompleting(false); }}>
    {requestingModel && model ? <SieModelBadge model={model}/> : <Icon size={15} strokeWidth={1.7}/>}
    {active && <span className="ui-dot run-marker-live"/>}
  </span>;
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

function SplitLine({ line, side }: { line: DiffLine | null; side: 'old' | 'new' }) {
  return <div className={`run-diff-split-line${line ? ` run-diff-${diffClass(line.type)}` : ''}`}>
    <span className="run-diff-number">{line ? (side === 'old' ? line.oldLine : line.newLine) : ''}</span>
    <span className="run-diff-marker">{line?.type === '-' ? '−' : line?.type === '+' ? '+' : ''}</span><span className="run-diff-text">{line?.text}</span>
  </div>;
}

function DiffBody({ file, split = false }: { file: DiffFile; split?: boolean }) {
  return <>
    {file.binary ? <p className="run-diff-binary">Binary file changed.</p> : file.hunks.map((hunk, hunkIndex) =>
      <details key={hunkIndex} className="run-diff-hunk-group" open>
        <summary className="run-diff-hunk">{hunk.header}</summary>
        {split ? <div className="run-diff-split">{sideBySideLines(hunk.lines).map(([oldLine, newLine], row) => <div className="run-diff-split-row" key={row}><SplitLine line={oldLine} side="old"/><SplitLine line={newLine} side="new"/></div>)}</div> : hunk.lines.map((line, row) => <div key={row} className={`run-diff-line run-diff-${diffClass(line.type)}`}>
          <span className="run-diff-number">{line.oldLine ?? ''}</span><span className="run-diff-number">{line.newLine ?? ''}</span>
          <span className="run-diff-marker">{line.type === '-' ? '−' : line.type === '+' ? '+' : ''}</span><span className="run-diff-text">{line.text}</span>
        </div>)}
      </details>)}
  </>;
}

function Changes({ files, active, onBack }: { files: DiffFile[]; active: boolean; onBack: () => void }) {
  const [split, setSplit] = useState(false);
  const [filter, setFilter] = useState('');
  const [viewed, setViewed] = useState<ReadonlySet<DiffFile>>(new Set());
  const [collapsed, setCollapsed] = useState<ReadonlySet<DiffFile>>(new Set());
  const panels = useRef(new Map<DiffFile, HTMLElement>());
  if (!active) return null;

  const query = filter.trim().toLowerCase();
  const filtered = files.filter(file => file.name.toLowerCase().includes(query));
  const allCollapsed = files.length > 0 && files.every(file => collapsed.has(file));
  const viewedCount = files.filter(file => viewed.has(file)).length;
  const added = files.reduce((total, file) => total + file.added, 0);
  const removed = files.reduce((total, file) => total + file.removed, 0);

  function jumpToFile(file: DiffFile) {
    setCollapsed(current => {
      const next = new Set(current);
      next.delete(file);
      return next;
    });
    const panel = panels.current.get(file);
    panel?.focus({ preventScroll: true });
    panel?.scrollIntoView({ block: 'start' });
  }

  return <section className="run-changes" aria-labelledby="run-changes-title">
    <div className="run-changes-head">
      <div className="run-changes-heading">
        <button type="button" className="run-back" onClick={onBack} aria-label="Back to run"><ArrowLeft size={15}/></button>
        <h1 id="run-changes-title" tabIndex={-1}>{files.length} file{files.length === 1 ? '' : 's'} changed</h1>
        <b className="run-add">+{added}</b><b className="run-del">−{removed}</b>
      </div>
      {files.length > 0 && <div className="run-diff-controls">
        <span role="status">{viewedCount} of {files.length} viewed</span>
        <progress aria-label="Files viewed" max={files.length} value={viewedCount}/>
        <div className="run-diff-mode" role="group" aria-label="Diff view">
          <button type="button" aria-pressed={!split} onClick={() => setSplit(false)}><Rows2 size={14}/> Unified</button>
          <button type="button" aria-pressed={split} onClick={() => setSplit(true)}><Columns2 size={14}/> Split</button>
        </div>
        <button type="button" className="run-back" onClick={() => setCollapsed(new Set(allCollapsed ? [] : files))}>
          {allCollapsed ? 'Expand all' : 'Collapse all'}
        </button>
      </div>}
    </div>
    {files.length ? <div className="run-diff-browser">
      <nav className="run-diff-files" aria-label="Changed files">
        <div className="run-file-filter"><Filter size={14}/><input type="search" aria-label="Filter files" placeholder="Filter files" value={filter} onChange={event => setFilter(event.target.value)}/></div>
        {filtered.map(file => <button type="button" key={files.indexOf(file)} title={file.name} onClick={() => jumpToFile(file)}>
          <span><FileDiff size={13}/> {file.name}</span>
          <span className="run-diff-file-counts"><b className="run-add">+{file.added}</b> <b className="run-del">−{file.removed}</b></span>
        </button>)}
      </nav>
      <div className="run-diff-list">
        {!filtered.length && <p className="run-step-note" role="status">No matching files.</p>}
        {filtered.map(file => {
          const index = files.indexOf(file);
          const expanded = !collapsed.has(file);
          return <article className="run-diff run-diff-file" key={index} tabIndex={-1} aria-label={file.name}
            ref={element => { if (element) panels.current.set(file, element); else panels.current.delete(file); }}>
            <div className="run-diff-file-head">
              <button type="button" className="run-diff-file-toggle" aria-expanded={expanded} aria-controls={`run-diff-body-${index}`}
                onClick={() => setCollapsed(current => {
                  const next = new Set(current);
                  if (expanded) next.add(file); else next.delete(file);
                  return next;
                })}>
                <ChevronDown size={14}/><FileDiff size={14}/><span>{file.name}</span>
              </button>
              <span className="run-diff-counts"><b className="run-add">+{file.added}</b><b className="run-del">−{file.removed}</b></span>
              <label className="run-file-viewed"><input type="checkbox" checked={viewed.has(file)}
                onChange={event => {
                  const checked = event.target.checked;
                  setViewed(current => {
                    const next = new Set(current);
                    if (checked) next.add(file); else next.delete(file);
                    return next;
                  });
                }}/> Viewed<span className="sr-only"> {file.name}</span></label>
            </div>
            <div id={`run-diff-body-${index}`} hidden={!expanded}>{expanded && <DiffBody file={file} split={split}/>}</div>
          </article>;
        })}
      </div>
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
    <details className="run-ci-disclosure"><summary><ShieldCheck size={16}/><span>{checks.length && passed === checks.length ? `All ${passed} checks passed` : 'CI workflows'}</span><ChevronDown size={14}/></summary><div className="run-ci">
      <p className="run-ci-head"><span>on push · {pullRequest.headSha.slice(0, 7)}</span></p>
      {checks.length ? <ul className="run-checks">{checks.map(check => <li key={check.id}>
        <span className={`run-check-mark run-check-${check.status}`} aria-hidden="true">{check.status === 'passed' ? '✓' : check.status === 'failed' ? '✕' : '●'}</span>
        {check.url ? <a href={check.url} target="_blank" rel="noreferrer">{check.name}</a> : <span>{check.name}</span>}
        <span className={`run-check-state run-check-${check.status}`}>{check.status === 'running' || check.status === 'queued' || check.status === 'failed' ? checkLabel[check.status] : check.duration !== null ? duration(check.duration) : checkLabel[check.status]}</span>
      </li>)}</ul> : <p className="run-step-note">No CI checks found.</p>}
    </div></details>
    <Card title="Pull request"><div className="run-pr-card">
      <a href={url} target="_blank" rel="noreferrer"><strong>{pullRequest.title || 'Pull request'} #{pullRequest.number}</strong></a>
      {pullRequest.head && <span className="run-pr-branch">{pullRequest.head} → {pullRequest.base}</span>}
      <span className="run-pr-merge-status">Merge status: <strong>{mergeLabel[pullRequest.mergeStatus] ?? mergeLabel.unknown}</strong></span>
      <span>{checks.length ? `${passed} of ${checks.length} checks passed${failed ? ` · ${failed} failed` : ''}${running ? ` · ${running} running` : ''}` : 'No checks reported'}</span>
    </div></Card>
  </>;
}

function RunRequest({ prompt }: { prompt: string }) {
  const [expanded, setExpanded] = useState(false);
  const promptId = useId();
  const lines = prompt.split(/\r\n?|\n/, 5);
  const canExpand = lines.length > 4 || prompt.length > 280;
  const preview = canExpand ? `${lines.slice(0, 4).join('\n').slice(0, 280).trimEnd()}…` : prompt;
  const fullPrompt = canExpand && expanded;

  return <div className="run-request">
    <MessageSquare size={17} aria-hidden="true"/>
    <div className="run-request-body">
      <div className="run-request-header">
        <span>You asked</span>
        {canExpand && <Button size="sm" variant="ghost" aria-expanded={fullPrompt} aria-controls={promptId} onClick={() => setExpanded(!expanded)}>
          {fullPrompt ? 'Show less' : 'Read more'}
        </Button>}
      </div>
      <div id={promptId} className={fullPrompt ? 'run-request-expanded' : undefined} tabIndex={fullPrompt ? 0 : undefined} role={fullPrompt ? 'region' : undefined} aria-label={fullPrompt ? 'Full prompt' : undefined}>
        <p>{fullPrompt ? prompt : preview}</p>
      </div>
    </div>
  </div>;
}

const fileChangeLabels = { added: 'Added', modified: 'Modified', deleted: 'Deleted' } as const;
const fileChangeTones: Record<keyof typeof fileChangeLabels, Tone> = { added: 'success', modified: 'neutral', deleted: 'danger' };

function LiveChanges({ changes, status, files, partial }: { changes?: WorkspaceChanges; status: string; files: DiffFile[]; partial: boolean }) {
  const [selectedPath, setSelectedPath] = useState<string>();
  const preview = files.find(file => file.name === selectedPath) ?? files[0];
  const count = Math.max(changes?.count ?? 0, files.length);
  return <section className="run-preview run-workspace-changes" aria-labelledby="run-workspace-heading">
    <div className="run-preview-head">
      <FileDiff size={16} aria-hidden="true"/>
      <h2 id="run-workspace-heading">{status === 'awaiting_approval' ? 'Workspace changes' : 'Live changes'}</h2>
      <div className="run-workspace-count" aria-live="polite">{(changes || preview) && `${count} ${count === 1 ? 'file' : 'files'} changed`}</div>
    </div>
    {changes && count > 0 ? <ul className="run-workspace-files" aria-label="Changed files" tabIndex={0}>
      {changes.files.map(({ path, status: fileStatus }) => {
        const label = <><FileText size={15} aria-hidden="true"/><span className="run-workspace-path" title={path}>{path}</span>
          <StatusPill tone={fileChangeTones[fileStatus]}>{fileChangeLabels[fileStatus]}</StatusPill></>;
        return <li key={path}>{files.some(file => file.name === path)
          ? <button type="button" aria-pressed={preview?.name === path} onClick={() => setSelectedPath(path)}>{label}</button>
          : label}</li>;
      })}
      {count > changes.files.length && <li className="run-workspace-more">{count - changes.files.length} more changed files</li>}
    </ul> : !preview && <p className="run-workspace-empty">{status === 'queued' ? 'Changes will appear here when the agent starts editing.' : 'No file changes reported yet.'}</p>}
    {preview && <div className="run-workspace-diff">
      <div className="run-workspace-diff-head"><code title={preview.name}>{preview.name}</code><span>{partial ? 'Partial diff preview' : 'Diff preview'}</span></div>
      <div className="run-diff" tabIndex={0} role="region" aria-label={`Diff preview for ${preview.name}`}>
        {preview.binary || preview.hunks.length ? <DiffBody key={preview.name} file={preview}/> : <p className="run-diff-binary">No text lines in this preview.</p>}
      </div>
    </div>}
  </section>;
}

export function RunDetail({ run, extras, actions, details, pullRequest, onRefresh, refreshing, refreshFailed }: {
  run: Run; extras?: ReactNode; actions?: ReactNode; details?: { label: string; value: ReactNode }[];
  pullRequest?: PullRequestView | null;
  onRefresh: () => void; refreshing: boolean; refreshFailed: boolean;
}) {
  const [showDiff, setShowDiff] = useState<boolean | null>(null);
  const diffTrigger = useRef<HTMLButtonElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (showDiff === null) return;
    const target = showDiff ? screen.current?.querySelector<HTMLElement>('h1') : diffTrigger.current;
    target?.focus({ preventScroll: true });
    if (showDiff) target?.scrollIntoView({ block: 'start' });
    else target?.scrollIntoView({ block: 'nearest' });
  }, [showDiff]);
  const developerMode = useDeveloperMode();
  const newestStepsFirst = useAttemptStepOrder() === 'newest-first';
  const seenRunEvents = useRef(new Set(run.events.map(event => event.id)));
  const arrivingEvents = new Set(run.events.filter(event => !seenRunEvents.current.has(event.id)).map(event => event.id));
  useEffect(() => { for (const event of run.events) seenRunEvents.current.add(event.id); }, [run.events]);
  const visibleEvents = visibleRunEvents(run.events, developerMode).filter(event => event.kind !== workspaceChangesKind);
  const state = threadState(run);
  const live = ['queued', 'inspecting', 'awaiting_approval'].includes(run.status);
  const last = run.events.at(-1);
  const created = new Date(run.created_at);
  const finished = live || !last ? undefined : new Date(last.created_at);
  const steps = groupSteps(visibleEvents, finished);
  const latestStep = steps.at(-1);
  const attemptNumbers = [...new Set(steps.map(step => step.events[0].attempt))].sort((a, b) => b - a);
  const attempts = attemptNumbers.map(number => {
    const own = steps.filter(step => step.events[0].attempt === number);
    return { attempt: number, steps: own, stop: own.find(step => step.kind === 'stopped'), opened: own.some(step => step.kind === 'pull_request') };
  });
  const latestKey = latestStep?.key;
  const attempt = run.events.reduce((max, event) => Math.max(max, event.attempt), 1);
  const attemptKey = `${run.id}:${attempt}`;
  const [stepSelection, setSelection] = useState<{ attemptKey: string; openKey: string | null }>();
  const selection = stepSelection?.attemptKey === attemptKey ? stepSelection : undefined;
  const [attemptOverrides, setAttemptOverrides] = useState<{ attemptKey: string; expanded: Partial<Record<number, boolean>> }>();
  const expandedAttempts = attemptOverrides?.attemptKey === attemptKey ? attemptOverrides.expanded : undefined;
  const isExpanded = (number: number) => expandedAttempts?.[number] ?? number === attempt;
  function setAttemptExpanded(number: number, expanded: boolean) {
    setAttemptOverrides({ attemptKey, expanded: { ...expandedAttempts, [number]: expanded } });
  }
  const openKey = selection ? selection.openKey : live ? latestKey : null;
  const pr = run.events.findLast(event => event.kind === 'pull_request' && isPullRequestUrl(event.message));
  const diff = run.events.findLast(event => event.kind === 'diff');
  const patch = diff?.message;
  const diffs = useMemo(() => patch ? parseUnifiedDiff(patch) : [], [patch]);
  const checks = pullRequest?.checks ?? [];
  const passed = checks.filter(check => check.status === 'passed').length;
  const added = diffs.reduce((sum, file) => sum + file.added, 0), removed = diffs.reduce((sum, file) => sum + file.removed, 0);
  const attemptChanges = live && run.status !== 'queued' ? run.events.filter(event => event.attempt === attempt && (event.kind === workspaceChangesKind || event.kind === 'diff')) : [];
  const snapshot = attemptChanges.findLast(event => event.kind === workspaceChangesKind)?.message;
  const workspaceChanges = useMemo(() => snapshot ? readWorkspaceChanges(snapshot) : undefined, [snapshot]);
  const workspacePatch = workspaceChanges?.patch;
  const previewFiles = useMemo(() => workspacePatch ? parseUnifiedDiff(workspacePatch) : [], [workspacePatch]);
  const useFinalDiff = !!diff && attemptChanges.at(-1) === diff;
  const liveFiles = useFinalDiff ? diffs : previewFiles;
  const logs = formatRunLogs(visibleEvents);
  const took = finished ? duration((finished.getTime() - created.getTime()) / 1000) : live ? <LiveDuration run={run}/> : '—';
  const usedModel = run.events.some(event => event.kind === 'agent' || /waiting for sie|asking sie for a final report|generating an implementation plan with sie|running the sie coding agent/i.test(event.message));
  const repository = details?.find(item => item.label === 'Repository')?.value;
  const issue = details?.find(item => item.label === 'Issue')?.value;
  const workflow = details?.find(item => item.label === 'Workflow')?.value;
  const prompt = run.prompt || run.issue_body;
  const branch = pullRequest?.head && pullRequest.base && `${pullRequest.base} ← ${pullRequest.head}`;
  const status = pullRequest?.mergeStatus === 'merged' ? 'PR merged'
    : pullRequest?.state === 'closed' ? 'PR closed, not merged' : state.label;
  function openRawLogs(download: boolean) {
    const url = URL.createObjectURL(new Blob([formatRunLogs(run.events)], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    if (download) link.download = `run-${run.id}-logs.txt`;
    else { link.target = '_blank'; link.rel = 'noopener'; }
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  return <Page>
    {showDiff !== null && <div ref={screen} hidden={!showDiff}>
      <Changes key={diff?.id} files={diffs} active={showDiff} onBack={() => setShowDiff(false)}/>
    </div>}
    <div className="run-summary" hidden={!!showDiff}>
    <div className="run-head">
      <span className="run-heading-icon"><GitPullRequest size={20}/></span>
      <div className="run-head-main">
        <div className="run-head-status"><StatusPill solid tone={pr ? 'accent' : statusTone(state.tone)}>{status}</StatusPill><span>Run #{run.id}</span></div>
        <h1>{run.title || 'Task'}</h1>
        <div className="run-meta">
          {repository && <span><Folder aria-hidden="true"/><span className="sr-only">Project </span>{repository}</span>}
          {branch && <span className="run-meta-branch"><GitBranch aria-hidden="true"/>
            <span aria-hidden="true">{branch}</span>
            <span className="sr-only">Merge {pullRequest.head} into {pullRequest.base}</span>
          </span>}
          {run.model && <span><Cpu aria-hidden="true"/><span className="sr-only">Model </span><span>{modelLabel(run.model)}{usedModel && ' via SIE'}</span></span>}
          {run.issue_number !== null && <span><Hash aria-hidden="true"/><span>Issue {issue ?? `#${run.issue_number}`}</span></span>}
          {workflow && <span><Workflow aria-hidden="true"/><span className="sr-only">Workflow </span>{workflow}</span>}
          <span><Clock3 aria-hidden="true"/><span className="sr-only">Created </span>
            <time dateTime={created.toISOString()}>{created.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</time>
          </span>
        </div>
      </div>
      <div className="run-head-actions"><CopyRunLogs logs={logs} disabled={!visibleEvents.length}/><Button className="run-icon-btn" onClick={onRefresh} disabled={refreshing} aria-label={refreshing ? 'Refreshing timeline' : 'Refresh timeline'} title={refreshing ? 'Refreshing…' : 'Refresh'}><svg className={refreshing ? 'run-spin' : undefined} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/></svg></Button><details className="run-log-menu" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }} onKeyDown={event => { if (event.key === 'Escape') { event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus(); } }}><summary className="ui-btn ui-btn-secondary ui-btn-md run-icon-btn" aria-label="Log options" title="Log options"><Ellipsis size={16} aria-hidden="true"/></summary><div className="run-log-menu-items"><button type="button" onClick={event => { openRawLogs(false); event.currentTarget.closest('details')!.open = false; }}>View raw logs ({run.events.length} events) ↗</button><button type="button" onClick={event => { openRawLogs(true); event.currentTarget.closest('details')!.open = false; }}>Download logs ↓</button></div></details>{actions}{pr && <a className="ui-btn ui-btn-primary ui-btn-md run-view-pr" href={pr.message} target="_blank" rel="noreferrer">Open PR #{pr.message.split('/').pop()} ↗</a>}</div>
    </div>
    {prompt && <RunRequest prompt={prompt}/>}
    <dl className="run-stats">
      <div><FileDiff size={17}/><div><dt>Changes</dt>{live
        ? <><dd>{workspaceChanges?.count ?? '—'}</dd><small>{workspaceChanges?.count === 1 ? 'File changed' : 'Files changed'}</small></>
        : <><dd><b className="run-add">+{added}</b> <b className="run-del">−{removed}</b></dd><small>{diffs.length} file{diffs.length === 1 ? '' : 's'}</small></>}</div></div>
      <div><ShieldCheck size={17}/><div><dt>Checks</dt><dd>{checks.length ? `${passed} / ${checks.length}` : '—'}</dd><small>{!checks.length ? 'No checks reported' : passed === checks.length ? 'All passed' : 'Passed'}</small></div></div>
      <div><Clock3 size={17}/><div><dt>Duration</dt><dd>{took}</dd><small>{steps.length} steps{attempt > 1 && `, ${attempt - 1} ${attempt === 2 ? 'retry' : 'retries'}`}</small></div></div>
    </dl>
    {extras}
    <div className={`run-overview${live ? ' run-overview-live' : ''}`}>
      {!live && <section className="run-preview" aria-label="Changes preview">
        <div className="run-preview-head">
          <FileDiff size={16}/><h2>Changes</h2>
          {diffs[0] && <><span title={diffs[0].name}>{diffs[0].name}</span>
            <button ref={diffTrigger} type="button" onClick={() => setShowDiff(true)}>View {diffs.length} file{diffs.length === 1 ? '' : 's'} →</button></>}
        </div>
        {diffs[0] ? <div className="run-diff"><DiffBody file={diffs[0]}/></div> : <p className="run-step-note">No changes available yet.</p>}
      </section>}
      <div className="run-activity">
      <section className="run-timeline" aria-label="Timeline">
        <div className="run-timeline-head">
          <h2><Activity size={16}/> What the agent did</h2>
          <div className="run-timeline-actions">
            {latestKey && (live || selection) && (openKey !== latestKey || !isExpanded(latestStep.events[0].attempt)) && <button type="button" className="run-latest-logs" onClick={() => { setSelection({ attemptKey, openKey: latestKey }); setAttemptExpanded(latestStep.events[0].attempt, true); }}>See latest logs</button>}
            <span className="run-live">{live ? 'Updates automatically' : `${steps.length} steps`}</span>
          </div>
        </div>
        {refreshFailed && <p className="run-step-note" role="alert">Unable to refresh the timeline. Try again.</p>}
        {steps.length ? <div className="run-attempts">{attempts.map(group => {
          const stopped = group.stop !== undefined && group.attempt < attempt;
          const span = group.steps.length ? (group.stop?.at ?? finished ?? new Date(group.steps.at(-1)!.at)).getTime() - group.steps[0].at.getTime() : 0;
          const displayedSteps = newestStepsFirst ? [...group.steps].reverse() : group.steps;
          const expanded = isExpanded(group.attempt);
          const attemptId = `run-${run.id}-attempt-${group.attempt}`;
          return <div key={group.attempt} className={`run-attempt${stopped ? ' run-attempt-stopped' : ''}`}>
            <button type="button" className="run-attempt-head" aria-expanded={expanded} aria-controls={attemptId} onClick={() => setAttemptExpanded(group.attempt, !expanded)}>
              <span>Attempt {group.attempt}</span>
              {stopped ? <span className="run-attempt-warn">Stopped after {duration(span / 1000)}</span> : group.opened ? <span className="run-attempt-ok">Opened PR in {duration(span / 1000)}</span> : null}
              <svg className="run-attempt-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>
            </button>
            <ol id={attemptId} hidden={!expanded} reversed={newestStepsFirst}>{displayedSteps.map(step => {
              const expanded = !stopped && openKey === step.key;
              const active = run.status === 'inspecting' && step === latestStep && (progressKinds.has(step.kind) || step.kind === 'step');
              const panelId = `run-${run.id}-step-${step.key}`;
              const requestingModel = active && !!run.model && /waiting for sie|asking sie for a final report|generating an implementation plan with sie/i.test(step.events.at(-1)?.message ?? '');
              const marker = <StepMarker active={active} requestingModel={requestingModel} model={run.model} step={step}/>;
              const elapsed = <span className="run-step-time" title={`Started at ${time(step.at)}`}>
                {step.seconds === null ? '—' : duration(step.seconds)}
              </span>;
              if (stopped) {
                const title = step.kind === 'stopped' ? `Stopped by user — retried as Attempt ${group.attempt + 1}` : step.title;
                return <li key={step.key} className="run-step-compact">
                  {marker}<span className="run-step-title" title={title}>{title}</span>{elapsed}
                </li>;
              }
              return <li key={step.key}>
                <button type="button" className="run-step-toggle" aria-expanded={expanded} aria-controls={panelId}
                  onClick={() => setSelection(!expanded && live && step.key === latestKey ? undefined : { attemptKey, openKey: expanded ? null : step.key })}>
                  {marker}
                  <span className="run-step-title" title={step.title}>{step.title}{active && <span className="sr-only"> in progress</span>}</span>
                  {elapsed}
                  <svg className="run-step-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>
                </button>
                <div className="run-step-body" id={panelId} hidden={!expanded}>{expanded && <StepLogs step={step} latest={step.key === latestKey} arriving={arrivingEvents} onFollowingChange={following => setSelection(current => following ? (live && current?.openKey === step.key ? undefined : current) : (current?.openKey === step.key ? current : { attemptKey, openKey: step.key }))}/>}</div>
              </li>;
            })}</ol>
          </div>;
        })}</div> : <p className="run-step-note">Waiting for worker activity.</p>}
        {!live && usedModel && run.model && <div className="run-model-attribution"><SieModelBadge model={run.model}/><span>Model <strong>{modelLabel(run.model)}</strong> via Superlinked SIE</span></div>}
      </section>
      {pullRequest && <PullRequestAside pullRequest={pullRequest} url={pr?.message}/>}
      </div>
      {live && <LiveChanges key={attemptKey} changes={workspaceChanges} files={liveFiles} status={run.status} partial={!useFinalDiff && !!workspaceChanges?.partial}/>}
    </div>
    </div>
  </Page>;
}
