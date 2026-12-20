'use client';

import { appShortcut } from '../lib/app-shortcuts';
import { GlobalSearch } from './global-search';
import { ProjectChooser } from './project-chooser';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { BrandLogo, Button, Kbd, Segmented, SettingsGroup, SettingsRow, Toggle } from '../components/ui';
import { ExecutionLink, useExecutionCache } from './execution-cache';
import { homeHref, newThreadHref, useHomeCache } from './thread-navigation';
import { useSwitchProject } from './use-switch-project';
import { toast } from 'sonner';
import { NotificationSettings } from './completion-notifications';
import { setDeveloperMode, useDeveloperMode } from './developer-mode';
import { setAttemptStepOrder, useAttemptStepOrder } from './attempt-step-order';
import { setPullRequestPreference, usePullRequestPreference } from './pull-request-preference';
import { defaultHomeGradient, homeGradientColors, setHomeGradientPreference, useHomeGradientPreference } from './home-gradient-preference';
import { SnoozeSettings, undoThreadSettlement, useDispositions } from './thread-preferences';
import { isWorkspaceTab } from '../lib/workspace-tabs';
import { navigateWorkspace, WorkspaceLink } from './workspace-navigation';
import type { HomeResponse } from '../lib/home-data';
import type { ExecutionResponse } from '../lib/execution-data';
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';

const tabs = ['Home', 'Loops', 'Executions', 'Tickets', 'Rules', 'Connectors', 'Machines', 'Settings'];
const modes = ['full', 'collapsed', 'hidden', 'hover'] as const;
type Mode = typeof modes[number];
type Theme = 'light' | 'dark' | 'midnight' | 'system';
const resolveTheme = (theme: Theme) => theme === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : theme;
const SidebarContext = createContext<{ mode: Mode; setMode: (mode: Mode) => void; theme: Theme; setTheme: (theme: Theme) => void; pendingTab: string | null; setPendingTab: (tab: string | null) => void }>({ mode: 'full', setMode: () => {}, theme: 'dark', setTheme: () => {}, pendingTab: null, setPendingTab: () => {} });

// Workspace effects can update the cache before the streamed sidebar hydrates.
// Context already handles updates, so only the hydration snapshot needs a fallback.
const noSubscribe = () => () => {};
function useSidebarValue<T>(live: T, server: T) {
  return useSyncExternalStore(noSubscribe, () => live, () => server);
}

/** A workspace tab link that is highlighted as soon as it is clicked, while the server renders the new page. */
function TabLink({ name, activeTab, children, onSelect, mobile = false }: { name: string; activeTab: string; children: ReactNode; onSelect?: () => void; mobile?: boolean }) {
  const { pendingTab, setPendingTab } = useContext(SidebarContext);
  const router = useRouter();
  const { lastHref } = useHomeCache();
  const { lastHref: lastExecution } = useExecutionCache();
  const baseHref = `/?tab=${name.toLowerCase()}`;
  const href = useSidebarValue(name === 'Home' && !mobile ? lastHref : name === 'Executions' ? lastExecution : baseHref, baseHref);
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
        void fetch('/api/home?list=1', { cache: 'no-store', signal: controller.signal })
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
    setThemeState(saved === 'system' ? 'system' : (['light', 'dark', 'midnight'] as const).find(name => name === document.documentElement.dataset.theme) ?? 'midnight');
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
    Machines: <><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></>,
    Settings: <><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2m10 10 2 2M19 5l-2 2M7 17l-2 2"/></>,
    Toggle: <><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/></>,
  };
  return <svg className="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

