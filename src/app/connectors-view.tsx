import { BrandMark, Button, ButtonLink, Card, IconTile, Notice, Page, PageHeader, StatusPill, Tag } from '../components/ui';
import type { Repository, Session } from '../lib/github';

// Logos live in public/connectors/<slug>.svg; mono ones are drawn in the text color so they work on any theme.
const soon: { name: string; text: string; mono?: boolean }[] = [
  { name: 'ClickUp', text: 'Start runs from tasks' },
  { name: 'Slack', text: 'Run updates and feedback in channels' },
  { name: 'Discord', text: 'Follow runs in your server' },
  { name: 'Telegram', text: 'Notifications on your phone' },
  { name: 'WhatsApp', text: 'Notifications on the go' },
  { name: 'PostHog', text: 'Product analytics on what runs change', mono: true },
  { name: 'Sentry', text: 'Start runs from new errors', mono: true },
];

export function ConnectorsView({ error, session, repos, selected, installUrl, manageUrl }: { error?: string; session: Session | null; repos: Repository[]; selected?: Repository; installUrl?: string; manageUrl?: string }) {
  const signedIn = !!session?.token;
  return <Page>
    <PageHeader title="Connectors" description="Bring tickets, code and review feedback into the same loop."/>
    {error && <Notice tone="danger" role="alert">{error}</Notice>}
    <Card className="connector-github">
      <div className="connector-github-head">
        <div className="connector-id"><IconTile size="lg"><BrandMark slug="github" mono size={22}/></IconTile>
          <div><h2>GitHub {selected && <StatusPill solid tone="success">Connected</StatusPill>}</h2>
            <p>{signedIn ? `Signed in as ${session.user} · needs contents and pull request write access` : 'Connect a repository to your workspace.'}</p></div></div>
        <div className="connector-actions">
          {signedIn ? <>
            {manageUrl && <a href={manageUrl} target="_blank" rel="noreferrer">Manage repository access ↗</a>}
            {installUrl && <ButtonLink variant={repos.length ? 'secondary' : 'primary'} href={installUrl} external>Install GitHub App ↗</ButtonLink>}
            <form method="post" action="/api/auth/logout"><input type="hidden" name="csrf" value={session.csrf}/><Button type="submit">Sign out</Button></form></>
            : <ButtonLink variant="primary" href="/api/auth/login">Sign in with GitHub ↗</ButtonLink>}
        </div>
      </div>
      {signedIn && (repos.length ? <form method="post" action="/api/repository" className="connector-repo">
        <input type="hidden" name="csrf" value={session.csrf}/>
        <label htmlFor="repository">Repository</label>
        <div className="row"><select id="repository" name="repository" defaultValue={selected ? String(selected.id) : ''}><option value="" disabled>Select a repository</option>{repos.map(r => <option key={`${r.installation}-${r.id}`} value={r.id}>{r.name}</option>)}</select><Button type="submit" variant="primary">Connect</Button></div>
        <span>{selected ? `Active repository: ${selected.name} · change to switch` : 'Choose the repository runs should use.'} · <a href="/?tab=connectors">Refresh repositories</a></span>
      </form> : installUrl && <Notice>Install the GitHub App and grant access to the repositories you want to connect. Then <a href="/?tab=connectors">refresh repositories</a>.</Notice>)}
    </Card>
    <section><h2 className="ui-section-title">Coming soon</h2>
      <div className="connector-grid">{soon.map(item => <div className="connector-soon" key={item.name}>
        <IconTile><BrandMark slug={item.name.toLowerCase()} mono={item.mono}/></IconTile>
        <span><span className="connector-soon-name">{item.name} <Tag>Soon</Tag></span><span className="connector-soon-text">{item.text}</span></span>
      </div>)}</div></section>
  </Page>;
}
