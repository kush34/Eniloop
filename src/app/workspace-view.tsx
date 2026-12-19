'use client';

import { useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { ExecutionsView } from './executions-view';
import { HomeView } from './home';
import { SidebarSettings, WorkspaceHeader } from './sidebar';
import { RemoteMachines, useRemoteMachines } from './remote-machines';
import { ErrorBoundary } from '../components/error-boundary';

export function WorkspaceView({ csrfToken, loops, loopsDetail, tickets, ticketsDetail, rules, connectors, connectorsDetail }: {
  csrfToken?: string; loops: ReactNode; loopsDetail?: ReactNode; tickets: ReactNode; ticketsDetail?: ReactNode;
  rules: ReactNode; connectors: ReactNode; connectorsDetail?: ReactNode;
}) {
  const params = useSearchParams();
  const remoteData = useRemoteMachines(!!csrfToken);
  const tab = params.get('tab') ?? 'home';
  const name = tab === 'settings' ? 'Settings' : tab === 'machines' ? 'Machines' : tab === 'home' ? 'Home'
    : tab === 'loops' ? 'Loops' : tab === 'tickets' ? 'Tickets' : tab === 'rules' ? 'Rules' : 'Connectors';
  const body = tab === 'settings' ? <div className="panel"><SidebarSettings csrfToken={csrfToken}/></div>
    : tab === 'machines' ? <RemoteMachines csrf={csrfToken} data={remoteData}/>
      : tab === 'executions' ? <ExecutionsView/>
        : tab === 'home' ? <HomeView csrfToken={csrfToken} remoteData={remoteData}/>
          : tab === 'loops' ? (params.has('workflow') ? loopsDetail : loops)
            : tab === 'tickets' ? (params.has('repo') ? ticketsDetail : tickets)
              : tab === 'rules' ? rules
                : (params.has('category') || params.has('refresh') ? connectorsDetail : connectors);
  return <section className={`content${tab === 'home' ? ' home-content' : tab === 'loops' ? ' loops-content' : ''}`}>
    {tab !== 'executions' && tab !== 'home' && <WorkspaceHeader activeTab={name}/>}
    <ErrorBoundary resetKey={params.toString()}>{body}</ErrorBoundary>
  </section>;
}
