import { postHogInvestigationPrompt } from './evidence-text.ts';
import { dig, type HttpFetch, type IssueSnapshot } from '../runtime/shared.ts';
import type { ClassifyResult } from '../workflows/workflows.ts';

type PostHogSnapshot = NonNullable<IssueSnapshot['_eniloo_posthog_issue']>;

export async function createPostHogIssue(
  repository: string,
  issue: PostHogSnapshot,
  labels: string[],
  token: string,
  request: HttpFetch = fetch,
  classification?: ClassifyResult
): Promise<{ number: number; url: string }> {
  if (!/^[A-Za-z0-9_-][A-Za-z0-9_.-]*\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(repository)) throw new Error('Invalid repository.');
  if (typeof issue.id !== 'string' || !issue.id || issue.id.length > 200 || /[\r\n\0]/.test(issue.id) || typeof issue.name !== 'string' || !issue.name.trim() || typeof issue.description !== 'string' || typeof issue.url !== 'string' || !issue.url.startsWith('https://')) throw new Error('Invalid PostHog error.');
  const unique = [...new Set(labels.map(label => label.trim()).filter(Boolean))];
  if (unique.length > 100) throw new Error('Too many GitHub labels.');
  const title = issue.name.replace(/\s+/g, ' ').trim().slice(0, 240) || 'PostHog error';
  const classificationText = classification
    ? `\n\nClassification: ${classification.verdict} · complexity ${classification.complexity}/5 · human input: ${classification.humanInput}\nReason: ${classification.reason}${classification.missing.length ? `\nMissing: ${classification.missing.join(', ')}` : ''}`
    : '';
  const body = `${postHogInvestigationPrompt(issue, repository)}\n\nPostHog error ID: ${issue.id}${classificationText}`.slice(0, 65000);
  const response = await request(`https://api.github.com/repos/${repository}/issues`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'EniLoo-worker', 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, body, ...(unique.length ? { labels: unique } : {}) }),
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`Unable to create the GitHub issue (HTTP ${response.status}). Check Issues write permission and labels.`);
  const created = await response.json();
  const number = dig(created, 'number'), url = dig(created, 'html_url');
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1 || typeof url !== 'string' || url !== `https://github.com/${repository}/issues/${number}`) throw new Error('Unexpected GitHub issue response.');
  return { number, url };
}
