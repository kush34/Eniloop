'use client';

import { useCallback, useEffect, useRef, useState, useTransition, type FormEvent } from 'react';
import { Search, Plus, ChevronLeft, ChevronRight, X, Play, ExternalLink, RefreshCw } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useExecutionCache } from './execution-cache';
import { newThreadHref, useHomeCache } from './thread-navigation';
import { navigateWorkspace } from './workspace-navigation';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { BrandMark, Button, ChipButtons, Notice, Page, Tag } from '../components/ui';
import { LoadingIndicator } from '../components/loading-indicator';
import type { Repository, Ticket } from '../lib/github';
import { callPostHog, PostHogIssuePanel, type PostHogError, type PostHogPage } from './posthog-issue-panel';
import './tickets.css';
import { Dropdown } from '../components/dropdown';

type Run = { id: string; issue_number: number | null; status: string; created_at: string; repositoryId: number };
type SourcedTicket = Ticket & { source: Repository };
const ticketRefreshInterval = 30_000;
type PostHogTickets = { source: Omit<PostHogPage, 'issues' | 'hasMore'>; errors: PostHogError[]; nextOffset: number | null };
type PostHogCache = { csrf: string; readAt: number; data?: PostHogTickets | null; pending?: Promise<PostHogTickets | null> };
let postHogPageCache: PostHogCache | undefined;

function postHogTickets({ issues, hasMore, ...source }: PostHogPage, offset: number): PostHogTickets {
  return { source, errors: issues.map(issue => ({ ...issue, offset })), nextOffset: hasMore ? offset + 50 : null };
}

async function loadPostHogTickets(csrf: string, offset: number, scope: string | undefined, reuse: boolean): Promise<PostHogTickets | null> {
  const cache = postHogPageCache?.csrf === csrf ? postHogPageCache : { csrf, readAt: 0 };
  postHogPageCache = cache;
  if (cache.pending) return cache.pending;
  if (reuse && cache.data !== undefined && Date.now() - cache.readAt < ticketRefreshInterval) return cache.data;

  cache.pending = (async () => {
    try {
      const result = postHogTickets(await callPostHog(csrf, { action: 'list', offset, scope }), offset);
      const current = cache.data;
      if (!offset) cache.readAt = Date.now();
      if (current?.source.scope !== result.source.scope || (!offset && result.nextOffset === null)) {
        return cache.data = result;
      }
      const earlier = offset ? current.errors : result.errors;
      const later = offset ? result.errors : current.errors.filter(issue => issue.offset > 0);
      const ids = new Set(earlier.map(issue => issue.id));
      return cache.data = {
        ...result,
        errors: [...earlier, ...later.filter(issue => !ids.has(issue.id))],
        nextOffset: !offset && later.length ? current.nextOffset : result.nextOffset,
      };
    } catch (failure) {
      const status = (failure as { status?: number }).status;
      if (status === 404) {
        cache.readAt = Date.now();
        return cache.data = null;
      }
      if (status === 403 || status === 409) cache.data = undefined;
      throw failure;
    }
  })();
  try {
    return await cache.pending;
  } finally {
    cache.pending = undefined;
  }
}

type Platform = 'GitHub' | 'ClickUp' | 'Slack' | 'WhatsApp';
const platforms: Platform[] = ['GitHub', 'ClickUp', 'Slack', 'WhatsApp'];
// PostHog is a source of tickets only, so it is filterable but not an update destination.
const sources = [...platforms, 'PostHog' as const];
type Source = typeof sources[number];
type Row = { source: 'GitHub'; ticket: SourcedTicket; open: boolean; created?: string; updated?: string }
  | { source: 'PostHog'; error: PostHogError; open: boolean; created?: string; updated?: string };
