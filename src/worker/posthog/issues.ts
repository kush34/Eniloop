export type PostHogIssue = { id: string; name: string; description: string; status: string; firstSeen?: string; evidence?: string };
export type PostHogConfig = { host: string; projectId: string; apiKey: string };

export function postHogProjectUrl(config: PostHogConfig): URL {
  const host = new URL(config.host);
  if (!['https://us.posthog.com', 'https://eu.posthog.com'].includes(host.origin) || host.username || host.password || host.pathname !== '/' || host.search || host.hash) throw new Error('PostHog host must be the US or EU cloud origin.');
  if (!/^[1-9]\d*$/.test(config.projectId) || !config.apiKey.trim()) throw new Error('PostHog project ID and API key are required.');
  return new URL(`/api/projects/${config.projectId}/`, host);
}

function parsePostHogIssue(value: unknown): PostHogIssue {
  if (!value || typeof value !== 'object') throw new Error('Unexpected PostHog issue.');
  const issue = value as Record<string, unknown>;
  if (typeof issue.id !== 'string' || !issue.id || (issue.name != null && typeof issue.name !== 'string') || typeof issue.status !== 'string' || (issue.description != null && typeof issue.description !== 'string')) throw new Error('Unexpected PostHog issue.');
  return { id: issue.id, name: typeof issue.name === 'string' ? issue.name.slice(0, 1000) : '(Untitled error)', description: typeof issue.description === 'string' ? issue.description.slice(0, 8000) : '', status: issue.status, ...(typeof issue.first_seen === 'string' && { firstSeen: issue.first_seen }) };
}

export async function fetchPostHogIssue(config: PostHogConfig, id: string, fetcher: typeof fetch = fetch): Promise<PostHogIssue | undefined> {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) throw new Error('Invalid PostHog issue ID.');
  const url = new URL(`error_tracking/issues/${id}/`, postHogProjectUrl(config));
  const response = await fetcher(url, { headers: { Authorization: `Bearer ${config.apiKey}` }, redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (response.status === 404) return;
  if (!response.ok) throw new Error(`PostHog issue request failed (${response.status}).`);
  const issue = parsePostHogIssue(await response.json());
  if (issue.id !== id) throw new Error('Unexpected PostHog issue ID.');
  return issue;
}

/** Read one bounded page of issues. Do not follow remote pagination URLs with credentials. */
export async function fetchPostHogIssues(config: PostHogConfig, fetcher: typeof fetch = fetch, offset = 0): Promise<{ issues: PostHogIssue[]; hasMore: boolean }> {
  const url = new URL('error_tracking/issues/', postHogProjectUrl(config));
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) throw new Error('Invalid PostHog offset.');
  url.searchParams.set('limit', '50');
  url.searchParams.set('offset', String(offset));
  const response = await fetcher(url, { headers: { Authorization: `Bearer ${config.apiKey}` }, redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`PostHog issues request failed (${response.status}).`);
  const data: unknown = await response.json();
  if (!data || typeof data !== 'object' || !('results' in data) || !Array.isArray(data.results)) throw new Error('Unexpected PostHog issues response.');
  const issues = data.results.map(parsePostHogIssue);
  return { issues, hasMore: 'next' in data && typeof data.next === 'string' && data.next.length > 0 };
}
