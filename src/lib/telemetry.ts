export const telemetryKinds = ['window-error', 'unhandled-rejection', 'react-error', 'server-error', 'cli-error'] as const;
export type TelemetryKind = (typeof telemetryKinds)[number];

export type TelemetryEvent = {
  kind: TelemetryKind;
  message: string;
  stack?: string;
  route?: string;
  source?: string;
  userAgent?: string;
  digest?: string;
};

const text = (value: unknown, max: number) => typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined;

/** Validates a report from the browser, the server instrumentation hook or the CLI. */
export function telemetryEvent(input: unknown): TelemetryEvent | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const body = input as Record<string, unknown>;
  const kind = telemetryKinds.find(item => item === body.kind);
  const message = text(body.message, 2000);
  if (!kind || !message) return undefined;
  return {
    kind,
    message,
    stack: text(body.stack, 8000),
    route: text(body.route, 1000),
    source: text(body.source, 1000),
    userAgent: text(body.userAgent, 500),
    digest: text(body.digest, 200),
  };
}
