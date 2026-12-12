'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { BrandLogo, Button, Kbd, Segmented, SettingsGroup, SettingsRow, Toggle } from '../components/ui';
import { ExecutionLink, useExecutionCache } from './execution-cache';
import { useHomeCache } from './thread-navigation';
import { NotificationSettings } from './completion-notifications';
import { setDeveloperMode, useDeveloperMode } from './developer-mode';
import { setDemoMode, useDemoMode } from './demo-mode';
import { setPullRequestPreference, usePullRequestPreference } from './pull-request-preference';
import { SnoozeSettings, useDispositions } from './thread-preferences';
import { isWorkspaceTab } from '../lib/workspace-tabs';
import { navigateWorkspace, WorkspaceLink } from './workspace-navigation';
import type { HomeResponse } from '../lib/home-data';
import type { ExecutionResponse } from '../lib/execution-data';
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';

const tabs = ['Home', 'Loops', 'Executions', 'Tickets', 'Rules', 'Connectors', 'Settings'];
const modes = ['full', 'collapsed', 'hidden', 'hover'] as const;
type Mode = typeof modes[number];
type Theme = 'light' | 'dark' | 'system';
const resolveTheme = (theme: Theme) => theme === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : theme;
const SidebarContext = createContext<{ mode: Mode; setMode: (mode: Mode) => void; theme: Theme; setTheme: (theme: Theme) => void; pendingTab: string | null; setPendingTab: (tab: string | null) => void }>({ mode: 'full', setMode: () => {}, theme: 'dark', setTheme: () => {}, pendingTab: null, setPendingTab: () => {} });
// Workspace effects can update the cache before the streamed sidebar hydrates.
// Context already handles updates, so only the hydration snapshot needs a fallback.
const noSubscribe = () => () => {};
function useSidebarValue<T>(live: T, server: T) {
  return useSyncExternalStore(noSubscribe, () => live, () => server);
}


/** A workspace tab link that is highlighted as soon as it is clicked, while the server renders the new page. */
function TabLink({ name, activeTab, children, onSelect }: { name: string; activeTab: string; children: ReactNode; onSelect?: () => void }) {
  const { pendingTab, setPendingTab } = useContext(SidebarContext);
  const router = useRouter();
  const { lastHref } = useHomeCache();
  const { lastHref: lastExecution } = useExecutionCache();
  const baseHref = `/?tab=${name.toLowerCase()}`;
  const href = useSidebarValue(name === 'Home' ? lastHref : name === 'Executions' ? lastExecution : baseHref, baseHref);
  const current = (pendingTab ?? activeTab) === name;
  function click(event: MouseEvent) {
    if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0) onSelect?.();
    if (name === activeTab || (isWorkspaceTab(activeTab.toLowerCase()) && isWorkspaceTab(name.toLowerCase())) ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    setPendingTab(name);
  }
  return <WorkspaceLink href={href} aria-current={current ? 'page' : undefined} title={name} prefetch={false} onMouseEnter={() => { if (name !== activeTab && !(isWorkspaceTab(activeTab.toLowerCase()) && isWorkspaceTab(name.toLowerCase()))) router.prefetch(href); }} onFocus={() => { if (name !== activeTab && !(isWorkspaceTab(activeTab.toLowerCase()) && isWorkspaceTab(name.toLowerCase()))) router.prefetch(href); }} onClick={click}>{children}</WorkspaceLink>;
}

