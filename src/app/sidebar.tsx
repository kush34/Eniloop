'use client';

import Link from 'next/link';
import { NotificationSettings } from './completion-notifications';
import { SnoozeSettings } from './thread-preferences';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

const tabs = ['Home', 'Loops', 'Executions', 'Tickets', 'Rules', 'Connectors', 'Settings'];
const modes = ['full', 'collapsed', 'hidden', 'hover'] as const;
type Mode = typeof modes[number];
type Theme = 'light' | 'dark';
const SidebarContext = createContext<{ mode: Mode; setMode: (mode: Mode) => void; theme: Theme; setTheme: (theme: Theme) => void }>({ mode: 'full', setMode: () => {}, theme: 'dark', setTheme: () => {} });

export function SidebarProvider({ children, initialMode }: { children: ReactNode; initialMode: Mode }) {
  const [mode, setModeState] = useState<Mode>(initialMode);
  const [theme, setThemeState] = useState<Theme>('dark');
  useEffect(() => {
    setThemeState(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
    try { const saved = localStorage.getItem('eniloo-sidebar'); if (modes.includes(saved as Mode)) { setModeState(saved as Mode); document.cookie = `eniloo-sidebar=${saved}; Path=/; Max-Age=31536000; SameSite=Lax`; } } catch {}
    document.documentElement.classList.remove('sidebar-pending');
  }, []);
  function setTheme(value: Theme) { setThemeState(value); document.documentElement.dataset.theme = value; document.cookie = `eniloo-theme=${value}; Path=/; Max-Age=31536000; SameSite=Lax`; }
  function setMode(value: Mode) { setModeState(value); document.cookie = `eniloo-sidebar=${value}; Path=/; Max-Age=31536000; SameSite=Lax`; try { localStorage.setItem('eniloo-sidebar', value); } catch {} }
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
  return <SidebarContext.Provider value={{ mode, setMode, theme, setTheme }}><main className={`sidebar-${mode}`}>{children}</main></SidebarContext.Provider>;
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

function Navigation({ activeTab, mobile = false }: { activeTab: string; mobile?: boolean }) {
  return <nav className={mobile ? 'mobile-nav' : undefined} aria-label="Workspace">{tabs.map(name => <Link key={name} href={`/?tab=${name.toLowerCase()}`} aria-current={activeTab === name ? 'page' : undefined} title={name}><Icon name={name}/><span>{name}</span></Link>)}</nav>;
}
export function Sidebar({ activeTab }: { activeTab: string }) {
  return <aside id="main-sidebar"><div className="logo" aria-label="EniLoo"><span aria-hidden="true">E</span></div><p>Workspace</p><Navigation activeTab={activeTab}/></aside>;
}
export function WorkspaceHeader({ activeTab, detail }: { activeTab: string; detail?: string }) {
  const { mode, setMode } = useContext(SidebarContext);
  const next = modes[(modes.indexOf(mode) + 1) % modes.length];
  const label = `Sidebar: ${mode}. Switch to ${next} (Ctrl+B)`;
  return <><header><button type="button" className="sidebar-toggle" onClick={() => setMode(next)} aria-label={label} title={label} aria-controls="main-sidebar"><Icon name="Toggle"/></button><Link href="/?tab=home" className="crumb-root">EniLoo</Link><span className="crumb">/</span>{detail ? <><Link href={`/?tab=${activeTab.toLowerCase()}`} className="crumb-link">{activeTab}</Link><span className="crumb">/</span><span className="crumb-current">{detail}</span></> : <span className="crumb-current">{activeTab}</span>}</header><Navigation activeTab={activeTab} mobile/></>;
}
export function SidebarSettings() {
  const { mode, setMode, theme, setTheme } = useContext(SidebarContext);
  const descriptions = {
    full: 'Icons and labels.',
    collapsed: 'Icons only, leaving more room for your work.',
    hidden: 'Use the top-bar button to bring the sidebar back.',
    hover: 'Move your pointer to the left edge to reveal the sidebar.',
  };
  return <div className="settings-panel">
    <h1>Settings</h1>
    <p>Preferences for this browser.</p>
    <section className="settings-section">
      <div className="settings-row">
        <h2 id="theme-setting">Theme</h2>
        <label className="theme-switch">
          <span aria-hidden="true">Dark</span>
          <input type="checkbox" role="switch" className="setting-switch" aria-labelledby="light-theme-label theme-setting" checked={theme === 'light'} onChange={event => setTheme(event.target.checked ? 'light' : 'dark')}/>
          <span id="light-theme-label">Light</span>
        </label>
      </div>
    </section>
    <section className="settings-section sidebar-settings">
      <div className="settings-row">
        <div>
          <h2 id="sidebar-setting">Main sidebar</h2>
          <small>Ctrl+B cycles views</small>
        </div>
        <div className="sidebar-mode-options" role="radiogroup" aria-labelledby="sidebar-setting" aria-describedby="sidebar-mode-description">
          {modes.map(value => <label key={value}>
            <input type="radio" name="sidebar-mode" value={value} checked={mode === value} onChange={() => setMode(value)}/>
            <span>{value[0].toUpperCase() + value.slice(1)}</span>
          </label>)}
        </div>
      </div>
      <p id="sidebar-mode-description" className="settings-details">{descriptions[mode]}</p>
    </section>
    <SnoozeSettings/>
    <NotificationSettings/>
    <p>Composer, model picker and toast by <a href="https://www.rareui.com/" target="_blank" rel="noreferrer">Rare UI</a>.</p>
    <p className="sidebar-narrow-note">Sidebar views are available on screens wider than 700px. On this screen, navigation stays at the top.</p>
  </div>;
}
