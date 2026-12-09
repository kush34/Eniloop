'use client';

import { useEffect, useRef, useState } from 'react';
import { BrandMark, Button, ButtonLink, Card, IconTile, Notice, Page, PageHeader, StatusPill, Tag } from '../components/ui';
import type { Repository, Session } from '../lib/github';

// Logos live in public/connectors/<slug>.svg; mono ones are drawn in the text color so they work on any theme.
const soon: { name: string; text: string; mono?: boolean }[] = [
  { name: 'ClickUp', text: 'Start runs from tasks' },
  { name: 'Slack', text: 'Run updates and feedback in channels' },
  { name: 'Discord', text: 'Follow runs in your server' },
  { name: 'Telegram', text: 'Notifications on your phone' },
  { name: 'PostHog', text: 'Product analytics on what runs change', mono: true },
  { name: 'Sentry', text: 'Start runs from new errors', mono: true },
];

type WhatsAppStatus = {
  enabled: boolean;
  state: 'disconnected' | 'linking' | 'connected';
  senderJid: string | null;
  qrCode: string | null;
  connectedAt: string | null;
  csrf: string;
};

function isWhatsAppStatus(value: unknown): value is WhatsAppStatus {
  if (!value || typeof value !== 'object') return false;
  const status = value as Record<string, unknown>;
  return typeof status.enabled === 'boolean'
    && (status.state === 'disconnected' || status.state === 'linking' || status.state === 'connected')
    && (typeof status.senderJid === 'string' || status.senderJid === null)
    && (typeof status.qrCode === 'string' || status.qrCode === null)
    && (typeof status.connectedAt === 'string' || status.connectedAt === null)
    && typeof status.csrf === 'string';
}

function WhatsAppConnector() {
  const [status, setStatus] = useState<WhatsAppStatus | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);
  const statusRef = useRef<WhatsAppStatus | null>(null);
  const actionController = useRef<AbortController | null>(null);
  const actionPending = useRef(false);

  useEffect(() => {
    let disposed = false;
    let timer: number | undefined;
    let controller: AbortController | undefined;

    const loadStatus = async () => {
      controller = new AbortController();
      try {
        const response = await fetch('/api/connectors/whatsapp', {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!response.ok) throw new Error();
        const result: unknown = await response.json();
        if (!isWhatsAppStatus(result)) throw new Error();
        if (disposed) return;
        statusRef.current = result;
        setStatus(result);
        setError('');
        setLoading(false);
        if (result.state === 'linking') {
          timer = window.setTimeout(() => void loadStatus(), 1200);
        }
      } catch {
        if (disposed || controller?.signal.aborted) return;
        setError('Unable to load WhatsApp status. Check your connection and try again.');
        setLoading(false);
        if (statusRef.current?.state === 'linking') {
          timer = window.setTimeout(() => void loadStatus(), 3000);
        }
      }
    };

    void loadStatus();
    return () => {
      disposed = true;
      if (timer !== undefined) window.clearTimeout(timer);
      controller?.abort();
    };
  }, [refreshKey]);

  useEffect(() => () => actionController.current?.abort(), []);

  async function action(name: 'start' | 'disconnect') {
    if (!status?.csrf || actionPending.current) return;
    actionPending.current = true;
    const controller = new AbortController();
    actionController.current = controller;
    setPending(true);
    try {
      const response = await fetch('/api/connectors/whatsapp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: name, csrf: status.csrf }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error();
      setRefreshKey(key => key + 1);
    } catch {
      if (!controller.signal.aborted) {
        setError('Unable to update the WhatsApp connection. Try again.');
      }
    } finally {
      if (!controller.signal.aborted) {
        actionPending.current = false;
        actionController.current = null;
        setPending(false);
      }
    }
  }

  function retryStatus() {
    setLoading(true);
    setRefreshKey(key => key + 1);
  }

  const connectedAt = status?.connectedAt ? new Date(status.connectedAt) : null;
  const connectedAtLabel = connectedAt && !Number.isNaN(connectedAt.getTime())
    ? connectedAt.toLocaleString()
    : null;

  return <Card>
    <div className="connector-github-head">
      <div className="connector-id">
        <IconTile size="lg"><BrandMark slug="whatsapp" size={22}/></IconTile>
        <div>
          <h2>WhatsApp {status && <StatusPill solid tone={status.state === 'connected' ? 'success' : status.state === 'linking' ? 'warning' : 'neutral'}>
            {status.state === 'connected' ? 'Connected' : status.state === 'linking' ? 'Linking' : 'Disconnected'}
          </StatusPill>}</h2>
          <p>Personal Baileys connector. It is a messaging interface, not a replacement for the dashboard.</p>
        </div>
      </div>
      <div className="connector-actions">
        {error && <Button disabled={loading} onClick={retryStatus}>{loading ? 'Checking...' : 'Retry status'}</Button>}
        {status?.state === 'connected' && <Button disabled={pending} onClick={() => void action('disconnect')}>
          {pending ? 'Disconnecting...' : 'Disconnect'}
        </Button>}
        {status?.state === 'disconnected' && <Button disabled={pending || !status.enabled} onClick={() => void action('start')}>
          {pending ? 'Connecting...' : 'Link WhatsApp'}
        </Button>}
        {status?.state === 'linking' && <span role="status">{status.qrCode ? 'Scan the QR code to link' : 'Waiting for QR code'}</span>}
        {!status && loading && <span role="status">Loading WhatsApp status...</span>}
      </div>
    </div>
    {error && <Notice tone="danger" role="alert">{error}</Notice>}
    {status && !status.enabled && <Notice tone="danger" role="alert">Set WHATSAPP_ENABLED=true on the app and WhatsApp service, then start the WhatsApp service.</Notice>}
    {status?.state === 'disconnected' && <div className="connector-repo"><span>WhatsApp is not connected.</span></div>}
    {status?.state === 'connected' && <div className="connector-repo">
      <span>Linked account: <code>{status.senderJid || 'Identifier unavailable'}</code>
        {connectedAtLabel && <> · Connected {connectedAtLabel}</>}
      </span>
    </div>}
    {status?.state === 'linking' && status.qrCode
      ? <div className="connector-repo" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 12 }}>
          <span>Open WhatsApp on your phone, choose Linked devices, and scan this code.</span>
          <img alt="WhatsApp QR code" src={status.qrCode} style={{ width: 240, height: 240 }} />
        </div>
      : status?.state === 'linking'
        ? <div className="connector-repo" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 12 }}>
            <span>The QR code is being refreshed. Please wait for the new code to appear.</span>
          </div>
        : null}
  </Card>;
}

