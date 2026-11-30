import { verifyConnectionSetup } from '../../../../lib/connections';
import { NextResponse, type NextRequest } from 'next/server';
import { config, cookieOptions, deleteSession, putSession, random } from '../../../../lib/github';
export const dynamic = 'force-dynamic';
export async function GET(request: NextRequest) {
  try {
    const { clientId, origin } = config();
    await verifyConnectionSetup();
    await deleteSession(request.cookies.get('eniloo')?.value);
    const id = random(), state = random();
    await putSession(id, { state, expires: Date.now() + 600000 });
    const url = new URL('https://github.com/login/oauth/authorize');
    url.search = new URLSearchParams({ client_id: clientId, redirect_uri: `${origin}/api/auth/callback`, state }).toString();
    const response = NextResponse.redirect(url);
    response.cookies.set('eniloo', id, { ...cookieOptions(origin), maxAge: 600 });
    return response;
  } catch (error) { return new NextResponse(error instanceof Error ? error.message : 'Unable to start sign-in. See setup instructions.', { status: 503 }); }
}
