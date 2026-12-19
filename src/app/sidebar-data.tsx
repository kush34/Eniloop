import { cookies } from 'next/headers';
import { config, displayedRepositories, getSession } from '../lib/github';
import { attentionRunIds } from '../lib/runs';
import { Sidebar } from './sidebar';
import { PostHogIdentify } from './posthog-identify';

/** Sidebar with the signed-in user and threads needing attention across all projects. Falls back to a plain sidebar when any of that is unavailable. */
export async function AppSidebar({ activeTab }: { activeTab?: string }) {
  try {
    config();
    const session = await getSession((await cookies()).get('eniloo')?.value);
    if (!session?.token || !session.userId) return <><Sidebar activeTab={activeTab}/><PostHogIdentify/></>;
    const attention = await displayedRepositories(session.token).then(repositories => attentionRunIds(session.userId!, repositories)).catch(() => []);
    return <><Sidebar activeTab={activeTab} user={session.user} attention={attention} scope={session.userId}/><PostHogIdentify userId={session.userId} login={session.user}/></>;
  } catch { return <><Sidebar activeTab={activeTab}/><PostHogIdentify/></>; }
}
