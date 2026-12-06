import { cookies } from 'next/headers';
import { ButtonLink, Notice, Page, PageHeader } from '../components/ui';
import { getConnection } from '../lib/connections';
import { getSession, openTickets, repositoryLabels, verifyRepository } from '../lib/github';
import { Tickets } from './tickets';

export async function TicketsView() {
  try {
    const session = await getSession((await cookies()).get('eniloo')?.value);
    if (!session?.token || !session.userId || !session.csrf) return <Page>
      <PageHeader title="Tickets" description="Sign in to view and create GitHub issues."/>
      <div><ButtonLink href="/api/auth/login" variant="primary">Sign in with GitHub</ButtonLink></div>
    </Page>;

    const saved = await getConnection(session.userId);
    const repo = saved && await verifyRepository(saved, session.token);
    if (!repo) return <Page>
      <PageHeader title="Tickets" description="Connect a GitHub repository to view and create tickets."/>
      <div><ButtonLink href="/?tab=connectors" variant="primary">Connect a repository</ButtonLink></div>
    </Page>;

    const [issues, labels] = await Promise.allSettled([openTickets(repo, session.token), repositoryLabels(repo, session.token)]);
    return <Tickets key={`${repo.id}:${repo.installation}`} repository={repo} csrf={session.csrf}
      issues={issues.status === 'fulfilled' ? issues.value : undefined}
      labels={labels.status === 'fulfilled' ? labels.value : undefined}/>;
  } catch {
    return <Page>
      <PageHeader title="Tickets"/>
      <Notice tone="danger" role="alert">Unable to load the GitHub connection. Refresh or check <a href="/?tab=connectors">Connectors</a>.</Notice>
    </Page>;
  }
}
