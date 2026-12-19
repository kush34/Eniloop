'use client';

import { useRouter } from 'next/navigation';
import { useHomeCache } from './thread-navigation';
import { useExecutionCache } from './execution-cache';
import type { HomeWorkspace } from '../lib/home-data';

export function useSwitchProject() {
  const router = useRouter();
  const { selectProject } = useHomeCache();
  const { reset: resetExecutions } = useExecutionCache();
  return async (id: number, csrf: string) => {
    const data = new FormData(); data.set('csrf', csrf); data.set('repository', String(id)); data.set('response', 'json');
    const response = await fetch('/api/repository', { method: 'POST', body: data });
    if (!response.ok) throw new Error();
    const selection: Pick<HomeWorkspace, 'scope' | 'repository'> = await response.json();
    if (selection.repository.id !== id) throw new Error();
    selectProject(selection, csrf);
    resetExecutions();
    router.refresh();
  };
}
