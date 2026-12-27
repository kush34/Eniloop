import { useCallback, useEffect, useState } from 'react';
import type { Result, Snapshot } from '../../shared/types';
import { Login } from './Login';
import { Workspace } from './Workspace';
import type { Run } from './ipc';
import logo from './assets/logo.svg';

export default function App() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    const offs = [
      window.eniloop.onSnapshot(next => setSnapshot(next)),
      window.eniloop.onSession(session => setSnapshot(prev => (prev && prev.session?.id === session.id ? { ...prev, session } : prev))),
      window.eniloop.onLive(event => setSnapshot(prev => (
        prev && prev.session?.id === event.sessionId && prev.session
          ? { ...prev, session: { ...prev.session, liveText: event.text } }
          : prev
      ))),
    ];
    void window.eniloop.snapshot().then(result => {
      if (result.ok) setSnapshot(result.value);
      else setFatal(result.error);
    });
    return () => { for (const off of offs) off(); };
  }, []);

  const run: Run = useCallback(async <T,>(promise: Promise<Result<T>>) => {
    const result = await promise;
    if (result.ok) return result.value;
    setActionError(result.error);
    return undefined;
  }, []);

  if (fatal) return <MessageScreen title="Eniloop couldn't start" message={fatal} />;
  if (!snapshot) return <Splash />;
  const { auth } = snapshot.state;
  if (auth.state !== 'signed-in') {
    return (
      <Login
        auth={auth}
        onLogin={() => void run(window.eniloop.login())}
        onOpen={url => void run(window.eniloop.openExternal(url))}
      />
    );
  }
  if (snapshot.state.error && snapshot.state.models.length === 0) {
    return (
      <MessageScreen
        title="Couldn't connect to Eniloop"
        message={snapshot.state.error}
        actionLabel="Try again"
        onAction={() => void run(window.eniloop.retry())}
        secondaryLabel={auth.source === 'app' ? 'Sign out' : undefined}
        onSecondary={() => void run(window.eniloop.logout())}
      />
    );
  }
  if (!snapshot.session) {
    return <MessageScreen title="No session is available" message="Start a new session to continue." actionLabel="Try again" onAction={() => void run(window.eniloop.retry())} />;
  }
  return (
    <Workspace
      snapshot={snapshot}
      session={snapshot.session}
      run={run}
      actionError={actionError}
      clearError={() => setActionError(null)}
    />
  );
}

function Splash() {
  return (
    <div className="splash">
      <img src={logo} alt="" width={56} height={56} />
      <span>Starting Eniloop…</span>
    </div>
  );
}

function MessageScreen({ title, message, actionLabel, onAction, secondaryLabel, onSecondary }: {
  title: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryLabel?: string;
  onSecondary?: () => void;
}) {
  return (
    <div className="login-screen">
      <div className="login-glow" aria-hidden="true" />
      <div className="login-card">
        <img className="login-logo" src={logo} alt="" width={64} height={64} />
        <div className="login-heading">
          <h1>{title}</h1>
          <p role="alert">{message}</p>
        </div>
        <div className="screen-actions">
          {actionLabel && onAction && <button className="btn-primary" onClick={onAction}>{actionLabel}</button>}
          {secondaryLabel && onSecondary && <button className="btn-secondary" onClick={onSecondary}>{secondaryLabel}</button>}
        </div>
      </div>
    </div>
  );
}
