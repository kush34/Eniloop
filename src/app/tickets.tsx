'use client';

import { useState, type FormEvent } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Button, ButtonLink, Card, ChipButtons, Notice, Page, PageHeader, Tag } from '../components/ui';
import type { Repository, Ticket } from '../lib/github';
import './tickets.css';

export function Tickets({ repository, csrf, issues, labels }: {
  repository: Repository; csrf: string; issues?: Ticket[]; labels?: string[];
}) {
  const [composing, setComposing] = useState(false);
  const [mode, setMode] = useState<'write' | 'preview'>('write');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [selectedLabels, setSelectedLabels] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<Ticket[]>([]);
  const [missingLabels, setMissingLabels] = useState<string[]>([]);
  const latest = created[0];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/tickets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ repository: repository.id, installation: repository.installation, title, body, labels: selectedLabels }),
      });
      if (!response.ok) {
        setError(await response.text());
        return;
      }
      const ticket: Ticket = await response.json();
      setCreated(previous => [ticket, ...previous]);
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

  const tickets = [...created, ...(issues ?? []).filter(issue => !created.some(ticket => ticket.number === issue.number))];
  const issuesUrl = `https://github.com/${repository.name}/issues`;
  return <Page>
    <PageHeader title="Tickets" description={repository.name} actions={<>
      <ButtonLink href={issuesUrl} external>View on GitHub</ButtonLink>
      <Button variant="primary" aria-expanded={composing} onClick={() => setComposing(true)} disabled={composing}>New ticket</Button>
    </>}/>
    {latest && !composing && <Notice tone={missingLabels.length ? 'warning' : 'success'} role="status">
      <a href={latest.url} target="_blank" rel="noreferrer">Ticket #{latest.number}</a> created on GitHub.
      {missingLabels.length > 0 && <> GitHub did not apply {missingLabels.join(', ')}.</>}
    </Notice>}
    {composing && <Card title="New ticket">
      <form className="ticket-form" onSubmit={submit} aria-busy={busy}>
        <label>Title
          <input value={title} required maxLength={256} readOnly={busy} autoFocus onChange={event => setTitle(event.target.value)}/>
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
          <select value="" disabled={busy || !labels?.length || selectedLabels.length >= 100 || selectedLabels.length === labels.length}
            onChange={event => {
              const label = event.target.value;
              setSelectedLabels(current => [...current, label]);
            }}>
            <option value="" disabled>{!labels ? 'Labels unavailable' : !labels.length ? 'No repository labels' : 'Select a label'}</option>
            {labels?.filter(label => !selectedLabels.includes(label)).map(label => <option key={label} value={label}>{label}</option>)}
          </select>
        </label>
        {!!selectedLabels.length && <div className="ui-chips" aria-label="Selected labels" role="group">
          {selectedLabels.map(label => <button className="ui-chip" type="button" key={label} disabled={busy} aria-label={`Remove label ${label}`}
            onClick={() => setSelectedLabels(current => current.filter(item => item !== label))}>{label} <span aria-hidden="true">×</span></button>)}
        </div>}
        {error && <Notice tone="danger" role="alert">{error}</Notice>}
        <div className="ticket-form-actions">
          <Button onClick={() => { setComposing(false); setError(''); }} disabled={busy}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy || !title.trim()}>{busy ? 'Creating…' : 'Create ticket'}</Button>
        </div>
      </form>
    </Card>}
    <Card title="Open tickets">
      {!issues && <Notice tone="warning" role="status">Unable to load open tickets. You can <a href={issuesUrl} target="_blank" rel="noreferrer">view them on GitHub</a>.</Notice>}
      {!!tickets.length && <ul className="ticket-list">{tickets.map(ticket => <li key={ticket.number}>
        <a href={ticket.url} target="_blank" rel="noreferrer">{ticket.title} <span className="muted">#{ticket.number}</span></a>
        {!!ticket.labels.length && <div className="ticket-labels">{ticket.labels.map(label => <Tag key={label}>{label}</Tag>)}</div>}
      </li>)}</ul>}
      {issues && !tickets.length && <p className="muted">No open tickets in this repository.</p>}
    </Card>
  </Page>;
}
