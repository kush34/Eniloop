import { createHash, randomUUID } from 'node:crypto';
import { PostHog } from 'posthog-node';
import type { TelemetryEvent } from './telemetry.ts';

type StoredTelemetry = TelemetryEvent & { id?: string; createdAt?: Date };
type ExceptionClient = Pick<PostHog, 'captureExceptionImmediate'>;

let cached: { token: string; host: string; client: PostHog } | undefined;
let warnedMissing = false;
export function telemetryPostHogClient(): PostHog | undefined {
  const token = process.env.POSTHOG_PROJECT_TOKEN?.trim();
  if (!token) {
    if (process.env.NODE_ENV !== 'production' && !warnedMissing) {
      console.warn('POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once POSTHOG_PROJECT_TOKEN is configured');
      warnedMissing = true;
    }
    return undefined;
  }
  const host = process.env.POSTHOG_INGEST_HOST?.trim() || 'https://us.i.posthog.com';
  if (!['https://us.i.posthog.com', 'https://eu.i.posthog.com'].includes(host)) throw new Error('POSTHOG_INGEST_HOST must be a PostHog US or EU ingestion host.');
  if (!cached || cached.token !== token || cached.host !== host) {
    const client = new PostHog(token, { host, requestTimeout: 10_000, fetchRetryCount: 0, enableExceptionAutocapture: false });
    client.on('error', () => console.error('PostHog telemetry delivery failed.'));
    cached = { token, host, client };
  }
  return cached.client;
}

function redact(value: string): string {
  return value.replace(/\bBearer\s+[^\s,;"']+/gi, 'Bearer [redacted]')
    .replace(/\b(ph[acx]_[A-Za-z0-9_-]+)\b/g, '[redacted]')
    .replace(/\b(token|password|secret|api[_-]?key|authorization)\s*[:=]\s*[^\s,;]+/gi, '$1=[redacted]')
    .replace(/(https?:\/\/[^\s?#]+)\?[^\s#]*/gi, '$1?[redacted]');
}

/** Keep a consistent identifier when the same database row is submitted again. */
export function telemetryUuid(id: string, createdAt: Date): string {
  const hash = createHash('sha256').update(`eniloop-telemetry:${id}:${createdAt.toISOString()}`).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

/** Send an existing validated telemetry record using the SDK's exception encoder. */
export async function forwardTelemetry(event: StoredTelemetry, client: ExceptionClient): Promise<void> {
  const error = new Error(redact(event.message));
  error.name = event.kind;
  error.stack = event.stack ? redact(event.stack) : undefined;
  await client.captureExceptionImmediate(error, {
    distinctId: event.id && event.createdAt ? telemetryUuid(event.id, event.createdAt) : randomUUID(),
    options: { process_person_profile: false },
    ...(event.id && event.createdAt ? { uuid: telemetryUuid(event.id, event.createdAt) } : {}),
    properties: {
      eniloop_kind: event.kind,
      ...(event.route && { eniloop_route: redact(event.route.split(/[?#]/, 1)[0]) }),
      ...(event.source && { eniloop_source: redact(event.source) }),
      ...(event.digest && { eniloop_digest: redact(event.digest) }),
      ...(event.createdAt && { eniloop_recorded_at: event.createdAt.toISOString() }),
    },
  });
}
