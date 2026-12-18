import { NextResponse, type NextRequest } from 'next/server';
import { canReviewRepository, config, equal, getSession } from '../../../lib/github';
import { captureServerEvent } from '../../../lib/posthog-server';
import { addManualRule, getRulesRepository, setRuleEnabled } from '../../../lib/rules';

const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

function ruleText(form: FormData, field: string, max: number) {
  const value = form.get(field);
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return trimmed.length <= max && !trimmed.includes('\0') ? trimmed : '';
}

export async function POST(request: NextRequest) {
  try {
    const { origin } = config();
    const session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || request.headers.get('origin') !== origin) {
      return new NextResponse('Sign in to manage rules.', { status: 403 });
    }
    const form = await request.formData().catch(() => null);
    if (!form || !equal(form.get('csrf'), session.csrf)) return new NextResponse('Refresh Rules and try again.', { status: 403 });

    const repo = await getRulesRepository(session.userId, session.token);
    if (!repo || String(repo.id) !== form.get('repository') || !await canReviewRepository(repo, session.token)) {
      return new NextResponse('Maintainer access to the selected repository is required.', { status: 403 });
    }

    const id = form.get('rule');
    if (form.get('action') === 'add-manual') {
      const title = ruleText(form, 'title', 120);
      const trigger = ruleText(form, 'trigger', 240);
      const instructions = ruleText(form, 'instructions', 4000);
      if (typeof id !== 'string' || !uuid.test(id) || !title || !trigger || !instructions) {
        return new NextResponse('Enter a title, when the rule applies, and instructions within the field limits.', { status: 400 });
      }
      const saved = await addManualRule(session.userId, repo, { id, title, trigger, instructions });
      if (!saved) return new NextResponse('The rule or repository changed. Refresh Rules and try again.', { status: 409 });
      captureServerEvent('rule_updated', session.userId, { action: 'add-manual' });
      return NextResponse.json(saved, { status: 201 });
    }

    const enabled = form.get('enabled');
    const revision = form.get('revision');
    if (typeof id !== 'string' || !uuid.test(id) ||
        (enabled !== 'true' && enabled !== 'false') || typeof revision !== 'string' ||
        !/^\d{1,10}$/.test(revision) || Number(revision) >= 2_147_483_647) {
      return new NextResponse('Invalid rule update.', { status: 400 });
    }
    const saved = await setRuleEnabled(session.userId, repo, id, enabled === 'true', Number(revision));
    if (!saved) return new NextResponse('The rule or repository changed. Refresh Rules and try again.', { status: 409 });
    captureServerEvent('rule_updated', session.userId, { action: 'toggle', enabled: enabled === 'true' });
    return NextResponse.json(saved);
  } catch {
    return new NextResponse('Unable to save the rule. Try again.', { status: 500 });
  }
}
