'use client';

import { useSearchParams } from 'next/navigation';
import { ExecutionsView } from './executions-view';
import { HomeView } from './home';
import { WorkspaceHeader } from './sidebar';

export function WorkspaceView() {
  const executions = useSearchParams().get('tab') === 'executions';
  return <section className={executions ? 'content' : 'content home-content'}>
    {executions ? <ExecutionsView/> : <><WorkspaceHeader activeTab="Home"/><HomeView/></>}
  </section>;
}
