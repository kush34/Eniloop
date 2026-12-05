import Link from 'next/link';
import { cookies } from 'next/headers';
import { canReviewRepository, getSession } from '../lib/github';
import { getApprovedRules, getRulesRepository } from '../lib/rules';
import { RulesTable } from './rules-table';
import styles from './rules.module.css';
import { EmptyState, Page, PageHeader } from '../components/ui';

export function RulesSkeleton() {
  return <div className="ui-page" aria-busy="true" aria-label="Loading rules">
    <div className="skeleton skeleton-title"/><div className="skeleton skeleton-line"/><div className="skeleton skeleton-composer"/>
  </div>;
}

async function RulesContent() {
  const session = await getSession((await cookies()).get('eniloo')?.value);
  const repo = session?.token && session.userId && await getRulesRepository(session.userId, session.token);
  if (!repo || !session?.token) return <><PageHeader title="Rules" description="Instructions the agent follows on your repository."/><EmptyState title="Connect a repository">Choose a GitHub repository in <Link href="/?tab=connectors">Connectors</Link> to view its rules.</EmptyState></>;

  const [rules, canManage] = await Promise.all([
    getApprovedRules(repo.id),
    session.csrf ? canReviewRepository(repo, session.token).catch(() => null) : false,
  ]);

  return <>
    {canManage === null && <p role="alert" className="notice">Unable to check maintainer access. <a href="/?tab=rules">Refresh Rules</a> to try again.</p>}
    <RulesTable key={repo.id} initialRules={rules} repository={repo} csrf={canManage ? session.csrf : undefined}/>
  </>;
}

export async function RulesView() {
  let content;
  try { content = await RulesContent(); }
  catch {
    content = <><PageHeader title="Rules"/><p className="notice" role="alert">Unable to load rules. <a href="/?tab=rules">Refresh Rules</a> to try again.</p></>;
  }

  return <Page>{content}</Page>;
}
