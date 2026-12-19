'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Bell, CircleDot, Code2, GitBranch, Home, Laptop, Layers, MessageSquare, Palette, Plug, Search, Settings, ShieldCheck, Ticket, X, type LucideIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useSwitchProject } from './use-switch-project';
import { matchGlobalResults, type GlobalSearchResponse, type GlobalSearchResult } from '../lib/global-search-results';
import { remoteThreads } from '../lib/remote-threads';
import { threadHref } from '../lib/threads';
import type { RemoteMachine } from './remote-machines';
import { globalSearchDestinations } from '../lib/global-search';
import { navigateWorkspace } from './workspace-navigation';
import { LoadingIndicator } from '../components/loading-indicator';
import './global-search.css';

const icons: Record<string, LucideIcon> = {
  Home, Executions: CircleDot, Tickets: Ticket, Settings, Theme: Palette, Sidebar: Layers,
  'Create pull requests': GitBranch, Notifications: Bell, 'Developer mode': Code2,
  Connectors: Plug, Loops: Layers, Rules: ShieldCheck, Machines: Laptop,
};

function Result({ icon: Icon, label, detail, active, id, onClick, onHover }: { icon: LucideIcon; label: string; detail: string; active: boolean; id: string; onClick: () => void; onHover: () => void }) {
  return <button type="button" role="option" aria-selected={active} id={id} tabIndex={-1} className="global-search-result" onClick={onClick} onMouseMove={onHover}>
    <Icon className="global-search-icon" size={18} aria-hidden="true"/>
    <span className="global-search-copy"><span className="global-search-label">{label}</span><span className="global-search-detail">{detail}</span></span>
  </button>;
}

