import { threadTextLimit } from '../../../../worker/limits.ts';
import { after, NextResponse, type NextRequest } from 'next/server';
import pg from 'pg';
import { getConnection } from '../../../../lib/connections';
import { cliIdentity } from '../../../../lib/cli-sessions';
import { repositories, snapshotDefaultBranch, verifyRepository } from '../../../../lib/github';
import { threadDetail, threadList } from '../../../../lib/home-threads';
import { availableModels } from '../../../../lib/models';
import { enqueueRun, scheduleQueuedRun, stopRun } from '../../../../lib/runs';
import { addExchange, answerStream, chatMessages, getChat, plainChatMessages, threadMessages } from '../../../../lib/thread-chat';
import { queueWebMessage } from '../../../../worker/runtime/web-threads.ts';
import type { Pool } from '../../../../worker/runtime/shared.ts';

const headers = { 'Cache-Control': 'private, no-store' };
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const reply = (data: unknown, status = 200) => NextResponse.json(data, { status, headers });

async function access(request: NextRequest, requestedRepository?: string) {
  const authorization = request.headers.get('authorization');
  const user = (await cliIdentity(request))?.owner;
  if (!user) return null;
  const saved = await getConnection(user);
  const token = authorization!.slice(7);
  const repository = requestedRepository ? (await repositories(token)).find(item => String(item.id) === requestedRepository) : saved ? await verifyRepository(saved, token) : undefined;
  return { user, repository, token, saved };
}

/** Web threads for the signed-in CLI account's selected, still-accessible repository. */
export async function GET(request: NextRequest) {
  try {
    const requested = request.nextUrl.searchParams.get('repository_id');
    if (requested !== null && !/^[1-9]\d{0,15}$/.test(requested)) return reply({ error: 'Invalid repository.' }, 400);
    if (request.nextUrl.searchParams.has('projects')) {
      const authorization = request.headers.get('authorization');
      if (!await cliIdentity(request)) return reply({ error: 'Unauthorized.' }, 401);
      const projects = await repositories(authorization!.slice(7));
      const models = await availableModels().catch(() => []);
      return reply({ projects: projects.map(({ id, name }) => ({ id, name })), models });
    }
    const account = await access(request, requested ?? undefined);
    if (!account) return reply({ error: 'Unauthorized.' }, 401);
    if (!account.saved && !requested) return reply({ repository: null, threads: [] });
    const { user, repository } = account;
    if (!repository) return reply({ error: 'Repository is no longer accessible.' }, 403);
    const id = request.nextUrl.searchParams.get('id');
    const kind = request.nextUrl.searchParams.get('kind');
    if (id !== null) {
      if (!/^[1-9]\d{0,17}$/.test(id) || !['run', 'chat'].includes(kind ?? '')) return reply({ error: 'Invalid thread.' }, 400);
      const detail = await threadDetail(user, repository, id, kind === 'chat');
      if (!detail) return reply({ error: 'Thread not found.' }, 404);
      return reply({ repository: { id: repository.id, name: repository.name }, detail });
    }
    if (kind !== null) return reply({ error: 'Invalid thread.' }, 400);
    const list = await threadList(user, repository);
    return reply({ repository: { id: repository.id, name: repository.name }, scope: `${user}:${repository.id}`, threads: list.threads });
  } catch { return reply({ error: 'Unable to load web threads.' }, 500); }
}

