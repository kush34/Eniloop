'use client';

import { useEffect } from 'react';
import { telemetryEvent } from '../lib/telemetry';

export type ClientReport = {
  kind: 'window-error' | 'unhandled-rejection' | 'react-error';
  message: string;
  stack?: string;
  source?: string;
  digest?: string;
};

// shortcut: one report per message per page load, capped at 20, so an error loop cannot flood the endpoint.
const sent = new Set<string>();

/** Best-effort report; never throws into a page that is already failing. */
export function reportClientError(report: ClientReport) {
  const key = `${report.kind}:${report.message}:${report.source ?? ''}`;
  if (sent.has(key) || sent.size >= 20) return;
  sent.add(key);
  const event = telemetryEvent({ ...report, route: location.pathname + location.search, userAgent: navigator.userAgent });
  if (!event) return;
  const body = JSON.stringify(event);
  try {
    if (navigator.sendBeacon?.('/api/telemetry', new Blob([body], { type: 'application/json' }))) return;
  } catch { /* Fall through to fetch. */ }
  void fetch('/api/telemetry', { method: 'POST', body, headers: { 'content-type': 'application/json' }, keepalive: true }).catch(() => {});
}

const describe = (reason: unknown) => {
  try { return reason instanceof Error ? reason.message : String(reason); } catch { return 'Unknown error'; }
};

export function Telemetry() {
  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      if (/^(chrome|moz|safari-web)-extension:/.test(event.filename ?? '')) return;
      reportClientError({
        kind: 'window-error',
        message: event.message || 'Unknown error',
        stack: event.error instanceof Error ? event.error.stack : undefined,
        source: event.filename,
      });
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      const reason: unknown = event.reason;
      reportClientError({
        kind: 'unhandled-rejection',
        message: describe(reason),
        stack: reason instanceof Error ? reason.stack : undefined,
      });
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, []);
  return null;
}
