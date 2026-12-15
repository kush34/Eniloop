import { SIEClient, type ChatCompletionRequest, type ChatMessage } from '@superlinked/sie-sdk';
import type { ModelSummary } from '../worker/agent/check-models.ts';
import { currentCredentials, signedIn } from './auth.ts';
import { loadSettings, validRemoteUrl } from './settings.ts';
import { shellEnv } from './update.ts';

export type ModelClient = {
  listModels(): Promise<ModelSummary[]>;
  chatCompletions(request: ChatCompletionRequest): Promise<{ choices?: { message?: ChatMessage }[]; usage?: { prompt_tokens?: number } }>;
  /** The web app's own default. Direct SIE connections have none. */
  defaultModel?(): Promise<string | undefined>;
};

export const DEFAULT_APP_URL = 'https://eniloop.vercel.app';
export const DEFAULT_GITHUB_CLIENT_ID = 'Iv23li03aXaGmZgDtuby';

// Project .env files are ignored here: they must not choose where the sign-in token goes.
export const appUrl = () => loadSettings().remoteUrl ?? (shellEnv.ENILOOP_URL?.trim() || DEFAULT_APP_URL);

/** SIE_BASE_URL from your shell connects directly. Otherwise a signed-in CLI goes through the web app. */
export function modelSource(): { kind: 'sie' | 'app'; url: string } {
  const shell = shellEnv.SIE_BASE_URL?.trim();
  if (shell) return { kind: 'sie', url: shell };
  if (signedIn()) {
    const app = appUrl();
    if (!validRemoteUrl(app)) throw new Error('The app URL must be an HTTPS origin or localhost HTTP origin.');
    return { kind: 'app', url: app };
  }
  const project = process.env.SIE_BASE_URL?.trim();
  if (project) return { kind: 'sie', url: project };
  throw new Error('Run eniloop login to use your Eniloop account, or set SIE_BASE_URL to connect to a SIE server.');
}

function appClient(url: string): ModelClient {
  async function request<T>(body?: unknown) {
    const { accessToken } = await currentCredentials();
    const response = await fetch(`${url}/api/cli/model`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${accessToken}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(130000), redirect: 'error' });
    const data = await response.json().catch(() => ({})) as T & { error?: unknown };
    if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : `Eniloop request failed (HTTP ${response.status}).`);
    return data;
  }
  type List = { models: ModelSummary[]; default?: string };
  return {
    listModels: async () => (await request<List>()).models,
    defaultModel: async () => (await request<List>()).default,
    chatCompletions: body => request(body),
  };
}

export function createModelClient({ kind, url }: ReturnType<typeof modelSource>): ModelClient {
  return kind === 'app' ? appClient(url) : new SIEClient(url, { apiKey: process.env.SIE_API_KEY, timeoutMs: 60000, waitForCapacity: false });
}

/** The default app uses the bundled GitHub App; custom deployments supply their own. */
export async function appClientId(url: string): Promise<string | undefined> {
  if (url === DEFAULT_APP_URL) return DEFAULT_GITHUB_CLIENT_ID;
  try {
    const response = await fetch(`${url}/api/cli`, { signal: AbortSignal.timeout(15000), redirect: 'error' });
    const data = await response.json() as { clientId?: unknown };
    return response.ok && typeof data.clientId === 'string' ? data.clientId.trim() || undefined : undefined;
  } catch { return undefined; }
}
