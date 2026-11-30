import { NextResponse, type NextRequest } from 'next/server';
import { config, cookieOptions, deleteSession, putSession, random } from '../../../../lib/github';
export const dynamic = 'force-dynamic';
export async function GET(request: NextRequest) {
  try {
    const { clientId, origin } = config();
    deleteSession(request.cookies.get('eniloo')?.value);
    const id = random(), state = random();
    putSession(id, { state, expires: Date.now() + 600000 });
    const url = new URL('https://github.com/login/oauth/authorize');
    url.search = new URLSearchParams({ client_id: clientId, redirect_uri: `${origin}/api/auth/callback`, state }).toString();
    const response = NextResponse.redirect(url);
    response.cookies.set('eniloo', id, { ...cookieOptions(origin), maxAge: 600 });
    return response;
  } catch { return new NextResponse('GitHub App configuration is missing or invalid. See setup instructions.', { status: 503 }); }
}