export function SidebarProvider({ children, initialMode }: { children: ReactNode; initialMode: Mode }) {
  const [mode, setModeState] = useState<Mode>(initialMode);
  const [theme, setThemeState] = useState<Theme>('dark');
  const [pendingTab, setPendingTab] = useState<string | null>(null);
  // A new URL means the clicked tab has rendered.
  const params = useSearchParams().toString();
  const router = useRouter();
  const home = useHomeCache();
  const executions = useExecutionCache();
  const latest = useRef({ home, executions });
  latest.current = { home, executions };
  useEffect(() => {
    const controller = new AbortController();
    const currentTab = new URLSearchParams(params).get('tab') ?? 'home';
    const timer = window.setTimeout(() => {
      const { home, executions } = latest.current;
      if (currentTab !== 'home' && !home.cache.list) {
        const read = { revision: home.revision, readAt: Date.now() };
        void fetch('/api/home?list=1&composer=1', { cache: 'no-store', signal: controller.signal })
          .then(response => response.ok ? response.json() as Promise<HomeResponse> : null)
          .then(data => {
            if (data?.status === 'ready' && !controller.signal.aborted && !latest.current.home.cache.list && latest.current.home.revision === read.revision) home.store(data, undefined, read);
          }).catch(() => {});
      }
      if (currentTab !== 'executions' && !executions.cache.list) {
        const read = { revision: executions.revision, readAt: Date.now() };
        void fetch('/api/executions?issues=1', { cache: 'no-store', signal: controller.signal })
          .then(response => response.ok ? response.json() as Promise<ExecutionResponse> : null)
          .then(data => {
            if (data?.status === 'ready' && !controller.signal.aborted && !latest.current.executions.cache.list && latest.current.executions.revision === read.revision) executions.store(data, null, read);
          }).catch(() => {});
      }
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [params]);
  // Refresh preloaded server sections in the background without interrupting an editor.
  useEffect(() => {
    let lastRefresh = Date.now();
    const revalidate = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastRefresh < 60_000) return;
      const current = new URLSearchParams(window.location.search);
      if (current.has('workflow') || document.querySelector('dialog[open]') || document.activeElement?.matches('input, textarea, select, [contenteditable="true"]')) return;
      lastRefresh = Date.now();
      router.refresh();
    };
    const timer = window.setInterval(revalidate, 60_000);
    document.addEventListener('visibilitychange', revalidate);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', revalidate); };
  }, [router]);
  useEffect(() => setPendingTab(null), [params]);
  useEffect(() => {
    const saved = document.cookie.match(/(?:^|; )eniloo-theme=([^;]*)/)?.[1];
    setThemeState(saved === 'system' ? 'system' : document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
    try { const saved = localStorage.getItem('eniloo-sidebar'); if (modes.includes(saved as Mode)) { setModeState(saved as Mode); document.cookie = `eniloo-sidebar=${saved}; Path=/; Max-Age=31536000; SameSite=Lax`; } } catch { /* The cookie still stores the preference. */ }
    document.documentElement.classList.remove('sidebar-pending');
  }, []);
  function setTheme(value: Theme) { setThemeState(value); document.documentElement.dataset.theme = resolveTheme(value); document.cookie = `eniloo-theme=${value}; Path=/; Max-Age=31536000; SameSite=Lax`; }
  function setMode(value: Mode) { setModeState(value); document.cookie = `eniloo-sidebar=${value}; Path=/; Max-Age=31536000; SameSite=Lax`; try { localStorage.setItem('eniloo-sidebar', value); } catch { /* The cookie still stores the preference. */ } }
  useEffect(() => {
    if (theme !== 'system') return;
    const query = matchMedia('(prefers-color-scheme: light)');
    const apply = () => { document.documentElement.dataset.theme = query.matches ? 'light' : 'dark'; };
    query.addEventListener('change', apply);
    return () => query.removeEventListener('change', apply);
  }, [theme]);
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'b' && !target?.closest('input, textarea, select, dialog, [contenteditable="true"]')) {
        event.preventDefault(); setMode(modes[(modes.indexOf(mode) + 1) % modes.length]);
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mode]);
  return <SidebarContext.Provider value={{ mode, setMode, theme, setTheme, pendingTab, setPendingTab }}><main className={`sidebar-${mode}`} aria-busy={pendingTab ? true : undefined}>{children}</main></SidebarContext.Provider>;
}