export function GlobalSearch({ open, onClose }: { open: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const router = useRouter();
  const switchProject = useSwitchProject();
  const [response, setResponse] = useState<{ query: string; data?: GlobalSearchResponse; error?: string } | null>(null);
  const [switchError, setSwitchError] = useState('');
  const [switching, setSwitching] = useState(false);
  useEffect(() => {
    if (!open || !query.trim()) return;
    const controller = new AbortController();
    const value = query.trim();
    const timer = window.setTimeout(() => {
      fetch(`/api/global-search?q=${encodeURIComponent(value)}`, { signal: controller.signal })
        .then(async response => {
          if (!response.ok) throw new Error();
          const data = await response.json() as GlobalSearchResponse;
          if (data.signedOut) return data;
          try {
            const remote = await fetch('/api/remote', { signal: controller.signal });
            if (!remote.ok) throw new Error();
            const machines = (await remote.json() as { machines: RemoteMachine[] }).machines;
            const threads: GlobalSearchResult[] = remoteThreads(machines).map(thread => ({
              kind: 'thread', id: thread.id, title: thread.title, repositoryId: 0,
              repository: thread.remote?.machineName ?? '', detail: `Thread · ${thread.remote?.machineName ?? 'Machine'}`,
              searchText: `${thread.label} ${thread.remote?.machineName ?? ''}`, href: threadHref(thread),
            }));
            return { ...data, results: [...data.results, ...matchGlobalResults(threads, value)].sort((a, b) => ['thread', 'execution', 'ticket'].indexOf(a.kind) - ['thread', 'execution', 'ticket'].indexOf(b.kind)) };
          } catch {
            if (controller.signal.aborted) throw new Error();
            return { ...data, failed: [...data.failed, 'Remote threads'] };
          }
        })
        .then(data => { if (!controller.signal.aborted) setResponse({ query: value, data }); })
        .catch(() => { if (!controller.signal.aborted) setResponse({ query: value, error: 'Unable to search your workspace. Try again.' }); });
    }, 200);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [open, query]);
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (open && !node.open) { setQuery(''); setActive(0); setResponse(null); setSwitchError(''); node.showModal(); node.querySelector<HTMLInputElement>('input')?.focus(); }
    if (!open && node.open) node.close();
  }, [open]);
  const text = query.trim();
  const pages = globalSearchDestinations(text).filter(item => text || !['Theme', 'Sidebar', 'Create pull requests', 'Notifications', 'Developer mode'].includes(item.label));
  const currentResponse = response?.query === text ? response : null;
  const searching = !!text && !currentResponse;
  const matches = currentResponse?.data?.results ?? [];
  const results = [...pages.map(item => ({ ...item, icon: icons[item.label] ?? Search, section: 'Pages and settings' })), ...matches.map(item => ({ ...item, icon: item.kind === 'thread' ? MessageSquare : item.kind === 'execution' ? CircleDot : Ticket, section: item.kind === 'thread' ? 'Threads' : item.kind === 'execution' ? 'Executions' : 'Tickets' }))];
  const selectedIndex = Math.min(active, Math.max(0, results.length - 1));
  useEffect(() => { dialog.current?.querySelector<HTMLElement>(`[id="${listId}-${selectedIndex}"]`)?.scrollIntoView({ block: 'nearest' }); }, [selectedIndex, listId]);
  async function go(item: (typeof results)[number]) {
    if (switching) return;
    const match = 'kind' in item ? item as GlobalSearchResult : null;
    const data = currentResponse?.data;
    if (match?.switchRepository && match.repositoryId !== data?.selectedRepositoryId) {
      if (!data?.csrf) { setSwitchError('Unable to switch repositories. Try searching again.'); return; }
      setSwitching(true); setSwitchError('');
      try { await switchProject(match.repositoryId, data.csrf); }
      catch { setSwitching(false); setSwitchError('Unable to switch repositories. Try again.'); return; }
      setSwitching(false);
    }
    onClose();
    if (match?.kind === 'ticket') router.push(item.href);
    else navigateWorkspace(item.href, true);
  }
  return <dialog ref={dialog} className="global-search" aria-labelledby="global-search-title" onClose={onClose} onClick={event => { if (event.target === dialog.current) onClose(); }}>
    <div className="global-search-header"><label id="global-search-title" htmlFor="global-search-input">Search Eniloop</label><button type="button" onClick={onClose} aria-label="Close search"><X size={18} aria-hidden="true"/></button></div>
    <input id="global-search-input" autoFocus type="search" role="combobox" aria-expanded={open} aria-controls={listId} aria-activedescendant={results.length ? `${listId}-${selectedIndex}` : undefined} placeholder="Search pages, settings, runs and tickets" value={query} onChange={event => { setQuery(event.target.value); setResponse(null); setActive(0); }} onKeyDown={event => {
      if (!results.length) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        setActive(index => (index + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
      } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
        event.preventDefault();
        void go(results[selectedIndex]);
      }
    }}/>
    {searching && <div className="global-search-loading"><LoadingIndicator compact label="Searching threads, executions and tickets"/></div>}
    <div className="global-search-results" role="listbox" id={listId} aria-label="Search results" aria-busy={searching}>
      {results.map((item, index) => <span key={`${item.section}:${item.href}:${index}`}>
        {(index === 0 || results[index - 1].section !== item.section) && <div className="global-search-section" role="presentation">{!text && index === 0 ? 'Go to' : item.section}</div>}
        <Result id={`${listId}-${index}`} active={selectedIndex === index} icon={item.icon} label={'title' in item ? item.title : item.label} detail={item.detail} onClick={() => void go(item)} onHover={() => setActive(index)}/>
      </span>)}
      {currentResponse?.data?.signedOut && <p className="global-search-status" role="status">Sign in to search threads, executions and tickets.</p>}
      {currentResponse?.data && !currentResponse.data.signedOut && !matches.length && <p className="global-search-status" role="status">No matching threads, executions or tickets.</p>}
      {currentResponse?.data?.failed.length ? <p className="global-search-status" role="status">Some results could not be loaded: {currentResponse.data.failed.join(', ')}.</p> : null}
      {(currentResponse?.error || switchError) && <p className="global-search-status" role="alert">{switchError || currentResponse?.error}</p>}
      {switching && <p className="global-search-status" role="status">Switching repository…</p>}
    </div>
  </dialog>;
}
