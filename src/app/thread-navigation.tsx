'use client';

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import type { HomeComposer, HomeDetail, HomeList, HomeResponse, HomeWorkspace } from '../lib/home-data';
import type { ThreadMessage } from '../lib/thread-chat';

export const homeHref = '/?tab=home';
const detailLimit = 24;

type HomeCache = {
  status?: HomeResponse['status'];
  workspace?: HomeWorkspace;
  list?: HomeList;
  composer?: { data: HomeComposer; updatedAt: number };
  details: Map<string, HomeDetail>;
};

function emptyCache(): HomeCache {
  return { details: new Map() };
}

function merge(current: HomeCache, data: HomeResponse, key?: string): HomeCache {
  if (data.status !== 'ready') return { ...emptyCache(), status: data.status };
  const sameWorkspace = current.workspace?.scope === data.workspace.scope && current.workspace.csrf === data.workspace.csrf;
  const previous = sameWorkspace ? current : emptyCache();
  const details = new Map(previous.details);
  if (key && data.detail !== undefined) {
    details.delete(key);
    if (data.detail) details.set(key, data.detail);
    if (details.size > detailLimit) details.delete(details.keys().next().value!);
  }
  return {
    status: data.status, workspace: data.workspace, details,
    list: data.list ?? previous.list,
    composer: data.composer ? { data: data.composer, updatedAt: Date.now() } : previous.composer,
  };
}

const HomeContext = createContext<ReturnType<typeof useHomeState> | null>(null);

function useHomeState() {
  const [cache, setCache] = useState(emptyCache);
  const [revision, setRevision] = useState(0);
  const [lastHref, setLastHref] = useState(homeHref);
  const store = useCallback((data: HomeResponse, key?: string) => setCache(current => merge(current, data, key)), []);
  const storeComposer = useCallback((data: HomeResponse) => setCache(current => {
    if (data.status !== 'ready' || !data.composer ||
        current.workspace?.scope !== data.workspace.scope || current.workspace.csrf !== data.workspace.csrf) return current;
    return { ...current, composer: { data: data.composer, updatedAt: Date.now() } };
  }), []);
  const storeExchange = useCallback((workspace: HomeWorkspace, key: string, exchange: ThreadMessage[], previousCount: number) => setCache(current => {
    const detail = current.details.get(key);
    if (!detail || detail.messages.length !== previousCount || current.workspace?.scope !== workspace.scope || current.workspace.csrf !== workspace.csrf) return current;
    const details = new Map(current.details);
    details.set(key, { ...detail, messages: [...detail.messages, ...exchange] });
    return { ...current, details };
  }), []);
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  const reset = useCallback(() => {
    setCache(emptyCache());
    setLastHref(homeHref);
    refresh();
  }, [refresh]);
  return useMemo(() => ({ cache, revision, lastHref, setLastHref, store, storeComposer, storeExchange, refresh, reset }),
    [cache, revision, lastHref, store, storeComposer, storeExchange, refresh, reset]);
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

export function navigateThread(href: string) {
  if (href !== window.location.pathname + window.location.search) window.history.pushState(null, '', href);
}

export function NewThreadLink({ children, ...props }: {
  children: ReactNode; className?: string; 'aria-label'?: string; title?: string;
}) {
  return <Link {...props} href={homeHref} onNavigate={event => {
    event.preventDefault();
    navigateThread(homeHref);
  }}>{children}</Link>;
}
