import { createOnRequestError } from '@posthog/next';
import { posthogHost, posthogProjectToken } from './lib/posthog-config';

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { posthogServer } = await import('./lib/posthog-server');
    posthogServer();
  }
}

// Captures server render, route handler and server action errors through PostHog error tracking.
export const onRequestError = createOnRequestError({
  projectToken: posthogProjectToken(),
  host: posthogHost(),
  beforeCapture: ({ context }) => ({
    eniloop_operation: context.renderSource ?? context.routeType ?? 'Next.js request',
    eniloop_release: process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.NEXT_PUBLIC_ENILOOP_RELEASE,
  }),
});
