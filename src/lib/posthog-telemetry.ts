import { randomUUID } from 'node:crypto';
import type { PostHog } from 'posthog-node';
import type { TelemetryEvent } from './telemetry.ts';

function redact(value: string): string {
  return value.replace(/\bBearer\s+[^\s,;"']+/gi, 'Bearer [redacted]')
    .replace(/\b(ph[a-z]_[A-Za-z0-9_-]+)\b/g, '[redacted]')
    .replace(/\b(token|password|secret|api[_-]?key|authorization)\s*[:=]\s*[^\s,;]+/gi, '$1=[redacted]')
    .replace(/(https?:\/\/[^\s?#]+)\?[^\s#]*/gi, '$1?[redacted]');
}

/** Send a validated report as a PostHog exception event without a person profile. */
export async function forwardTelemetry(event: TelemetryEvent, client: Pick<PostHog, 'captureExceptionImmediate'>): Promise<void> {
  const error = new Error(redact(event.message));
  error.name = event.kind;
  error.stack = event.stack ? redact(event.stack) : undefined;
  await client.captureExceptionImmediate(error, {
    distinctId: randomUUID(),
    options: { process_person_profile: false },
    properties: {
      eniloop_kind: event.kind,
      ...(event.route && { eniloop_route: redact(event.route.split(/[?#]/, 1)[0]) }),
      ...(event.source && { eniloop_source: redact(event.source) }),
      ...(event.digest && { eniloop_digest: redact(event.digest) }),
    },
  });
}
