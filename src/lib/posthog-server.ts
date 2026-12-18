import { after } from 'next/server';
import { PostHog } from 'posthog-node';
import { posthogHost, posthogProjectToken } from './posthog-config';

let client: PostHog | undefined;

/** Shared PostHog Node client for Eniloop's own server-side telemetry. */
export function posthogServer(): PostHog | undefined {
  const token = posthogProjectToken();
  if (!token) return undefined;
  client ??= new PostHog(token, {
    host: posthogHost(),
    flushAt: 1,
    flushInterval: 0,
    enableExceptionAutocapture: process.env.NEXT_RUNTIME === 'nodejs',
  });
  return client;
}

/** Captures a product event after the response without delaying it or failing the request. */
export function captureServerEvent(event: string, distinctId: string | undefined, properties: Record<string, unknown> = {}) {
  if (!distinctId) return;
  const posthog = posthogServer();
  if (!posthog) return;
  const send = async () => {
    try { await posthog.captureImmediate({ event, distinctId, properties }); }
    catch { console.error(`[posthog] failed to capture ${event}`); }
  };
  try { after(send); } catch { void send(); }
}
