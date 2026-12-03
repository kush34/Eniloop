import { createHash } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import pg from 'pg';
import { installationToken } from '../../../../../milestone/github-app.mjs';
import { readWebhookBody, verifyWebhook } from '../../../../../milestone/webhook.mjs';
import { validateWorkflow, type SavedWorkflow } from '../../../../../milestone/workflows.mjs';
import { github, snapshotIssue } from '../../../../lib/github';
import { enqueueRun } from '../../../../lib/runs';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

export async function POST(request: NextRequest) {
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  if (!secret) return new NextResponse('Webhook not configured.', { status: 503 });
  let raw: Buffer;
  try { raw = await readWebhookBody(request, 1024 * 1024); } catch { return new NextResponse('Payload too large.', { status: 413 }); }
  if (!verifyWebhook(raw, request.headers.get('x-hub-signature-256'), secret)) return new NextResponse('Invalid signature.', { status: 401 });
  if (request.headers.get('x-github-event') !== 'issues') return new NextResponse(null, { status: 202 });
  let payload;
  try { payload = JSON.parse(raw.toString('utf8')); } catch { return new NextResponse('Invalid JSON.', { status: 400 }); }
  if (payload.action !== 'opened') return new NextResponse(null, { status: 202 });
  const repoId = payload.repository?.id, name = payload.repository?.full_name, installation = payload.installation?.id, number = payload.issue?.number;
  if (![repoId, installation, number].every(value => Number.isSafeInteger(value) && value > 0) || typeof name !== 'string' || !/^[A-Za-z0-9_-][A-Za-z0-9_.-]*\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(name)) return new NextResponse('Invalid event.', { status: 400 });
  try {
    const result = await pool.query(`SELECT latest.owner, latest.id::text, latest.version, latest.definition, c.github_login FROM
      (SELECT DISTINCT ON (owner,id) owner,id,version,definition FROM workflow_versions ORDER BY owner,id,version DESC) latest
      JOIN repository_connections c ON c.github_user_id=latest.owner
      WHERE c.repository_id=$1 AND c.repository_name=$2 AND c.installation_id=$3`, [repoId, name, installation]);
    const workflows = result.rows.map(row => ({ owner: row.owner as string, login: row.github_login as string, workflow: { ...row.definition, id: row.id, version: row.version } as SavedWorkflow }))
      .filter(({ workflow }) => !validateWorkflow(workflow).length && workflow.nodes.some(node => node.type === 'trigger' && node.config === `github:opened:${repoId}:${installation}`));
    if (!workflows.length) return new NextResponse(null, { status: 202 });
    if (!process.env.SIE_CODE_MODEL?.trim()) return new NextResponse('Worker model not configured.', { status: 503 });
    const token = await installationToken(installation), repo = { id: repoId, name, installation };
    const { issue, sha } = await snapshotIssue(repo, number, token);
    for (const { owner, login, workflow } of workflows) {
      if (!/^[A-Za-z0-9-]{1,39}$/.test(login)) continue;
      const access = await github(`/repos/${name}/collaborators/${login}/permission`, token);
      if (String(access.user?.id) !== owner || (access.permission !== 'admin' && access.role_name !== 'maintain')) continue;
      const key = createHash('sha256').update(`github:opened:${installation}:${repoId}:${number}:${owner}:${workflow.id}`).digest('hex');
      await enqueueRun(owner, repo, { ...issue, _eniloo_installation_id: installation }, sha, key, process.env.SIE_CODE_MODEL.trim(), workflow, true);
    }
    return new NextResponse(null, { status: 202 });
  } catch (error) {
    console.error('GitHub webhook could not enqueue workflow:', error instanceof Error ? error.message : 'unknown error');
    return new NextResponse('Unable to enqueue workflow.', { status: 503 });
  }
}
