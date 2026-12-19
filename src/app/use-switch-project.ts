'use client';

import { useRouter } from 'next/navigation';
import { useHomeCache } from './thread-navigation';
import { useExecutionCache } from './execution-cache';
import type { HomeWorkspace } from '../lib/home-data';

export function useSwitchProject() {
  const router = useRouter();
  const { cache, selectProject, switchProject } = useHomeCache();
  const { refresh: refreshExecutions } = useExecutionCache();
  return async (id: number, csrf: string) => {
    // The composer's path keeps an in-flight Home read from reverting the choice.
    const repository = cache.workspace?.repository && cache.workspace.repositories.find(item => item.id === id);
    if (repository) {
      if (!await switchProject(repository, csrf)) throw new Error();
      refreshExecutions();
      return;
    }
    const data = new FormData(); data.set('csrf', csrf); data.set('repository', String(id)); data.set('response', 'json');
    const response = await fetch('/api/repository', { method: 'POST', body: data });
    if (!response.ok) throw new Error();
    const selection: Pick<HomeWorkspace, 'scope' | 'repository'> = await response.json();
    if (selection.repository?.id !== id) throw new Error();
    selectProject(selection, csrf);
    refreshExecutions();
    router.refresh();
  };
}
