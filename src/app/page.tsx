import { Suspense } from 'react';
import { SidebarProvider, Sidebar, WorkspaceHeader } from './sidebar';
import { AppSidebar } from './sidebar-data';
import { cookies } from 'next/headers';
import { RulesSkeleton, RulesView } from './rules-view';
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
      <Suspense fallback={<RulesSkeleton/>}><RulesView/></Suspense>
    </section>
  </SidebarProvider>;
  if (activeTab === 'Loops') return <SidebarProvider initialMode={initialMode}><Suspense fallback={<Sidebar activeTab={activeTab}/>}><AppSidebar activeTab={activeTab}/></Suspense>
    <section className="content loops-content"><WorkspaceHeader activeTab={activeTab}/><Loops id={workflow} version={version}/></section>
  </SidebarProvider>;
  if (activeTab === 'Tickets') return <SidebarProvider initialMode={initialMode}>
    <Suspense fallback={<Sidebar activeTab={activeTab}/>}><AppSidebar activeTab={activeTab}/></Suspense>
    <section className="content"><WorkspaceHeader activeTab={activeTab}/>
      <Suspense fallback={<Page><div className="tickets-header"><div><h1>Tickets</h1><p>Pick a ticket to start a run, or open a new one.</p></div></div><div className="tickets-filters" aria-hidden="true"><div className="skeleton skeleton-line"/></div><div className="tickets-tabs" aria-hidden="true">Open · Closed · All</div><div className="tickets-box" role="status" aria-label="Loading tickets"><div className="tickets-table-head ticket-grid"><span>Ticket</span><span>Source</span><span>Label</span><span>Updated</span><span/></div>{[0, 1, 2, 3, 4, 5].map(row => <div className="ticket-grid" key={row}><div className="skeleton skeleton-line"/></div>)}</div></Page>}><TicketsView selectedRepo={repo}/></Suspense>
    </section>
  </SidebarProvider>;
  const body = activeTab === 'Connectors' ? <Suspense fallback={<ConnectorsLoading/>}><ConnectorsView refresh={refresh === '1'}/></Suspense>
      : <Page><PageHeader title={activeTab} description="Coming soon."/></Page>;
  return <SidebarProvider initialMode={initialMode}>
    <Suspense fallback={<Sidebar activeTab={activeTab}/>}><AppSidebar activeTab={activeTab}/></Suspense>
    <section className="content"><WorkspaceHeader activeTab={activeTab}/>{body}</section>
  </SidebarProvider>;
}
