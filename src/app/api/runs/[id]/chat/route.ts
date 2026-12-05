import { NextResponse, type NextRequest } from 'next/server';
import { config, equal, getSession } from '../../../../../lib/github';
import { getConnection } from '../../../../../lib/connections';
import { getRuns } from '../../../../../lib/runs';
import { addExchange, answerStream, chatMessages, QUESTION_LIMIT, threadMessages } from '../../../../../lib/thread-chat';

// Answers a question about a run, streaming the reply as plain text.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[1-9]\d{0,17}$/.test(id)) return new NextResponse('Invalid run.', { status: 400 });
  try {
    const { origin } = config();
    const session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || request.headers.get('origin') !== origin) return new NextResponse('Forbidden.', { status: 403 });
    const body = await request.json();
    if (!equal(body.csrf, session.csrf)) return new NextResponse('Forbidden.', { status: 403 });
    const question = typeof body.question === 'string' ? body.question.trim() : '';
    if (!question || question.length > QUESTION_LIMIT) return new NextResponse(`Ask a question of up to ${QUESTION_LIMIT.toLocaleString()} characters.`, { status: 400 });
    const connection = await getConnection(session.userId);
    if (!connection) return new NextResponse('Connect the run’s repository first.', { status: 403 });
    const run = (await getRuns(session.userId, connection.name)).find(item => item.id === id);
    if (!run) return new NextResponse('Run not found.', { status: 404 });
    const userId = session.userId;
    const history = await threadMessages({ run: id });
    return await answerStream({ model: run.model ?? process.env.SIE_CODE_MODEL?.trim() ?? '', messages: chatMessages(run, history, question), signal: request.signal, save: answer => addExchange({ run: id }, userId, question, answer) });
  } catch {
    return new NextResponse('Unable to answer right now. Please try again.', { status: 500 });
  }
}
