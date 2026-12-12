import { NextResponse, type NextRequest } from 'next/server';
import { getConnection, saveConnection } from '../../../../lib/connections';
import { config, cookieOptions, deleteSession, equal, getSession, github, putSession, random, repositories } from '../../../../lib/github';
import { indexVerifiedEmails } from '../../../../lib/whatsapp-identity';
import pg from 'pg';
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
export const dynamic = 'force-dynamic';
export async function GET(request: NextRequest) {
  let stage = 'GitHub authorization';
  try {
    const { clientId, clientSecret, origin } = config();
    const oldId = request.cookies.get('eniloo')?.value, session = await getSession(oldId);
    const state = request.nextUrl.searchParams.get('state'), code = request.nextUrl.searchParams.get('code');
    if (!session?.state || !equal(state, session.state) || !code) return new NextResponse('Authorization failed or expired. Return home and try again.', { status: 400 });
    await deleteSession(oldId);
    const response = await fetch('https://github.com/login/oauth/access_token', { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: `${origin}/api/auth/callback`, state }), signal: AbortSignal.timeout(15000) });
    const data = await response.json();
    if (!response.ok || !data.access_token) throw new Error('Authorization failed');
    const user = await github('/user', data.access_token), id = random();
    const expires = Date.now() + (data.expires_in || 365 * 86400) * 1000;
    const refreshExpires = data.refresh_token && data.refresh_token_expires_in ? Date.now() + data.refresh_token_expires_in * 1000 : undefined;
    stage = 'Repository connection setup';
    const saved = await getConnection(String(user.id));
    const available = await repositories(data.access_token);
    const accessible = available.find(repo => repo.id === saved?.id && repo.installation === saved?.installation) ?? available[0];
    if (accessible) await saveConnection(String(user.id), user.login, accessible, data.access_token, expires);
    if (process.env.WHATSAPP_APP_SECRET && process.env.CREDENTIAL_ENCRYPTION_KEY) {
      await indexVerifiedEmails(pool, String(user.id), data.access_token, process.env.CREDENTIAL_ENCRYPTION_KEY).catch(() => console.error('WhatsApp email indexing failed. Check GitHub email permissions and database migration.'));
    }
    await putSession(id, { token: data.access_token, refreshToken: refreshExpires ? data.refresh_token : undefined, refreshExpires, user: user.login, userId: String(user.id), csrf: random(), expires });
    const result = NextResponse.redirect(new URL(accessible ? '/' : '/?tab=connectors', origin));
    result.cookies.set('eniloo', id, cookieOptions(origin));
    return result;
  } catch { return new NextResponse(`${stage} failed. Check server configuration and try again. See docs/SETUP.md.`, { status: 502 }); }
}
