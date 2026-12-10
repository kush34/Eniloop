import { createHash } from 'node:crypto';
import { after, NextResponse, type NextRequest } from 'next/server';
import { installationToken } from '../../../../worker/github/github-app.ts';
import { readWebhookBody, verifyWebhook } from '../../../../worker/github/webhook.ts';
import { validateWorkflow } from '../../../../worker/workflows/workflows.ts';
import { getConnection } from '../../../../lib/connections';
import { github } from '../../../../lib/github';
import { enqueueRun, scheduleQueuedRun } from '../../../../lib/runs';
import { getWorkflow, workflowId } from '../../../../lib/workflows';
import pg from 'pg';

export const maxDuration = 300;
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

export async function POST(request: NextRequest) {
  const secret = process.env.TASK_WEBHOOK_SECRET;
  if (!secret) return new NextResponse('Webhook not configured.', { status: 503 });
  let raw: Buffer;
  try { raw = await readWebhookBody(request, 65536); } catch { return new NextResponse('Payload too large.', { status: 413 }); }
  if (!verifyWebhook(raw, request.headers.get('x-eniloo-signature-256'), secret)) return new NextResponse('Invalid signature.', { status: 401 });
  let data;
  try { data = JSON.parse(raw.toString('utf8')); } catch { return new NextResponse('Invalid JSON.', { status: 400 }); }
  const { owner, workflow: id, version, event_id: eventId, title, body, source } = data ?? {};
  if (typeof owner !== 'string' || !/^[1-9]\d{0,19}$/.test(owner) || typeof id !== 'string' || !workflowId.test(id) || !Number.isSafeInteger(version) || version < 1 || typeof eventId !== 'string' || !/^[\w.-]{1,200}$/.test(eventId) || typeof title !== 'string' || !title.trim() || title.length > 200 || typeof body !== 'string' || body.length > 20000 || typeof source !== 'string' || !/^[\w.-]{1,40}$/.test(source)) return new NextResponse('Invalid task.', { status: 400 });
  try {
    const repo = await getConnection(owner), workflow = await getWorkflow(owner, id, version);
    if (!repo || !workflow || validateWorkflow(workflow).length || !workflow.nodes.some(node => node.type === 'trigger' && node.config === `webhook:task:${repo.id}:${repo.installation}`)) return new NextResponse('Workflow unavailable.', { status: 404 });
    const key = createHash('sha256').update(JSON.stringify([source, eventId, owner, id])).digest('hex');
    const existing = await pool.query<{ id: string }>('SELECT id::text FROM runs WHERE request_key=$1 AND requester=$2 AND repository=$3 AND issue_number IS NULL', [key, owner, repo.name]);
    if (existing.rows[0]) {
      const run = existing.rows[0].id;
      scheduleQueuedRun(run, after);
      return NextResponse.json({ run }, { status: 202 });
    }
    const latest = await pool.query('SELECT MAX(version) AS version FROM workflow_versions WHERE owner=$1 AND id=$2', [owner, id]);
    if (Number(latest.rows[0]?.version) !== version) return new NextResponse('Workflow version changed.', { status: 409 });
    if (!process.env.SIE_CODE_MODEL?.trim()) return new NextResponse('Worker model not configured.', { status: 503 });
    const token = await installationToken(repo.installation);
    const connection = await pool.query('SELECT github_login FROM repository_connections WHERE github_user_id=$1 AND repository_id=$2 AND installation_id=$3', [owner, repo.id, repo.installation]);
    const login = connection.rows[0]?.github_login;
    if (!login || !/^[A-Za-z0-9-]{1,39}$/.test(login)) return new NextResponse('Repository unavailable.', { status: 403 });
    const [details, access] = await Promise.all([github(`/repos/${repo.name}`, token), github(`/repos/${repo.name}/collaborators/${login}/permission`, token)]);
    if (details.id !== repo.id || String(access.user?.id) !== owner || (access.permission !== 'admin' && access.role_name !== 'maintain') || typeof details.default_branch !== 'string') return new NextResponse('Repository unavailable.', { status: 403 });
    const branch = await github(`/repos/${repo.name}/commits/${encodeURIComponent(details.default_branch)}`, token);
    if (typeof branch.sha !== 'string' || !/^[0-9a-f]{40}$/.test(branch.sha)) throw new Error('Invalid default branch.');
    const task = { number: null, title: title.trim(), body, _eniloo_source: { source, eventId }, _eniloo_installation_id: repo.installation };
    const run = await enqueueRun(owner, repo, task, branch.sha, key, process.env.SIE_CODE_MODEL.trim(), workflow, true);
    scheduleQueuedRun(run, after);
    return NextResponse.json({ run }, { status: 202 });
  } catch (error) {
    console.error('Task webhook could not enqueue workflow:', error instanceof Error ? error.message : 'unknown error');
    return new NextResponse('Unable to enqueue workflow.', { status: 503 });
  }
}
