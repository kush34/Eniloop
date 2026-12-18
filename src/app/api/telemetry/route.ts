import { after, NextResponse, type NextRequest } from 'next/server';
import { telemetryEvent, type TelemetryEvent } from '../../../lib/telemetry';
import { forwardTelemetry } from '../../../lib/posthog-telemetry';
import { posthogServer } from '../../../lib/posthog-server';

export const runtime = 'nodejs';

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

/** The log line keeps the event visible when PostHog is unavailable. */
function forward(event: TelemetryEvent) {
  console.error(`[telemetry] ${event.kind} ${event.route ?? ''} ${event.message}`);
  const send = async () => {
    try {
      const client = posthogServer();
      if (client) await forwardTelemetry(event, client);
    } catch { console.error('PostHog telemetry forwarding failed.'); }
  };
  try { after(send); } catch { void send(); }
}

export async function POST(request: NextRequest) {
  try {
    if (Number(request.headers.get('content-length') || 0) > maxBytes) return new NextResponse(null, { status: 413 });
    const raw = await request.text();
    if (Buffer.byteLength(raw) > maxBytes) return new NextResponse(null, { status: 413 });
    const event = telemetryEvent(JSON.parse(raw));
    if (!event) return new NextResponse(null, { status: 400 });
    if (!allowed(request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown')) return new NextResponse(null, { status: 429 });
    forward(event);
    return new NextResponse(null, { status: 204 });
  } catch { return new NextResponse(null, { status: 400 }); }
}
