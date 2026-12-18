import pg from 'pg';
import { NextResponse, type NextRequest } from 'next/server';
import { cliDeviceId, cliIdentity, cliSessionHash } from '../../../lib/cli-sessions';
import { config, github, random } from '../../../lib/github';

export const dynamic = 'force-dynamic';

/** What eniloop login needs to know about this app. The client ID is public. */
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

export async function GET(request: NextRequest) {
  try {
    if (request.headers.has('authorization')) {
      return await cliIdentity(request) ? reply({ ok: true }) : reply({ error: 'CLI sign-in is no longer valid. Run eniloop login again.' }, 401);
    }
    return reply({ clientId: config().clientId });
  }
  catch { return NextResponse.json({ error: 'GitHub sign-in is not configured.' }, { status: 500 }); }
}

export async function POST(request: NextRequest) {
  try {
    if (Number(request.headers.get('content-length') || 0) > 4096) return reply({ error: 'Invalid device login.' }, 400);
    const raw = await request.text();
    if (raw.length > 4096) return reply({ error: 'Invalid device login.' }, 400);
    const { deviceCode, deviceId, name } = JSON.parse(raw) ?? {};
    if (typeof deviceCode !== 'string' || !deviceCode || deviceCode.length > 512
      || typeof deviceId !== 'string' || !cliDeviceId.test(deviceId)
      || typeof name !== 'string' || !name.trim() || name.length > 200) return reply({ error: 'Invalid device login.' }, 400);

    // Exchange the one-time device code here so an existing GitHub bearer token cannot mint a new CLI session.
    const response = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: config().clientId, device_code: deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }),
      signal: AbortSignal.timeout(15000), redirect: 'error', cache: 'no-store',
    });
    const result = await response.json();
    if (!response.ok || typeof result.access_token !== 'string') {
      const error = typeof result.error === 'string' && /^[a-z_]+$/.test(result.error) ? result.error : 'github_authorization_failed';
      return reply({ error });
    }
    const profile = await github('/user', result.access_token);
    if (!Number.isSafeInteger(profile.id) || profile.id <= 0 || typeof profile.login !== 'string') return reply({ error: 'Invalid GitHub user.' }, 502);

    const cliSession = random();
    await pool.query(`WITH signed_in AS (
      INSERT INTO cli_sessions (token_hash, owner, device_id) VALUES ($1,$2,$3)
      ON CONFLICT (owner, device_id) DO UPDATE SET token_hash=EXCLUDED.token_hash
      RETURNING owner, device_id
    ) INSERT INTO machine_presence (owner, id, name)
      SELECT owner, device_id, $4 FROM signed_in
      ON CONFLICT (owner, id) DO UPDATE SET name=EXCLUDED.name, seen_at=now()`, [cliSessionHash(cliSession), String(profile.id), deviceId, name.trim()]);
    return reply({ ...result, cliSession });
  } catch (error) {
    return error instanceof SyntaxError ? reply({ error: 'Invalid device login.' }, 400) : reply({ error: 'Unable to complete CLI sign-in.' }, 502);
  }
}
