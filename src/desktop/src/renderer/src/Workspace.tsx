import { useEffect, useRef, useState } from 'react';
import { ChevronDown, FolderOpen, LogOut, Plus, ShieldCheck, X } from 'lucide-react';
import type { Mode, PromptView, SessionView, Snapshot } from '../../shared/types';
import { BrandLogo } from './BrandLogo';
import { Composer } from './Composer';
import { Transcript } from './Transcript';
import type { Run } from './ipc';

const MODES: Mode[] = ['supervised', 'auto', 'plan'];
const MODE_LABELS: Record<Mode, string> = { supervised: 'Supervised', auto: 'Auto', plan: 'Plan' };
const MODE_HINTS: Record<Mode, string> = {
  supervised: 'Ask before running each command',
  auto: 'Run commands without asking',
  plan: 'Plan only — no tools or file changes',
};

export function Workspace({ snapshot, session, run, actionError, clearError }: {
  snapshot: Snapshot;
  session: SessionView;
  run: Run;
  actionError: string | null;
  clearError: () => void;
}) {
  const { state } = snapshot;
  const folderName = baseName(state.cwd) || state.cwd;
  const sessionRef = useRef(session);
  sessionRef.current = session;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const current = sessionRef.current;
      if (event.key === 'Tab' && event.shiftKey) {
        event.preventDefault();
        const next = MODES[(MODES.indexOf(current.mode) + 1) % MODES.length];
        clearError();
        void run(window.eniloop.setMode(current.id, next));
      } else if (event.key === 'Escape' && current.busy) {
        event.preventDefault();
        clearError();
        void run(window.eniloop.cancel(current.id));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [run, clearError]);

  const empty = session.entries.length === 0 && !session.busy && !session.liveText;
  return (
    <div className={`workspace ${empty ? 'is-empty' : ''}`}>
      <aside className="sidebar">
        <div className="brand">
          <BrandLogo height={12} />
          <span>EniLoop</span>
        </div>
        <button
          className="folder"
          onClick={() => { clearError(); void run(window.eniloop.chooseFolder()); }}
          title={state.cwd}
        >
          <FolderOpen size={16} />
          <span className="folder-text">
            <strong>{folderName}</strong>
            <small>{state.cwd}</small>
          </span>
        </button>
        <button className="new-session" onClick={() => { clearError(); void run(window.eniloop.newSession()); }}>
          <Plus size={16} /> New session
        </button>
        <div className="session-list" role="list">
          {state.sessions.map(item => (
            <button
              key={item.id}
              role="listitem"
              className={`session-row ${item.id === session.id ? 'active' : ''}`}
              onClick={() => { clearError(); void run(window.eniloop.selectSession(item.id)); }}
              title={item.title}
            >
              <span className="session-name">{item.title || 'New session'}</span>
              {item.needsInput
                ? <span className="session-need">Needs you</span>
                : item.busy ? <span className="session-busy" title={item.activity} /> : null}
            </button>
          ))}
        </div>
        {state.auth.state === 'signed-in' ? (
          <div className="account">
            <span className="account-avatar" aria-hidden="true">
              {(state.auth.source === 'sie' ? 'S' : state.auth.login).charAt(0).toUpperCase()}
            </span>
            <span className="account-text">
              <span className="account-name">{state.auth.source === 'sie' ? 'Direct SIE' : state.auth.login}</span>
              <small>{state.auth.source === 'sie' ? 'SIE' : 'GitHub'}</small>
            </span>
            {state.auth.source === 'app' && (
              <button
                className="icon-btn"
                title="Sign out"
                aria-label="Sign out"
                onClick={() => { clearError(); void run(window.eniloop.logout()); }}
              >
                <LogOut size={15} />
              </button>
            )}
          </div>
        ) : null}
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="topbar-title">
            <h1>{session.title === 'New session' ? 'New session' : session.title}</h1>
            <span className="topbar-status">
              {session.busy || session.activity === 'Error' || session.activity === 'Cancelled'
                ? session.activity
                : `Ready · ${folderName}`}
            </span>
          </div>
          <div className="topbar-controls">
            <div className="mode-switch" role="group" aria-label="Permission mode">
              {MODES.map(mode => (
                <button
                  key={mode}
                  className={`mode-btn ${mode} ${session.mode === mode ? 'active' : ''}`}
                  onClick={() => { clearError(); void run(window.eniloop.setMode(session.id, mode)); }}
                  title={MODE_HINTS[mode]}
                  aria-pressed={session.mode === mode}
                >
                  <span className="mode-dot" />{MODE_LABELS[mode]}
                </button>
              ))}
            </div>
            <div className="model-picker">
              <select
                value={session.modelId}
                onChange={event => { clearError(); void run(window.eniloop.setModel(session.id, event.target.value)); }}
                aria-label="Model"
              >
                {state.models.map(model => <option key={model.id} value={model.id}>{model.name}</option>)}
                {session.modelId && !state.models.some(model => model.id === session.modelId)
                  ? <option value={session.modelId}>{session.modelId}</option>
                  : null}
              </select>
              <ChevronDown size={14} aria-hidden="true" />
            </div>
          </div>
        </header>

        <Transcript session={session} />

        <div className="bottom">
          {session.pendingPrompt ? (
            <PromptCard
              prompt={session.pendingPrompt}
              onAnswer={answer => { clearError(); void run(window.eniloop.answerPrompt(session.id, answer)); }}
            />
          ) : null}
          {actionError ? (
            <div className="error-banner" role="alert">
              <span>{actionError}</span>
              <button onClick={clearError} aria-label="Dismiss error"><X size={14} /></button>
            </div>
          ) : null}
          <Composer
            session={session}
            onSend={text => { clearError(); void run(window.eniloop.send(session.id, text)); }}
            onCancel={() => { clearError(); void run(window.eniloop.cancel(session.id)); }}
          />
        </div>
      </main>
    </div>
  );
}

function PromptCard({ prompt, onAnswer }: { prompt: PromptView; onAnswer: (answer: string) => void }) {
  const [text, setText] = useState('');
  useEffect(() => setText(''), [prompt.id]);
  const isCommand = prompt.command !== undefined;
  return (
    <div className="prompt-card" role="dialog" aria-label="Eniloop needs your input">
      <div className="prompt-label">
        <ShieldCheck size={15} aria-hidden="true" />
        {isCommand ? 'Command approval' : prompt.kind === 'confirm' ? 'Confirmation' : 'EniLoop has a question'}
      </div>
      {isCommand
        ? <pre className="prompt-command"><span>$</span> {prompt.command}</pre>
        : <p className="prompt-question">{prompt.question}</p>}
      {prompt.kind === 'confirm' ? (
        <div className="prompt-actions">
          <button className="btn-approve" onClick={() => onAnswer('yes')}>{isCommand ? 'Run command' : 'Yes'}</button>
          <button className="btn-deny" onClick={() => onAnswer('no')}>{isCommand ? 'Deny' : 'No'}</button>
        </div>
      ) : (
        <form
          className="prompt-form"
          onSubmit={event => {
            event.preventDefault();
            const value = text.trim();
            if (!value) return;
            onAnswer(value);
            setText('');
          }}
        >
          <input
            autoFocus
            value={text}
            onChange={event => setText(event.target.value)}
            placeholder="Type your answer…"
            aria-label="Your answer"
          />
          <button type="submit" className="btn-approve" disabled={!text.trim()}>Send</button>
        </form>
      )}
    </div>
  );
}

function baseName(path: string) {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}
