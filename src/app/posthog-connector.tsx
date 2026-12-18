'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { BrandMark, Button, ButtonLink, Card, IconTile, Notice, StatusPill } from '../components/ui';
import type { Repository } from '../lib/github';

export type PostHogSummary = { host: string; projectId: string; repositoryId: string | null };

export function PostHogConnector({ csrf, signedIn, connection, repos, loading = false }: { csrf?: string; signedIn: boolean; connection?: PostHogSummary; repos: Repository[]; loading?: boolean }) {
  const router = useRouter();
  const [host, setHost] = useState('https://us.posthog.com');
  const [projectId, setProjectId] = useState('');
  const [repository, setRepository] = useState('');
  const boundRepo = repos.find(repo => String(repo.id) === connection?.repositoryId);
  const needsBinding = !!connection && connection.repositoryId === null;
  const [apiKey, setApiKey] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function send(body: Record<string, unknown>) {
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/posthog', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf || '' }, body: JSON.stringify(body) });
      if (!response.ok) throw new Error(await response.text());
      setApiKey(''); setReplacing(false);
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

  return <Card className="connector-github">
    <div className="connector-github-head">
      <div className="connector-id"><IconTile size="lg"><BrandMark slug="posthog" mono size={22}/></IconTile>
        <div><h2>PostHog {boundRepo && <StatusPill solid tone="success">Connected</StatusPill>}</h2>
          <p>{loading ? 'Loading connection…' : connection ? `Project ${connection.projectId} · ${connection.host.includes('//eu.') ? 'EU' : 'US'} cloud. ${boundRepo ? `Runs use ${boundRepo.name}.` : 'Choose a GitHub repository to enable error runs.'}` : signedIn ? 'Connect error tracking to see your errors in Tickets.' : 'Sign in with GitHub to connect PostHog.'}</p></div></div>
      {connection && <div className="connector-actions">
        {boundRepo && <ButtonLink href="/?tab=tickets">Open Tickets</ButtonLink>}
        <Button aria-expanded={replacing} disabled={busy} onClick={() => { setHost(connection.host); setProjectId(connection.projectId); setRepository(boundRepo ? String(boundRepo.id) : ''); setApiKey(''); setReplacing(value => !value); setError(''); }}>{replacing ? 'Cancel' : needsBinding ? 'Choose repository' : 'Edit connection'}</Button>
        <Button disabled={busy} onClick={() => send({ action: 'disconnect' })}>Disconnect</Button>
      </div>}
    </div>
    {signedIn && !loading && (!connection || replacing) && <form className="ticket-form" onSubmit={connect}>
      {!needsBinding && <>
        <label>Region (must match where the API key was created) <select value={host} onChange={event => setHost(event.target.value)}><option value="https://us.posthog.com">US cloud</option><option value="https://eu.posthog.com">EU cloud</option></select></label>
        <label>Project ID <input value={projectId} inputMode="numeric" autoComplete="off" placeholder="For example, 12345" required onChange={event => setProjectId(event.target.value)}/><span>Find this number in your PostHog URL after /project/.</span></label>
        <label>Personal or service account API key <input type="password" value={apiKey} autoComplete="new-password" required onChange={event => setApiKey(event.target.value)}/></label>
      </>}
      <label>GitHub repository <select value={repository} required onChange={event => setRepository(event.target.value)}><option value="" disabled>Choose a repository</option>{repos.map(repo => <option key={repo.id} value={repo.id}>{repo.name}</option>)}</select></label>
      <div className="connector-actions"><Button type="submit" variant="primary" disabled={busy || !repository}>{busy ? 'Saving…' : needsBinding ? 'Save repository' : 'Connect'}</Button></div>
    </form>}
    {error && <Notice tone="danger" role="alert">{error}</Notice>}
  </Card>;
}
