import { NextResponse, type NextRequest } from 'next/server';
import { config, equal, getSession, repositories } from '../../../../../lib/github';
import { chatModels, findChatModel } from '../../../../../lib/models';
import { addExchange, answerStream, getChat, plainChatMessages, threadMessages, updateChatModel } from '../../../../../lib/thread-chat';

async function chatRequest(request: NextRequest, id: string) {
  if (!/^[1-9]\d{0,17}$/.test(id)) return new NextResponse('Invalid chat.', { status: 400 });
  const { origin } = config();
  const session = await getSession(request.cookies.get('eniloo')?.value);
  if (!session?.token || !session.userId || request.headers.get('origin') !== origin) return new NextResponse('Forbidden.', { status: 403 });
  const body = await request.json();
  if (!equal(body.csrf, session.csrf)) return new NextResponse('Forbidden.', { status: 403 });

  const userId = session.userId;
  const personal = await getChat(id, userId);
  if (personal) return { body, userId, chat: personal, repository: null };
  const available = await repositories(session.token);
  const scoped = await getChat(id, userId, available);
  const repository = scoped && available.find(item => item.name === scoped.repository);
  if (!scoped || !repository) return new NextResponse('Chat not found.', { status: 404 });
  return { body, userId, chat: scoped, repository };
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const input = await chatRequest(request, id);
    if (input instanceof Response) return input;
    const { chat, body, userId } = input;
    const question = typeof body.question === 'string' ? body.question.trim() : '';
    if (!question) return new NextResponse('Write a message.', { status: 400 });
    if (!findChatModel(await chatModels(), chat.model)) return new NextResponse('This model is unavailable. Choose another model.', { status: 400 });
    const history = await threadMessages({ chat: id });
    return await answerStream({
      model: chat.model, messages: plainChatMessages(chat.repository, chat.model, history, question),
      signal: request.signal, save: answer => addExchange({ chat: id }, userId, question, answer),
    });
  } catch {
    return new NextResponse('Unable to answer right now. Please try again.', { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const input = await chatRequest(request, id);
    if (input instanceof Response) return input;
    const { body, userId, repository } = input;
    if (typeof body.model !== 'string' || !findChatModel(await chatModels(), body.model)) return new NextResponse('Choose an available model.', { status: 400 });
    await updateChatModel(id, userId, repository, body.model);
    return new NextResponse(null, { status: 204 });
  } catch {
    return new NextResponse('Unable to change model.', { status: 500 });
  }
}
