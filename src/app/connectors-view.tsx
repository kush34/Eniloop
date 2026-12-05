import { Button, ButtonLink, Card, GitHubIcon, IconTile, Notice, Page, PageHeader, StatusPill, Tag } from '../components/ui';
import type { Repository, Session } from '../lib/github';

const soon: { name: string; text: string; icon: string }[] = [
  { name: 'ClickUp', text: 'Start runs from tasks', icon: 'M5 15l7-6 7 6M5 19l7-6 7 6' },
  { name: 'Slack', text: 'Run updates and feedback in channels', icon: 'M9 3v18M15 3v18M3 9h18M3 15h18' },
  { name: 'Discord', text: 'Follow runs in your server', icon: 'M7 7c3-1.3 7-1.3 10 0l2 9c-2 1.6-4 2-4 2l-1-2M10 16l-1 2s-2-.4-4-2l2-9' },
  { name: 'Telegram', text: 'Notifications on your phone', icon: 'M21 4L3 11l6 2 2 6 3-4 5 4zM9 13l8-6' },
  { name: 'WhatsApp', text: 'Notifications on the go', icon: 'M4 20l1.5-4A8 8 0 1 1 8 18.5z' },
  { name: 'PostHog', text: 'Product analytics on what runs change', icon: 'M4 20V8l6 6V8l6 6V8l4 4v8z' },
  { name: 'Sentry', text: 'Start runs from new errors', icon: 'M12 4L3 20h4a6 6 0 0 0-3-5M12 4l9 16h-6a10 10 0 0 0-6-9' },
];

export function ConnectorsView({ error, session, app, repos, selected }: { error?: string; session: Session | null; app?: { appSlug?: string }; repos: Repository[]; selected?: Repository }) {
  const signedIn = !!session?.token;
  return <Page>
    <PageHeader title="Connectors" description="Bring tickets, code and review feedback into the same loop."/>
    {error && <Notice tone="danger" role="alert">{error}</Notice>}
    <Card className="connector-github">
      <div className="connector-github-head">
        <div className="connector-id"><IconTile size="lg"><GitHubIcon size={20}/></IconTile>
          <div><h2>GitHub {signedIn && <StatusPill solid tone="success">Connected</StatusPill>}</h2>
            <p>{signedIn ? `Signed in as ${session.user} · needs contents and pull request write access` : 'Connect a repository to your workspace.'}</p></div></div>
        <div className="connector-actions">
          {signedIn ? <>
            <a href={`https://github.com/apps/${encodeURIComponent(app?.appSlug ?? '')}/installations/new`} target="_blank" rel="noreferrer">Manage GitHub App ↗</a>
            <form method="post" action="/api/auth/logout"><input type="hidden" name="csrf" value={session.csrf}/><Button type="submit">Sign out</Button></form></>
            : <ButtonLink variant="primary" href="/api/auth/login">Sign in with GitHub ↗</ButtonLink>}
        </div>
      </div>
      {signedIn && (repos.length ? <form method="post" action="/api/repository" className="connector-repo">
        <input type="hidden" name="csrf" value={session.csrf}/>
        <label htmlFor="repository">Repository</label>
        <div className="row"><select id="repository" name="repository" defaultValue={selected ? String(selected.id) : ''}><option value="" disabled>Select a repository</option>{repos.map(r => <option key={`${r.installation}-${r.id}`} value={r.id}>{r.name}</option>)}</select><Button type="submit" variant="primary">Connect</Button></div>
        <span>{selected ? `Active repository: ${selected.name} · change to switch` : 'Choose the repository runs should use.'}</span>
      </form> : <Notice>No repositories available. Install the app and grant repository access.</Notice>)}
    </Card>
    <section><h2 className="ui-section-title">Coming soon</h2>
      <div className="connector-grid">{soon.map(item => <div className="connector-soon" key={item.name}>
        <IconTile><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round"><path d={item.icon}/></svg></IconTile>
        <span><span className="connector-soon-name">{item.name} <Tag>Soon</Tag></span><span className="connector-soon-text">{item.text}</span></span>
      </div>)}</div></section>
  </Page>;
}