const sidebarIcons: Record<string, ReactNode> = {
  Home: <><path d="m3 10 7.8-6.4a1.9 1.9 0 0 1 2.4 0L21 10M5.5 8.5V19a1.5 1.5 0 0 0 1.5 1.5h10a1.5 1.5 0 0 0 1.5-1.5V8.5M10 20.5v-5h4v5" /></>,
  Loops: <><path d="M17 3.5 20.5 7 17 10.5M20 7H8a4 4 0 0 0-4 4m3 9.5L3.5 17 7 13.5M4 17h12a4 4 0 0 0 4-4" /></>,
  Executions: <><rect x="3" y="5" width="18" height="14" rx="3" /><path d="m7 9 3 3-3 3m6 0h4" /></>,
  Tickets: <><path d="M5 5h14a2 2 0 0 1 2 2v2.5a2.5 2.5 0 0 0 0 5V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2.5a2.5 2.5 0 0 0 0-5V7a2 2 0 0 1 2-2Zm10 0v2m0 4v2m0 4v2" /></>,
  Rules: <><path d="M4 7h5m4 0h7M4 17h10m4 0h2" /><circle cx="11" cy="7" r="2" /><circle cx="16" cy="17" r="2" /></>,
  Connectors: <><path d="m13 7 4 4m-2-6 2-2m2 6 2-2M8.5 15.5 4 20m3-8 5-5 5 5-5 5a3.5 3.5 0 0 1-5-5Z" /></>,
  Machines: <><rect x="3.5" y="4.5" width="17" height="12" rx="2" /><path d="M8 20h8m-4-3.5V20" /></>,
  Settings: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.6 1.6 0 0 0 .32 1.77l.07.07a1.9 1.9 0 0 1-2.69 2.69l-.07-.07a1.6 1.6 0 0 0-1.77-.32 1.6 1.6 0 0 0-.96 1.46v.2a1.9 1.9 0 0 1-3.8 0v-.1a1.6 1.6 0 0 0-1.05-1.47 1.6 1.6 0 0 0-1.77.32l-.07.07a1.9 1.9 0 0 1-2.69-2.69l.07-.07A1.6 1.6 0 0 0 5.31 15a1.6 1.6 0 0 0-1.46-.96h-.2a1.9 1.9 0 0 1 0-3.8h.1a1.6 1.6 0 0 0 1.47-1.05 1.6 1.6 0 0 0-.32-1.77l-.07-.07a1.9 1.9 0 0 1 2.69-2.69l.07.07a1.6 1.6 0 0 0 1.77.32h.08a1.6 1.6 0 0 0 .96-1.46v-.2a1.9 1.9 0 0 1 3.8 0v.1a1.6 1.6 0 0 0 .96 1.47 1.6 1.6 0 0 0 1.77-.32l.07-.07a1.9 1.9 0 0 1 2.69 2.69l-.07.07a1.6 1.6 0 0 0-.32 1.77v.08a1.6 1.6 0 0 0 1.46.96h.2a1.9 1.9 0 0 1 0 3.8h-.1a1.6 1.6 0 0 0-1.46 1.06Z" transform="translate(1.05 1.05) scale(.91)" /></>,
};

function SidebarIcon({ name }: { name: string }) {
  return <svg className="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{sidebarIcons[name]}</svg>;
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
      {groups[0].map(name => <TabLink key={name} name={name} activeTab={activeTab} mobile><Icon name={name}/><span>{name}</span></TabLink>)}
      <button type="button" className="mobile-menu-button" aria-label="Open more navigation" aria-haspopup="dialog" aria-controls="mobile-menu" data-active={extraActive || undefined} onClick={() => dialog.current?.showModal()}><svg className="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg><span>More</span></button>
    </nav>
    <dialog ref={dialog} id="mobile-menu" className="mobile-menu" aria-labelledby="mobile-menu-title" onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
      <div className="mobile-menu-head"><h2 id="mobile-menu-title">More navigation</h2><button type="button" aria-label="Close navigation" onClick={() => dialog.current?.close()}><svg className="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
      <nav aria-label="More workspace navigation">{groups[1].map(name => <TabLink key={name} name={name} activeTab={activeTab} onSelect={() => dialog.current?.close()}><Icon name={name}/><span>{name}</span></TabLink>)}</nav>
    </dialog>
  </>;
}
const groups = [['Home', 'Loops', 'Executions', 'Tickets'], ['Rules', 'Connectors', 'Machines', 'Settings']];

