'use client';

import { useSearchParams } from 'next/navigation';
import { shortcutThreads, threadShortcutIndex } from '../lib/thread-shortcuts';
import { useEffect, useState, type ReactNode } from 'react';
import { matchesThread, threadDescendants, threadGroup, threadHref, threadParentId, threadPreferenceKey, sidebarThreads, threadTreeGroup, type ThreadSummary } from '../lib/threads';
import { CheckCircle2, CircleAlert, CircleHelp, Clock3, GitPullRequest, LoaderCircle, Square, type LucideIcon } from 'lucide-react';
import { ThreadActions, useDispositions } from './thread-preferences';
import { NewThreadLink } from './thread-navigation';
import { navigateWorkspace, WorkspaceLink } from './workspace-navigation';
import { ProviderLogo } from '../components/ui';

type Fold = 'working' | 'settled' | 'snoozed';
const storageKey = 'eniloo-thread-folds';

function ThreadStatus({ thread }: { thread: ThreadSummary }) {
  let Icon: LucideIcon | undefined;
  let label = thread.label;
  let state = '';
  let display = '';

  if (thread.indicator === 'input') {
    Icon = CircleHelp; state = 'input';
  } else if (thread.runStatus === 'queued') {
    Icon = Clock3; state = 'queued';
  } else if (thread.indicator === 'working') {
    Icon = LoaderCircle; state = 'working'; label = 'Working';
  } else if (thread.runStatus === 'failed') {
    Icon = CircleAlert; state = 'failed';
  } else if (thread.runStatus === 'stopped') {
    Icon = Square; state = 'stopped';
  } else if (thread.indicator === 'completed') {
    Icon = CheckCircle2; state = 'completed'; label = 'Completed'; display = 'Done';
  }

  if (!Icon) return <span className={`thread-status tone-${thread.tone}`}>{thread.label}</span>;
  return <span className={`thread-state thread-state-${state}`} title={label}>
    <Icon size={15} className={`thread-indicator thread-indicator-${state}`} aria-hidden="true"/>
    <span className="sr-only">{label}</span>
    {display && <span aria-hidden="true">{display}</span>}
  </span>;
}

function ThreadPullRequest({ thread }: { thread: ThreadSummary }) {
  if (!thread.pullRequestNumber && thread.label !== 'PR opened') return null;
  const number = thread.pullRequestNumber ? `#${thread.pullRequestNumber}` : '';
  const label = number ? `Pull request ${number} opened` : 'Pull request opened';
  return <span className="thread-state thread-state-pr" title={label}>
    <GitPullRequest size={15} aria-hidden="true"/><span className="sr-only">{label}</span>
    {number && <span aria-hidden="true">{number}</span>}
  </span>;
}

