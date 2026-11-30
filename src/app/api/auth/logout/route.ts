import { NextResponse, type NextRequest } from 'next/server';
import { config, cookieOptions, deleteSession, equal, getSession } from '../../../../lib/github';
export async function POST(request: NextRequest) {
  const { origin } = config(), id = request.cookies.get('eniloo')?.value, session = await getSession(id);
  if (!session || request.headers.get('origin') !== origin) return new NextResponse('Forbidden', { status: 403 });
  const form = await request.formData();
  if (!equal(form.get('csrf'), session.csrf)) return new NextResponse('Forbidden', { status: 403 });
  await deleteSession(id); const result = NextResponse.redirect(origin, 303);
  result.cookies.set('eniloo', '', { ...cookieOptions(origin), maxAge: 0 }); return result;
}