export function ConnectorsView({ error, session, repos, selected, installUrl, manageUrl }: { error?: string; session: Session | null; repos: Repository[]; selected?: Repository; installUrl?: string; manageUrl?: string }) {
  const signedIn = !!session?.token;
  return <Page>
    <PageHeader title="Connectors" description="Bring tickets, code and review feedback into the same loop."/>
    {error && <Notice tone="danger" role="alert">{error}</Notice>}
    <Card className="connector-github">
      <div className="connector-github-head">
        <div className="connector-id"><IconTile size="lg"><BrandMark slug="github" mono size={22}/></IconTile>
          <div><h2>GitHub {selected && <StatusPill solid tone="success">Connected</StatusPill>}</h2>
            <p>{signedIn ? `Signed in as ${session.user} · needs contents and pull request write access` : 'Sign in to use repositories available to the GitHub App.'}</p></div></div>
        <div className="connector-actions">
          {signedIn ? <>
            {manageUrl && <a href={manageUrl} target="_blank" rel="noreferrer">Manage repository access ↗</a>}
            {installUrl && <ButtonLink variant={repos.length ? 'secondary' : 'primary'} href={installUrl} external>Install GitHub App ↗</ButtonLink>}
            <form method="post" action="/api/auth/logout"><input type="hidden" name="csrf" value={session.csrf}/><Button type="submit">Sign out</Button></form></>
            : <ButtonLink variant="primary" href="/api/auth/login">Sign in with GitHub ↗</ButtonLink>}
        </div>
      </div>
      {signedIn && !error && (repos.length ? <div className="connector-repo">
        <span>GitHub App access is available for {repos.length} {repos.length === 1 ? 'repository' : 'repositories'}. Choose a repository when starting work. · <a href="/?tab=connectors">Refresh repositories</a></span>
      </div> : <Notice tone="danger" role="alert">No accessible repositories found. Install the GitHub App or update its repository access, then <a href="/?tab=connectors">refresh repositories</a>.</Notice>)}
    </Card>
    {signedIn && <WhatsAppConnector />}
    <section><h2 className="ui-section-title">Coming soon</h2>
      <div className="connector-grid">{soon.map(item => <div className="connector-soon" key={item.name}>
        <IconTile><BrandMark slug={item.name.toLowerCase()} mono={item.mono}/></IconTile>
        <span><span className="connector-soon-name">{item.name} <Tag>Soon</Tag></span><span className="connector-soon-text">{item.text}</span></span>
      </div>)}</div></section>
  </Page>;
}
