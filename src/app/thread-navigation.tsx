'use client';

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import type { HomeDetail, HomeList, HomeResponse, HomeWorkspace } from '../lib/home-data';
import type { ThreadMessage } from '../lib/thread-chat';
import type { Cached, CacheRead } from '../lib/view-cache';
import { WorkspaceLink } from './workspace-navigation';

export const homeHref = '/?tab=home';
export const newThreadHref = `${homeHref}&new=1`;
const detailLimit = 24;
type Selection = Pick<HomeWorkspace, 'scope' | 'repository'>;

// The list and details cover every project, so selecting another one keeps them.
type HomeCache = {
  list?: Cached<HomeList>;
  details: Map<string, Cached<HomeDetail | null>>;
  status?: HomeResponse['status'];
  workspace?: HomeWorkspace;
};

function emptyCache(): HomeCache {
  return { details: new Map() };
}

function merge(current: HomeCache, data: HomeResponse, key: string | undefined, read: CacheRead): HomeCache {
  if (data.status !== 'ready') return { ...emptyCache(), status: data.status };
  const sameWorkspace = current.workspace?.csrf === data.workspace.csrf;
  const previous = sameWorkspace ? current : emptyCache();
  const details = new Map(previous.details);
  if (key && data.detail !== undefined) {
    details.delete(key);
    details.set(key, { ...read, data: data.detail });
    if (details.size > detailLimit) details.delete(details.keys().next().value!);
  }
  return {
    status: data.status, workspace: data.workspace, details,
    list: data.list ? { ...read, data: data.list } : previous.list,
  };
}

const HomeContext = createContext<ReturnType<typeof useHomeState> | null>(null);

function useHomeState() {
  const [cache, setCache] = useState(emptyCache);
  const [revision, setRevision] = useState(0);
  const [lastHref, setLastHref] = useState(homeHref);
  const [workingThreads, setWorkingThreads] = useState<Set<string>>(() => new Set());
  const setThreadWorking = useCallback((key: string, working: boolean) => setWorkingThreads(current => {
    if (current.has(key) === working) return current;
    const next = new Set(current);
    if (working) next.add(key); else next.delete(key);
    return next;
  }), []);
  // The project picker changes at once; this tracks the save behind it.
  const project = useRef({ saving: Promise.resolve(true), turn: 0, pending: 0, settledAt: 0, saved: undefined as Selection | undefined });
  const store = useCallback((data: HomeResponse, key: string | undefined, read: CacheRead, requestedScope?: string) => {
    // A read that overlapped a project change may still name the previous project.
    const overlapped = project.current.pending > 0 || read.readAt <= project.current.settledAt;
    setCache(current => {
      if (requestedScope && current.workspace?.scope !== requestedScope) return current;
      const kept = overlapped && data.status === 'ready' && current.workspace?.csrf === data.workspace.csrf
        ? { ...data, workspace: { ...data.workspace, scope: current.workspace.scope, repository: current.workspace.repository } } : data;
      return merge(current, kept, key, read);
    });
  }, []);
  const selectProject = useCallback((selection: Selection, csrf: string) => {
    setCache(current => {
      if (!current.workspace || current.workspace.csrf !== csrf) return current;
      if (current.workspace.scope === selection.scope) return current;
      return { ...current, workspace: { ...current.workspace, ...selection } };
    });
  }, []);
  /** Selects a project at once and saves it behind the scenes. Resolves to false if the latest choice could not be saved. */
  const switchProject = useCallback((repository: NonNullable<HomeWorkspace['repository']>, csrf: string) => {
    const workspace = cache.workspace, state = project.current;
    if (!workspace?.repository || workspace.csrf !== csrf) return Promise.resolve(false);
    if (!state.pending) state.saved = { scope: workspace.scope, repository: workspace.repository };
    const turn = ++state.turn;
    state.pending++;
    selectProject({ scope: `${workspace.scope.split(':')[0]}:${repository.id}`, repository }, csrf);
    state.saving = state.saving.then(async () => {
      try {
        if (turn !== state.turn) return true;
        const data = new FormData(); data.set('csrf', csrf); data.set('repository', String(repository.id)); data.set('return_to', 'home'); data.set('response', 'json');
        const response = await fetch('/api/repository', { method: 'POST', body: data });
        if (!response.ok) throw new Error('Unable to switch repositories.');
        const selection: Selection = await response.json();
        if (selection.repository?.id !== repository.id) throw new Error('Unable to switch repositories.');
        state.saved = selection;
        return true;
      } catch {
        if (turn !== state.turn) return true;
        selectProject(state.saved!, csrf);
        return false;
      } finally {
        state.pending--;
        state.settledAt = Date.now();
      }
    });
    return state.saving;
  }, [cache.workspace, selectProject]);
  const projectSaved = useCallback(() => project.current.pending ? project.current.saving : Promise.resolve(true), []);
  const storeExchange = useCallback((workspace: HomeWorkspace, key: string, exchange: ThreadMessage[], previousCount: number) => setCache(current => {
    const detail = current.details.get(key);
    if (!detail?.data || detail.data.messages.length !== previousCount || current.workspace?.scope !== workspace.scope || current.workspace.csrf !== workspace.csrf) return current;
    const details = new Map(current.details);
    details.set(key, { ...detail, data: { ...detail.data, messages: [...detail.data.messages, ...exchange] } });
    return { ...current, details };
  }), []);
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  return useMemo(() => ({ cache, revision, lastHref, setLastHref, store, selectProject, switchProject, projectSaved, storeExchange, refresh, workingThreads, setThreadWorking }),
    [cache, revision, lastHref, store, selectProject, switchProject, projectSaved, storeExchange, refresh, workingThreads, setThreadWorking]);
}

export function HomeCacheProvider({ children }: { children: ReactNode }) {
  const state = useHomeState();
  return <HomeContext.Provider value={state}>{children}</HomeContext.Provider>;
}

export function useHomeCache() {
  const context = useContext(HomeContext);
  if (!context) throw new Error('HomeCacheProvider is missing.');
  return context;
}

export function NewThreadLink({ children, ...props }: {
  children: ReactNode; className?: string; 'aria-label'?: string; title?: string;
}) {
  return <WorkspaceLink {...props} href={newThreadHref}>{children}</WorkspaceLink>;
}
