import { Suspense } from 'react';
import { SidebarProvider, Sidebar, WorkspaceHeader } from './sidebar';
import { AppSidebar } from './sidebar-data';
import { cookies } from 'next/headers';
import { getSession } from '../lib/github';
import { RulesView } from './rules-view';
import { Loops } from './loops';
import { WorkspaceView } from './workspace-view';
import { isWorkspaceTab } from '../lib/workspace-tabs';
import { ConnectorsView } from './connectors-view';
import { TicketsView } from './tickets-view';
import { Page, PageHeader } from '../components/ui';
import { LoadingIndicator } from '../components/loading-indicator';
import { LandingPage } from './landing';
export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Eniloop — Fix it once. Make it a rule.',
  description: 'Turn GitHub issues into draft pull requests, then turn review feedback into replay-tested rules your coding agent follows on future runs.',
};
const tabs = ['Home', 'Loops', 'Executions', 'Tickets', 'Rules', 'Verification', 'Connectors', 'Machines', 'Settings'];
export default async function Home({ searchParams }: { searchParams: Promise<{ tab?: string; workflow?: string; version?: string; repo?: string; refresh?: string; category?: string; template?: string }> }) {
  const { tab, workflow, version, repo, refresh, category, template } = await searchParams;
  const cookieStore = await cookies();
  const session = await getSession(cookieStore.get('eniloo')?.value).catch(() => null);
  if (!session?.token || !session.userId) return <LandingPage/>;
  const savedMode = cookieStore.get('eniloo-sidebar')?.value;
  const initialMode = savedMode === 'collapsed' || savedMode === 'hidden' || savedMode === 'hover' ? savedMode : 'full';
  const activeTab = tabs.find(name => name.toLowerCase() === tab) ?? 'Home';
  if (isWorkspaceTab(activeTab.toLowerCase())) {
    const csrfToken = session.csrf;
    return <SidebarProvider initialMode={initialMode}>
      <Suspense fallback={<Sidebar/>}><AppSidebar/></Suspense>
      <WorkspaceView csrfToken={csrfToken}
        loops={<Suspense fallback={<LoadingIndicator label="Loading loops"/>}><Loops/></Suspense>}
        loopsDetail={workflow ? <Suspense fallback={<LoadingIndicator label="Loading workflow"/>}><Loops id={workflow} version={version} template={template}/></Suspense> : undefined}
        tickets={<Suspense fallback={<LoadingIndicator label="Loading tickets"/>}><TicketsView/></Suspense>}
        ticketsDetail={repo ? <Suspense fallback={<LoadingIndicator label="Loading tickets"/>}><TicketsView selectedRepo={repo}/></Suspense> : undefined}
        rules={<Suspense fallback={<LoadingIndicator label="Loading rules"/>}><RulesView/></Suspense>}
        connectors={<Suspense fallback={<LoadingIndicator label="Loading connectors"/>}><ConnectorsView/></Suspense>}
        connectorsDetail={category || refresh ? <Suspense fallback={<LoadingIndicator label="Loading connectors"/>}><ConnectorsView refresh={refresh === '1'} category={category}/></Suspense> : undefined}/>
    </SidebarProvider>;
  }
  return <SidebarProvider initialMode={initialMode}>
    <Suspense fallback={<Sidebar activeTab={activeTab}/>}><AppSidebar activeTab={activeTab}/></Suspense>
    <section className="content"><WorkspaceHeader activeTab={activeTab}/><Page><PageHeader title={activeTab} description="Coming soon."/></Page></section>
  </SidebarProvider>;
}
