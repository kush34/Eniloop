import pg from 'pg';
import { after, NextResponse, type NextRequest } from 'next/server';
import { telemetryEvent, type TelemetryEvent } from '../../../lib/telemetry';
import { forwardTelemetry, telemetryPostHogClient } from '../../../lib/posthog-telemetry';

export const runtime = 'nodejs';

const pool = process.env.DATABASE_URL ? new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2, allowExitOnIdle: true }) : undefined;
const maxBytes = 16 * 1024;
const windowMs = 60_000;
const maxPerWindow = 30;
// Best-effort per-instance throttle: serverless instances each keep their own map.
const hits = new Map<string, number[]>();

function allowed(key: string) {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter(time => now - time < windowMs);
  if (recent.length >= maxPerWindow) { hits.set(key, recent); return false; }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 1000) for (const [entry, times] of hits) if (times.every(time => now - time >= windowMs)) hits.delete(entry);
  return true;
}

/** The log line keeps the event visible when the database is unavailable. */
async function store(event: TelemetryEvent) {
  console.error(`[telemetry] ${event.kind} ${event.route ?? ''} ${event.message}`);
  let saved: { id: string; created_at: Date } | undefined;
  try {
    const result = await pool?.query<{ id: string; created_at: Date }>(
      'INSERT INTO telemetry_events (kind, message, stack, route, source, user_agent, digest) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id::text, created_at',
      [event.kind, event.message, event.stack ?? null, event.route ?? null, event.source ?? null, event.userAgent ?? null, event.digest ?? null],
    );
    saved = result?.rows[0];
  } catch (error) {
    console.error('Telemetry insert failed:', error instanceof Error ? error.message : 'unknown error');
  }
  // Runs after the response so slow PostHog ingestion never delays the reporter.
  after(async () => {
    try {
      const client = telemetryPostHogClient();
      if (client) await forwardTelemetry({ ...event, id: saved?.id, createdAt: saved?.created_at }, client);
    } catch { console.error('PostHog telemetry forwarding failed.'); }
  });
}

export async function POST(request: NextRequest) {
  try {
    if (Number(request.headers.get('content-length') || 0) > maxBytes) return new NextResponse(null, { status: 413 });
    const raw = await request.text();
    if (Buffer.byteLength(raw) > maxBytes) return new NextResponse(null, { status: 413 });
    const event = telemetryEvent(JSON.parse(raw));
    if (!event) return new NextResponse(null, { status: 400 });
    if (!allowed(request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown')) return new NextResponse(null, { status: 429 });
    await store(event);
    return new NextResponse(null, { status: 204 });
  } catch { return new NextResponse(null, { status: 400 }); }
}