function PlatformBadge({ platform, round = false }: { platform: Source; round?: boolean }) {
  return <span aria-hidden="true" className={`platform-badge platform-${platform.toLowerCase()}${round ? ' round' : ''}`}><BrandMark slug={platform.toLowerCase()} mono={platform === 'PostHog'} size={16}/></span>;
}
function relative(date?: string) {
  if (!date || Number.isNaN(Date.parse(date))) return '—';
  const days = Math.max(0, Math.floor((Date.now() - Date.parse(date)) / 86400000));
  return days === 0 ? 'Today' : days === 1 ? '1 day ago' : `${days} days ago`;
}
function descriptionParts(body: string) {
  const lines = body.split('\n');
  const start = lines.findIndex(line => /^#{1,6}\s*(?:acceptance criteria|done when)\s*:?\s*$/i.test(line.trim()));
  if (start < 0) return { description: body.replace(/^#{1,6}\s*description:?\s*\n/i, ''), criteria: [] as string[] };
  let end = start + 1;
  while (end < lines.length && !/^#{1,6}\s/.test(lines[end])) end++;
  const criteria = lines.slice(start + 1, end).map(line => /^\s*[-*]\s+(?:\[[ xX]\]\s*)?(.+)$/.exec(line)?.[1]).filter((line): line is string => !!line);
  if (!criteria.length) return { description: body.replace(/^#{1,6}\s*description:?\s*\n/i, ''), criteria };
  const remaining = lines.slice(start + 1, end).filter(line => !/^\s*[-*]\s+(?:\[[ xX]\]\s*)?(.+)$/.test(line));
  return { description: [...lines.slice(0, start), ...remaining, ...lines.slice(end)].join('\n').replace(/^#{1,6}\s*description:?\s*\n/i, ''), criteria };
}
export function Tickets({ repository, repositories, csrf, issues, failedRepositories = [], labels, labelsByRepository, workflows, runs, allRepositories = false }: {
  repository: Repository; repositories: Repository[]; csrf: string; issues?: SourcedTicket[]; failedRepositories?: string[]; labels?: string[]; labelsByRepository: { id: number; labels: string[] | null }[]; workflows: { id: string; version: number; name: string }[] | null; runs?: Run[]; allRepositories?: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const searchQuery = searchParams.get('q') ?? '';
  const { selectProject } = useHomeCache();
  const { refresh: refreshExecutions } = useExecutionCache();
  const [composing, setComposing] = useState(false);
  const [mode, setMode] = useState<'write' | 'preview'>('write');
  const [title, setTitle] = useState('');
  const [createRepoId, setCreateRepoId] = useState(String(repository.id));
  const [workflow, setWorkflow] = useState('');
  const [body, setBody] = useState('');
  const [selectedLabels, setSelectedLabels] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<SourcedTicket[]>([]);
  const [missingLabels, setMissingLabels] = useState<string[]>([]);
  const [labelFilter, setLabelFilter] = useState('');
  const [latest, setLatest] = useState<Ticket | null>(null);
  const [query, setQuery] = useState(searchQuery);
  useEffect(() => { setQuery(searchQuery); if (searchQuery) setStatus('all'); }, [searchQuery]);
  const [platform, setPlatform] = useState('All platforms');
  const [status, setStatus] = useState('open');
  const [sort, setSort] = useState('updated');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(6);
  const [selected, setSelected] = useState<SourcedTicket | null>(null);
  const ticketParam = searchParams.get('ticket');
  useEffect(() => {
    if (!ticketParam || !issues) return;
    const ticket = issues.find(item => String(item.number) === ticketParam && String(item.source.id) === searchParams.get('repo'));
    if (ticket) setSelected(ticket);
  }, [ticketParam, issues, searchParams]);
  function closeTicket() {
    setSelected(null);
    if (ticketParam) {
      const url = new URL(window.location.href);
      url.searchParams.delete('ticket');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    }
  }
  const [updates, setUpdates] = useState<Platform[]>(['GitHub']);
  const [runError, setRunError] = useState('');
  const [runBusy, setRunBusy] = useState(false);
  const [posthogData, setPosthogData] = useState(() => postHogPageCache?.csrf === csrf ? postHogPageCache.data : undefined);
  const posthog = posthogData?.source;
  const nextOffset = posthogData?.nextOffset ?? null;
  const [loadingOffset, setLoadingOffset] = useState<number | null>(null);
  const loadingErrors = useRef(false);
  const [refreshingTickets, startTicketRefresh] = useTransition();
  const [posthogProblem, setPosthogProblem] = useState('');
  const [errorSelection, setErrorSelection] = useState<{ error: PostHogError; scope: string } | null>(null);
  const selectedError = errorSelection?.scope === posthog?.scope ? errorSelection?.error : undefined;
  const closeRef = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const requestKey = useRef('');
  const loadErrors = useCallback(async (offset: number, scope?: string, reuse = false) => {
    if (loadingErrors.current) return;
    loadingErrors.current = true;
    setLoadingOffset(offset);
    setPosthogProblem('');
    try {
      setPosthogData(await loadPostHogTickets(csrf, offset, scope, reuse));
    } catch (failure) {
      const status = (failure as { status?: number }).status;
      if (status === 404 || status === 403 || status === 409) setPosthogData(status === 404 ? null : undefined);
      if (status !== 404) setPosthogProblem(failure instanceof Error && failure.message ? failure.message : 'Please try again.');
    } finally {
      setLoadingOffset(null);
      loadingErrors.current = false;
    }
  }, [csrf]);
  useEffect(() => { void loadErrors(0, undefined, true); }, [loadErrors]);
  useEffect(() => {
    if (!issues) return;
    setCreated(current => current.filter(ticket => !issues.some(issue => ticket.number === issue.number && ticket.source.id === issue.source.id)));
  }, [issues]);
  const refreshTickets = useCallback(() => {
    startTicketRefresh(() => router.refresh());
    void loadErrors(0);
  }, [router, loadErrors]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refreshTickets();
    }, ticketRefreshInterval);
    return () => window.clearInterval(timer);
  }, [refreshTickets]);
  useEffect(() => {
    if (!selected && !composing && !selectedError) return;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { closeRef.current?.click(); }
      if (event.key === 'Tab') {
        const panel = closeRef.current?.closest('[role="dialog"]');
        const focusable = panel?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], select:not(:disabled), input:not(:disabled), textarea:not(:disabled)');
        if (!focusable?.length) return;
        const first = focusable[0], last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); opener.current?.focus(); };
  }, [selected, composing, selectedError]);
  async function switchRepository(source: Repository) {
    const data = new FormData();
    data.set('csrf', csrf); data.set('repository', String(source.id)); data.set('return_to', 'home'); data.set('response', 'json');
    const response = await fetch('/api/repository', { method: 'POST', body: data });
    if (!response.ok) throw new Error('Unable to switch repositories. Check Connectors and try again.');
    selectProject(await response.json(), csrf);
    refreshExecutions();
  }
  async function runWithoutTicket() {
    if (!selectedTicket || runBusy) return;
    setRunBusy(true); setRunError('');
    try { await switchRepository(selectedTicket.source); navigateWorkspace(newThreadHref); }
    catch (failure) { setRunError(failure instanceof Error ? failure.message : 'Unable to switch repositories.'); setRunBusy(false); }
  }
  async function startRun() {
    if (!selectedTicket || runBusy) return;
    setRunBusy(true); setRunError('');
    if (!requestKey.current) requestKey.current = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('');
    const data = new FormData();
    data.set('csrf', csrf); data.set('repository', String(selectedTicket.source.id)); data.set('issue', String(selectedTicket.number)); data.set('request_key', requestKey.current); data.set('response', 'json');
    try {
      await switchRepository(selectedTicket.source);
      if (workflow) {
        const chosen = workflows?.find(item => item.id === workflow);
        if (!chosen) throw new Error('Workflow is unavailable.');
        data.set('workflow', chosen.id); data.set('workflow_version', String(chosen.version));
      }
      const response = await fetch('/api/runs', { method: 'POST', body: data });
      if (!response.ok) throw new Error(await response.text() || 'Unable to start the run.');
      const result = await response.json();
      router.push(`/?tab=executions&run=${encodeURIComponent(result.id)}&queued=${encodeURIComponent(result.id)}`);
    } catch (failure) { setRunError(failure instanceof Error ? failure.message : 'Unable to start the run.'); setRunBusy(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!title.trim() || busy) return;
    const createRepo = repositories.find(item => String(item.id) === createRepoId);
    if (!createRepo) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/tickets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ repository: createRepo.id, installation: createRepo.installation, title, body, labels: selectedLabels }),
      });
      if (!response.ok) {
        setError(await response.text());
        return;
      }
      const ticket: Ticket = await response.json();
      setLatest(ticket);
      setCreated(previous => [{ ...ticket, source: createRepo, state: 'open', body, created: new Date().toISOString(), updated: new Date().toISOString() }, ...previous]);
      setMissingLabels(selectedLabels.filter(label => !ticket.labels.includes(label)));
      setTitle('');
      setBody('');
      setSelectedLabels([]);
      setMode('write');
      setComposing(false);
    } catch {
      setError('Could not confirm creation. Check the repository’s issues on GitHub before retrying.');
    } finally {
      setBusy(false);
    }
  }

  const formLabels = labelsByRepository.find(item => String(item.id) === createRepoId)?.labels;
  const tickets = [...(issues ?? []), ...created.filter(ticket => (allRepositories || ticket.source.id === repository.id) && !issues?.some(issue => ticket.number === issue.number && ticket.source.id === issue.source.id))];
  const selectedTicket = selected ? tickets.find(ticket => ticket.number === selected.number && ticket.source.id === selected.source.id) ?? selected : null;
  const rows: Row[] = [
    ...tickets.map(ticket => ({ source: 'GitHub' as const, ticket, open: (ticket.state ?? 'open') === 'open', created: ticket.created, updated: ticket.updated })),
    ...(posthogData?.errors ?? []).map(error => ({ source: 'PostHog' as const, error, open: error.status === 'active', created: error.firstSeen, updated: error.firstSeen })),
  ];
  const search = query.toLowerCase().trim();
  const waitingForPostHog = posthogData === undefined && !posthogProblem;
  const waitingForTickets = waitingForPostHog && platform === 'PostHog';
  const refreshing = refreshingTickets || loadingOffset === 0;
  // PostHog errors have no GitHub labels and retain the connector’s repository binding.
  const filtered = rows.filter(row => (platform === 'All platforms' || platform === row.source) && (row.source === 'GitHub'
    ? (!labelFilter || row.ticket.labels.includes(labelFilter)) && `${row.ticket.title} #${row.ticket.number}`.toLowerCase().includes(search)
    : !labelFilter && `${row.error.name} ${row.error.description}`.toLowerCase().includes(search)));
  const inStatus = (row: Row, value: string) => value === 'all' || row.open === (value === 'open');
  const time = (row: Row) => Date.parse((sort === 'newest' ? row.created : row.updated) || '') || 0;
  const shown = filtered.filter(row => inStatus(row, status)).sort((a, b) => time(b) - time(a));
  const pages = Math.max(1, Math.ceil(shown.length / pageSize));
  const currentPage = Math.min(page, pages);
  const pageNumbers = Array.from(new Set([1, pages, currentPage - 1, currentPage, currentPage + 1].filter(n => n >= 1 && n <= pages))).sort((a, b) => a - b);
  const clear = () => { setQuery(''); setPlatform('All platforms'); setLabelFilter(''); setStatus('open'); setSort('updated'); setPage(1); };
  const parts = selectedTicket ? descriptionParts(selectedTicket.body ?? '') : null;
  const ticketRuns = selectedTicket ? runs?.filter(run => run.issue_number === selectedTicket.number && run.repositoryId === selectedTicket.source.id) : [];
  const liveTickets = new Set(runs?.filter(run => run.issue_number !== null && (run.status === 'queued' || run.status === 'inspecting')).map(run => `${run.repositoryId}:${run.issue_number}`));
  return <Page>
    <div className="tickets-header"><div><h1>Tickets</h1><p>Pick a ticket to start a run, or open a new one.</p></div>
      <div className="tickets-header-actions">
        <Button type="button" onClick={refreshTickets} disabled={refreshing || loadingOffset !== null} aria-busy={refreshing}><RefreshCw size={16} aria-hidden="true"/> {refreshing ? 'Refreshing…' : 'Refresh'}</Button>
        <button className="tickets-primary" aria-expanded={composing} onClick={event => { opener.current = event.currentTarget; setComposing(true); }} disabled={composing}><Plus size={16}/> New ticket</button>
      </div></div>
    <div className="tickets-controls">
      <div className="tickets-filters" role="group" aria-label="Ticket filters">
        <label className="tickets-search"><Search size={14} aria-hidden="true"/><input type="search" aria-label="Search tickets" placeholder="Search tickets" value={query} onChange={event => { setQuery(event.target.value); setPage(1); }}/></label>
        <div className="tickets-filter-options">
          <Dropdown className="tickets-select" prefix="Platform" aria-label="Platform" value={platform} onChange={event => { setPlatform(event.target.value); setPage(1); }}><option>All platforms</option>{sources.map(item => <option key={item}>{item}</option>)}</Dropdown>
          <Dropdown className="tickets-select" prefix="Repo" aria-label="Repository" value={allRepositories ? 'all' : String(repository.id)} disabled={busy} onChange={event => {
            if ((title || body || selectedLabels.length) && !window.confirm('Discard this ticket draft and switch repositories?')) return;
            router.push(`/?tab=tickets&repo=${event.target.value}`);
          }}><option value="all">All repositories</option>{repositories.map(repo => <option key={`${repo.installation}:${repo.id}`} value={repo.id}>{repo.name}</option>)}</Dropdown>
          <Dropdown className="tickets-select" prefix="Label" aria-label="Label" value={labelFilter} onChange={event => { setLabelFilter(event.target.value); setPage(1); }}><option value="">Any</option>{labels?.map(label => <option key={label} value={label}>{label}</option>)}</Dropdown>
          <Dropdown className="tickets-select" prefix="Sort" aria-label="Sort order" value={sort} onChange={event => { setSort(event.target.value); setPage(1); }}><option value="updated">Recently updated</option><option value="newest">Newest</option></Dropdown>
        </div>
      </div>
      <div className="tickets-tabs" role="group" aria-label="Ticket status">{['open', 'closed', 'all'].map(item => <button key={item} aria-pressed={status === item} onClick={() => { setStatus(item); setPage(1); }}>{item[0].toUpperCase() + item.slice(1)} {!waitingForTickets && <span>{filtered.filter(row => inStatus(row, item)).length}</span>}</button>)}</div>
    </div>
    {latest && !composing && <Notice tone={missingLabels.length ? 'warning' : 'success'} role="status">
      <a href={latest.url} target="_blank" rel="noreferrer">Ticket #{latest.number}</a> created on GitHub.
      {missingLabels.length > 0 && <> GitHub did not apply {missingLabels.join(', ')}.</>}
    </Notice>}
    {!!issues && !!failedRepositories.length && <Notice role="status">Could not load tickets from {failedRepositories.join(', ')}. <button type="button" onClick={() => router.refresh()}>Try again</button></Notice>}
    {posthogProblem && <Notice role="status">Could not load PostHog errors. {posthogProblem} <button type="button" onClick={() => loadErrors(0)}>Try again</button></Notice>}
    <div className="tickets-box">
    {waitingForTickets ? <LoadingIndicator label="Loading tickets"/> : <>
    <div className="tickets-scroll"><div className="tickets-table" aria-label="Tickets">
      <div className="tickets-table-head ticket-grid"><span>Ticket</span><span>Source</span><span>Label</span><span>Updated</span><span/></div>
      {shown.slice((currentPage - 1) * pageSize, currentPage * pageSize).map(row => { if (row.source === 'PostHog') { const { error } = row; return <button className="ticket-row ticket-grid" key={`posthog:${error.id}`} onClick={event => { if (!posthog) return; opener.current = event.currentTarget; setErrorSelection({ error, scope: posthog.scope }); }}>
        <span className="ticket-identity"><span className="ticket-activity-slot"/><span className="ticket-title"><strong title={error.description || error.name}>{error.description || error.name}</strong><small><i className={`ticket-state ${row.open ? 'open' : 'closed'}`}/>{row.open ? 'Open' : 'Closed'} · {error.name}</small></span></span>
        <span className="ticket-source" aria-label={`PostHog project ${posthog?.projectId}`}><PlatformBadge platform="PostHog"/><strong>Project {posthog?.projectId}</strong></span>
        <span className="ticket-labels"/><span className="ticket-date" title={error.firstSeen ? new Date(error.firstSeen).toLocaleString() : undefined}>{relative(error.firstSeen)}{error.firstSeen && <small>first seen</small>}</span><ChevronRight size={16}/>
      </button>; } const { ticket } = row; return <button className="ticket-row ticket-grid" key={`${ticket.source.id}:${ticket.number}`} onClick={event => { opener.current = event.currentTarget; requestKey.current = ''; setRunError(''); setWorkflow(''); setSelected(ticket); }}>
        <span className="ticket-identity"><span className="ticket-activity-slot">{liveTickets.has(`${ticket.source.id}:${ticket.number}`) && <span className="ticket-loader" role="img" aria-label="Execution in progress"/>}</span><span className="ticket-title"><strong title={ticket.title}>{ticket.title}</strong><small><i className={`ticket-state ${ticket.state === 'closed' ? 'closed' : 'open'}`}/>{ticket.state === 'closed' ? 'Closed' : 'Open'} · #{ticket.number}</small></span></span>
        <span className="ticket-source" aria-label={`GitHub ${ticket.source.name}`}><PlatformBadge platform="GitHub"/><strong>{ticket.source.name}</strong></span>
        <span className="ticket-labels">{ticket.labels.slice(0, 2).map(label => <Tag key={label}>{label}</Tag>)}{ticket.labels.length > 2 && <span className="ticket-more-labels" title={ticket.labels.slice(2).join(', ')}>+{ticket.labels.length - 2}</span>}</span><span className="ticket-date" title={ticket.updated ? new Date(ticket.updated).toLocaleString() : undefined}>{relative(ticket.updated)}</span><ChevronRight size={16}/>
      </button>; })}
    </div></div>
    {!issues && platform !== 'PostHog' && <div className="tickets-empty">Unable to load tickets. <button onClick={() => router.refresh()}>Try again</button></div>}
    {!shown.length && (!!issues || platform === 'PostHog') && <div className="tickets-empty">{platform === 'PostHog' && posthogData === null ? <>Connect PostHog in <a href="/?tab=connectors">Connectors</a> to see your errors here.</>
      : (platform === 'PostHog' || (platform === 'All platforms' && !labelFilter)) && waitingForPostHog ? 'Loading your PostHog errors…'
      : platform === 'PostHog' && posthogProblem ? 'Your PostHog errors will show up here once they load.'
      : rows.length ? <>No tickets match these filters. <button onClick={clear}>Clear filters</button></> : failedRepositories.length ? 'No tickets found in the repositories that loaded.' : 'No tickets here yet. Open one with New ticket.'}</div>}
    {nextOffset !== null && (platform === 'All platforms' || platform === 'PostHog') && <div className="ticket-more"><Button disabled={loadingOffset !== null} onClick={() => loadErrors(nextOffset, posthog?.scope)}>{loadingOffset === nextOffset ? 'Loading…' : 'Load more PostHog errors'}</Button></div>}
    {pages > 1 && <nav className="tickets-pagination" aria-label="Pagination"><div>Showing <b>{(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, shown.length)}</b> of <b>{shown.length}</b><label>Rows <Dropdown className="dropdown-compact" value={pageSize} onChange={event => { setPageSize(Number(event.target.value)); setPage(1); }}><option>6</option><option>25</option><option>50</option></Dropdown></label></div><div><button aria-label="Previous page" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={16}/></button>{pageNumbers.map((number, index) => <span key={number}>{index > 0 && number - pageNumbers[index - 1] > 1 && <span className="page-ellipsis">…</span>}<button className={number === currentPage ? 'current' : ''} aria-current={number === currentPage ? 'page' : undefined} onClick={() => setPage(number)}>{number}</button></span>)}<button aria-label="Next page" disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)}><ChevronRight size={16}/></button></div></nav>}
    </>}
    </div>
    {composing && <div className="ticket-overlay" onMouseDown={event => { if (!busy && event.target === event.currentTarget) { setComposing(false); setError(''); } }}><section className="ticket-panel" role="dialog" aria-modal="true" aria-labelledby="ticket-create-title">
      <header className="ticket-panel-header"><div className="ticket-panel-top"><h2 id="ticket-create-title">New ticket</h2><button ref={closeRef} type="button" aria-label="Close" disabled={busy} onClick={() => { setComposing(false); setError(''); }}><X size={18}/></button></div></header>
      <form id="ticket-create-form" className="ticket-form ticket-panel-body" onSubmit={submit} aria-busy={busy}>
        <label>Repository<Dropdown value={createRepoId} disabled={busy} onChange={event => { setCreateRepoId(event.target.value); setSelectedLabels([]); }}>{repositories.map(item => <option key={`${item.installation}:${item.id}`} value={item.id}>{item.name}</option>)}</Dropdown></label>
        <label>Title
          <input value={title} required maxLength={256} readOnly={busy} onChange={event => setTitle(event.target.value)}/>
        </label>
        <section className="ticket-description" aria-labelledby="ticket-description">
          <div className="ticket-editor-head">
            <label id="ticket-description" htmlFor={mode === 'write' ? 'ticket-body' : undefined}>Description</label>
            <ChipButtons label="Description mode" value={mode} onChange={setMode} items={[{ id: 'write', label: 'Write' }, { id: 'preview', label: 'Preview' }]}/>
          </div>
          {mode === 'write' ? <textarea id="ticket-body" value={body} readOnly={busy} maxLength={65536} rows={9}
            onChange={event => setBody(event.target.value)}/> : <div className="ticket-preview">
            {body.trim() ? <Markdown remarkPlugins={[remarkGfm]} skipHtml>{body}</Markdown> : <p className="muted">Your description will appear here.</p>}
          </div>}
          <a className="ticket-markdown-help" href="https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/basic-writing-and-formatting-syntax" target="_blank" rel="noreferrer">Markdown formatting guide</a>
        </section>
        <label>Labels
          <Dropdown value="" disabled={busy || !formLabels?.length || selectedLabels.length >= 100 || selectedLabels.length === formLabels.length}
            onChange={event => {
              const label = event.target.value;
              setSelectedLabels(current => [...current, label]);
            }}>
            <option value="" disabled>{!formLabels ? 'Labels unavailable' : !formLabels.length ? 'No repository labels' : 'Select a label'}</option>
            {formLabels?.filter(label => !selectedLabels.includes(label)).map(label => <option key={label} value={label}>{label}</option>)}
          </Dropdown>
        </label>
        {!!selectedLabels.length && <div className="ui-chips" aria-label="Selected labels" role="group">
          {selectedLabels.map(label => <button className="ui-chip" type="button" key={label} disabled={busy} aria-label={`Remove label ${label}`}
            onClick={() => setSelectedLabels(current => current.filter(item => item !== label))}>{label} <span aria-hidden="true">×</span></button>)}
        </div>}
        {error && <Notice tone="danger" role="alert">{error}</Notice>}
      </form>
      <footer className="ticket-panel-footer ticket-form-actions">
        <Button onClick={() => { setComposing(false); setError(''); }} disabled={busy}>Cancel</Button>
        <Button type="submit" form="ticket-create-form" variant="primary" disabled={busy || !title.trim()}>{busy ? 'Creating…' : 'Create ticket'}</Button>
      </footer>
    </section></div>}
    {selectedError && posthog && <PostHogIssuePanel key={selectedError.id} error={selectedError} source={posthog} csrf={csrf} closeRef={closeRef} onClose={() => setErrorSelection(null)}/>}
    {selectedTicket && <div className="ticket-overlay" onMouseDown={event => { if (event.target === event.currentTarget) closeTicket(); }}><section className="ticket-panel" role="dialog" aria-modal="true" aria-labelledby="ticket-panel-title">
      <header className="ticket-panel-header"><div className="ticket-panel-top"><PlatformBadge platform="GitHub"/><span aria-label={`GitHub ${selectedTicket.source.name}, ticket ${selectedTicket.number}`}>{selectedTicket.source.name} · #{selectedTicket.number}</span><button ref={closeRef} aria-label="Close" onClick={closeTicket}><X size={18}/></button></div><h2 id="ticket-panel-title">{selectedTicket.title}</h2><div className="ticket-panel-meta"><span className={`ticket-status ${selectedTicket.state === 'closed' ? 'closed' : ''}`}>{selectedTicket.state === 'closed' ? 'Closed' : 'Open'}</span>{selectedTicket.labels.map(label => <Tag key={label}>{label}</Tag>)}<span>Opened{selectedTicket.author ? ` by ${selectedTicket.author}` : ''}{selectedTicket.created ? ` · ${relative(selectedTicket.created)}` : ''}</span></div></header>
      <div className="ticket-panel-body"><section><h3>What it’s about</h3><div className="ticket-markdown">{parts?.description.trim() ? <Markdown remarkPlugins={[remarkGfm]} skipHtml>{parts.description}</Markdown> : <p>No description provided.</p>}</div>{!!parts?.criteria.length && <div className="ticket-criteria"><strong>Done when</strong>{parts.criteria.map((item, index) => <div key={index}><span className="ticket-checkbox"/><span><Markdown remarkPlugins={[remarkGfm]} skipHtml>{item}</Markdown></span></div>)}</div>}</section>
      <section><h3>Runs {ticketRuns?.length ?? ''}</h3>{!ticketRuns ? <p className="muted">Runs could not be loaded.</p> : ticketRuns.length ? <div className="ticket-runs">{ticketRuns.map(run => <a key={run.id} href={`/?tab=executions&run=${run.id}&repo=${selectedTicket.source.id}`}>Run #{run.id} <span>{run.status} · {relative(run.created_at)}</span></a>)}</div> : <div className="ticket-runs-empty"><span><Play size={16}/></span>Nothing has run on this ticket yet. Start one below and it’ll show up here.</div>}</section></div>
      <footer className="ticket-panel-footer"><h3>Send updates to</h3><div className="ticket-platforms">{platforms.map(item => <button key={item} className={updates.includes(item) ? 'selected' : ''} aria-pressed={updates.includes(item)} onClick={() => setUpdates(current => current.includes(item) ? current.filter(value => value !== item) : [...current, item])}><PlatformBadge platform={item} round/>{item}</button>)}</div><p className="ticket-run-note">Update destinations are saved in this view only; delivery is not connected yet.</p>
      <div className="ticket-run-controls"><label><span>Mode</span><Dropdown className="dropdown-bare" aria-label="Run mode" value={workflow} onChange={event => { setWorkflow(event.target.value); requestKey.current = ''; }}><option value="">Default run</option>{workflows?.map(item => <option key={item.id} value={item.id}>{item.name} · v{item.version}</option>)}</Dropdown></label><button className="tickets-primary" onClick={startRun} disabled={selectedTicket.state === 'closed' || runBusy}><Play size={14} fill="currentColor"/>{runBusy ? 'Starting…' : 'Start run'}</button></div>
      {workflows === null && <p className="ticket-run-note">Workflows could not be loaded.</p>}{selectedTicket.state === 'closed' && <p className="ticket-run-note">Reopen this ticket on GitHub to start a run.</p>}{runError && <p className="ticket-run-note" role="alert">{runError}</p>}
      <div className="ticket-footer-links"><a href={selectedTicket.url} target="_blank" rel="noreferrer">View on GitHub <ExternalLink size={13}/></a><button type="button" onClick={runWithoutTicket} disabled={runBusy}>Run without a ticket</button></div></footer>
    </section></div>}
  </Page>;
}
