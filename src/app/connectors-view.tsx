import { BrandMark, Button, ButtonLink, Card, IconTile, Notice, Page, PageHeader, StatusPill } from '../components/ui';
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
  return <Page>
    <PageHeader title="Connectors" description="Connect the tools your workflows use."/>
    <nav className="connector-filters" aria-label="Filter connectors">
      {filters.map(item => <Link key={item.value} href={item.value === 'all' ? '/?tab=connectors' : `/?tab=connectors&category=${item.value}`} aria-current={filter === item.value ? 'page' : undefined}>{item.label}</Link>)}
    </nav>
    {error && <Notice tone="danger" role="alert">{error}</Notice>}
    {filter !== 'business' && <Card className="connector-github">
      <div className="connector-github-head">
        <div className="connector-id"><IconTile size="lg"><BrandMark slug="github" mono size={22}/></IconTile>
          <div><h2>GitHub {selected && <StatusPill solid tone="success">Connected</StatusPill>}</h2>
            <p>{loading ? 'Loading GitHub connection…' : signedIn ? `Signed in as ${session.user} · needs contents and pull request write access` : 'Sign in to use repositories available to the GitHub App.'}</p></div></div>
        <div className="connector-actions">
          {loading ? null : signedIn ? <>
            {manageUrl && <a href={manageUrl} target="_blank" rel="noreferrer">Manage repository access ↗</a>}
            {installUrl && <ButtonLink variant={repos.length ? 'secondary' : 'primary'} href={installUrl} external>Install GitHub App ↗</ButtonLink>}
            <form method="post" action="/api/auth/logout"><input type="hidden" name="csrf" value={session.csrf}/><Button type="submit">Sign out</Button></form></>
            : <ButtonLink variant="primary" href="/api/auth/login">Sign in with GitHub ↗</ButtonLink>}
        </div>
      </div>
      {signedIn && !error && (repos.length ? <div className="connector-repo">
        <span>GitHub App access is available for {repos.length} {repos.length === 1 ? 'repository' : 'repositories'}. Choose a repository when starting work. · <a href="/?tab=connectors&refresh=1">Refresh repositories</a></span>
      </div> : <Notice tone="danger" role="alert">No accessible repositories found. Install the GitHub App or update its repository access, then <a href="/?tab=connectors&refresh=1">refresh repositories</a>.</Notice>)}
    </Card>}
    <Card className="connector-github">
      <div className="connector-github-head">
        <div className="connector-id"><IconTile size="lg"><BrandMark slug="whatsapp" size={22}/></IconTile>
          <div><h2>WhatsApp {whatsappPhone && <StatusPill solid tone="success">Connected</StatusPill>}</h2>
            <p>{loading ? 'Loading connection…' : whatsappPhone ? `Connected to +${whatsappPhone}. Send /disconnect to unlink.` : 'Message the bot with your verified GitHub email to connect and receive run updates.'}</p></div></div>
        {whatsappNumber && <div className="connector-actions"><ButtonLink href={`https://wa.me/${whatsappNumber}`} external>Open WhatsApp ↗</ButtonLink></div>}
      </div>
    </Card>
    {filter !== 'business' && <PostHogConnector signedIn={signedIn} csrf={session?.csrf} connection={posthog} repos={repos} loading={loading}/>}
    <section><h2 className="ui-section-title">Coming soon</h2>
      <div className="connector-grid">{soon.filter(item => filter === 'all' || item.categories.includes(filter)).map(item => <div className="connector-soon" key={item.name}>
        <IconTile><BrandMark slug={item.slug ?? item.name.toLowerCase().replaceAll(' ', '')} mono={item.mono}/></IconTile>
        <span><span className="connector-soon-name">{item.name}</span><span className="connector-soon-text">{item.text}</span></span>
      </div>)}</div></section>
  </Page>;
}
