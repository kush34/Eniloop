import { Suspense } from 'react';
import { SidebarProvider, Sidebar, WorkspaceHeader } from './sidebar';
import { AppSidebar } from './sidebar-data';
import { cookies } from 'next/headers';
import { RulesView } from './rules-view';
import { Loops } from './loops';
import { WorkspaceView } from './workspace-view';
import { isWorkspaceTab } from '../lib/workspace-tabs';
import { ConnectorsLoading, ConnectorsView } from './connectors-view';
import { TicketsView } from './tickets-view';
import { Page, PageHeader } from '../components/ui';
export const dynamic = 'force-dynamic';
const tabs = ['Home', 'Loops', 'Executions', 'Tickets', 'Rules', 'Verification', 'Connectors', 'Settings'];
export default async function Home({ searchParams }: { searchParams: Promise<{ tab?: string; workflow?: string; version?: string; repo?: string; refresh?: string }> }) {
  const { tab, workflow, version, repo, refresh } = await searchParams;
  const savedMode = (await cookies()).get('eniloo-sidebar')?.value;
  const initialMode = savedMode === 'collapsed' || savedMode === 'hidden' || savedMode === 'hover' ? savedMode : 'full';
  const activeTab = tabs.find(name => name.toLowerCase() === tab) ?? 'Home';
  if (isWorkspaceTab(activeTab.toLowerCase())) return <SidebarProvider initialMode={initialMode}>
    <Suspense fallback={<Sidebar/>}><AppSidebar/></Suspense>
    <WorkspaceView/>
  </SidebarProvider>;
  if (activeTab === 'Rules') return <SidebarProvider initialMode={initialMode}>
    <Suspense fallback={<Sidebar activeTab={activeTab}/>}><AppSidebar activeTab={activeTab}/></Suspense>
    <section className="content"><WorkspaceHeader activeTab={activeTab}/>
      <RulesView/>
    </section>
  </SidebarProvider>;
  if (activeTab === 'Loops') return <SidebarProvider initialMode={initialMode}><Suspense fallback={<Sidebar activeTab={activeTab}/>}><AppSidebar activeTab={activeTab}/></Suspense>
    <section className="content loops-content"><WorkspaceHeader activeTab={activeTab}/><Loops id={workflow} version={version}/></section>
  </SidebarProvider>;
  if (activeTab === 'Tickets') return <SidebarProvider initialMode={initialMode}>
    <Suspense fallback={<Sidebar activeTab={activeTab}/>}><AppSidebar activeTab={activeTab}/></Suspense>
    <section className="content"><WorkspaceHeader activeTab={activeTab}/>
      <TicketsView selectedRepo={repo}/>
    </section>
  </SidebarProvider>;
  const body = activeTab === 'Connectors' ? <Suspense fallback={<ConnectorsLoading/>}><ConnectorsView refresh={refresh === '1'}/></Suspense>
      : <Page><PageHeader title={activeTab} description="Coming soon."/></Page>;
  return <SidebarProvider initialMode={initialMode}>
    <Suspense fallback={<Sidebar activeTab={activeTab}/>}><AppSidebar activeTab={activeTab}/></Suspense>
    <section className="content"><WorkspaceHeader activeTab={activeTab}/>{body}</section>
  </SidebarProvider>;
}
