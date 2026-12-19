import { SIEClient, type ChatCompletionChunk, type ChatCompletionRequest, type ChatMessage } from '@superlinked/sie-sdk';
import type { ModelSummary } from '../worker/agent/check-models.ts';
import { cliHeaders, currentCredentials, signedIn } from './auth.ts';
import { loadSettings, validRemoteUrl } from './settings.ts';
import { shellEnv } from './update.ts';

export type ModelClient = {
  listModels(): Promise<ModelSummary[]>;
  chatCompletions(request: ChatCompletionRequest): Promise<{ choices?: { message?: ChatMessage }[]; usage?: { prompt_tokens?: number } }>;
  streamChatCompletions?(request: ChatCompletionRequest, signal?: AbortSignal): AsyncIterable<ChatCompletionChunk>;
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
    const credentials = await currentCredentials();
    const response = await fetch(`${url}/api/cli/model`, { method: body ? 'POST' : 'GET', headers: { ...cliHeaders(credentials), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(130000), redirect: 'error' });
    const data = await response.json().catch(() => ({})) as T & { error?: unknown };
    if (!response.ok) throw Object.assign(new Error(typeof data.error === 'string' ? data.error : `Eniloop request failed (HTTP ${response.status}).`), { status: response.status });
    return data;
  }
  type List = { models: ModelSummary[]; default?: string };
  return {
    listModels: async () => (await request<List>()).models,
    defaultModel: async () => (await request<List>()).default,
    chatCompletions: body => request(body),
    async *streamChatCompletions(body, signal) {
      const credentials = await currentCredentials();
      const response = await fetch(`${url}/api/cli/model`, { method: 'POST', headers: { ...cliHeaders(credentials), 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, stream: true }), signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(130000)]), redirect: 'error' });
      if (!response.ok) { const data = await response.json().catch(() => ({})) as { error?: string }; throw new Error(data.error || `Eniloop request failed (HTTP ${response.status}).`); }
      // Older app deployments return the complete JSON response even when streaming was requested.
      if (!response.headers.get('content-type')?.includes('text/event-stream')) {
        const result = await response.json() as { choices?: { message?: ChatMessage }[]; usage?: ChatCompletionChunk['usage'] };
        const message = result.choices?.[0]?.message;
        if (!message) throw new Error('The model returned an empty response.');
        yield { choices: [{ index: 0, delta: { content: typeof message.content === 'string' ? message.content : undefined, tool_calls: message.tool_calls?.map((call, index) => ({ index, ...call })) }, finish_reason: message.tool_calls?.length ? 'tool_calls' : 'stop', logprobs: null }], usage: result.usage } as ChatCompletionChunk;
        return;
      }
      if (!response.body) throw new Error('The model stream is unavailable.');
      const reader = response.body.getReader(), decoder = new TextDecoder();
      let buffer = '', done = false;
      try {
        while (!done) {
          const part = await reader.read();
          buffer += decoder.decode(part.value, { stream: !part.done });
          const events = buffer.split(/\r?\n\r?\n/); buffer = events.pop() ?? '';
          for (const event of events) {
            const data = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
            if (data === '[DONE]') { done = true; break; }
            if (data) yield JSON.parse(data) as ChatCompletionChunk;
          }
          if (part.done) { if (!done) throw new Error('The model stream ended unexpectedly.'); break; }
          if (buffer.length > 1024 * 1024) throw new Error('The model stream event is too large.');
        }
      } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    },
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
