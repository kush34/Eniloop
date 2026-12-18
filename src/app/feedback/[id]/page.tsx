import Link from 'next/link';
import { cookies } from 'next/headers';
import { getConnection } from '../../../lib/connections';
import { config, getSession, random, repositories } from '../../../lib/github';
import { feedbackSource } from '../../../lib/runs';
import { validateWorkflow } from '../../../worker/workflows/workflows.ts';
import { PostHogIdentify } from '../../posthog-identify';

export const dynamic = 'force-dynamic';

export default async function FeedbackPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[1-9]\d{0,17}$/.test(id)) return <main><h1>Feedback unavailable</h1></main>;
  try {
    config();
    const session = await getSession((await cookies()).get('eniloo')?.value);
    if (!session?.token || !session.userId || !session.csrf) return <main className="panel"><h1>Give feedback</h1><p>Sign in with GitHub, then reopen this feedback link.</p><a className="button" href="/api/auth/login">Sign in</a></main>;
    const saved = await getConnection(session.userId);
    const repo = saved && (await repositories(session.token)).find(item => item.id === saved.id && item.installation === saved.installation && item.name === saved.name);
    if (!repo) return <main className="panel"><h1>Give feedback</h1><p>Connect the repository for this run, then reopen this link.</p><Link href="/?tab=connectors">Open Connectors</Link></main>;
    const source = await feedbackSource(repo, id);
    if (!source || validateWorkflow(source.workflow).length) return <main className="panel"><h1>Feedback unavailable</h1><p>This completed workflow run is unavailable in your connected repository.</p></main>;
    return <><PostHogIdentify userId={session.userId} login={session.user}/><main className="panel"><h1>Give feedback</h1><p>{repo.name} · Run #{source.id} · {source.title || `Issue #${source.number}`}</p>
      <p>Share your own feedback or pass on someone else’s. Starting a feedback run uses the workflow saved with this execution.</p>
      <form method="post" action="/api/runs">
        <input type="hidden" name="csrf" value={session.csrf}/><input type="hidden" name="repository" value={repo.id}/>
        <input type="hidden" name="request_key" value={random()}/><input type="hidden" name="source_run" value={source.id}/>
        <input type="hidden" name="feedback_from_run" value="1"/>
        <label>Feedback<textarea name="feedback_notes" maxLength={2000} rows={5} required placeholder="For example: The button should be at the top."/></label>
        <label>Feedback from <input name="feedback_author" maxLength={120} placeholder={session.user || 'Your name'} /></label>
        <p className="muted">Leave the name blank for your own feedback. You can also paste a GitHub review or issue link above.</p>
        <button>Start feedback run</button>
      </form>
    </main></>;
  } catch { return <main className="panel"><h1>Feedback unavailable</h1><p>Unable to load this run. Check your GitHub connection and try again.</p></main>; }
}
