import { cookies } from 'next/headers';
import { ButtonLink, Notice, Page, PageHeader } from '../components/ui';
import { getConnection } from '../lib/connections';
import { getSession, allTickets, repositories, repositoryLabels } from '../lib/github';
import { Tickets } from './tickets';
import { getThreadRuns } from '../lib/runs';

export async function TicketsView({ selectedRepo }: { selectedRepo?: string }) {
  try {
    const session = await getSession((await cookies()).get('eniloo')?.value);
    if (!session?.token || !session.userId || !session.csrf) return <Page>
      <PageHeader title="Tickets" description="Sign in to view and create GitHub issues."/>
      <div><ButtonLink href="/api/auth/login" variant="primary">Sign in with GitHub</ButtonLink></div>
    </Page>;

    const saved = await getConnection(session.userId);
    const repos = await repositories(session.token);
    const repo = repos.find(item => selectedRepo ? String(item.id) === selectedRepo : item.id === saved?.id && item.installation === saved?.installation)
      ?? repos.find(item => item.id === saved?.id && item.installation === saved?.installation) ?? repos[0];
    if (!repo) return <Page>
      <PageHeader title="Tickets" description="Connect a GitHub repository to view and create tickets."/>
      <div><ButtonLink href="/?tab=connectors" variant="primary">Connect a repository</ButtonLink></div>
    </Page>;

    const scope = selectedRepo === 'all' ? repos : [repo];
    const results = await Promise.all(scope.map(async source => {
      const [issues, labels, runs] = await Promise.allSettled([allTickets(source, session.token!), repositoryLabels(source, session.token!), getThreadRuns(session.userId!, source)]);
      return { source, issues, labels, runs };
    }));
    const failedRepositories = results.filter(result => result.issues.status === 'rejected').map(result => result.source.name);
    const tickets = results.flatMap(({ source, issues }) => issues.status === 'fulfilled' ? issues.value.map(ticket => ({ ...ticket, source })) : []);
    const labels = Array.from(new Set(results.flatMap(result => result.labels.status === 'fulfilled' ? result.labels.value : []))).sort((a, b) => a.localeCompare(b));
    const runs = results.flatMap(({ source, runs }) => runs.status === 'fulfilled' ? runs.value.map(({ id, issue_number, status, created_at }) => ({ id, issue_number, status, created_at: created_at.toISOString(), repositoryId: source.id })) : []);
    const formLabelResult = results.find(result => result.source.id === repo.id)?.labels;
    return <Tickets key={selectedRepo === 'all' ? 'all' : `${repo.id}:${repo.installation}`} repository={repo} repositories={repos} csrf={session.csrf}
      allRepositories={selectedRepo === 'all'} issues={failedRepositories.length === results.length ? undefined : tickets} failedRepositories={failedRepositories} labels={labels}
      formLabels={formLabelResult?.status === 'fulfilled' ? formLabelResult.value : undefined}
      canRunRepositoryId={saved?.id} runs={results.some(result => result.runs.status === 'rejected') ? undefined : runs}/>;
  } catch {
    return <Page>
      <PageHeader title="Tickets"/>
      <Notice tone="danger" role="alert">Unable to load the GitHub connection. Refresh or check <a href="/?tab=connectors">Connectors</a>.</Notice>
    </Page>;
  }
}