export function Sidebar({ activeTab: serverTab, user, attention = [], scope = '' }: { activeTab?: string; user?: string; attention?: string[]; scope?: string }) {
  const params = useSearchParams();
  const router = useRouter();
  const activeTab = serverTab ?? tabs.find(name => name.toLowerCase() === params.get('tab')) ?? 'Home';
  const { setMode } = useContext(SidebarContext);
  const { cache } = useHomeCache();
  const switchProject = useSwitchProject();
  const { values, now } = useDispositions();
  const cachedAttention = activeTab === 'Home' && cache.workspace?.scope.startsWith(`${scope}:`) ? cache.list?.data.attention : undefined;
  const liveAttention = useSidebarValue(cachedAttention ?? attention, attention);
  const count = liveAttention.filter(id => { const state = values[id]; return !(state?.settled === true || (state?.until && state.until > now)); }).length;
  const [searchOpen, setSearchOpen] = useState(false);
  const [projectOpen, setProjectOpen] = useState(false);
  function search() { setSearchOpen(true); }
  const shortcutTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearInterval(shortcutTimer.current), []);
  useEffect(() => {
    const openNewThread = () => {
      if (isWorkspaceTab(activeTab.toLowerCase())) navigateWorkspace(newThreadHref);
      else router.push(newThreadHref);
    };
    const onKey = (event: KeyboardEvent) => {
      const action = appShortcut(event);
      if (!action || document.querySelector('dialog[open]')) return;
      if (action === 'undo-settlement') {
        const target = event.target;
        if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select'))) return;
        if (undoThreadSettlement()) event.preventDefault();
        return;
      }
      event.preventDefault();
      window.clearInterval(shortcutTimer.current);
      if (action === 'search') { search(); return; }
      if (action === 'new-project') { setProjectOpen(true); return; }
      if (action === 'new-thread') {
        const chat = activeTab === 'Home' ? params.get('chat') : null;
        const threadKey = chat ? `chat-${chat}` : activeTab === 'Home' ? params.get('run') : null;
        const detail = threadKey ? cache.details.get(threadKey)?.data : undefined;
        const project = detail?.kind === 'run' ? detail.repository
          : cache.list?.data.threads.find(thread => thread.id === threadKey)?.project;
        const workspace = cache.workspace;
        if (workspace && project && project.id !== workspace.repository?.id) {
          void switchProject(project.id, workspace.csrf).then(openNewThread, () => toast.error('Unable to switch projects. Try again.'));
        } else openNewThread();
        return;
      }
      const deliver = () => {
        const composer = document.querySelector<HTMLElement>('.home-prompt');
        if (!composer?.getClientRects().length) return false;
        composer.dispatchEvent(new CustomEvent('eniloop-shortcut', { detail: action }));
        return true;
      };
      if (deliver()) return;
      openNewThread();
      let attempts = 0;
      shortcutTimer.current = window.setInterval(() => { if (deliver() || ++attempts >= 50) window.clearInterval(shortcutTimer.current); }, 100);
    };
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('keydown', onKey, true); };
  });
  return <aside id="main-sidebar">
    <ProjectChooser open={projectOpen} onClose={() => setProjectOpen(false)}/>
    <GlobalSearch open={searchOpen} onClose={() => setSearchOpen(false)}/>
    <div className="side-brand">
      <WorkspaceLink href="/?tab=home" className="side-logo" aria-label="EniLoop home"><BrandLogo height={12}/><span className="side-wordmark">EniLoop</span></WorkspaceLink>
      <button type="button" className="side-collapse" onClick={() => setMode('collapsed')} aria-label="Collapse sidebar" title="Collapse sidebar"><Icon name="Toggle"/></button>
    </div>
    <button type="button" className="side-search" onClick={search} aria-label="Search Eniloop"><svg className="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><span>Search</span></button>
    <nav aria-label="Workspace">{groups.map((group, index) => <div className="side-group-links" key={index}>
      {index === 1 && <div className="side-label">Configure</div>}
      {group.map(name => <TabLink key={name} name={name} activeTab={activeTab}><SidebarIcon name={name}/><span>{name}</span>{name === 'Home' && count > 0 && <span className="side-badge" aria-label={`${count} need attention`}>{count}</span>}</TabLink>)}
    </div>)}</nav>
    <div className="side-foot">
      {user ? <WorkspaceLink className="side-user" href="/?tab=settings" aria-label={`Account settings for ${user}`}>
        <span className="side-avatar" aria-hidden="true">{user.charAt(0).toUpperCase()}<img src={`https://github.com/${encodeURIComponent(user)}.png?size=64`} alt="" onError={event => { event.currentTarget.hidden = true; }}/></span>
        <span className="side-user-text"><span>{user}</span><small>GitHub</small></span>
        <svg className="side-user-chevron nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m8 10 4 4 4-4"/></svg>
      </WorkspaceLink> : <a className="side-user" href="/api/auth/login" aria-label="Sign in with GitHub"><span className="side-avatar" aria-hidden="true">?</span><span className="side-user-text"><span>Sign in</span><small>GitHub</small></span></a>}
    </div>
  </aside>;
}
export function WorkspaceHeader({ activeTab, detail, thread, mobileHome }: { activeTab: string; detail?: string; thread?: { project: string; title: string }; mobileHome?: 'list' | 'back' }) {
  const { mode, setMode } = useContext(SidebarContext);
  return <><header className={thread ? 'home-thread-header' : undefined}>
    {mode !== 'full' && <button type="button" className="sidebar-toggle" onClick={() => setMode('full')} aria-label="Open sidebar" title="Open sidebar" aria-controls="main-sidebar"><Icon name="Toggle"/></button>}
    {mobileHome === 'back' && <WorkspaceLink href={homeHref} className="home-mobile-back" aria-label="Back to threads"><ArrowLeft size={20} aria-hidden="true"/></WorkspaceLink>}
    {mobileHome === 'list' && <h1 className="home-mobile-title">Threads</h1>}
    {thread ? <nav className="home-thread-crumbs" aria-label="Breadcrumb">
      <WorkspaceLink href="/?tab=home" className="crumb-root" title={thread.project}>{thread.project}</WorkspaceLink>
      <span className="crumb" aria-hidden="true">/</span>
      <h1 className="crumb-current" aria-current="page" title={thread.title}>{thread.title}</h1>
    </nav> : <><WorkspaceLink href="/?tab=home" className="crumb-root">EniLoop</WorkspaceLink><span className="crumb">/</span>{detail ? <><ExecutionLink href="/?tab=executions" className="crumb-link">{activeTab}</ExecutionLink><span className="crumb">/</span><span className="crumb-current">{detail}</span></> : <span className="crumb-current">{activeTab}</span>}</>}
  </header><Navigation activeTab={activeTab}/></>;
}
export function SidebarSettings({ csrfToken }: { csrfToken?: string }) {
  const { mode, setMode, theme, setTheme } = useContext(SidebarContext);
  const developerMode = useDeveloperMode();
  const attemptStepOrder = useAttemptStepOrder();
  const focusSetting = useSearchParams().get('focus');
  useEffect(() => {
    const selectors: Record<string, string> = {
      theme: '.theme-tiles [role="radio"][aria-checked="true"]',
      sidebar: '[aria-label="Main sidebar"] button[aria-checked="true"]',
      'pull-requests': '#create-pull-request', notifications: '#notify-toast', developer: '#developer-mode',
    };
    const selector = focusSetting && selectors[focusSetting];
    if (!selector) return;
    const frame = requestAnimationFrame(() => {
      const target = document.querySelector<HTMLElement>(selector);
      target?.scrollIntoView({ block: 'center' });
      target?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusSetting]);
  const createPullRequest = usePullRequestPreference();
  const homeGradient = useHomeGradientPreference() ?? defaultHomeGradient;
  const modeLabels: Record<Mode, string> = { full: 'Full', collapsed: 'Collapsed', hidden: 'Hidden', hover: 'On hover' };
  const themes: { id: Theme; label: string }[] = [{ id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark' }, { id: 'midnight', label: 'Midnight' }, { id: 'system', label: 'System' }];
  return <div className="settings-page">
    <div><h1>Settings</h1><p>Preferences saved in this browser.</p></div>
    <SettingsGroup title="Appearance">
      <SettingsRow label="Theme" description="Choose how EniLoop looks." labelId="theme-setting">
        <div className="theme-tiles" role="radiogroup" aria-labelledby="theme-setting">{themes.map(item => <button key={item.id} type="button" role="radio" aria-checked={theme === item.id} className="theme-tile" onClick={() => setTheme(item.id)}><span className={`theme-preview theme-preview-${item.id}`}/>{item.label}</button>)}</div>
      </SettingsRow>
      <SettingsRow label="Sidebar" description={<>Full shows icons and labels. <Kbd>Ctrl B</Kbd> cycles views.</>}>
        <Segmented label="Main sidebar" value={mode} onChange={setMode} items={modes.map(id => ({ id, label: modeLabels[id] }))}/>
      </SettingsRow>
      <SettingsRow label="Background gradient" htmlFor="home-gradient-enabled">
        <Toggle id="home-gradient-enabled" label="Background gradient" checked={homeGradient.enabled} onChange={event => setHomeGradientPreference({ enabled: event.target.checked })}/>
      </SettingsRow>
      <SettingsRow label="Show gradient on all pages" description="When off, the gradient appears on Home." htmlFor="gradient-all-pages">
        <Toggle id="gradient-all-pages" label="Show gradient on all pages" checked={homeGradient.allPages} disabled={!homeGradient.enabled} onChange={event => setHomeGradientPreference({ allPages: event.target.checked })}/>
      </SettingsRow>
      <SettingsRow label="Gradient color" htmlFor="home-gradient-color">
        <select id="home-gradient-color" value={homeGradient.color} disabled={!homeGradient.enabled} onChange={event => {
          const color = homeGradientColors.find(color => color === event.target.value);
          if (color) setHomeGradientPreference({ color });
        }}>
          {homeGradientColors.map(color => <option key={color}>{color}</option>)}
        </select>
      </SettingsRow>
      <SettingsRow label="Gradient intensity" htmlFor="gradient-intensity">
        <input id="gradient-intensity" type="range" min={0} max={100} value={homeGradient.intensity} aria-valuetext={`${homeGradient.intensity}%`} disabled={!homeGradient.enabled}
          onChange={event => setHomeGradientPreference({ intensity: event.target.valueAsNumber })}/>
        <span aria-hidden="true">{homeGradient.intensity}%</span>
      </SettingsRow>
    </SettingsGroup>
    <SettingsGroup title="Keyboard shortcuts">
      <SettingsRow label="Search Eniloop"><Kbd>Ctrl+K</Kbd></SettingsRow>
      <SettingsRow label="New thread in the current project" description={<>Also <Kbd>Ctrl+Shift+N</Kbd> or <Kbd>Ctrl+Alt+Shift+N</Kbd>.</>}>
        <Kbd>Ctrl+Shift+O</Kbd>
      </SettingsRow>
      <SettingsRow label="Choose a project for a new thread" description={<>Also <Kbd>Ctrl+N</Kbd> or <Kbd>Ctrl+Alt+N</Kbd>.</>}>
        <Kbd>Ctrl+O</Kbd>
      </SettingsRow>
      <SettingsRow label="Undo settling a thread" description="Available for five seconds after settling."><Kbd>Ctrl+Z</Kbd></SettingsRow>
      <SettingsRow label="Open a numbered thread" description="Hold Ctrl in the thread list to show the numbers."><Kbd>Ctrl+1–9</Kbd></SettingsRow>
      <SettingsRow label="Open the model picker"><Kbd>Ctrl+Shift+M</Kbd></SettingsRow>
      <SettingsRow label="Cycle sidebar views"><Kbd>Ctrl+B</Kbd></SettingsRow>
    </SettingsGroup>
    <SettingsGroup title="Agent runs">
      <SettingsRow label="Create pull requests for changes" description="Add @nopr to skip for a run." htmlFor="create-pull-request"><Toggle id="create-pull-request" label="Create pull requests for changes" checked={createPullRequest} onChange={event => setPullRequestPreference(event.target.checked)}/></SettingsRow>
      <SettingsRow label="Attempt step order" description="Choose how steps are ordered within each execution attempt.">
        <Segmented label="Attempt step order" value={attemptStepOrder} onChange={setAttemptStepOrder} items={[
          { id: 'newest-first', label: 'Newest first' }, { id: 'chronological', label: 'Chronological' },
        ]}/>
      </SettingsRow>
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
