'use client';

import { useSearchParams } from 'next/navigation';
import { ExecutionsView } from './executions-view';
import { HomeView } from './home';
import { SidebarSettings, WorkspaceHeader } from './sidebar';

export function WorkspaceView() {
  const tab = useSearchParams().get('tab');
  if (tab === 'settings') return <section className="content"><WorkspaceHeader activeTab="Settings"/><div className="panel"><SidebarSettings/></div></section>;
  const executions = tab === 'executions';
  return <section className={executions ? 'content' : 'content home-content'}>
    {executions ? <ExecutionsView/> : <><WorkspaceHeader activeTab="Home"/><HomeView/></>}
  </section>;
}
