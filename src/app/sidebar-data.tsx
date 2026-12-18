import { cookies } from 'next/headers';
import { getConnection } from '../lib/connections';
import { config, getSession } from '../lib/github';
import { attentionRunIds } from '../lib/runs';
import { Sidebar } from './sidebar';
import { PostHogIdentify } from './posthog-identify';

/** Sidebar with the connected repository, signed-in user and threads needing attention. Falls back to a plain sidebar when any of that is unavailable. */
export async function AppSidebar({ activeTab }: { activeTab?: string }) {
  try {
    config();
    const session = await getSession((await cookies()).get('eniloo')?.value);
    if (!session?.token || !session.userId) return <><Sidebar activeTab={activeTab}/><PostHogIdentify/></>;
    const repository = await getConnection(session.userId).catch(() => undefined);
    const attention = repository ? await attentionRunIds(session.userId, repository.name).catch(() => []) : [];
    return <><Sidebar activeTab={activeTab} user={session.user} repository={repository?.name} attention={attention} scope={repository ? `${session.userId}:${repository.id}` : ''}/><PostHogIdentify userId={session.userId} login={session.user}/></>;
  } catch { return <><Sidebar activeTab={activeTab}/><PostHogIdentify/></>; }
}
