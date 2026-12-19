import { BrandMark, Button, ButtonLink, IconTile, Notice, Page, PageHeader } from '../components/ui';
import { ConnectorCard } from './connector-card';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { ensureConnection } from '../lib/connections';
import { config, displayedRepositories, getSession, githubAppInstallUrl, type Repository, type Session } from '../lib/github';
import pg from 'pg';
import { PostHogConnector, type PostHogSummary } from './posthog-connector';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

// Logos live in public/connectors/<slug>.svg; mono ones are drawn in the text color so they work on any theme.
type Category = 'software' | 'business';
type Filter = Category | 'all';
const soon: { name: string; text: string; categories: Category[]; mono?: boolean; slug?: string }[] = [
  { name: 'ClickUp', text: 'Start runs from tasks', categories: ['software'] },
  { name: 'Slack', text: 'Run updates and feedback in channels', categories: ['software', 'business'] },
  { name: 'Discord', text: 'Follow runs in your server', categories: ['software'] },
  { name: 'Telegram', text: 'Customer conversations and updates', categories: ['software', 'business'] },
  { name: 'WhatsApp Business', text: 'Customer conversations, quotes and orders', categories: ['business'], slug: 'whatsapp' },
  { name: 'Sentry', text: 'Start runs from new errors', categories: ['software'], mono: true },
  { name: 'Gmail', text: 'Handle inquiries, quotes and follow-ups', categories: ['business'] },
  { name: 'Google Calendar', text: 'Check availability and book appointments', categories: ['business'] },
  { name: 'Google Sheets', text: 'Track leads, prices and orders', categories: ['business'] },
  { name: 'Shopify', text: 'Look up products, inventory and orders', categories: ['business'] },
  { name: 'HubSpot', text: 'Manage leads, contacts and deals', categories: ['business'] },
  { name: 'Stripe', text: 'Track payments and send payment links', categories: ['business'] },
  { name: 'QuickBooks', text: 'Track invoices and payment status', categories: ['business'] },
];
const filters: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' }, { value: 'business', label: 'Business' }, { value: 'software', label: 'Software' }
];

export async function ConnectorsView({ refresh = false, category }: { refresh?: boolean; category?: string }) {
  let error: string | undefined, installUrl: string | undefined, repos: Repository[] = [], session: Session | null = null, whatsappPhone: string | undefined, posthog: PostHogSummary | undefined;
  try {
    const { appSlug } = config();
    session = await getSession((await cookies()).get('eniloo')?.value);
    if (session?.token && session.userId) {
      installUrl = githubAppInstallUrl(appSlug);
      repos = await displayedRepositories(session.token, refresh);
      session.selected = await ensureConnection(session, repos);
      // Never select the credential here. A missing table must not break the other connectors.
      posthog = await pool.query<PostHogSummary>('SELECT host, project_id AS "projectId", repository_id::text AS "repositoryId" FROM posthog_connections WHERE github_user_id=$1', [session.userId]).then(result => result.rows[0], () => undefined);
      if (process.env.WHATSAPP_APP_SECRET) {
        const linked = await pool.query<{ phone: string }>('SELECT phone FROM whatsapp_links WHERE github_user_id=$1', [session.userId]);
        whatsappPhone = linked.rows[0]?.phone;
      }
    }
  } catch (err) { error = err instanceof Error ? err.message : 'Unable to load GitHub.'; }
  const saved = session?.selected;
  const selected = saved && repos.find(r => r.id === saved.id && r.installation === saved.installation && r.name === saved.name);
  const whatsappNumber = process.env.WHATSAPP_PUBLIC_NUMBER;
  return <ConnectorsContent error={error} session={session} repos={repos} selected={selected || undefined} installUrl={installUrl} manageUrl={(selected ?? repos[0])?.manageUrl} category={category} posthog={posthog} whatsappPhone={whatsappPhone} whatsappNumber={whatsappNumber && /^[1-9]\d{4,14}$/.test(whatsappNumber) ? whatsappNumber : undefined}/>;
}

export function ConnectorsLoading({ category }: { category?: string }) {
  return <ConnectorsContent session={null} repos={[]} loading category={category}/>;
}