export function Icon({ name }: { name: string }) {
  const paths: Record<string, ReactNode> = {
    Home: <><path d="m3 11 9-8 9 8"/><path d="M5 10v10h14V10M9 20v-6h6v6"/></>,
    Loops: <path d="M8 4h8a6 6 0 0 1 0 12H8a4 4 0 0 1 0-8h7m-3-3 3 3-3 3"/>,
    Executions: <path d="m8 6-6 6 6 6m8-12 6 6-6 6M14 4l-4 16"/>,
    Tickets: <><rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 8h8M8 12h8M8 16h5"/></>,
    Rules: <><path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="10" cy="18" r="2"/></>,
    Verification: <><path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6Z"/><path d="m8 12 3 3 5-6"/></>,
    Connectors: <path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-6 6v4M12 17a6 6 0 0 1-6-6"/>,
    Settings: <><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2m10 10 2 2M19 5l-2 2M7 17l-2 2"/></>,
    Toggle: <><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/></>,
  };
  return <svg className="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

function Navigation({ activeTab }: { activeTab: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const query = matchMedia('(min-width: 701px)');
    const closeOnDesktop = () => { if (query.matches) dialog.current?.close(); };
    query.addEventListener('change', closeOnDesktop);
    return () => query.removeEventListener('change', closeOnDesktop);
  }, []);
  const extraActive = groups[1].includes(activeTab);
  return <>
    <nav className="mobile-nav" aria-label="Workspace">
      {groups[0].map(name => <TabLink key={name} name={name} activeTab={activeTab}><Icon name={name}/><span>{name}</span></TabLink>)}
      <button type="button" className="mobile-menu-button" aria-label="Open more navigation" aria-haspopup="dialog" aria-controls="mobile-menu" data-active={extraActive || undefined} onClick={() => dialog.current?.showModal()}><svg className="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg><span>More</span></button>
    </nav>
    <dialog ref={dialog} id="mobile-menu" className="mobile-menu" aria-labelledby="mobile-menu-title" onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
      <div className="mobile-menu-head"><h2 id="mobile-menu-title">More navigation</h2><button type="button" aria-label="Close navigation" onClick={() => dialog.current?.close()}><svg className="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
      <nav aria-label="More workspace navigation">{groups[1].map(name => <TabLink key={name} name={name} activeTab={activeTab} onSelect={() => dialog.current?.close()}><Icon name={name}/><span>{name}</span></TabLink>)}</nav>
    </dialog>
  </>;
}
const groups = [['Home', 'Loops', 'Executions', 'Tickets'], ['Rules', 'Connectors', 'Settings']];

