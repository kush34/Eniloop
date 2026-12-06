'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Button, Card, GitHubIcon, Notice, Page, PageHeader, Tag } from '../components/ui';
import { PagedTable } from '../components/pagination';
import type { Repository, TicketDetail } from '../lib/github';
import './tickets.css';

type Run = { id: string; issue: number | null; status: string; workflow: string | null; created: string };
type RepoData = { repository: Repository; issues: TicketDetail[] | null; labels: string[] | null; runs: Run[] | null };
type Item = TicketDetail & { repository: Repository };

export function Tickets({ repositories, preferred, csrf, workflows }: { repositories: RepoData[]; preferred: number; csrf: string; workflows: { id: string; version: number; name: string }[] | null }) {
  const [repoFilter, setRepoFilter] = useState('');
  const [labelFilter, setLabelFilter] = useState('');
  const [order, setOrder] = useState('updated');
  const [selected, setSelected] = useState<Item | null>(null);
  const [composing, setComposing] = useState(false);
  const [createRepo, setCreateRepo] = useState(String(preferred));
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [selectedLabels, setSelectedLabels] = useState<string[]>([]);
  const [created, setCreated] = useState<Item[]>([]);
  const [missingLabels, setMissingLabels] = useState<string[]>([]);
  const [liveRuns, setLiveRuns] = useState<Run[] | null>(null);
  const [workflow, setWorkflow] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<{ identity: string; key: string } | null>(null);
  useEffect(() => { if (selected) dialog.current?.showModal(); }, [selected]);
  useEffect(() => {
    if (!selected) return;
    let active = true;
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const params = new URLSearchParams({ repository: String(selected.repository.id), installation: String(selected.repository.installation) });
        const response = await fetch(`/api/tickets/executions?${params}`, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const runs: Run[] = await response.json();
        if (active) setLiveRuns(runs);
      } catch { if (active) setLiveRuns(null); }
    };
    setLiveRuns(null);
    void refresh();
    const timer = window.setInterval(() => void refresh(), 10000);
    return () => { active = false; controller.abort(); window.clearInterval(timer); };
  }, [selected]);
  const items = [...created, ...repositories.flatMap(({ repository, issues }) => (issues ?? []).filter(issue => !created.some(item => item.repository.id === repository.id && item.number === issue.number)).map(issue => ({ ...issue, repository })))];
  const labels = [...new Set(items.filter(item => !repoFilter || String(item.repository.id) === repoFilter).flatMap(item => item.labels))].sort((a, b) => a.localeCompare(b));
  const shown = items.filter(item => (!repoFilter || String(item.repository.id) === repoFilter) && (!labelFilter || item.labels.includes(labelFilter)))
    .sort((a, b) => order === 'oldest' ? a.created.localeCompare(b.created) : order === 'newest' ? b.created.localeCompare(a.created) : b.updated.localeCompare(a.updated));
  const selectedData = repositories.find(data => data.repository.id === selected?.repository.id && data.repository.installation === selected.repository.installation);
  const runs = (liveRuns ?? selectedData?.runs)?.filter(run => run.issue === selected?.number);

  async function switchRepository(repository: Repository) {
    const data = new FormData(); data.set('csrf', csrf); data.set('repository', String(repository.id)); data.set('return_to', 'home');
    const response = await fetch('/api/repository', { method: 'POST', body: data });
    if (!response.ok || !response.redirected || new URL(response.url).origin !== window.location.origin) throw new Error('Unable to switch repositories. Check Connectors and try again.');
  }
  async function navigate(repository: Repository, destination: string) {
    setBusy(true); setError('');
    try { await switchRepository(repository); window.location.assign(destination); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to switch repositories.'); setBusy(false); }
  }
  async function startRun() {
    if (!selected) return;
    setBusy(true); setError('');
    try {
      await switchRepository(selected.repository);
      const data = new FormData();
      data.set('csrf', csrf); data.set('repository', String(selected.repository.id)); data.set('issue', String(selected.number));
      const identity = `${selected.repository.id}:${selected.number}:${workflow}`;
      if (request.current?.identity !== identity) request.current = { identity, key: Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('') };
      data.set('request_key', request.current.key);
      if (workflow) { const chosen = workflows?.find(item => item.id === workflow); if (!chosen) throw new Error('Workflow is unavailable.'); data.set('workflow', chosen.id); data.set('workflow_version', String(chosen.version)); }
      const response = await fetch('/api/runs', { method: 'POST', body: data });
      if (!response.ok || !response.redirected || new URL(response.url).origin !== window.location.origin) throw new Error(response.redirected ? 'Unable to start the run.' : await response.text());
      window.location.assign(response.url);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to start the run.'); setBusy(false); }
  }
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy) return;
    const repository = repositories.find(item => String(item.repository.id) === createRepo)?.repository; if (!repository) return;
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/tickets', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: JSON.stringify({ repository: repository.id, installation: repository.installation, title, body, labels: selectedLabels }) });
      if (!response.ok) throw new Error(await response.text());
      const ticket = await response.json(); const now = new Date().toISOString();
      setCreated(previous => [{ ...ticket, repository, body, state: 'open', author: '', created: now, updated: now }, ...previous]);
      setMissingLabels(selectedLabels.filter(label => !ticket.labels.includes(label)));
      setTitle(''); setBody(''); setSelectedLabels([]); setComposing(false);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to create ticket.'); }
    finally { setBusy(false); }
  }
  return <Page>
    <PageHeader title="Tickets" description="Issues across your connected repositories" actions={<Button variant="primary" onClick={() => { setComposing(true); setError(''); }}>New ticket</Button>}/>
    {repositories.some(data => !data.issues) && <Notice tone="warning" role="status">Some repositories could not be loaded: {repositories.filter(data => !data.issues).map(data => data.repository.name).join(', ')}. Refresh to try again.</Notice>}
    {created.length > 0 && !composing && <Notice tone={missingLabels.length ? 'warning' : 'success'} role="status"><a href={created[0].url} target="_blank" rel="noreferrer">Ticket #{created[0].number}</a> created on GitHub.{missingLabels.length > 0 && <> GitHub did not apply {missingLabels.join(', ')}.</>}</Notice>}
    {composing && <Card title="New ticket"><form className="ticket-form" onSubmit={create}>
      <label>Repository<select value={createRepo} onChange={event => { setCreateRepo(event.target.value); setSelectedLabels([]); }} disabled={busy}>{repositories.map(({ repository }) => <option key={repository.id} value={repository.id}>{repository.name}</option>)}</select></label>
      <label>Title<input value={title} onChange={event => setTitle(event.target.value)} required maxLength={256} disabled={busy}/></label>
      <label>Description<textarea value={body} onChange={event => setBody(event.target.value)} maxLength={65536} disabled={busy}/></label>
      <label>Labels<select value="" disabled={busy || !repositories.find(item => String(item.repository.id) === createRepo)?.labels?.length} onChange={event => setSelectedLabels(current => [...current, event.target.value])}><option value="" disabled>Select a label</option>{repositories.find(item => String(item.repository.id) === createRepo)?.labels?.filter(label => !selectedLabels.includes(label)).map(label => <option key={label}>{label}</option>)}</select></label>
      {!!selectedLabels.length && <div className="ui-chips" aria-label="Selected labels">{selectedLabels.map(label => <button className="ui-chip" type="button" key={label} onClick={() => setSelectedLabels(current => current.filter(item => item !== label))} disabled={busy} aria-label={`Remove label ${label}`}>{label} ×</button>)}</div>}
      {error && <Notice tone="danger" role="alert">{error}</Notice>}<div className="ticket-form-actions"><Button onClick={() => { setComposing(false); setError(''); }} disabled={busy}>Cancel</Button><Button type="submit" variant="primary" disabled={busy || !title.trim()}>{busy ? 'Creating…' : 'Create ticket'}</Button></div>
    </form></Card>}
    <div className="ticket-filters">
      <label>Repository<select value={repoFilter} onChange={event => { setRepoFilter(event.target.value); setLabelFilter(''); }}><option value="">All repositories</option>{repositories.map(({ repository }) => <option key={repository.id} value={repository.id}>{repository.name}</option>)}</select></label>
      <label>Label<select value={labelFilter} onChange={event => setLabelFilter(event.target.value)}><option value="">All labels</option>{labels.map(label => <option key={label}>{label}</option>)}</select></label>
      <label>Sort by<select value={order} onChange={event => setOrder(event.target.value)}><option value="updated">Recently updated</option><option value="newest">Newest created</option><option value="oldest">Oldest created</option></select></label>
    </div>
    <Card title="Issues">{shown.length ? <PagedTable key={`${repoFilter}:${labelFilter}:${order}`} label="Issues" head={<thead><tr><th scope="col">Issue</th><th scope="col">Repository</th><th scope="col">Labels</th><th scope="col">Updated</th></tr></thead>} rows={shown.map(item => <tr key={`${item.repository.id}:${item.number}`}><td><button type="button" className="ticket-open" onClick={() => { setError(''); setWorkflow(''); setSelected(item); }}>#{item.number} · {item.title}</button><div className="muted">{item.state}</div></td><td>{item.repository.name}</td><td><div className="ticket-labels">{item.labels.map(label => <Tag key={label}>{label}</Tag>)}</div></td><td>{item.updated ? new Date(item.updated).toLocaleDateString() : '—'}</td></tr>)}/> : <p className="muted">No issues match these filters.</p>}</Card>
    {selected && <dialog ref={dialog} className="ticket-dialog" aria-labelledby="ticket-panel-title" onClose={() => { setSelected(null); setError(''); }}><div className="ticket-panel">
      <header className="ticket-panel-header"><div><p className="muted">{selected.repository.name} · #{selected.number}</p><h2 id="ticket-panel-title">{selected.title}</h2></div><button type="button" className="ticket-close" aria-label="Close issue" onClick={() => dialog.current?.close()}>×</button></header>
      <div className="ticket-panel-content"><p><strong>{selected.state}</strong>{selected.author && <> · opened by {selected.author}</>}{selected.created && <> · {new Date(selected.created).toLocaleDateString()}</>}</p>
        <div className="ticket-labels">{selected.labels.map(label => <Tag key={label}>{label}</Tag>)}</div>
        <h3>Description</h3><div className="ticket-description-body">{selected.body ? <Markdown remarkPlugins={[remarkGfm]} skipHtml>{selected.body}</Markdown> : <p className="muted">No description provided.</p>}</div>
        <h3>Executions</h3>{runs === null || runs === undefined ? <p className="muted">Unable to load executions.</p> : runs.length ? <ul className="ticket-runs">{runs.map(run => <li key={run.id}><button className="ticket-open" disabled={busy} onClick={() => void navigate(selected.repository, `/?tab=executions&run=${run.id}`)}>Run #{run.id} · {run.workflow || 'Default'}</button><span>{run.status} · {new Date(run.created).toLocaleDateString()}</span></li>)}</ul> : <p className="muted">No executions for this issue.</p>}
        {selected.state === 'open' && <div className="ticket-run-actions"><label>Run with<select value={workflow} onChange={event => setWorkflow(event.target.value)} disabled={busy}><option value="">Default run</option>{workflows?.map(item => <option key={item.id} value={item.id}>{item.name} · v{item.version}</option>)}</select></label>{workflows === null && <p className="muted">Workflows could not be loaded.</p>}<Button variant="primary" disabled={busy} onClick={() => void startRun()}>{busy ? 'Working…' : 'Run on issue'}</Button></div>}
        <Button disabled={busy} onClick={() => void navigate(selected.repository, '/?tab=home')}>Start issue-free run</Button>
        {error && <Notice tone="danger" role="alert">{error}</Notice>}
      </div><footer className="ticket-panel-footer"><a href={selected.url} target="_blank" rel="noreferrer"><GitHubIcon size={17}/> See on GitHub ↗</a></footer>
    </div></dialog>}
  </Page>;
}