function ConnectorsContent({ error, session, repos, selected, installUrl, manageUrl, posthog, whatsappPhone, whatsappNumber, loading = false, category }: { error?: string; session: Session | null; repos: Repository[]; selected?: Repository; installUrl?: string; manageUrl?: string; posthog?: PostHogSummary; whatsappPhone?: string; whatsappNumber?: string; loading?: boolean; category?: string }) {
  const signedIn = !!session?.token;
  const filter: Filter = category === 'business' || category === 'software' ? category : 'all';
  const refreshUrl = `/?tab=connectors&refresh=1${filter === 'all' ? '' : `&category=${filter}`}`;
  const github = filter !== 'business' && <ConnectorCard name="GitHub" slug="github" mono
    description={loading ? 'Loading connection…' : signedIn
      ? `@${session.user} · ${repos.length} ${repos.length === 1 ? 'repository' : 'repositories'}`
      : 'Give Eniloop access to your repositories.'}
    status={signedIn ? { label: selected ? 'Connected' : 'Setup needed', tone: selected ? 'success' : 'warning' } : undefined}
    actions={loading ? undefined : signedIn
      ? manageUrl ? <ButtonLink href={manageUrl} external>Repository access ↗</ButtonLink>
        : installUrl && <ButtonLink variant="primary" href={installUrl} external>Install GitHub App ↗</ButtonLink>
      : <ButtonLink variant="primary" href="/api/auth/login">Sign in with GitHub</ButtonLink>}
    settings={signedIn && <>
      <p>The GitHub App needs write access to contents and pull requests.</p>
      {repos.length === 0 && !error && <Notice tone="warning">Install the GitHub App or update its access, then refresh repositories.</Notice>}
      <div className="connector-actions">
        {installUrl && <ButtonLink href={installUrl} external>Install GitHub App ↗</ButtonLink>}
        <ButtonLink href={refreshUrl}>Refresh repositories</ButtonLink>
        <form method="post" action="/api/auth/logout"><input type="hidden" name="csrf" value={session.csrf}/><Button type="submit" variant="ghost">Sign out</Button></form>
      </div>
    </>}/>;
  const whatsapp = <ConnectorCard name="WhatsApp" slug="whatsapp"
    description={loading ? 'Loading connection…' : whatsappPhone
      ? <>+{whatsappPhone}<br/>Send <code>/disconnect</code> to the bot to unlink.</>
      : 'Message the bot with your verified GitHub email to receive run updates.'}
    status={whatsappPhone ? { label: 'Connected', tone: 'success' } : undefined}
    actions={whatsappNumber && <ButtonLink href={`https://wa.me/${whatsappNumber}`} external>Open WhatsApp ↗</ButtonLink>}/>;
  const posthogConnector = filter !== 'business' && <PostHogConnector signedIn={signedIn} csrf={session?.csrf} connection={posthog} repos={repos} loading={loading}/>;
  const connectors = [
    { name: 'github', row: github, configured: signedIn },
    { name: 'posthog', row: posthogConnector, configured: !!posthog },
    { name: 'whatsapp', row: whatsapp, configured: !!whatsappPhone },
  ].filter(connector => connector.row);
  const connections = connectors.filter(connector => connector.configured);
  const available = connectors.filter(connector => !connector.configured);

  return <Page>
    <PageHeader title="Connectors" description="Connect the tools your workflows use." actions={<nav className="connector-filters" aria-label="Filter connectors">
      {filters.map(item => <Link key={item.value} href={item.value === 'all' ? '/?tab=connectors' : `/?tab=connectors&category=${item.value}`} aria-current={filter === item.value ? 'page' : undefined}>{item.label}</Link>)}
    </nav>}/>
    {error && <Notice tone="danger" role="alert">{error}</Notice>}
    {connections.length > 0 && <section aria-labelledby="your-connections"><h2 id="your-connections" className="ui-section-title">Your connections</h2>
      <div className="connector-card-grid">{connections.map(connector => <div key={connector.name}>{connector.row}</div>)}</div>
    </section>}
    {available.length > 0 && <section aria-labelledby="available-connectors"><h2 id="available-connectors" className="ui-section-title">Available to connect</h2>
      <div className="connector-card-grid">{available.map(connector => <div key={connector.name}>{connector.row}</div>)}</div>
    </section>}
    <section><h2 className="ui-section-title">Coming soon</h2>
      <div className="connector-grid">{soon.filter(item => filter === 'all' || item.categories.includes(filter)).map(item => <div className="connector-soon" key={item.name}>
        <IconTile><BrandMark slug={item.slug ?? item.name.toLowerCase().replaceAll(' ', '')} mono={item.mono}/></IconTile>
        <span><span className="connector-soon-name">{item.name}</span><span className="connector-soon-text">{item.text}</span></span>
      </div>)}</div></section>
  </Page>;
}
