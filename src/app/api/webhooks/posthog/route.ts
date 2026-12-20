import { createHash } from 'node:crypto';
import { after, NextResponse, type NextRequest } from 'next/server';
import pg from 'pg';
import { getConnection } from '../../../../lib/connections';
import { snapshotDefaultBranch } from '../../../../lib/github';
import { getPostHogConnection, snapshotPostHogIssue } from '../../../../lib/posthog';
import { enqueueRun, scheduleQueuedRun } from '../../../../lib/runs';
import { getLatestWorkflow, workflowId } from '../../../../lib/workflows';
import { connectedInstallationToken } from '../../../../worker/github/github-app.ts';
import { readWebhookBody, verifyWebhook } from '../../../../worker/github/webhook.ts';
import { fetchPostHogIssue } from '../../../../worker/posthog/issues.ts';
import { validateWorkflow } from '../../../../worker/workflows/workflows.ts';

export const maxDuration = 300;
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

export async function POST(request: NextRequest) {
  const secret = process.env.POSTHOG_WEBHOOK_SECRET;
  if (!secret) return new NextResponse('Webhook not configured.', { status: 503 });
  let raw: Buffer;
  try { raw = await readWebhookBody(request, 65536); } catch { return new NextResponse('Payload too large.', { status: 413 }); }
  if (!verifyWebhook(raw, request.headers.get('x-hub-signature-256'), secret)) return new NextResponse('Invalid signature.', { status: 401 });

  let data;
  try { data = JSON.parse(raw.toString('utf8')); } catch { return new NextResponse('Invalid JSON.', { status: 400 }); }
  const { owner, workflow: id, event, host, project_id: projectId, issue_id: issueId } = data ?? {};
  if (event !== '$error_tracking_issue_created') return new NextResponse(null, { status: 204 });
  if (typeof owner !== 'string' || !/^[1-9]\d{0,19}$/.test(owner) ||
      typeof id !== 'string' || !workflowId.test(id) ||
      typeof issueId !== 'string' || !workflowId.test(issueId) ||
      (host !== 'https://us.posthog.com' && host !== 'https://eu.posthog.com') ||
      (typeof projectId !== 'string' && !Number.isSafeInteger(projectId)) ||
      !/^[1-9]\d*$/.test(String(projectId))) return new NextResponse('Invalid PostHog issue event.', { status: 400 });

  try {
    const [repo, workflow, connection] = await Promise.all([getConnection(owner), getLatestWorkflow(owner, id), getPostHogConnection(owner)]);
    if (!repo || !workflow || !connection || connection.host !== host || connection.projectId !== String(projectId) ||
        connection.repositoryId !== repo.id || validateWorkflow(workflow).length ||
        !workflow.nodes.some(node => node.type === 'trigger' && node.config === `posthog:created:${repo.id}:${repo.installation}`)) {
      return new NextResponse('PostHog workflow unavailable.', { status: 404 });
    }

    const key = createHash('sha256').update(JSON.stringify(['posthog:created', owner, id, host, connection.projectId, issueId])).digest('hex');
    const existing = await pool.query<{ id: string }>('SELECT id::text FROM runs WHERE request_key=$1 AND requester=$2', [key, owner]);
    let run = existing.rows[0]?.id;
    if (!run) {
      const model = process.env.SIE_CODE_MODEL?.trim();
      if (!process.env.SIE_BASE_URL || !model) return new NextResponse('Worker model not configured.', { status: 503 });
      const found = await fetchPostHogIssue(connection, issueId);
      if (!found) return new NextResponse('PostHog issue unavailable.', { status: 503 });
      if (found.status !== 'active') return new NextResponse(null, { status: 204 });

      const binding = { _eniloo_repository_id: repo.id, _eniloo_installation_id: repo.installation };
      const token = await connectedInstallationToken(pool, { requester: owner, repository: repo.name, issue_snapshot: binding });
      const [issue, sha] = await Promise.all([snapshotPostHogIssue(connection, found, repo.name), snapshotDefaultBranch(repo, token)]);
      run = await enqueueRun(owner, repo, { ...issue, ...binding }, sha, key, model, workflow, true);
    }
    scheduleQueuedRun(run, after);
    return NextResponse.json({ run }, { status: 202 });
  } catch (error) {
    console.error('PostHog webhook could not enqueue workflow:', error instanceof Error ? error.message : 'unknown error');
    return new NextResponse('Unable to enqueue workflow.', { status: 503 });
  }
}
