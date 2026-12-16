'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { matchesThread, threadGroup, threadHref, threadPreferenceKey, type ThreadSummary } from '../lib/threads';
import { CheckCircle2, CircleHelp, LoaderCircle } from 'lucide-react';
import { Icon } from './sidebar';
import { ThreadActions, useDispositions } from './thread-preferences';
import { NewThreadLink } from './thread-navigation';
import { WorkspaceLink } from './workspace-navigation';
import { ProviderLogo, StatusPill } from '../components/ui';

type Fold = 'working' | 'settled' | 'snoozed';
const storageKey = 'eniloo-thread-folds';

function ThreadCard({ thread, repository, active, scope, naturallySettled }: { thread: ThreadSummary; repository: string; active: boolean; scope: string; naturallySettled: boolean }) {
  const href = threadHref(thread);
  return <div className="thread-card-wrap"><WorkspaceLink className="thread-card" href={href} aria-current={active ? 'page' : undefined} title={thread.title}>
    <span className="thread-row thread-row-top"><span className="thread-repo">{thread.remote ? thread.remote.machineName : [repository.split('/').pop(), 'E2B'].filter(Boolean).join(' · ')}</span><span className="thread-age">{thread.age}</span></span>
    <strong className="thread-title">{thread.title}</strong>
    {(thread.remote?.parentId || thread.parentRunId) && <span className="thread-repo">Parent: {thread.remote?.parentId ?? thread.parentRunId}</span>}
    <span className="thread-row"><span className="thread-repo">{thread.remote ? 'Thread' : thread.chat ? 'Chat' : `Run #${thread.id}`}</span><span className="thread-row-status">{thread.chat && thread.model ? <span className="thread-card-model" role="img" aria-label={thread.label} title={thread.label}><ProviderLogo name={thread.model}/></span> : <StatusPill tone={thread.tone === 'success' ? 'success' : thread.tone === 'danger' ? 'danger' : 'neutral'}>{thread.label}</StatusPill>}{thread.indicator === 'completed' ? <CheckCircle2 className="thread-indicator thread-indicator-completed" size={16} role="img" aria-label="Completed"/> : thread.indicator === 'working' ? <LoaderCircle className="thread-indicator thread-indicator-working" size={16} role="img" aria-label="Working"/> : thread.indicator === 'input' ? <CircleHelp className="thread-indicator thread-indicator-input" size={16} role="img" aria-label="Input needed"/> : null}</span></span>
  </WorkspaceLink><ThreadActions id={threadPreferenceKey(scope, thread.id, thread.remote?.deviceId)} legacyId={`${scope}:${thread.id}`} naturallySettled={naturallySettled} version={thread.version} compact/></div>;
}

// `message` replaces the list when there is nothing to show yet (signed out, not connected, load error).
export function ThreadPanel({ threads, repository = '', activeId, message, children, scope = '', workingThreads }: { workingThreads?: ReadonlySet<string>; scope?: string; threads: ThreadSummary[]; repository?: string; activeId?: string; message?: string; children?: ReactNode }) {
  const { values, now } = useDispositions();
  const displayed: ThreadSummary[] = threads.map(thread => {
    const state = values[threadPreferenceKey(scope, thread.id, thread.remote?.deviceId)] ?? values[`${scope}:${thread.id}`];
    const working = workingThreads?.has(`${scope}:${thread.id}`);
    const current = working ? { ...thread, group: 'working' as const, indicator: 'working' as const } : thread;
    const group = threadGroup(current, state, now);
    return { ...current, group };
  });
  const activeGroup = displayed.find(thread => thread.id === activeId)?.group;
  const [query, setQuery] = useState('');
  const [folds, setFolds] = useState<Record<Fold, boolean>>({ working: true, settled: activeGroup === 'settled', snoozed: activeGroup === 'snoozed' });

  // Saved folds are read after mount so the server and client render the same markup.
  useEffect(() => {
    let saved: Partial<Record<Fold, unknown>> = {};
    try { saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}') ?? {}; } catch { /* Use the default folds if storage is unavailable. */ }
    setFolds(current => ({
      working: activeGroup === 'working' || (typeof saved.working === 'boolean' ? saved.working : current.working),
      settled: activeGroup === 'settled' || (typeof saved.settled === 'boolean' ? saved.settled : current.settled),
      snoozed: activeGroup === 'snoozed' || (typeof saved.snoozed === 'boolean' ? saved.snoozed : current.snoozed),
    }));
  }, [activeGroup]);

  function toggle(fold: Fold) {
    const next = { ...folds, [fold]: !folds[fold] };
    setFolds(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Keep the current session state. */ }
  }

  const searching = query.trim() !== '';
  const matches = displayed.filter(thread => matchesThread(thread, query));
  const attention = matches.filter(thread => thread.group === 'attention');
  const card = (thread: ThreadSummary) => <ThreadCard key={thread.id} thread={thread} repository={repository} active={thread.id === activeId} scope={scope} naturallySettled={threads.find(item => item.id === thread.id)?.group === 'settled'}/>;
  const group = (fold: Fold, label: string) => {
    const list = matches.filter(thread => thread.group === fold);
    // A search opens both groups so that no match stays hidden.
    return <details className="side-group" open={searching || folds[fold]}>
      <summary onClick={event => { event.preventDefault(); if (!searching) toggle(fold); }}>{label}<span>{list.length}</span></summary>
      {list.map(card)}
    </details>;
  };

  return <section className="home-sidebar" aria-label="Home threads">
    <div className="thread-tools">
      <label className="thread-search"><svg className="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input type="search" placeholder="Search" aria-label="Search threads" autoComplete="off" value={query} onChange={event => setQuery(event.target.value)}/></label>
      <NewThreadLink className="thread-new" aria-label="New thread" title="New thread"><svg className="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 5H7a3 3 0 0 0-3 3v9a3 3 0 0 0 3 3h9a3 3 0 0 0 3-3v-4"/><path d="m17 3 4 4-9 9H8v-4Z"/></svg></NewThreadLink>
    </div>
    <div className="side-runs">
      {message || !threads.length ? <p className="thread-empty">{message ?? 'No threads yet.'}</p> : searching && !matches.length ? <p className="thread-empty" role="status">No matching threads.</p> : <>
        <section className="attention-threads" aria-label="Threads needing attention">{attention.length ? attention.map(card) : !searching && <p className="thread-empty">You’re all caught up.</p>}</section>
        <div className="side-bottom">{group('working', 'Working')}{group('snoozed', 'Snoozed')}{group('settled', 'Settled')}</div>
      </>}
    </div>
    {children}
    <div className="thread-footer">{['Settings', 'Executions', 'Tickets'].map(name => <WorkspaceLink key={name} href={`/?tab=${name.toLowerCase()}`} aria-label={name} title={name}><Icon name={name}/></WorkspaceLink>)}</div>
  </section>;
}