function ThreadCard({ thread, active, scope, legacyId, naturallySettled, descendants, shortcut, child = false }: { thread: ThreadSummary; active: boolean; scope: string; legacyId: string; naturallySettled: boolean; descendants: ThreadSummary[]; shortcut?: number; child?: boolean }) {
  const href = threadHref(thread);
  const id = threadPreferenceKey(scope, thread.id, thread.remote?.deviceId);
  const settleChildren = descendants.map(item => ({ id: threadPreferenceKey(item.scope ?? scope, item.id, item.remote?.deviceId), version: item.version }));
  const needsChildSettlement = descendants.some(item => item.group === 'attention');
  const project = thread.project?.name.split('/').pop() ?? (thread.chat ? 'Personal' : undefined);
  if (child) return <div className="thread-card-wrap thread-child-wrap"><WorkspaceLink className="thread-card thread-child-card" href={href} aria-current={active ? 'page' : undefined} title={thread.title}>
    <strong className="thread-title">{thread.title}</strong>{shortcut && <kbd className="thread-shortcut" aria-label={`Control ${shortcut}`}>{shortcut}</kbd>}<span className="thread-child-meta"><ThreadPullRequest thread={thread}/><ThreadStatus thread={thread}/><span aria-hidden="true">·</span><span>{thread.age}</span></span>
  </WorkspaceLink><ThreadActions id={id} legacyId={legacyId} naturallySettled={naturallySettled} version={thread.version} settleChildren={settleChildren} needsChildSettlement={needsChildSettlement} compact/></div>;
  return <div className="thread-card-wrap"><WorkspaceLink className="thread-card" href={href} aria-current={active ? 'page' : undefined} title={thread.title}>
    <span className="thread-row thread-row-top"><span className="thread-repo">{thread.remote ? thread.remote.machineName : [project, 'E2B'].filter(Boolean).join(' · ')}</span><span className="thread-age">{thread.age}</span></span>
    <strong className="thread-title">{thread.title}</strong>{shortcut && <kbd className="thread-shortcut" aria-label={`Control ${shortcut}`}>{shortcut}</kbd>}
    <span className="thread-row">
      <span className="thread-repo">{thread.remote ? 'Thread' : thread.chat ? 'Chat' : `Run #${thread.id}`}</span>
      <span className="thread-row-status">
        <ThreadPullRequest thread={thread}/>
        <ThreadStatus thread={thread}/>
        {thread.chat && thread.model && <span className="thread-card-model" role="img" aria-label={thread.label} title={thread.label}><ProviderLogo name={thread.model}/></span>}
      </span>
    </span>
  </WorkspaceLink><ThreadActions id={id} legacyId={legacyId} naturallySettled={naturallySettled} version={thread.version} settleChildren={settleChildren} needsChildSettlement={needsChildSettlement} compact/></div>;
}

