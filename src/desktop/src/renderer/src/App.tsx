import { useCallback, useEffect, useState } from 'react';
import type { Result, Snapshot } from '../../shared/types';
import { BrandLogo } from './BrandLogo';
import { Login } from './Login';
import { Workspace } from './Workspace';
import type { Run } from './ipc';

export default function App() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const authState = snapshot?.state.auth.state;

  useEffect(() => {
    setActionError(null);
  }, [authState]);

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

  if (fatal) return <MessageScreen title="EniLoop couldn't start" message={fatal} />;
  if (!snapshot) return <Splash />;
  const { auth } = snapshot.state;
  if (auth.state !== 'signed-in') {
    return (
      <Login
        auth={auth}
        error={actionError}
        onLogin={() => { setActionError(null); void run(window.eniloop.login()); }}
        onOpen={url => { setActionError(null); void run(window.eniloop.openExternal(url)); }}
      />
    );
  }
  if (snapshot.state.error && snapshot.state.models.length === 0) {
    return (
      <MessageScreen
        title="Couldn't connect to EniLoop"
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
      <BrandLogo height={28} />
      <span>Starting EniLoop…</span>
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
        <BrandLogo height={26} />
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
