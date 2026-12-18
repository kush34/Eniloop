import pg from 'pg';
import { NextResponse, type NextRequest } from 'next/server';
import { cliIdentity } from '../../../lib/cli-sessions';
import { config, equal, getSession } from '../../../lib/github';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const headers = { 'Cache-Control': 'private, no-store' };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });

async function authenticate(request: NextRequest, csrf?: unknown) {
  const authorization = request.headers.get('authorization');
  if (authorization?.startsWith('Bearer ')) {
    const user = (await cliIdentity(request))?.owner;
    return user ? { user } : null;
  }
  const session = await getSession(request.cookies.get('eniloo')?.value);
  if (!session?.token || !session.userId || !session.csrf) return null;
  if (request.method !== 'GET' && (request.headers.get('origin') !== config().origin || !equal(csrf, session.csrf))) return null;
  return { user: session.userId, csrf: session.csrf };
}

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticate(request);
    if (!auth) return reply({ error: 'Unauthorized.' }, 401);
    const rows = await pool.query(`SELECT d.thread_key, d.disposition, m.device_id FROM thread_dispositions d
      LEFT JOIN remote_machines m ON m.owner=d.owner AND m.id::text=split_part(d.thread_key, ':', 2) AND d.thread_key LIKE 'remote:%'
      WHERE d.owner=$1 ORDER BY d.updated_at`, [auth.user]);
    const dispositions: Record<string, unknown> = {};
    for (const row of rows.rows) {
      dispositions[row.thread_key] = row.disposition;
      if (row.device_id) dispositions[`remote-device:${row.device_id}:${row.thread_key.split(':').slice(2).join(':')}`] = row.disposition;
    }
    return reply({ dispositions, csrf: auth.csrf, owner: auth.user });
  } catch { return reply({ error: 'Unable to load thread preferences.' }, 500); }
}

export async function POST(request: NextRequest) {
  try {
    if (Number(request.headers.get('content-length') || 0) > 4096) return reply({ error: 'Request too large.' }, 413);
    const raw = await request.text();
    if (Buffer.byteLength(raw) > 4096) return reply({ error: 'Request too large.' }, 413);
    const body: unknown = JSON.parse(raw);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return reply({ error: 'Invalid request.' }, 400);
    const { csrf, key, disposition, ifAbsent } = body as Record<string, unknown>;
    const auth = await authenticate(request, csrf);
    if (!auth) return reply({ error: 'Unauthorized.' }, 401);
    if (typeof key !== 'string' || !key || key.length > 300 || (ifAbsent !== undefined && typeof ifAbsent !== 'boolean') || !disposition || typeof disposition !== 'object' || Array.isArray(disposition)) return reply({ error: 'Invalid preference.' }, 400);
    const value = disposition as Record<string, unknown>;
    if (Object.keys(value).some(field => !['settled', 'until', 'version'].includes(field)) || (value.settled !== undefined && typeof value.settled !== 'boolean') || (value.until !== undefined && (typeof value.until !== 'number' || !Number.isSafeInteger(value.until) || value.until < 0)) || (value.version !== undefined && (typeof value.version !== 'string' || value.version.length > 500))) return reply({ error: 'Invalid preference.' }, 400);
    await pool.query(`INSERT INTO thread_dispositions (owner, thread_key, disposition) VALUES ($1,$2,$3)
      ON CONFLICT (owner, thread_key) ${ifAbsent ? 'DO NOTHING' : 'DO UPDATE SET disposition=EXCLUDED.disposition, updated_at=now()'}`, [auth.user, key, JSON.stringify(value)]);
    return reply({ ok: true });
  } catch { return reply({ error: 'Unable to save thread preferences.' }, 500); }
}
