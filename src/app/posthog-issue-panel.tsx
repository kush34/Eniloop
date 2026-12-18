'use client';

import { useState, type RefObject } from 'react';
import { useRouter } from 'next/navigation';
import { ExternalLink, Play, X } from 'lucide-react';
import { BrandMark, Button, Notice } from '../components/ui';
import type { PostHogIssue } from '../worker/posthog/issues';
import type { IssueAssessment } from '../worker/posthog/classifier';

export type PostHogPage = { issues: PostHogIssue[]; hasMore: boolean; scope: string; repository: string; repositoryId: number; host: string; projectId: string };
/** `offset` is the PostHog page the issue came from; the server re-reads that page before assessing. */
export type PostHogError = PostHogIssue & { offset: number };

export async function callPostHog(csrf: string, body: Record<string, unknown>) {
  const response = await fetch('/api/posthog', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify(body) });
  if (!response.ok) throw Object.assign(new Error(await response.text()), { status: response.status });
  return response.json();
}

const verdicts = { suitable: 'Ready for a coding task', needs_context: 'Could use more detail', unsuitable: 'Probably not a code fix' };

export function PostHogIssuePanel({ error, source, csrf, closeRef, onClose }: { error: PostHogError; source: Omit<PostHogPage, 'issues' | 'hasMore'>; csrf: string; closeRef: RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const router = useRouter();
  const [result, setResult] = useState<{ assessment: IssueAssessment; repository: string; requestKey: string }>();
  const [context, setContext] = useState('');
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState<'assess' | 'start' | ''>('');
  const active = error.status === 'active';
  const url = `${source.host}/project/${source.projectId}/error_tracking/${encodeURIComponent(error.id)}`;

  async function assess() {
    setBusy('assess'); setFailure('');
    try {
      const response = await callPostHog(csrf, { action: 'classify', scope: source.scope, issueId: error.id, offset: error.offset });
      const requestKey = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('');
      setResult({ assessment: response.assessment, repository: response.repository, requestKey });
    } catch (err) { setFailure(err instanceof Error ? err.message : 'Unable to assess this error.'); }
    finally { setBusy(''); }
  }
  async function start() {
    if (!result) return;
    setBusy('start'); setFailure('');
    const { assessment, repository, requestKey } = result;
    const prompt = `Investigate and fix this PostHog error in ${repository}. Verify the fix with an appropriate test.\n\nPostHog issue: ${url}\nTitle: ${error.name}\nDescription: ${error.description}\n\nAssessment: ${assessment.reason}\nMissing context: ${assessment.missing.join(', ') || 'None listed'}${context.trim() ? `\n\nAdditional context: ${context.trim()}` : ''}`;
    const data = new FormData();
    for (const [name, value] of Object.entries({ csrf, repository: String(source.repositoryId), task: '1', posthog_issue: error.id, posthog_offset: String(error.offset), posthog_scope: source.scope, publish_task: '1', request_key: requestKey, prompt, response: 'json' })) data.set(name, value);
    try {
      const response = await fetch('/api/runs', { method: 'POST', body: data });
      if (!response.ok) throw new Error(await response.text() || 'Unable to start the task.');
      const { id } = await response.json();
      router.push(`/?tab=executions&run=${encodeURIComponent(id)}&repo=${source.repositoryId}&queued=${encodeURIComponent(id)}`);
    } catch (err) { setFailure(err instanceof Error ? err.message : 'Unable to start the task.'); setBusy(''); }
  }

  return <div className="ticket-overlay" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}><section className="ticket-panel" role="dialog" aria-modal="true" aria-labelledby="posthog-panel-title">
    <header className="ticket-panel-header"><div className="ticket-panel-top"><span aria-hidden="true" className="platform-badge platform-posthog"><BrandMark slug="posthog" mono size={16}/></span><span>PostHog · {error.name}</span><button ref={closeRef} aria-label="Close" onClick={onClose}><X size={18}/></button></div><h2 id="posthog-panel-title">{error.description || error.name}</h2><div className="ticket-panel-meta"><span className={`ticket-status ${active ? '' : 'closed'}`}>{active ? 'Open' : 'Closed'}</span>{error.firstSeen && <span>First seen {new Date(error.firstSeen).toLocaleString()}</span>}</div></header>
    <div className="ticket-panel-body">
      <section><h3>Assessment</h3>{result ? <div className="ticket-criteria"><strong>{verdicts[result.assessment.verdict]}</strong><p>{result.assessment.reason}</p><p>Complexity {result.assessment.complexity}/5 · Human input: {result.assessment.humanInput}</p>{result.assessment.missing.length > 0 && <p>Still missing: {result.assessment.missing.join(', ')}</p>}</div>
        : <div className="ticket-runs-empty"><span><Play size={16}/></span>{active ? 'Assess this error to check there’s enough to go on before starting a task.' : 'Reopen this error in PostHog to assess it and start a task.'}</div>}</section>
      {result && <label className="ticket-context">Anything to add?<textarea value={context} rows={5} maxLength={10000} onChange={event => setContext(event.target.value)} placeholder="Steps to reproduce, affected files, or how to check the fix"/></label>}
    </div>
    <footer className="ticket-panel-footer">
      <p className="ticket-run-note">{result ? 'The assessment is a suggestion. Review it before you start.' : `The error’s title and message are sent to the assessment model.`} Work runs on {result?.repository ?? source.repository}.</p>
      <div className="ticket-run-controls">{result ? <><Button size="md" disabled={!!busy} onClick={assess}>{busy === 'assess' ? 'Assessing…' : 'Assess again'}</Button><button className="tickets-primary" disabled={!!busy} onClick={start}><Play size={14} fill="currentColor"/>{busy === 'start' ? 'Starting…' : 'Start coding task'}</button></> : <button className="tickets-primary" disabled={!active || !!busy} onClick={assess}>{busy === 'assess' ? 'Assessing…' : 'Assess error'}</button>}</div>
      {failure && <Notice tone="danger" role="alert">{failure}</Notice>}
      <div className="ticket-footer-links"><a href={url} target="_blank" rel="noreferrer">View in PostHog <ExternalLink size={13}/></a></div>
    </footer>
  </section></div>;
}