// `message` replaces the list when there is nothing to show yet (signed out, not connected, load error).
export function ThreadPanel({ threads, activeId, message, children, scope = '', workingThreads }: { workingThreads?: ReadonlySet<string>; scope?: string; threads: ThreadSummary[]; activeId?: string; message?: string; children?: ReactNode }) {
  const { values, now } = useDispositions();
  // A thread from the server carries its own project's scope; remote threads use the workspace's.
  const scopeOf = (thread: ThreadSummary) => thread.scope ?? scope;
  // Older saved keys named the project selected at the time, which for a personal chat was any of them.
  const legacyKey = (thread: ThreadSummary) => {
    const own = scopeOf(thread), user = `${own.split(':')[0]}:`;
    const saved = own === `${user}personal` ? Object.keys(values).find(key => key.startsWith(user) && key.endsWith(`:${thread.id}`) && key !== `${own}:${thread.id}`) : undefined;
    return saved ?? `${own}:${thread.id}`;
  };
  const displayed: ThreadSummary[] = threads.map(thread => {
    const state = values[threadPreferenceKey(scopeOf(thread), thread.id, thread.remote?.deviceId)] ?? values[legacyKey(thread)];
    const working = workingThreads?.has(thread.id);
    const current = working ? { ...thread, group: 'working' as const, indicator: 'working' as const } : thread;
    const group = threadGroup(current, state, now);
    return { ...current, group };
  });
  const byId = new Map(displayed.map(thread => [thread.id, thread]));
  const parentOf = (thread: ThreadSummary) => { const id = threadParentId(thread); return id && id !== thread.id ? byId.get(id) : undefined; };
  const groupOf = (thread: ThreadSummary) => threadTreeGroup(displayed, thread);
  const activeThread = displayed.find(thread => thread.id === activeId);
  const rootFor = (thread: ThreadSummary) => {
    const seen = new Set([thread.id]);
    let root = thread, parent = parentOf(root);
    while (parent && !seen.has(parent.id)) { seen.add(parent.id); root = parent; parent = parentOf(root); }
    return root;
  };
  const activeGroup = activeThread && groupOf(rootFor(activeThread));
  const searchQuery = useSearchParams().get('q') ?? '';
  const [query, setQuery] = useState(searchQuery);
  useEffect(() => { setQuery(searchQuery); }, [searchQuery]);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [chosenProject, setProject] = useState('');
  const projects = [...new Set(displayed.flatMap(thread => thread.project ? [thread.project.name] : []))].sort();
  const project = projects.includes(chosenProject) ? chosenProject : '';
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
  const listed = project ? displayed.filter(thread => thread.project?.name === project) : displayed;
  const matches = listed.filter(thread => matchesThread(thread, query));
  // Search results are direct links to matching threads, including nested children.
  const roots = sidebarThreads(listed, query);
  const attention = roots.filter(thread => groupOf(thread) === 'attention');
  const visibleThreads = shortcutThreads(roots.map(thread => ({ ...thread, group: groupOf(thread) })), folds, searching, !!message);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Control' && !event.repeat && !document.querySelector('dialog[open]')) setShowShortcuts(true);
      const index = threadShortcutIndex(event);
      if (index === null || document.querySelector('dialog[open]')) return;
      const thread = visibleThreads[index];
      if (thread) { event.preventDefault(); navigateWorkspace(threadHref(thread)); }
    };
    const onKeyUp = (event: KeyboardEvent) => { if (event.key === 'Control' || !event.ctrlKey) setShowShortcuts(false); };
    const clear = () => setShowShortcuts(false);
    window.addEventListener('keydown', onKeyDown); window.addEventListener('keyup', onKeyUp); window.addEventListener('blur', clear); document.addEventListener('visibilitychange', clear);
    return () => { window.removeEventListener('keydown', onKeyDown); window.removeEventListener('keyup', onKeyUp); window.removeEventListener('blur', clear); document.removeEventListener('visibilitychange', clear); };
  });
  const card = (thread: ThreadSummary, child = false) => { const descendants = threadDescendants(displayed, thread.id); const index = visibleThreads.findIndex(item => item.id === thread.id); return <ThreadCard key={thread.id} thread={thread} active={thread.id === activeId || descendants.some(item => item.id === activeId)} scope={scopeOf(thread)} legacyId={legacyKey(thread)} naturallySettled={threads.find(item => item.id === thread.id)?.group === 'settled'} descendants={descendants} child={child} shortcut={showShortcuts && index >= 0 ? index + 1 : undefined}/>; };
  const tree = (thread: ThreadSummary) => card(thread);
  const group = (fold: Fold, label: string) => {
    const list = roots.filter(thread => groupOf(thread) === fold);
    // A search opens both groups so that no match stays hidden.
    return <details className="side-group" open={searching || folds[fold]}>
      <summary onClick={event => { event.preventDefault(); if (!searching) toggle(fold); }}>{label}<span>{list.length}</span></summary>
      {list.map(tree)}
    </details>;
  };

  return <section className="home-sidebar" aria-label="Home threads">
    <div className="thread-tools">
      <label className="thread-search"><svg className="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input type="search" placeholder="Search" aria-label="Search threads" autoComplete="off" value={query} onChange={event => setQuery(event.target.value)}/></label>
      <NewThreadLink className="thread-new" aria-label="New thread" title="New thread (Ctrl+Shift+O or Ctrl+Alt+Shift+N)"><svg className="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 5H7a3 3 0 0 0-3 3v9a3 3 0 0 0 3 3h9a3 3 0 0 0 3-3v-4"/><path d="m17 3 4 4-9 9H8v-4Z"/></svg></NewThreadLink>
    </div>
    {projects.length > 1 && <select className="thread-projects" aria-label="Filter by project" value={project} onChange={event => setProject(event.target.value)}>
      <option value="">All projects</option>
      {projects.map(name => <option key={name} value={name}>{name}</option>)}
    </select>}
    <div className="side-runs">
      {message || !threads.length ? <p className="thread-empty">{message ?? 'No threads yet.'}</p> : searching && !matches.length ? <p className="thread-empty" role="status">No matching threads.</p> : <>
        <section className="attention-threads" aria-label="Threads needing attention">{attention.length ? attention.map(tree) : !searching && <p className="thread-empty">You’re all caught up.</p>}</section>
        <div className="side-bottom">{group('working', 'Working')}{group('snoozed', 'Snoozed')}{group('settled', 'Settled')}</div>
      </>}
    </div>
    {children}
  </section>;
}
