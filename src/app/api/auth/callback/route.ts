import { NextResponse, type NextRequest } from 'next/server';
import { config, cookieOptions, deleteSession, equal, getSession, github, putSession, random } from '../../../../lib/github';
export const dynamic = 'force-dynamic';
export async function GET(request: NextRequest) {
  try {
    const { clientId, clientSecret, origin } = config();
    const oldId = request.cookies.get('eniloo')?.value, session = getSession(oldId);
    const state = request.nextUrl.searchParams.get('state'), code = request.nextUrl.searchParams.get('code');
    if (!session?.state || !equal(state, session.state) || !code) return new NextResponse('Authorization failed or expired. Return home and try again.', { status: 400 });
    deleteSession(oldId);
    const response = await fetch('https://github.com/login/oauth/access_token', { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: `${origin}/api/auth/callback`, state }), signal: AbortSignal.timeout(15000) });
    const data = await response.json();
    if (!response.ok || !data.access_token) throw new Error('Authorization failed');
    const user = await github('/user', data.access_token), id = random();
    putSession(id, { token: data.access_token, user: user.login, csrf: random(), expires: Date.now() + Math.min(data.expires_in || 28800, 28800) * 1000 });
    const result = NextResponse.redirect(origin); result.cookies.set('eniloo', id, cookieOptions(origin)); return result;
  } catch { return new NextResponse('GitHub authorization failed. Return home and try again.', { status: 502 }); }
}
