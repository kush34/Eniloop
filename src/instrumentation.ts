import { telemetryEvent } from './lib/telemetry';

type ErrorRequest = Readonly<{ path: string; method: string; headers: Record<string, string | string[] | undefined> }>;
type ErrorContext = Readonly<{ routePath: string; routeType: string; renderSource?: string }>;

// Captures server render, route handler, server action and middleware errors, including
// failures that interrupt a streamed response after the shell was sent. Avoid Node-only
// imports here because Next also compiles this hook for the edge runtime.
export async function onRequestError(error: unknown, request: ErrorRequest, context: ErrorContext) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[telemetry] server-error ${context.routePath} ${message}`);
  const rawHost = request.headers['x-forwarded-host'] ?? request.headers['host'];
  const host = Array.isArray(rawHost) ? rawHost[0] : rawHost;
  if (!host || context.routePath === '/api/telemetry') return;
  const rawProto = request.headers['x-forwarded-proto'];
  const proto = (Array.isArray(rawProto) ? rawProto[0] : rawProto)?.split(',')[0]?.trim() || 'http';
  const digest = error && typeof error === 'object' && 'digest' in error ? String((error as { digest?: unknown }).digest ?? '') : '';
  const userAgent = request.headers['user-agent'];
  const event = telemetryEvent({
    kind: 'server-error',
    message,
    stack: error instanceof Error ? error.stack : undefined,
    route: context.routePath,
    source: [context.routeType, context.renderSource].filter(Boolean).join(':'),
    userAgent: typeof userAgent === 'string' ? userAgent : undefined,
    digest: digest || undefined,
  });
  if (!event) return;
  try {
    await fetch(`${proto}://${host}/api/telemetry`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(event),
      signal: AbortSignal.timeout(5000),
    });
  } catch { /* The console line above is the fallback. */ }
}
