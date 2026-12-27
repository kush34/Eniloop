import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, ChevronRight, Loader2, Terminal } from 'lucide-react';
import type { Entry, SessionView } from '../../shared/types';
import logo from './assets/logo.svg';

export function Transcript({ session }: { session: SessionView }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  useEffect(() => {
    stickRef.current = true;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [session.id]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [session.entries, session.liveText, session.activity, session.busy]);

  const empty = session.entries.length === 0 && !session.busy && !session.liveText;
  return (
    <div
      className="transcript"
      ref={scrollRef}
      onScroll={event => {
        const el = event.currentTarget;
        stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }}
    >
      {empty ? (
        <div className="empty-state">
          <img src={logo} alt="" width={52} height={52} />
          <h2>What should we build?</h2>
          <p>Eniloop can read files, run commands, and make changes in this folder.</p>
          <div className="empty-hints">
            <span><strong>Supervised</strong> asks before each command</span>
            <span><strong>Plan</strong> proposes without changing files</span>
          </div>
        </div>
      ) : (
        <div className="transcript-inner">
          {session.entries.map(entry => <EntryView key={entry.id} entry={entry} autoCollapse={session.autoCollapse} />)}
          {session.busy && session.liveText ? (
            <div className="assistant">
              <div className="assistant-label"><span className="assistant-mark" />Eniloop</div>
              <div className="markdown live">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{session.liveText}</ReactMarkdown>
                <span className="caret" />
              </div>
            </div>
          ) : null}
          {session.busy && !session.liveText ? (
            <div className="thinking"><Loader2 size={14} className="spin" /><span>{session.activity}</span></div>
          ) : null}
        </div>
      )}
    </div>
  );
}

function EntryView({ entry, autoCollapse }: { entry: Entry; autoCollapse: boolean }) {
  if (entry.kind === 'message') {
    if (entry.role === 'user') return <div className="user-bubble">{entry.text}</div>;
    const timing = timingLabel(entry.timestamp, entry.durationMs);
    return (
      <div className="assistant">
        <div className="assistant-label">
          <span className="assistant-mark" />Eniloop
          {timing && <span className="timing">{timing}</span>}
        </div>
        <div className="markdown"><ReactMarkdown remarkPlugins={[remarkGfm]}>{entry.text}</ReactMarkdown></div>
      </div>
    );
  }
  if (entry.kind === 'command') return <CommandCard entry={entry} autoCollapse={autoCollapse} />;
  if (entry.kind === 'tool') return <div className="notice">Used {entry.name}</div>;
  const isError = entry.text.startsWith('Error:');
  return <div className={`notice ${isError ? 'error' : ''}`}>{entry.text}</div>;
}

function CommandCard({ entry, autoCollapse }: { entry: Extract<Entry, { kind: 'command' }>; autoCollapse: boolean }) {
  const [open, setOpen] = useState(!autoCollapse);
  const failed = entry.status === 'error' || (entry.status === 'done' && entry.exitCode !== 0);
  useEffect(() => { if (failed) setOpen(true); }, [failed]);

  const hasOutput = Boolean(entry.stdout || entry.stderr);
  const tone = commandTone(entry);
  return (
    <div className={`command-card ${tone}`}>
      <button className="command-head" onClick={() => setOpen(value => !value)} aria-expanded={open}>
        <ChevronRight size={14} className={`chevron ${open ? 'open' : ''}`} />
        <Terminal size={13} className="command-icon" />
        <code className="command-text">{entry.command}</code>
        <span className={`command-status ${tone}`}>
          {entry.status === 'running' || entry.status === 'approval'
            ? <Loader2 size={12} className="spin" />
            : entry.status === 'done' && entry.exitCode === 0 ? <Check size={12} /> : null}
          {commandLabel(entry)}
        </span>
      </button>
      {open ? (
        <div className="command-body">
          {entry.stdout ? <pre className="command-output">{entry.stdout}</pre> : null}
          {entry.stderr ? <pre className="command-output stderr">{entry.stderr}</pre> : null}
          {!hasOutput ? <div className="command-empty">{commandHint(entry)}</div> : null}
        </div>
      ) : null}
    </div>
  );
}

function commandTone(entry: Extract<Entry, { kind: 'command' }>) {
  if (entry.status === 'approval') return 'warning';
  if (entry.status === 'running') return 'running';
  if (entry.status === 'done') return entry.exitCode === 0 ? 'ok' : 'failed';
  if (entry.status === 'error') return 'failed';
  return 'muted';
}

function commandLabel(entry: Extract<Entry, { kind: 'command' }>) {
  if (entry.status === 'approval') return 'Awaiting approval';
  if (entry.status === 'running') return 'Running';
  if (entry.status === 'done') return entry.exitCode === 0 ? 'Exit 0' : `Exit ${entry.exitCode ?? '?'}`;
  if (entry.status === 'denied') return 'Denied';
  if (entry.status === 'skipped') return 'Skipped';
  if (entry.status === 'cancelled') return 'Cancelled';
  return 'Failed';
}

function commandHint(entry: Extract<Entry, { kind: 'command' }>) {
  if (entry.status === 'approval') return 'Approve or deny this command below.';
  if (entry.status === 'running') return 'Running…';
  if (entry.status === 'denied') return 'You denied this command. The agent was told it did not run.';
  if (entry.status === 'skipped') return 'Skipped because the session switched to plan mode.';
  if (entry.status === 'cancelled') return 'Cancelled before it finished.';
  if (entry.status === 'error') return 'The command failed without output.';
  return 'No output.';
}

function timingLabel(timestamp?: number, durationMs?: number) {
  if (timestamp === undefined || !Number.isFinite(timestamp)) return '';
  const time = new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (durationMs === undefined || !Number.isFinite(durationMs) || durationMs < 0) return time;
  const seconds = Math.floor(durationMs / 1000);
  const duration = seconds < 60 ? `${seconds}s` : seconds < 3600 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${Math.floor(seconds / 3600)}h ${Math.floor(seconds % 3600 / 60)}m`;
  return `${time} · ${duration}`;
}
