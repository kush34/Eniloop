'use client';

import Link from 'next/link';

import { useEffect, useState, type ReactNode } from 'react';
import { matchesThread, threadHref, type ThreadSummary } from '../lib/threads';
import { Icon } from './sidebar';
import { ThreadActions, useDispositions } from './thread-preferences';
import { useThreadNavigation } from './thread-navigation';
import { StatusPill } from '../components/ui';

type Fold = 'working' | 'settled' | 'snoozed';
const storageKey = 'eniloo-thread-folds';

function ThreadCard({ thread, repository, active, scope, naturallySettled }: { thread: ThreadSummary; repository: string; active: boolean; scope: string; naturallySettled: boolean }) {
  const navigation = useThreadNavigation();
  const href = threadHref(thread);
  return <div className="thread-card-wrap"><Link className="thread-card" href={href} onNavigate={event => { if (navigation && !active) { event.preventDefault(); navigation.navigate(href); } }} aria-current={active ? 'page' : undefined} title={thread.title}>
    <span className="thread-row thread-row-top"><span className="thread-repo">{repository}{thread.issue !== null && ` · #${thread.issue}`}</span><span className="thread-age">{thread.age}</span></span>
    <strong className="thread-title">{thread.title}</strong>
    <span className="thread-row"><span className="thread-repo">{thread.chat ? 'Chat' : `Run #${thread.id}`}</span><StatusPill tone={thread.tone === 'success' ? 'success' : thread.tone === 'danger' ? 'danger' : 'neutral'}>{thread.label}</StatusPill></span>
  </Link><ThreadActions id={`${scope}:${thread.id}`} naturallySettled={naturallySettled} compact/></div>;
}

// `message` replaces the list when there is nothing to show yet (signed out, not connected, load error).
export function ThreadPanel({ threads, repository = '', activeId, message, children, scope = '' }: { scope?: string; threads: ThreadSummary[]; repository?: string; activeId?: string; message?: string; children?: ReactNode }) {
  const { values, now } = useDispositions();
  const displayed: ThreadSummary[] = threads.map(thread => {
    const state = values[`${scope}:${thread.id}`];
    const group: ThreadSummary['group'] = state?.until && state.until > now ? 'snoozed' : state?.settled === true ? 'settled' : state?.settled === false || (state?.until && state.until <= now) ? 'attention' : thread.group;
    return { ...thread, group };
  });
  const activeGroup = displayed.find(thread => thread.id === activeId)?.group;
  const [query, setQuery] = useState('');
  const [folds, setFolds] = useState<Record<Fold, boolean>>({ working: true, settled: activeGroup === 'settled', snoozed: activeGroup === 'snoozed' });

  // Saved folds are read after mount so the server and client render the same markup.
  useEffect(() => {
    let saved: Partial<Record<Fold, unknown>> = {};
    try { saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}') ?? {}; } catch {}
    setFolds(current => ({
      working: activeGroup === 'working' || (typeof saved.working === 'boolean' ? saved.working : current.working),
      settled: activeGroup === 'settled' || (typeof saved.settled === 'boolean' ? saved.settled : current.settled),
      snoozed: activeGroup === 'snoozed' || (typeof saved.snoozed === 'boolean' ? saved.snoozed : current.snoozed),
    }));
  }, [activeGroup]);

  function toggle(fold: Fold) {
    const next = { ...folds, [fold]: !folds[fold] };
    setFolds(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch {}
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
      <Link className="thread-new" href="/?tab=home" aria-label="New thread" title="New thread"><svg className="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 5H7a3 3 0 0 0-3 3v9a3 3 0 0 0 3 3h9a3 3 0 0 0 3-3v-4"/><path d="m17 3 4 4-9 9H8v-4Z"/></svg></Link>
    </div>
    <div className="side-runs">
      {message || !threads.length ? <p className="thread-empty">{message ?? 'No threads yet.'}</p> : searching && !matches.length ? <p className="thread-empty" role="status">No matching threads.</p> : <>
        <section className="attention-threads" aria-label="Threads needing attention">{attention.length ? attention.map(card) : !searching && <p className="thread-empty">You’re all caught up.</p>}</section>
        <div className="side-bottom">{group('working', 'Working')}{group('snoozed', 'Snoozed')}{group('settled', 'Settled')}</div>
      </>}
    </div>
    {children}
    <div className="thread-footer">{['Settings', 'Executions', 'Tickets'].map(name => <Link key={name} href={`/?tab=${name.toLowerCase()}`} aria-label={name} title={name}><Icon name={name}/></Link>)}</div>
  </section>;
}
