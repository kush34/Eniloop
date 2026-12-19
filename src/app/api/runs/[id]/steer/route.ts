import pg from 'pg';
import { NextResponse, type NextRequest } from 'next/server';
import { config, equal, getSession, repositories } from '../../../../../lib/github';
import { runRepository } from '../../../../../lib/runs';
import type { Workflow } from '../../../../../worker/workflows/workflows.ts';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[1-9]\d{0,17}$/.test(id)) return new NextResponse('Invalid run.', { status: 400 });
  try {
    const { origin } = config();
    const session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || request.headers.get('origin') !== origin) return new NextResponse('Forbidden.', { status: 403 });
    const body = await request.json();
    if (!equal(body.csrf, session.csrf)) return new NextResponse('Forbidden.', { status: 403 });
    if (typeof body.stepId !== 'string' || typeof body.text !== 'string' || !body.text.trim() || body.text.length > 2000) return new NextResponse('Choose an agent stage and enter an instruction of up to 2,000 characters.', { status: 400 });
    const repository = (await runRepository(id, await repositories(session.token)))?.repository;
    if (!repository) return new NextResponse('You no longer have access to the run’s repository.', { status: 403 });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(`SELECT r.status, r.issue_snapshot->'_eniloo_workflow' AS workflow, j.attempts
        FROM runs r JOIN jobs j ON j.run_id=r.id
        WHERE r.id=$1 AND r.requester=$2 AND r.repository=$3
          AND (r.issue_snapshot->>'_eniloo_repository_id' IS NULL OR r.issue_snapshot->>'_eniloo_repository_id'=$4)
        FOR UPDATE OF j`, [id, session.userId, repository.name, String(repository.id)]);
      const run = result.rows[0];
      if (!run) { await client.query('ROLLBACK'); return new NextResponse('Run not found.', { status: 404 }); }
      const latest = await client.query('SELECT status FROM runs WHERE id=$1', [id]);
      const workflow = run.workflow as Workflow | null;
      const step = workflow?.nodes?.find(node => node.id === body.stepId && node.type === 'agent');
      if (!step) { await client.query('ROLLBACK'); return new NextResponse('Choose an agent stage in this workflow.', { status: 400 }); }
      if (!['inspecting', 'awaiting_approval'].includes(latest.rows[0].status)) { await client.query('ROLLBACK'); return new NextResponse('The workflow must be running or waiting for approval before it can receive instructions.', { status: 409 }); }
      const ready = await client.query("SELECT 1 FROM run_events WHERE run_id=$1 AND attempt=$2 AND kind='steer_ready' LIMIT 1", [id, run.attempts]);
      if (!ready.rowCount) { await client.query('ROLLBACK'); return new NextResponse('This worker cannot receive instructions yet. Restart the worker before starting a new run.', { status: 409 }); }
      const started = await client.query("SELECT 1 FROM run_events WHERE run_id=$1 AND ((kind='step_id' AND message=$2) OR (kind='step' AND message=$3)) LIMIT 1", [id, step.id, step.name]);
      if (started.rowCount) { await client.query('ROLLBACK'); return new NextResponse('This stage has already started. The instruction was not sent.', { status: 409 }); }
      const previous = await client.query("SELECT COALESCE(SUM(length(message::jsonb->>'text')), 0) AS length FROM run_events WHERE run_id=$1 AND kind='steer' AND message::jsonb->>'stepId'=$2", [id, step.id]);
      if (Number(previous.rows[0].length) + body.text.trim().length > 6000) { await client.query('ROLLBACK'); return new NextResponse('This stage has reached its instruction limit.', { status: 400 }); }
      await client.query("INSERT INTO run_events (run_id, attempt, kind, message) VALUES ($1,$2,'steer',$3)", [id, run.attempts, JSON.stringify({ stepId: step.id, stage: step.name, text: body.text.trim() })]);
      await client.query('COMMIT');
      return NextResponse.json({ ok: true });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  } catch {
    return new NextResponse('Unable to send the instruction. Please try again.', { status: 500 });
  }
}
