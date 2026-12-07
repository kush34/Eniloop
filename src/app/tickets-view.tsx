import { cookies } from 'next/headers';
import { ButtonLink, Notice, Page, PageHeader } from '../components/ui';
import { ensureConnection } from '../lib/connections';
import { getSession, allTickets, repositories, repositoryLabels } from '../lib/github';
import { Tickets } from './tickets';
import { getThreadRuns } from '../lib/runs';
import { listWorkflows } from '../lib/workflows';

export async function TicketsView({ selectedRepo }: { selectedRepo?: string }) {
  try {
    const session = await getSession((await cookies()).get('eniloo')?.value);
    if (!session?.token || !session.userId || !session.csrf) return <Page>
      <PageHeader title="Tickets" description="Sign in to view and create GitHub issues."/>
      <div><ButtonLink href="/api/auth/login" variant="primary">Sign in with GitHub</ButtonLink></div>
    </Page>;

    const repos = await repositories(session.token);
    const saved = await ensureConnection(session, repos);
    const repo = repos.find(item => selectedRepo ? String(item.id) === selectedRepo : item.id === saved?.id && item.installation === saved?.installation)
      ?? repos.find(item => item.id === saved?.id && item.installation === saved?.installation) ?? repos[0];
    if (!repo) return <Page>
      <PageHeader title="Tickets" description="No accessible GitHub repositories found. Check GitHub App access to view and create tickets."/>
      <div><ButtonLink href="/?tab=connectors" variant="primary">Open Connectors</ButtonLink></div>
    </Page>;

    const allRepositories = !selectedRepo || selectedRepo === 'all';
    const scope = allRepositories ? repos : [repo];
    const [results, workflowResult, labelResults] = await Promise.all([Promise.all(scope.map(async source => {
      const [issues, labels, runs] = await Promise.allSettled([allTickets(source, session.token!), repositoryLabels(source, session.token!), getThreadRuns(session.userId!, source)]);
      return { source, issues, labels, runs };
    })), listWorkflows(session.userId).catch(() => null), Promise.all(repos.map(async source => ({ id: source.id, labels: await repositoryLabels(source, session.token!).catch(() => null) })))]);
    const failedRepositories = results.filter(result => result.issues.status === 'rejected').map(result => result.source.name);
    const tickets = results.flatMap(({ source, issues }) => issues.status === 'fulfilled' ? issues.value.map(ticket => ({ ...ticket, source })) : []);
    const labels = Array.from(new Set(results.flatMap(result => result.labels.status === 'fulfilled' ? result.labels.value : []))).sort((a, b) => a.localeCompare(b));
    const runs = results.flatMap(({ source, runs }) => runs.status === 'fulfilled' ? runs.value.map(({ id, issue_number, status, created_at }) => ({ id, issue_number, status, created_at: created_at.toISOString(), repositoryId: source.id })) : []);
    return <Tickets key={allRepositories ? 'all' : `${repo.id}:${repo.installation}`} repository={repo} repositories={repos} csrf={session.csrf}
      allRepositories={allRepositories} issues={failedRepositories.length === results.length ? undefined : tickets} failedRepositories={failedRepositories} labels={labels}
      labelsByRepository={labelResults} workflows={workflowResult?.map(({ id, version, name }) => ({ id, version, name })) ?? null}
      canRunRepositoryId={saved?.id} runs={results.some(result => result.runs.status === 'rejected') ? undefined : runs}/>;
  } catch {
    return <Page>
      <PageHeader title="Tickets"/>
      <Notice tone="danger" role="alert">Unable to load the GitHub connection. Refresh or check <a href="/?tab=connectors">Connectors</a>.</Notice>
    </Page>;
  }
}
