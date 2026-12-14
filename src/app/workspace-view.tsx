'use client';

import { useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { ExecutionsView } from './executions-view';
import { HomeView } from './home';
import { SidebarSettings, WorkspaceHeader } from './sidebar';
import { RemoteMachines } from './remote-machines';

export function WorkspaceView({ csrfToken, loops, loopsDetail, tickets, ticketsDetail, rules, connectors, connectorsDetail }: {
  csrfToken?: string; loops: ReactNode; loopsDetail?: ReactNode; tickets: ReactNode; ticketsDetail?: ReactNode;
  rules: ReactNode; connectors: ReactNode; connectorsDetail?: ReactNode;
}) {
  const params = useSearchParams();
  const tab = params.get('tab') ?? 'home';
  if (tab === 'settings') return <section className="content"><WorkspaceHeader activeTab="Settings"/><div className="panel"><SidebarSettings csrfToken={csrfToken}/></div></section>;
  if (tab === 'machines') return <section className="content"><WorkspaceHeader activeTab="Machines"/><RemoteMachines csrf={csrfToken}/></section>;
  if (tab === 'executions') return <section className="content"><ExecutionsView/></section>;
  if (tab === 'home') return <section className="content home-content"><WorkspaceHeader activeTab="Home"/><HomeView csrfToken={csrfToken}/></section>;
  const name = tab === 'loops' ? 'Loops' : tab === 'tickets' ? 'Tickets' : tab === 'rules' ? 'Rules' : 'Connectors';
  const body = tab === 'loops' ? (params.has('workflow') ? loopsDetail : loops)
    : tab === 'tickets' ? (params.has('repo') ? ticketsDetail : tickets)
      : tab === 'rules' ? rules : (params.has('category') || params.has('refresh') ? connectorsDetail : connectors);
  return <section className={`content${tab === 'loops' ? ' loops-content' : ''}`}><WorkspaceHeader activeTab={name}/>{body}</section>;
}
