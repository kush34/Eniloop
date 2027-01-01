import { NextResponse, type NextRequest } from 'next/server';
import { getConnection } from '../../../../lib/connections';
import { cliIdentity } from '../../../../lib/cli-sessions';
import { modelNames, textModels, type Model } from '../../../../lib/models';
import { recentResults } from '../../../../lib/recent-results';

export const maxDuration = 300;
const maxBody = 1024 * 1024;
const maxTokens = 32000;
const recent = recentResults<Model[]>();
const models = () => recent('models', textModels);
const reply = (value: unknown, status = 200) => NextResponse.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Model access costs money, so it needs the same bar as starting a run: signed in with a connected repository. */
async function refusal(request: NextRequest) {
  const user = (await cliIdentity(request))?.owner;
  if (!user) return reply({ error: 'Your sign-in is not valid for this app. Run eniloop login again.' }, 401);
  if (!await getConnection(user)) return reply({ error: 'Connect a repository in the Eniloop web app, then try again.' }, 403);
}

export async function GET(request: NextRequest) {
  try {
    const refused = await refusal(request);
    if (refused) return refused;
    const list = await models();
    const usable = modelNames(list.filter(model => model.capabilities?.tools === true));
    const configured = process.env.SIE_CODE_MODEL?.trim();
    return reply({
      default: configured && usable.includes(configured) ? configured : usable[0],
      models: list.map(({ name, outputs, aliases, state, capabilities, context_length }) => ({ name, outputs, aliases, state, contextLength: context_length, capabilities: { tools: capabilities?.tools === true } })),
    });
  } catch { return reply({ error: 'Unable to list models.' }, 500); }
}

export async function POST(request: NextRequest) {
  try {
    const refused = await refusal(request);
    if (refused) return refused;
    const tooLarge = () => reply({ error: 'This conversation is too long to send. Start fresh with /clear.' }, 413);
    if (Number(request.headers.get('content-length') || 0) > maxBody) return tooLarge();
    const raw = await request.text();
    if (Buffer.byteLength(raw) > maxBody) return tooLarge();
    let body: unknown;
    try { body = JSON.parse(raw); } catch { return reply({ error: 'Invalid request.' }, 400); }
    if (!isObject(body)) return reply({ error: 'Invalid request.' }, 400);
    // Only these fields reach the model server; the URL and key are always the app's own.
    const { model, messages, tools, parallel_tool_calls, max_completion_tokens, stream } = body;
    if (typeof model !== 'string' || !Array.isArray(messages) || !messages.length || !messages.every(isObject)
      || (tools !== undefined && !Array.isArray(tools)) || (parallel_tool_calls !== undefined && typeof parallel_tool_calls !== 'boolean')
      || (stream !== undefined && typeof stream !== 'boolean') || (max_completion_tokens !== undefined && (!Number.isSafeInteger(max_completion_tokens) || Number(max_completion_tokens) < 1))) return reply({ error: 'Invalid request.' }, 400);
    if (!modelNames(await models()).includes(model)) return reply({ error: `${model} is not available. Choose another with /model or eniloop settings set model <model>.` }, 400);
    const key = process.env.SIE_API_KEY;
    let response: Response;
    try {
      response = await fetch(`${process.env.SIE_BASE_URL!.trim().replace(/\/$/, '')}/v1/chat/completions`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({ model, messages, tools, parallel_tool_calls, max_completion_tokens: max_completion_tokens === undefined ? undefined : Math.min(Number(max_completion_tokens), maxTokens), stream: stream === true, ...(stream === true ? { stream_options: { include_usage: true } } : {}) }),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(120000)]), redirect: 'error', cache: 'no-store',
      });
    } catch { return reply({ error: 'The model did not respond. Try again shortly.' }, 504); }
    if (response.status === 202 || response.status === 503) return reply({ error: 'The model is still warming up. Try again shortly.' }, 503);
    if (!response.ok) return reply({ error: `The model server could not handle this request (HTTP ${response.status}).` }, 502);
    if (stream === true) {
      if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) return reply({ error: 'The model server did not provide a stream.' }, 502);
      return new Response(response.body, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'private, no-store' } });
    }
    return reply(await response.json());
  } catch { return reply({ error: 'Model request failed.' }, 500); }
}
