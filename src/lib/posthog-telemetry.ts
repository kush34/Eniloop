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
  const agent = event.userAgent ?? '';
  const browser = /\bEdg(?:A|iOS)?\/([0-9.]+)/.exec(agent) ?? /\b(Firefox|FxiOS|Chrome|CriOS|Safari)\/([0-9.]+)/.exec(agent);
  const browserName = browser && (browser.length === 2 ? 'Edge' : ({ FxiOS: 'Firefox', CriOS: 'Chrome' } as Record<string, string>)[browser[1]!] ?? browser[1]);
  const browserVersion = browserName === 'Safari' ? /\bVersion\/([0-9.]+)/.exec(agent)?.[1] : browser?.at(-1);
  const os = /Android/.test(agent) ? 'Android' : /iPhone|iPad|iPod/.test(agent) ? 'iOS'
    : /Windows/.test(agent) ? 'Windows' : /Mac OS X/.test(agent) ? 'macOS' : /Linux/.test(agent) ? 'Linux' : undefined;
  const error = new Error(redact(event.message));
  error.name = event.kind;
  error.stack = event.stack ? redact(event.stack) : undefined;
  await client.captureExceptionImmediate(error, {
    distinctId: randomUUID(),
    options: { process_person_profile: false },
    properties: {
      eniloop_kind: event.kind,
      ...(browserName && { eniloop_browser: browserName, eniloop_browser_version: browserVersion }),
      ...(os && { eniloop_os: os }),
      ...(event.route && { eniloop_route: redact(event.route.split(/[?#]/, 1)[0]) }),
      ...(event.source && { eniloop_source: redact(event.source) }),
      ...(event.digest && { eniloop_digest: redact(event.digest) }),
    },
  });
}
