import pg from 'pg';
import { after, NextResponse, type NextRequest } from 'next/server';
import { config, equal, getSession } from '../../../../lib/github';
import { scheduleQueuedRun } from '../../../../lib/runs';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

export async function POST(request: NextRequest) {
  try {
    const { origin } = config();
    const session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || request.headers.get('origin') !== origin) return new NextResponse('Forbidden', { status: 403 });
    const body: unknown = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) return new NextResponse('Invalid request.', { status: 400 });
    const { csrf, run, mode, callId, decision } = body as Record<string, unknown>;
    if (!equal(csrf, session.csrf)) return new NextResponse('Forbidden', { status: 403 });
    if (typeof run !== 'string' || !/^[1-9]\d{0,17}$/.test(run)) return new NextResponse('Invalid run.', { status: 400 });
    if (mode !== undefined) {
      if (typeof mode !== 'string' || !['auto', 'plan', 'supervised'].includes(mode)) return new NextResponse('Invalid mode.', { status: 400 });
      const result = await pool.query(`UPDATE agent_run_controls c SET mode=$3 FROM runs r WHERE c.run_id=r.id AND r.id=$1 AND r.requester=$2 AND r.status IN ('queued','inspecting','awaiting_approval') RETURNING c.run_id`, [run, session.userId, mode]);
      if (!result.rowCount) return new NextResponse('Run is unavailable.', { status: 409 });
      return NextResponse.json({ ok: true });
    }
    if (typeof callId !== 'string' || !callId || callId.length > 200 || (decision !== 'approve' && decision !== 'reject')) return new NextResponse('Invalid decision.', { status: 400 });
    const result = await pool.query(`WITH changed AS (
      UPDATE agent_run_controls c SET decision=$4 FROM runs r JOIN jobs j ON j.run_id=r.id
      WHERE c.run_id=r.id AND r.id=$1 AND r.requester=$2 AND r.status='awaiting_approval' AND j.finished_at IS NULL AND j.lease_token IS NULL
        AND c.pending_call_id=$3 AND c.decision IS NULL RETURNING c.run_id
    ), resumed AS (
      UPDATE runs SET status='queued',updated_at=now() FROM changed WHERE runs.id=changed.run_id AND runs.status='awaiting_approval' RETURNING runs.id
    ) INSERT INTO run_events (run_id,attempt,kind,message)
      SELECT resumed.id,j.attempts,'agent_progress',CASE WHEN $4='approve' THEN 'Sandbox command approved.' ELSE 'Sandbox command denied.' END FROM resumed JOIN jobs j ON j.run_id=resumed.id RETURNING run_id`, [run, session.userId, callId, decision]);
    if (!result.rowCount) return new NextResponse('This command is no longer awaiting a decision.', { status: 409 });
    scheduleQueuedRun(run, after);
    return NextResponse.json({ ok: true });
  } catch { return new NextResponse('Unable to update the agent. Please try again.', { status: 500 }); }
}
