import { NextResponse, type NextRequest } from 'next/server';
import { validateWorkflow, type Workflow } from '../../../../worker/workflows/workflows.ts';
import { config, equal, getSession } from '../../../../lib/github';

export async function POST(request: NextRequest) {
  try {
    const session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || request.headers.get('origin') !== config().origin ||
        !equal(request.headers.get('x-csrf-token'), session.csrf)) return new NextResponse('Forbidden', { status: 403 });
    const prompt = (await request.text()).trim();
    if (!prompt || prompt.length > 2000) return new NextResponse('Enter a description of up to 2,000 characters.', { status: 400 });
    const base = process.env.SIE_BASE_URL?.trim(), model = process.env.SIE_CODE_MODEL?.trim();
    if (!base || !model) return new NextResponse('The workflow assistant needs a configured SIE model.', { status: 503 });
    const response = await fetch(`${base.replace(/\/$/, '')}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(process.env.SIE_API_KEY ? { Authorization: `Bearer ${process.env.SIE_API_KEY}` } : {}) },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: 'Draft a software delivery workflow. Return a single JSON object with name (<=80 chars), description (<=300 chars), retries (0–2), minutes (1–30), nodes, and edges. Each node has id (letters, digits, hyphens), type (trigger, agent, check, approval, pr), name, config (plain text), x and y (integers in 0–2400 and 0–1400). Start with one manual GitHub issue trigger. Agent config describes a coding task. Check config is shell commands to run offline. Approval config tells a maintainer what to review. PR is terminal and opens a draft only. Edges have from, to, port (next for trigger/agent/approval, pass or fail for check). Each output can have one edge. All nodes must be reachable, with no cycles. Position nodes left-to-right, at least 225px apart, and place branches on different rows. Never include credentials or commands that require them. Return JSON only.' },
          { role: 'user', content: prompt }
        ],
        max_completion_tokens: 4096
      }),
      signal: AbortSignal.timeout(45000)
    });
    if (!response.ok) throw new Error('Draft request failed.');
    const choice = (await response.json()).choices?.[0];
    if (choice?.finish_reason !== 'stop' || typeof choice.message?.content !== 'string') throw new Error('Incomplete draft.');
    const definition = JSON.parse(choice.message.content.trim().replace(/^```(?:json)?\s*|\s*```$/g, '')) as Workflow;
    const problems = validateWorkflow(definition);
    if (problems.length) return new NextResponse(`The assistant returned an invalid workflow. ${problems.join(' ')}`, { status: 422 });
    return NextResponse.json(definition);
  } catch {
    return new NextResponse('Unable to draft a workflow. Try again or add steps manually.', { status: 502 });
  }
}
