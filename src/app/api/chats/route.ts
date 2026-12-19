import { NextResponse, type NextRequest } from 'next/server';
import { config, equal, getSession, verifyRepository } from '../../../lib/github';
import { getConnection } from '../../../lib/connections';
import { chatModels, findChatModel } from '../../../lib/models';
import { captureServerEvent } from '../../../lib/posthog-server';
import { createChat } from '../../../lib/thread-chat';

// Starts a chat thread: a conversation with a model that has no run. The first message is answered on the thread page.
export async function POST(request: NextRequest) {
  try {
    const { origin } = config();
    const session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || request.headers.get('origin') !== origin) return new NextResponse('Forbidden.', { status: 403 });
    const body = await request.json();
    if (!equal(body.csrf, session.csrf)) return new NextResponse('Forbidden.', { status: 403 });
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt) return new NextResponse('Write a message.', { status: 400 });
    let repository = null;
    if (body.repository != null) {
      const connection = await getConnection(session.userId);
      if (!connection || String(connection.id) !== String(body.repository) || !await verifyRepository(connection, session.token)) {
        return new NextResponse('Connect this repository first.', { status: 403 });
      }
      repository = connection;
    }
    const model = typeof body.model === 'string' && findChatModel(await chatModels(), body.model);
    if (!model) return new NextResponse('Choose an available model.', { status: 400 });
    const id = await createChat(session.userId, repository, body.model, prompt);
    captureServerEvent('chat_started', session.userId, { model: body.model });
    return NextResponse.json({ id });
  } catch {
    return new NextResponse('Unable to start the chat. Please try again.', { status: 500 });
  }
}
