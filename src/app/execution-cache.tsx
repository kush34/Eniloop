'use client';

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ComponentProps, type FormEvent, type ReactNode } from 'react';
import { Notice } from '../components/ui';
import { executionsHref, type ExecutionDetail, type ExecutionIssues, type ExecutionResponse, type ExecutionSummary, type ExecutionWorkspace } from '../lib/execution-data';
import { isOlderRead, type Cached, type CacheRead } from '../lib/view-cache';
import { useHomeCache } from './thread-navigation';
import { navigateWorkspace, WorkspaceLink } from './workspace-navigation';

const detailLimit = 24;
type Cache = {
  status?: ExecutionResponse['status'];
  workspace?: ExecutionWorkspace;
  list?: Cached<ExecutionSummary[]>;
  options?: Cached<ExecutionIssues>;
  details: Map<string, Cached<ExecutionDetail | null>>;
};

function emptyCache(): Cache {
  return { details: new Map() };
}

function merge(cache: Cache, data: ExecutionResponse, id: string | null, read: CacheRead): Cache {
  if (data.status === 'disconnected') return { ...emptyCache(), status: data.status };
  const previous = cache.workspace?.scope === data.workspace.scope && cache.workspace.csrf === data.workspace.csrf ? cache : emptyCache();
  const details = new Map(previous.details);
  let list = data.list ? { ...read, data: data.list } : previous.list;
  // A response to an older request must not replace a newer one, which may hold more events.
  if (id !== null && data.detail !== undefined && !isOlderRead(read, previous.details.get(id))) {
    details.delete(id);
    details.set(id, { ...read, data: data.detail });
    if (details.size > detailLimit) details.delete(details.keys().next().value!);
    if (list && data.detail) {
      const { run } = data.detail;
      list = { ...list, data: list.data.map(item => item.id === id ? {
        ...item, status: run.status, has_pull_request: run.events.some(event => event.kind === 'pull_request'),
      } : item) };
    } else if (list) list = { ...list, data: list.data.filter(item => item.id !== id) };
  }
  // New-run issues belong to the selected project.
  const options = previous.workspace?.repository?.id === data.workspace.repository?.id ? previous.options : undefined;
  return { status: data.status, workspace: data.workspace, details, list, options: data.options ? { ...read, data: data.options } : options };
}

function useExecutionState() {
  const [cache, setCache] = useState(emptyCache);
  const [revision, setRevision] = useState(0);
  const [lastHref, setLastHref] = useState(executionsHref);
  const store = useCallback((data: ExecutionResponse, id: string | null, read: CacheRead) => setCache(current => merge(current, data, id, read)), []);
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  return useMemo(() => ({ cache, revision, lastHref, setLastHref, store, refresh }), [cache, revision, lastHref, store, refresh]);
}

const ExecutionContext = createContext<ReturnType<typeof useExecutionState> | null>(null);

export function ExecutionCacheProvider({ children }: { children: ReactNode }) {
  return <ExecutionContext.Provider value={useExecutionState()}>{children}</ExecutionContext.Provider>;
}

export function useExecutionCache() {
  const context = useContext(ExecutionContext);
  if (!context) throw new Error('ExecutionCacheProvider is missing.');
  return context;
}

export function navigateExecution(href: string) {
  navigateWorkspace(href, true);
}

export function ExecutionLink(props: ComponentProps<typeof WorkspaceLink>) {
  return <WorkspaceLink {...props} scroll/>;
}

export function ExecutionForm({ action, className, children, newRun }: { action: string; className?: string; children: ReactNode; newRun?: boolean }) {
  const { refresh } = useExecutionCache();
  const { refresh: refreshHome } = useHomeCache();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);
  const requestKey = useRef<{ issue: FormDataEntryValue | null; key: string } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const form = event.currentTarget;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const data = new FormData(form, submitter);
    if (newRun) {
      const issue = data.get('issue');
      if (!requestKey.current || requestKey.current.issue !== issue) {
        const bytes = crypto.getRandomValues(new Uint8Array(32));
        requestKey.current = { issue, key: Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('') };
      }
      data.set('request_key', requestKey.current.key);
    }
    const from = window.location.pathname + window.location.search;
    submitting.current = true;
    setPending(true);
    setError('');
    try {
      const response = await fetch(action, { method: 'POST', body: data });
      if (!response.ok) {
        const message = response.headers.get('content-type')?.startsWith('text/plain') ? await response.text() : '';
        throw new Error(message || 'Unable to save. Try again.');
      }
      const destination = new URL(response.url);
      if (!response.redirected || destination.origin !== window.location.origin || destination.searchParams.get('tab') !== 'executions') {
        throw new Error('Unable to confirm the update. Try again.');
      }
      requestKey.current = null;
      if (window.location.pathname + window.location.search === from) {
        if (newRun) form.reset();
        const hash = destination.hash || (destination.searchParams.has('proposal') ? '#proposal' : '');
        navigateExecution(destination.pathname + destination.search + hash);
      }
      refresh();
      refreshHome();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to save. Try again.');
      refresh();
      refreshHome();
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return <form method="post" action={action} className={className} onSubmit={submit} aria-busy={pending || undefined}>
    {children}
    {pending && <p role="status" className="muted">Saving…</p>}
    {error && <Notice tone="danger" role="alert">{error}</Notice>}
  </form>;
}
