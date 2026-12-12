'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import type { ComponentProps } from 'react';
import { isShallowWorkspaceDestination, isWorkspaceTab } from '../lib/workspace-tabs';

export function navigateWorkspace(href: string, scroll = false) {
  const { pathname, search, hash } = window.location;
  if (pathname + search + hash !== href) window.history.pushState(null, '', href);
  const anchor = window.location.hash.slice(1);
  if (anchor) requestAnimationFrame(() => document.getElementById(anchor)?.scrollIntoView());
  else if (scroll) window.scrollTo(0, 0);
}

export function WorkspaceLink({ href, scroll, prefetch, ...props }: Omit<ComponentProps<typeof Link>, 'href' | 'onNavigate'> & { href: string }) {
  const path = usePathname();
  const params = useSearchParams();
  const destinationTab = new URLSearchParams(href.slice(2).split('#', 1)[0]).get('tab');
  const shallow = path === '/' && isWorkspaceTab(params.get('tab')) && isShallowWorkspaceDestination(href);
  return <Link {...props} href={href} scroll={scroll} prefetch={shallow ? false : prefetch} onNavigate={shallow ? event => {
    event.preventDefault();
    navigateWorkspace(href, scroll ?? (destinationTab === 'settings'));
  } : undefined}/>;
}