/** Explicit actions from an authenticated MCP client; no browser approvals are accepted here. */
export async function POST(request: NextRequest) {
  try {
    if (Number(request.headers.get('content-length') || 0) > 32768) return reply({ error: 'Request too large.' }, 413);
    const raw = await request.text();
    if (Buffer.byteLength(raw) > 32768) return reply({ error: 'Request too large.' }, 413);
    const input: unknown = JSON.parse(raw);
    if (!input || typeof input !== 'object' || Array.isArray(input)) return reply({ error: 'Invalid request.' }, 400);
    const body = input as Record<string, unknown>;
    const requested = body.repository_id;
    if (requested !== undefined && (typeof requested !== 'string' || !/^[1-9]\d{0,15}$/.test(requested))) return reply({ error: 'Invalid repository.' }, 400);
    const account = await access(request, requested);
    if (!account) return reply({ error: 'Unauthorized.' }, 401);
    const { user, repository, token } = account;
    if (!repository) return reply({ error: 'Repository is not connected or no longer accessible.' }, 403);
    if (body.action === 'start') {
      const task = typeof body.task === 'string' ? body.task.trim() : '';
      const mode = body.mode ?? 'supervised';
      const model = body.model ?? process.env.SIE_CODE_MODEL?.trim();
      if (!task || task.length > threadTextLimit() || !['supervised', 'plan', 'auto'].includes(String(mode)) || typeof body.request_key !== 'string' || !/^[a-f0-9]{64}$/.test(body.request_key)) return reply({ error: 'Invalid run request.' }, 400);
      if (!process.env.SIE_BASE_URL?.trim() || typeof model !== 'string' || !(await availableModels()).includes(model)) return reply({ error: 'Selected model is unavailable.' }, 400);
      const sha = await snapshotDefaultBranch(repository, token);
      const snapshot = { number: null, title: task.replace(/\s+/g, ' ').slice(0, 120), body: task, _eniloo_direct_task: true, _eniloo_no_pr: true, _eniloo_prompt: task, _eniloo_agent_mode: String(mode) };
      const id = await enqueueRun(user, repository, snapshot, sha, body.request_key, model, undefined, false, true);
      scheduleQueuedRun(id, after);
      return reply({ id, status: 'queued' });
    }
    const id = typeof body.thread_id === 'string' ? body.thread_id : '';
    const chat = id.startsWith('chat-');
    const numericId = chat ? id.slice(5) : id;
    if (!/^[1-9]\d{0,17}$/.test(numericId)) return reply({ error: 'Invalid thread.' }, 400);
    if (body.action === 'stop') {
      if (chat || !await threadDetail(user, repository, numericId, false) || !await stopRun(user, numericId)) return reply({ error: 'Run is unavailable or already finished.' }, 409);
      return reply({ stopped: true });
    }
    if (body.action === 'send_agent') {
      if (chat || !await threadDetail(user, repository, numericId, false)) return reply({ error: 'Run is unavailable.' }, 404);
      if (typeof body.message !== 'string' || typeof body.request_key !== 'string') return reply({ error: 'Invalid message.' }, 400);
      if (body.ceiling !== undefined && !['auto', 'supervised', 'plan'].includes(String(body.ceiling))) return reply({ error: 'Invalid permission ceiling.' }, 400);
      await queueWebMessage(pool as unknown as Pool, numericId, user, body.message, body.request_key, undefined, body.ceiling as 'auto' | 'supervised' | 'plan' | undefined);
      return reply({ status: 'queued' });
    }
    if (body.action === 'message') {
      const question = typeof body.message === 'string' ? body.message.trim() : '';
      if (!question || question.length > threadTextLimit()) return reply({ error: 'Invalid message.' }, 400);
      const detail = await threadDetail(user, repository, numericId, chat);
      if (!detail) return reply({ error: 'Thread not found.' }, 404);
      const conversation = chat ? { chat: numericId } : { run: numericId };
      const history = await threadMessages(conversation);
      const chatRecord = chat ? await getChat(numericId, user, repository) : undefined;
      const model = detail.kind === 'chat' ? detail.chat.model : detail.run.model ?? process.env.SIE_CODE_MODEL?.trim() ?? '';
      const messages = detail.kind === 'chat' && chatRecord ? plainChatMessages(repository.name, model, history, question) : detail.kind === 'run' ? chatMessages(detail.run, history, question) : [];
      let saved = false;
      const response = await answerStream({ model, messages, signal: request.signal, save: async answer => { await addExchange(conversation, user, question, answer); saved = true; } });
      if (!response.ok) return reply({ error: await response.text() }, response.status);
      const answer = await response.text();
      if (!saved) return reply({ error: 'The answer could not be saved.' }, 502);
      return reply({ answer });
    }
    return reply({ error: 'Unknown action.' }, 400);
  } catch (error) {
    if (error instanceof Error && error.message === 'Run request has already been used.') return reply({ error: error.message }, 409);
    if (error instanceof Error && /^(Invalid thread message\.|Thread is not active or is unavailable\.|Thread message queue is full\.|Message request key was already used\.|Target does not support bounded agent messaging\.|Thread messaging is unavailable in plan mode\.)$/.test(error.message)) return reply({ error: error.message }, 409);
    return reply({ error: 'Unable to update web thread.' }, 500);
  }
}
