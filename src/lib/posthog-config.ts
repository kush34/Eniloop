/** Project token for Eniloop's own PostHog analytics and error tracking (not the connector API key). */
export function posthogProjectToken() {
  return (process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN || process.env.POSTHOG_PROJECT_TOKEN || process.env.NEXT_PUBLIC_POSTHOG_KEY || '').trim() || undefined;
}

export function posthogHost() {
  return (process.env.NEXT_PUBLIC_POSTHOG_HOST || process.env.POSTHOG_INGEST_HOST || 'https://us.i.posthog.com').trim();
}

const cloudUiHosts: Record<string, string> = {
  'us.i.posthog.com': 'https://us.posthog.com',
  'us-assets.i.posthog.com': 'https://us.posthog.com',
  'app.posthog.com': 'https://us.posthog.com',
  'us.posthog.com': 'https://us.posthog.com',
  'eu.i.posthog.com': 'https://eu.posthog.com',
  'eu-assets.i.posthog.com': 'https://eu.posthog.com',
  'eu.posthog.com': 'https://eu.posthog.com',
};

/** App host for PostHog UI links when browser traffic goes through the `/ingest` proxy. */
export function posthogUiHost() {
  try {
    const url = new URL(posthogHost());
    return cloudUiHosts[url.hostname.toLowerCase()] ?? url.origin;
  } catch { return undefined; }
}
