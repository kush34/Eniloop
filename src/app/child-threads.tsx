'use client';

import { threadHref, threadParentId, type ThreadSummary } from '../lib/threads';
import { WorkspaceLink } from './workspace-navigation';

export function ThreadBreadcrumb({ id, threads }: { id: string; threads: ThreadSummary[] }) {
  const current = threads.find(thread => thread.id === id);
  const parent = current && threads.find(thread => thread.id === threadParentId(current));
  if (!parent || !current) return null;
  return <nav className="thread-breadcrumb" aria-label="Thread breadcrumb"><WorkspaceLink href={threadHref(parent)}>{parent.title}</WorkspaceLink><span aria-hidden="true"> / </span><span aria-current="page">{current.title}</span></nav>;
}

export function ChildThreads({ parentId, threads }: { parentId: string; threads: ThreadSummary[] }) {
  const children = threads.filter(thread => threadParentId(thread) === parentId);
  if (!children.length) return null;
  return <details className="child-threads"><summary>Threads <span>{children.length}</span></summary><div className="child-threads-menu" aria-label="Child threads">{children.map(thread => <WorkspaceLink className="child-thread-link" key={thread.id} href={threadHref(thread)}><strong>{thread.title}</strong><span className={`thread-status tone-${thread.tone}`}>{thread.label} · {thread.age}</span></WorkspaceLink>)}</div></details>;
}
