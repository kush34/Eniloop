import { BrandMark, Button, ButtonLink, Card, IconTile, Notice, Page, PageHeader, StatusPill, Tag } from '../components/ui';
import { cookies } from 'next/headers';
import { ensureConnection } from '../lib/connections';
import { config, displayedRepositories, getSession, githubAppInstallUrl, type Repository, type Session } from '../lib/github';
import pg from 'pg';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

// Logos live in public/connectors/<slug>.svg; mono ones are drawn in the text color so they work on any theme.
const soon: { name: string; text: string; mono?: boolean }[] = [
  { name: 'ClickUp', text: 'Start runs from tasks' },
  { name: 'Slack', text: 'Run updates and feedback in channels' },
  { name: 'Discord', text: 'Follow runs in your server' },
  { name: 'Telegram', text: 'Notifications on your phone' },
  { name: 'PostHog', text: 'Product analytics on what runs change', mono: true },
  { name: 'Sentry', text: 'Start runs from new errors', mono: true },
];

export async function ConnectorsView({ refresh = false }: { refresh?: boolean }) {
  let error: string | undefined, installUrl: string | undefined, repos: Repository[] = [], session: Session | null = null, whatsappPhone: string | undefined;
  try {
    const { appSlug } = config();
    session = await getSession((await cookies()).get('eniloo')?.value);
    if (session?.token && session.userId) {
      installUrl = githubAppInstallUrl(appSlug);
      repos = await displayedRepositories(session.token, refresh);
      session.selected = await ensureConnection(session, repos);
      if (process.env.WHATSAPP_APP_SECRET) {
        const linked = await pool.query<{ phone: string }>('SELECT phone FROM whatsapp_links WHERE github_user_id=$1', [session.userId]);
        whatsappPhone = linked.rows[0]?.phone;
      }
    }
  } catch (err) { error = err instanceof Error ? err.message : 'Unable to load GitHub.'; }
  const saved = session?.selected;
  const selected = saved && repos.find(r => r.id === saved.id && r.installation === saved.installation && r.name === saved.name);
  const whatsappNumber = process.env.WHATSAPP_PUBLIC_NUMBER;
  return <ConnectorsContent error={error} session={session} repos={repos} selected={selected || undefined} installUrl={installUrl} manageUrl={(selected ?? repos[0])?.manageUrl} whatsappPhone={whatsappPhone} whatsappNumber={whatsappNumber && /^[1-9]\d{4,14}$/.test(whatsappNumber) ? whatsappNumber : undefined}/>;
}

export function ConnectorsLoading() {
  return <ConnectorsContent session={null} repos={[]} loading/>;
}

function ConnectorsContent({ error, session, repos, selected, installUrl, manageUrl, whatsappPhone, whatsappNumber, loading = false }: { error?: string; session: Session | null; repos: Repository[]; selected?: Repository; installUrl?: string; manageUrl?: string; whatsappPhone?: string; whatsappNumber?: string; loading?: boolean }) {
  const signedIn = !!session?.token;
  return <Page>
    <PageHeader title="Connectors" description="Bring tickets, code and review feedback into the same loop."/>
    {error && <Notice tone="danger" role="alert">{error}</Notice>}
    <Card className="connector-github">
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
    </Card>
    <Card className="connector-github">
      <div className="connector-github-head">
        <div className="connector-id"><IconTile size="lg"><BrandMark slug="whatsapp" size={22}/></IconTile>
          <div><h2>WhatsApp {whatsappPhone && <StatusPill solid tone="success">Connected</StatusPill>}</h2>
            <p>{loading ? 'Loading connection…' : whatsappPhone ? `Connected to +${whatsappPhone}. Send /disconnect to unlink.` : 'Message the bot with your verified GitHub email to connect and receive run updates.'}</p></div></div>
        {whatsappNumber && <div className="connector-actions"><ButtonLink href={`https://wa.me/${whatsappNumber}`} external>Open WhatsApp ↗</ButtonLink></div>}
      </div>
    </Card>
    <section><h2 className="ui-section-title">Coming soon</h2>
      <div className="connector-grid">{soon.map(item => <div className="connector-soon" key={item.name}>
        <IconTile><BrandMark slug={item.name.toLowerCase()} mono={item.mono}/></IconTile>
        <span><span className="connector-soon-name">{item.name} <Tag>Soon</Tag></span><span className="connector-soon-text">{item.text}</span></span>
      </div>)}</div></section>
  </Page>;
}
