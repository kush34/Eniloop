import { NextResponse } from 'next/server';
import { config } from '../../../lib/github';

export const dynamic = 'force-dynamic';

/** What eniloop login needs to know about this app. The client ID is public. */
export function GET() {
  try { return NextResponse.json({ clientId: config().clientId }); }
  catch { return NextResponse.json({ error: 'GitHub sign-in is not configured.' }, { status: 500 }); }
}
