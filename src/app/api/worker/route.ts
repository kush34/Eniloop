import pg from 'pg';
import { tick } from '../../../../milestone/worker.ts';

export const maxDuration = 300;
export const dynamic = 'force-dynamic';
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5 });

// Invoked by Vercel Cron, which sends CRON_SECRET as a bearer token.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) return new Response('Unauthorized', { status: 401 });
  await tick(pool);
  return Response.json({ ok: true });
}
