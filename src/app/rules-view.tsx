import Link from 'next/link';
import { cookies } from 'next/headers';
import { canReviewRepository, getSession } from '../lib/github';
import { getApprovedRules, getRulesRepository } from '../lib/rules';
import { RulesTable } from './rules-table';
import styles from './rules.module.css';

export function RulesSkeleton() {
  return <div className="panel execution-panel" aria-busy="true" aria-label="Loading rules">
    <div className="skeleton skeleton-title"/><div className="skeleton skeleton-line"/><div className="skeleton skeleton-composer"/>
  </div>;
}

async function RulesContent() {
  const session = await getSession((await cookies()).get('eniloo')?.value);
  const repo = session?.token && session.userId && await getRulesRepository(session.userId, session.token);
  if (!repo || !session?.token) return <section className={styles.empty}>
    <h2>Connect a repository</h2>
    <p>Choose a GitHub repository in <Link href="/?tab=connectors">Connectors</Link> to view its rules.</p>
  </section>;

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
    content = <p className="notice" role="alert">Unable to load rules. <a href="/?tab=rules">Refresh Rules</a> to try again.</p>;
  }

  return <div className="panel execution-panel">
    <h1>Rules</h1>
    <p>Manage rules for your connected repository.</p>
    {content}
  </div>;
}
