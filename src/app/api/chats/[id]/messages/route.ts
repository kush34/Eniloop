import { NextResponse, type NextRequest } from 'next/server';
import { config, equal, getSession } from '../../../../../lib/github';
import { availableModels } from '../../../../../lib/models';
import { getConnection } from '../../../../../lib/connections';
import { addExchange, answerStream, getChat, plainChatMessages, threadMessages, updateChatModel } from '../../../../../lib/thread-chat';

// Sends a message in a chat thread, streaming the model's reply as plain text.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[1-9]\d{0,17}$/.test(id)) return new NextResponse('Invalid chat.', { status: 400 });
  try {
    const { origin } = config();
    const session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || request.headers.get('origin') !== origin) return new NextResponse('Forbidden.', { status: 403 });
    const body = await request.json();
    if (!equal(body.csrf, session.csrf)) return new NextResponse('Forbidden.', { status: 403 });
    const question = typeof body.question === 'string' ? body.question.trim() : '';
    if (!question) return new NextResponse('Write a message.', { status: 400 });
    const connection = await getConnection(session.userId);
    if (!connection) return new NextResponse('Connect the chat’s repository first.', { status: 403 });
    const chat = await getChat(id, session.userId, connection);
    if (!chat) return new NextResponse('Chat not found.', { status: 404 });
    const userId = session.userId;
    const history = await threadMessages({ chat: id });
    return await answerStream({ model: chat.model, messages: plainChatMessages(chat.repository, chat.model, history, question), signal: request.signal, save: answer => addExchange({ chat: id }, userId, question, answer) });
  } catch {
    return new NextResponse('Unable to answer right now. Please try again.', { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[1-9]\d{0,17}$/.test(id)) return new NextResponse('Invalid chat.', { status: 400 });
  try {
    const { origin } = config();
    const session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || request.headers.get('origin') !== origin) return new NextResponse('Forbidden.', { status: 403 });
    const body = await request.json();
    if (!equal(body.csrf, session.csrf)) return new NextResponse('Forbidden.', { status: 403 });
    const connection = await getConnection(session.userId);
    if (!connection || !await getChat(id, session.userId, connection)) return new NextResponse('Chat not found.', { status: 404 });
    if (typeof body.model !== 'string' || !(await availableModels()).includes(body.model)) return new NextResponse('Choose an available model.', { status: 400 });
    await updateChatModel(id, session.userId, connection, body.model);
    return new NextResponse(null, { status: 204 });
  } catch { return new NextResponse('Unable to change model.', { status: 500 }); }
}
