import { NextResponse, type NextRequest } from 'next/server';
import { validateWorkflow, type Workflow } from '../../../../milestone/workflows.mjs';
import { config, equal, getSession } from '../../../lib/github';
import { saveWorkflow, workflowId } from '../../../lib/workflows';

export async function POST(request: NextRequest) {
  try {
    const session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || request.headers.get('origin') !== config().origin ||
        !equal(request.headers.get('x-csrf-token'), session.csrf)) return new NextResponse('Forbidden', { status: 403 });
    const body = await request.text();
    if (body.length > 230000) return new NextResponse('Workflow is too large.', { status: 413 });
    let payload;
    try { payload = JSON.parse(body); } catch { return new NextResponse('Invalid workflow.', { status: 400 }); }
    const errors = validateWorkflow(payload?.definition);
    if (errors.length) return new NextResponse(errors.join(' '), { status: 400 });
    if (payload.previous && (typeof payload.previous.id !== 'string' || !workflowId.test(payload.previous.id) ||
        !Number.isInteger(payload.previous.version) || payload.previous.version < 1 || payload.previous.version >= 999999999)) {
      return new NextResponse('Invalid workflow version.', { status: 400 });
    }
    const { name, description, retries, minutes, nodes, edges } = payload.definition as Workflow;
    const workflow = await saveWorkflow(session.userId, {
      name: name.trim(), description: description.trim(), retries, minutes,
      nodes: nodes.map(({ id, type, name, config, x, y }) => ({ id, type, name: name.trim(), config, x, y })),
      edges: edges.map(({ from, to, port }) => ({ from, to, port }))
    }, payload.previous);
    return workflow ? NextResponse.json(workflow) : new NextResponse('A newer version was saved. Reload the workflow before saving again.', { status: 409 });
  } catch {
    return new NextResponse('Unable to save the workflow. Try again.', { status: 500 });
  }
}
