'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, ButtonLink, Notice } from '../components/ui';
import type { Repository } from '../lib/github';
import { ConnectorCard } from './connector-card';
import { Dropdown } from '../components/dropdown';

export type PostHogSummary = { host: string; projectId: string; repositoryId: string | null };

export function PostHogConnector({ csrf, signedIn, connection, repos, loading = false }: { csrf?: string; signedIn: boolean; connection?: PostHogSummary; repos: Repository[]; loading?: boolean }) {
  const router = useRouter();
  const [host, setHost] = useState('https://us.posthog.com');
  const [projectId, setProjectId] = useState('');
  const [repository, setRepository] = useState('');
  const boundRepo = repos.find(repo => String(repo.id) === connection?.repositoryId);
  const needsBinding = !!connection && connection.repositoryId === null;
  const [apiKey, setApiKey] = useState('');
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function send(body: Record<string, unknown>) {
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/posthog', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf || '' }, body: JSON.stringify(body) });
      if (!response.ok) throw new Error(await response.text());
      setApiKey(''); setOpen(false);
      router.refresh();
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to reach PostHog. Try again.'); }
    finally { setBusy(false); }
  }
  function connect(event: React.FormEvent) {
    event.preventDefault();
    if (needsBinding && connection) {
      void send({ action: 'bind', host: connection.host, projectId: connection.projectId, repositoryId: Number(repository) });
      return;
    }
    if (!/^[1-9]\d{0,15}$/.test(projectId.trim())) { setError('Project ID must be the number in your PostHog URL after /project/.'); return; }
    void send({ action: 'connect', host, projectId: projectId.trim(), apiKey, repositoryId: Number(repository) });
  }

  function toggleForm() {
    setHost(connection?.host ?? 'https://us.posthog.com');
    setProjectId(connection?.projectId ?? '');
    setRepository(boundRepo ? String(boundRepo.id) : '');
    setApiKey('');
    setOpen(value => !value);
    setError('');
  }

  function resetSettings() {
    setOpen(false);
    setApiKey('');
    setError('');
    if (!connection) {
      setHost('https://us.posthog.com');
      setProjectId('');
      setRepository('');
    }
  }

  const form = <form className="ticket-form" onSubmit={connect}>
    {!needsBinding && <>
      <label>Region (must match where the API key was created) <Dropdown value={host} onChange={event => setHost(event.target.value)}><option value="https://us.posthog.com">US cloud</option><option value="https://eu.posthog.com">EU cloud</option></Dropdown></label>
      <label>Project ID <input value={projectId} inputMode="numeric" autoComplete="off" placeholder="For example, 12345" required onChange={event => setProjectId(event.target.value)}/><span>Find this number in your PostHog URL after /project/.</span></label>
      <label>Personal or service account API key <input type="password" value={apiKey} autoComplete="new-password" required onChange={event => setApiKey(event.target.value)}/><span>Use error_tracking:read for issues and query:read for exception details.</span></label>
    </>}
    <label>GitHub repository <Dropdown value={repository} required onChange={event => setRepository(event.target.value)}><option value="" disabled>Choose a repository</option>{repos.map(repo => <option key={repo.id} value={repo.id}>{repo.name}</option>)}</Dropdown></label>
    <div className="connector-actions"><Button type="submit" variant="primary" disabled={busy || !repository}>{busy ? 'Saving…' : needsBinding ? 'Save repository' : 'Connect'}</Button></div>
  </form>;

  return <ConnectorCard name="PostHog" slug="posthog" mono
    description={loading ? 'Loading connection…' : connection
      ? <>Project {connection.projectId} · {connection.host.includes('//eu.') ? 'EU' : 'US'} cloud{boundRepo && <><br/>{boundRepo.name}</>}</>
      : signedIn ? 'Send application errors to Tickets.' : 'Sign in with GitHub to connect PostHog.'}
    status={connection ? { label: boundRepo ? 'Connected' : 'Repository needed', tone: boundRepo ? 'success' : 'warning' } : undefined}
    actions={boundRepo && <ButtonLink href="/?tab=tickets">Open Tickets</ButtonLink>}
    settingsLabel={connection ? 'Manage' : 'Set up'}
    onSettingsClose={resetSettings}
    settings={signedIn && !loading && <>
      {connection && <div className="connector-actions">
        <Button aria-expanded={open} disabled={busy} onClick={toggleForm}>{open ? 'Cancel' : needsBinding ? 'Choose repository' : 'Edit connection'}</Button>
        <Button variant="ghost" disabled={busy} onClick={() => void send({ action: 'disconnect' })}>Disconnect</Button>
      </div>}
      {(!connection || open) && form}
      {error && <Notice tone="danger" role="alert">{error}</Notice>}
    </>}/>;
}