export function Sidebar({ activeTab: serverTab, user, repository, attention = [], scope = '' }: { activeTab?: string; user?: string; repository?: string; attention?: string[]; scope?: string }) {
  const params = useSearchParams();
  const activeTab = serverTab ?? tabs.find(name => name.toLowerCase() === params.get('tab')) ?? 'Home';
  const { setMode } = useContext(SidebarContext);
  const { cache } = useHomeCache();
  const router = useRouter();
  const { values, now } = useDispositions();
  const cachedAttention = activeTab === 'Home' && cache.workspace?.scope === scope ? cache.list?.data.attention : undefined;
  const liveAttention = useSidebarValue(cachedAttention ?? attention, attention);
  const count = liveAttention.filter(id => { const state = values[`${scope}:${id}`]; return !(state?.settled === true || (state?.until && state.until > now)); }).length;
  // Search lives in the Home thread list.
  function search() {
    const focus = () => document.querySelector<HTMLInputElement>('.thread-search input')?.focus();
    if (document.querySelector('.thread-search input')) focus();
    else {
      if (isWorkspaceTab(activeTab.toLowerCase())) navigateWorkspace('/?tab=home');
      else router.push('/?tab=home');
      window.setTimeout(focus, 600);
    }
  }
  return <aside id="main-sidebar">
    <div className="side-brand">
      <WorkspaceLink href="/?tab=home" className="side-logo" aria-label="EniLoop home"><BrandLogo height={16}/><span className="side-wordmark">EniLoop</span></WorkspaceLink>
      <button type="button" className="side-collapse" onClick={() => setMode('collapsed')} aria-label="Collapse sidebar" title="Collapse sidebar"><Icon name="Toggle"/></button>
    </div>
    <button type="button" className="side-search" onClick={search} aria-label="Search threads"><svg className="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><span>Search</span></button>
    <nav aria-label="Workspace">{groups.map((group, index) => <div className="side-group-links" key={index}>
      {index === 1 && <div className="side-label">Configure</div>}
      {group.map(name => <TabLink key={name} name={name} activeTab={activeTab}><Icon name={name}/><span>{name}</span>{name === 'Home' && count > 0 && <span className="side-badge" aria-label={`${count} need attention`}>{count}</span>}</TabLink>)}
    </div>)}</nav>
    <div className="side-foot">
      <Link href="/?tab=connectors" className="side-repo"><span className="side-repo-label">Repository</span><span className="side-repo-name"><span className={`ui-dot ${repository ? 'ui-tone-success' : 'ui-tone-neutral'}`} aria-hidden="true"/><span>{repository ?? 'Not connected'}</span></span></Link>
      {user ? <div className="side-user"><span className="side-avatar" aria-hidden="true">{user.charAt(0).toUpperCase()}</span><span className="side-user-text"><span>{user}</span><small>GitHub</small></span></div>
        : <a className="side-user" href="/api/auth/login"><span className="side-avatar" aria-hidden="true">?</span><span className="side-user-text"><span>Sign in</span><small>GitHub</small></span></a>}
    </div>
  </aside>;
}
export function WorkspaceHeader({ activeTab, detail }: { activeTab: string; detail?: string }) {
  const { mode, setMode } = useContext(SidebarContext);
  return <><header>{mode !== 'full' && <button type="button" className="sidebar-toggle" onClick={() => setMode('full')} aria-label="Open sidebar" title="Open sidebar" aria-controls="main-sidebar"><Icon name="Toggle"/></button>}<WorkspaceLink href="/?tab=home" className="crumb-root">EniLoop</WorkspaceLink><span className="crumb">/</span>{detail ? <><ExecutionLink href="/?tab=executions" className="crumb-link">{activeTab}</ExecutionLink><span className="crumb">/</span><span className="crumb-current">{detail}</span></> : <span className="crumb-current">{activeTab}</span>}</header><Navigation activeTab={activeTab}/></>;
}
export function SidebarSettings({ csrfToken }: { csrfToken?: string }) {
  const { mode, setMode, theme, setTheme } = useContext(SidebarContext);
  const developerMode = useDeveloperMode();
  const demoMode = useDemoMode();
  const createPullRequest = usePullRequestPreference();
  const modeLabels: Record<Mode, string> = { full: 'Full', collapsed: 'Collapsed', hidden: 'Hidden', hover: 'On hover' };
  const themes: { id: Theme; label: string }[] = [{ id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark' }, { id: 'system', label: 'System' }];
  return <div className="settings-page">
    <div><h1>Settings</h1><p>Preferences saved in this browser.</p></div>
    <SettingsGroup title="Appearance">
      <SettingsRow label="Theme" description="Choose how EniLoop looks." labelId="theme-setting">
        <div className="theme-tiles" role="radiogroup" aria-labelledby="theme-setting">{themes.map(item => <button key={item.id} type="button" role="radio" aria-checked={theme === item.id} className="theme-tile" onClick={() => setTheme(item.id)}><span className={`theme-preview theme-preview-${item.id}`}/>{item.label}</button>)}</div>
      </SettingsRow>
      <SettingsRow label="Sidebar" description={<>Full shows icons and labels. <Kbd>Ctrl B</Kbd> cycles views.</>}>
        <Segmented label="Main sidebar" value={mode} onChange={setMode} items={modes.map(id => ({ id, label: modeLabels[id] }))}/>
      </SettingsRow>
    </SettingsGroup>
    <SettingsGroup title="Agent runs">
      <SettingsRow label="Create pull requests for changes" description="Add @nopr to skip for a run." htmlFor="create-pull-request"><Toggle id="create-pull-request" label="Create pull requests for changes" checked={createPullRequest} onChange={event => setPullRequestPreference(event.target.checked)}/></SettingsRow>
    </SettingsGroup>
    <SettingsGroup title="Demo">
      <SettingsRow label="Demo mode" description="Replay a finished execution in about 45 seconds. Record a real run first, then open it in Executions. New runs still execute normally." htmlFor="demo-mode"><Toggle id="demo-mode" label="Demo mode" checked={demoMode} onChange={event => setDemoMode(event.target.checked)}/></SettingsRow>
    </SettingsGroup>
    <SnoozeSettings/>
    <NotificationSettings/>
    {csrfToken && <SettingsGroup title="Account">
      <SettingsRow label="GitHub account" description="Sign out of your GitHub account on this device.">
        <form method="post" action="/api/auth/logout"><input type="hidden" name="csrf" value={csrfToken}/><Button type="submit">Sign out</Button></form>
      </SettingsRow>
    </SettingsGroup>}
    <SettingsGroup title="Developer">
      <SettingsRow label="Developer mode" description="Show agent debug records in execution timelines and copied logs." htmlFor="developer-mode"><Toggle id="developer-mode" label="Developer mode" checked={developerMode} onChange={event => setDeveloperMode(event.target.checked)}/></SettingsRow>
    </SettingsGroup>
    <p className="settings-credit">Composer, model picker, streaming response and toast by <a href="https://www.rareui.com/" target="_blank" rel="noreferrer">Rare UI</a>.</p>
    <p className="sidebar-narrow-note">Sidebar views are available on screens wider than 700px. On this screen, use the navigation tabs and More menu.</p>
  </div>;
}
