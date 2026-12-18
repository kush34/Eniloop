'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { BrandMark, Button, ButtonLink, Card, IconTile, Notice, StatusPill } from '../components/ui';
import { Dropdown } from '../components/dropdown';

export type PostHogSummary = { host: string; projectId: string };

export function PostHogConnector({ csrf, signedIn, connection, loading = false }: { csrf?: string; signedIn: boolean; connection?: PostHogSummary; loading?: boolean }) {
  const router = useRouter();
  const [host, setHost] = useState('https://us.posthog.com');
  const [projectId, setProjectId] = useState('');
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
    if (!/^[1-9]\d{0,15}$/.test(projectId.trim())) { setError('Project ID must be the number in your PostHog URL after /project/.'); return; }
    void send({ action: 'connect', host, projectId: projectId.trim(), apiKey });
  }

  return <Card className="connector-github">
    <div className="connector-github-head">
      <div className="connector-id"><IconTile size="lg"><BrandMark slug="posthog" mono size={22}/></IconTile>
        <div><h2>PostHog {connection && <StatusPill solid tone="success">Connected</StatusPill>}</h2>
          <p>{loading ? 'Loading connection…' : connection ? `Project ${connection.projectId} · ${connection.host.includes('//eu.') ? 'EU' : 'US'} cloud. Your errors show up in Tickets.` : signedIn ? 'Connect error tracking to see your errors in Tickets.' : 'Sign in with GitHub to connect PostHog.'}</p></div></div>
      {connection ? <div className="connector-actions">
        <ButtonLink href="/?tab=tickets">Open Tickets</ButtonLink>
        <Button aria-expanded={open} disabled={busy} onClick={() => { setHost(connection.host); setProjectId(connection.projectId); setApiKey(''); setOpen(value => !value); setError(''); }}>{open ? 'Cancel' : 'Replace key'}</Button>
        <Button disabled={busy} onClick={() => send({ action: 'disconnect' })}>Disconnect</Button>
      </div> : signedIn && !loading && <div className="connector-actions">
        <Button aria-expanded={open} onClick={() => { setOpen(value => !value); setError(''); }}>{open ? 'Cancel' : 'Set up'}</Button>
      </div>}
    </div>
    {signedIn && !loading && open && <form className="ticket-form" onSubmit={connect}>
      <label>Region (must match where the API key was created) <Dropdown value={host} onChange={event => setHost(event.target.value)}><option value="https://us.posthog.com">US cloud</option><option value="https://eu.posthog.com">EU cloud</option></Dropdown></label>
      <label>Project ID <input value={projectId} inputMode="numeric" autoComplete="off" placeholder="For example, 12345" required onChange={event => setProjectId(event.target.value)}/><span>Find this number in your PostHog URL after /project/.</span></label>
      <label>Personal or service account API key <input type="password" value={apiKey} autoComplete="new-password" required onChange={event => setApiKey(event.target.value)}/></label>
      <div className="connector-actions"><Button type="submit" variant="primary" disabled={busy}>{busy ? 'Connecting…' : 'Connect'}</Button></div>
    </form>}
    {error && <Notice tone="danger" role="alert">{error}</Notice>}
  </Card>;
}
