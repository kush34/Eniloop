'use client';

import { useEffect, useRef, useState } from 'react';
import { FolderGit2, X } from 'lucide-react';
import { toast } from 'sonner';
import { useHomeCache } from './thread-navigation';
import { useSwitchProject } from './use-switch-project';
import { navigateWorkspace } from './workspace-navigation';
import type { HomeResponse, HomeWorkspace } from '../lib/home-data';
import './project-chooser.css';

export function ProjectChooser({ open, onClose }: { open: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { cache } = useHomeCache();
  const switchProject = useSwitchProject();
  const [workspace, setWorkspace] = useState<HomeWorkspace>();
  const [status, setStatus] = useState('');
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (open && !node.open) { setQuery(''); setActive(0); setStatus(''); node.showModal(); node.querySelector<HTMLInputElement>('input')?.focus(); }
    if (!open && node.open) node.close();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    if (cache.workspace) { setWorkspace(cache.workspace); return; }
    const controller = new AbortController();
    setWorkspace(undefined);
    setStatus('Loading projects…');
    fetch('/api/home?list=1', { signal: controller.signal, cache: 'no-store' }).then(async response => {
      if (!response.ok) throw new Error();
      return await response.json() as HomeResponse;
    }).then(data => {
      if (controller.signal.aborted) return;
      if (data.status === 'ready') { setWorkspace(data.workspace); setStatus(''); }
      else setStatus(data.status === 'signed-out' ? 'Sign in to choose a project.' : 'No connected projects.');
    }).catch(() => { if (!controller.signal.aborted) setStatus('Unable to load projects. Try again.'); });
    return () => controller.abort();
  }, [open, cache.workspace]);
  const projects = (workspace?.repositories ?? []).filter(item => item.name.toLowerCase().includes(query.trim().toLowerCase()));
  const selected = Math.min(active, Math.max(0, projects.length - 1));
  useEffect(() => { dialog.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [selected]);
  async function choose(id: number) {
    if (!workspace || busy) return;
    onClose();
    if (id !== workspace.repository?.id) {
      setBusy(true);
      try { await switchProject(id, workspace.csrf); }
      catch { toast.error('Unable to switch projects. Try again.'); return; }
      finally { setBusy(false); }
    }
    navigateWorkspace('/?tab=home');
  }
  return <dialog ref={dialog} className="project-chooser" aria-labelledby="project-chooser-title" onClose={onClose} onClick={event => { if (event.target === dialog.current) onClose(); }}>
    <div className="project-chooser-head"><label id="project-chooser-title" htmlFor="project-chooser-input">New thread in a project</label><button type="button" onClick={onClose} aria-label="Close"><X size={18}/></button></div>
    <input id="project-chooser-input" type="search" role="combobox" aria-expanded={open} aria-controls="project-chooser-list" aria-activedescendant={projects.length ? `project-option-${selected}` : undefined} placeholder="Find a project" value={query} onChange={event => { setQuery(event.target.value); setActive(0); }} onKeyDown={event => {
      if (!projects.length || busy) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setActive(index => (index + (event.key === 'ArrowDown' ? 1 : -1) + projects.length) % projects.length); }
      else if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void choose(projects[selected].id); }
    }}/>
    <div id="project-chooser-list" role="listbox" aria-label="Projects" className="project-chooser-list">{projects.map((project, index) => <button id={`project-option-${index}`} role="option" aria-selected={index === selected} tabIndex={-1} type="button" key={project.id} disabled={busy} onMouseMove={() => setActive(index)} onClick={() => void choose(project.id)}><FolderGit2 size={18}/><span>{project.name}</span>{project.id === workspace?.repository?.id && <small>Current</small>}</button>)}</div>
    {busy ? <p role="status">Switching project…</p> : status ? <p role="status">{status}</p> : !projects.length && <p role="status">No matching projects.</p>}
  </dialog>;
}
