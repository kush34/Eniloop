import { Suspense } from 'react';
import { SidebarProvider, Sidebar, WorkspaceHeader, SidebarSettings } from './sidebar';
import { AppSidebar } from './sidebar-data';
import { getConnection } from '../lib/connections';
import { cookies } from 'next/headers';
import { RulesSkeleton, RulesView } from './rules-view';
import { Loops } from './loops';
import { WorkspaceView } from './workspace-view';
import { ConnectorsView } from './connectors-view';
import { TicketsView } from './tickets-view';
import { Page, PageHeader } from '../components/ui';
import { config, getSession, githubAppInstallUrl, repositories, type Session, type Repository } from '../lib/github';
export const dynamic = 'force-dynamic';
const tabs = ['Home', 'Loops', 'Executions', 'Tickets', 'Rules', 'Verification', 'Connectors', 'Settings'];
export default async function Home({ searchParams }: { searchParams: Promise<{ tab?: string; workflow?: string; version?: string }> }) {
  const { tab, workflow, version } = await searchParams;
  const savedMode = (await cookies()).get('eniloo-sidebar')?.value;
  const initialMode = savedMode === 'collapsed' || savedMode === 'hidden' || savedMode === 'hover' ? savedMode : 'full';
  const activeTab = tabs.find(name => name.toLowerCase() === tab) ?? 'Home';
  if (activeTab === 'Home' || activeTab === 'Executions') return <SidebarProvider initialMode={initialMode}>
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
      <Suspense fallback={<Page><PageHeader title="Tickets"/><p role="status">Loading tickets…</p></Page>}><TicketsView/></Suspense>
    </section>
  </SidebarProvider>;
  const connectors = activeTab === 'Connectors';
  let error: string | undefined, installUrl: string | undefined, repos: Repository[] = [], session: Session | null = null;
  if (connectors) {
    try {
      const { appSlug } = config();
      session = await getSession((await cookies()).get('eniloo')?.value);
      if (session?.token && session.userId) {
        repos = await repositories(session.token);
        session.selected = await getConnection(session.userId);
        installUrl = githubAppInstallUrl(appSlug);
      }
    } catch (err) { error = err instanceof Error ? err.message : 'Unable to load GitHub.'; }
  }
  const saved = session?.selected;
  const selected = saved && repos.find(r => r.id === saved.id && r.installation === saved.installation && r.name === saved.name);
  const body = activeTab === 'Settings' ? <div className="panel"><SidebarSettings/></div>
    : connectors ? <ConnectorsView error={error} session={session} repos={repos} selected={selected || undefined} installUrl={installUrl} manageUrl={(selected ?? repos[0])?.manageUrl}/>
      : <Page><PageHeader title={activeTab} description="Coming soon."/></Page>;
  return <SidebarProvider initialMode={initialMode}>
    <Suspense fallback={<Sidebar activeTab={activeTab}/>}><AppSidebar activeTab={activeTab}/></Suspense>
    <section className="content"><WorkspaceHeader activeTab={activeTab}/>{body}</section>
  </SidebarProvider>;
}
