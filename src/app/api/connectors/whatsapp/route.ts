import pg from 'pg';
import { NextResponse, type NextRequest } from 'next/server';
import { config, equal, getSession } from '../../../../lib/github';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

async function connectionStatus(userId: string) {
  const result = await pool.query<{
    state: 'disconnected' | 'linking' | 'connected';
    sender_jid: string | null;
    qr_code: string | null;
    qr_updated_at: Date | null;
    connected_at: Date | null;
  }>(
    `SELECT state,sender_jid,
      CASE WHEN qr_updated_at>=now()-interval '60 seconds' THEN qr_code ELSE NULL END AS qr_code,
      qr_updated_at,connected_at
     FROM whatsapp_connections WHERE github_user_id=$1`,
    [userId],
  );
  const row = result.rows[0];
  return {
    enabled: process.env.WHATSAPP_ENABLED === 'true',
    state: row?.state ?? 'disconnected',
    senderJid: row?.sender_jid ?? null,
    qrCode: row?.state === 'linking' ? row.qr_code : null,
    connectedAt: row?.connected_at?.toISOString() ?? null,
  };
}

export async function GET(request: NextRequest) {
  const session = await getSession(request.cookies.get('eniloo')?.value);
  if (!session?.token || !session.userId) return new NextResponse('Forbidden', { status: 401 });
  return NextResponse.json({
    ...await connectionStatus(session.userId),
    csrf: session.csrf,
  });
}

export async function POST(request: NextRequest) {
  try {
    const { origin } = config();
    const session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || request.headers.get('origin') !== origin) {
      return new NextResponse('Forbidden', { status: 403 });
    }
    let body: { action?: unknown; csrf?: unknown };
    try { body = await request.json(); } catch { return new NextResponse('Invalid request.', { status: 400 }); }
    if (!equal(body.csrf, session.csrf)) return new NextResponse('Forbidden', { status: 403 });
    if (body.action === 'start') {
      if (process.env.WHATSAPP_ENABLED !== 'true') return new NextResponse('WhatsApp is disabled on the app.', { status: 503 });
      await pool.query(`INSERT INTO whatsapp_connections (github_user_id,state,generation)
        VALUES ($1,'linking',1)
        ON CONFLICT (github_user_id) DO UPDATE SET
          credentials=NULL,sender_jid=NULL,state='linking',generation=whatsapp_connections.generation+1,
          qr_code=NULL,qr_updated_at=NULL,connected_at=NULL,updated_at=now()
        WHERE whatsapp_connections.state='disconnected'`,
      [session.userId]);
      return NextResponse.json(await connectionStatus(session.userId));
    }
    if (body.action === 'disconnect') {
      await pool.query(`UPDATE whatsapp_connections
        SET credentials=NULL,state='disconnected',sender_jid=NULL,qr_code=NULL,qr_updated_at=NULL,
          connected_at=NULL,generation=generation+1,updated_at=now()
        WHERE github_user_id=$1`,
      [session.userId]);
      return NextResponse.json(await connectionStatus(session.userId));
    }
    return new NextResponse('Invalid action.', { status: 400 });
  } catch {
    return new NextResponse('Unable to update the WhatsApp connection.', { status: 500 });
  }
}
