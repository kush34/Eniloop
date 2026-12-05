'use client';

import { createContext, useContext, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';

const NavigationContext = createContext<{ pending: boolean; navigate: (href: string) => void } | null>(null);

export function ThreadNavigation({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return <NavigationContext.Provider value={{ pending, navigate: href => startTransition(() => router.push(href)) }}>{children}</NavigationContext.Provider>;
}

export function useThreadNavigation() {
  return useContext(NavigationContext);
}

export function ThreadContent({ children }: { children: ReactNode }) {
  const navigation = useThreadNavigation();
  return <div className="home-main">{navigation?.pending ? <div className="thread-chat" role="status" aria-busy="true" aria-label="Loading thread"><div className="skeleton skeleton-title"/><div className="skeleton skeleton-line"/><div className="skeleton skeleton-composer"/></div> : children}</div>;
}
