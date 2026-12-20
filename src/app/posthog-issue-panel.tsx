'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { useRouter } from 'next/navigation';
import { ExternalLink, Play, X } from 'lucide-react';
import { BrandMark, Button, Notice } from '../components/ui';
import { postHogInvestigationPrompt } from '../worker/posthog/evidence-text';
import type { PostHogIssue } from '../worker/posthog/issues';
import type { IssueAssessment } from '../worker/posthog/classifier';

export type PostHogPage = { issues: PostHogIssue[]; hasMore: boolean; scope: string; repository: string; repositoryId: number; host: string; projectId: string };
/** `offset` is the PostHog page the issue came from; the server re-reads that page before assessing. */
export type PostHogError = PostHogIssue & { offset: number };

export async function callPostHog(csrf: string, body: Record<string, unknown>, signal?: AbortSignal) {
  const response = await fetch('/api/posthog', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify(body), signal });
  if (!response.ok) throw Object.assign(new Error(await response.text()), { status: response.status });
  return response.json();
}

const verdicts = { suitable: 'Ready for a coding task', needs_context: 'Could use more detail', unsuitable: 'Probably not a code fix' };
const humanInputLabels = { none: 'None required', review: 'Review requested', required: 'Required' };

export function PostHogIssuePanel({ error, source, csrf, closeRef, onClose }: { error: PostHogError; source: Omit<PostHogPage, 'issues' | 'hasMore'>; csrf: string; closeRef: RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const router = useRouter();
  const [result, setResult] = useState<IssueAssessment>();
  const [details, setDetails] = useState<{ evidence?: string; failure?: string }>();
  const request = useRef<{ prompt: string; key: string } | null>(null);
  const [context, setContext] = useState('');
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState<'assess' | 'start' | ''>('');
  const active = error.status === 'active';
  const url = `${source.host}/project/${source.projectId}/error_tracking/${encodeURIComponent(error.id)}`;

  useEffect(() => {
    const controller = new AbortController();
    void callPostHog(csrf, { action: 'details', scope: source.scope, issueId: error.id, offset: error.offset }, controller.signal)
      .then(response => { if (!controller.signal.aborted) setDetails({ evidence: response.issue.evidence }); })
      .catch(err => { if (!controller.signal.aborted) setDetails({ failure: err instanceof Error ? err.message : 'Unable to load exception evidence.' }); });
    return () => controller.abort();
  }, [csrf, error.id, error.offset, source.scope]);

  const replayUrls = [...new Set(details?.evidence?.split('\n').flatMap(line => {
    const match = /^PostHog replay: (https:\/\/(?:us|eu)\.posthog\.com\/project\/\d+\/replay\/[a-f0-9-]+)$/i.exec(line);
    return match?.[1] ? [match[1]] : [];
  }))];
  const prompt = details && [
    postHogInvestigationPrompt({ ...error, url, evidence: details.evidence }, source.repository),
    result && `Assessment (advisory): ${JSON.stringify(result.reason)}\nOpen questions: ${JSON.stringify(result.missing)}`,
    context.trim() && `Requester notes:\n${context.trim()}`,
  ].filter(Boolean).join('\n\n');

  async function assess() {
    setBusy('assess');
    setResult(undefined);
    setFailure('');
    try {
      const response = await callPostHog(csrf, { action: 'classify', scope: source.scope, issueId: error.id, offset: error.offset });
      setDetails({ evidence: response.issue.evidence });
      setResult(response.assessment);
    } catch (err) { setFailure(err instanceof Error ? err.message : 'Unable to assess this error.'); }
    finally { setBusy(''); }
  }
  async function start() {
    if (!active || !prompt) return;
    setBusy('start'); setFailure('');
    if (request.current?.prompt !== prompt) {
      const key = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('');
      request.current = { prompt, key };
    }
    const requestKey = request.current.key;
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
      {(result || busy === 'assess') && <section aria-labelledby="posthog-assessment-title">
        <h3 id="posthog-assessment-title">Assessment</h3>
        {busy === 'assess' ? <p role="status">Assessing error…</p> : result && <div className="ticket-criteria">
          <strong>{verdicts[result.verdict]}</strong>
          <dl className="ticket-assessment-metrics">
            <div data-human-input={result.humanInput}><dt>Human input</dt><dd>{humanInputLabels[result.humanInput]}</dd></div>
            <div><dt>Complexity</dt><dd>{result.complexity}/5</dd></div>
          </dl>
          <p>{result.reason}</p>
          {result.missing.length > 0 && <p>{result.humanInput === 'required' ? 'Needs input' : 'To investigate'}: {result.missing.join(', ')}</p>}
        </div>}
      </section>}
      <section>
        <h3>Exception evidence</h3>
        {!details ? <p role="status">Loading stack traces and replay links…</p>
          : details.failure ? <Notice tone="danger">{details.failure}</Notice>
          : <>
            <div className="ticket-footer-links">{replayUrls.length ? replayUrls.map((replay, index) => <a key={replay} href={replay} target="_blank" rel="noreferrer">View replay{replayUrls.length > 1 ? ` ${index + 1}` : ''} in PostHog <ExternalLink size={13}/></a>) : <span>No accessible recording for the sampled errors.</span>}</div>
            {details.evidence && <pre className="ticket-evidence">{details.evidence}</pre>}
          </>}
      </section>
      {prompt && <details><summary>Preview coding agent prompt</summary><pre className="ticket-evidence">{prompt}</pre></details>}
      {active && <label className="ticket-context">Anything to add?<textarea value={context} rows={5} maxLength={10000} onChange={event => setContext(event.target.value)} placeholder="Steps to reproduce, affected files, or how to check the fix"/></label>}
    </div>
    <footer className="ticket-panel-footer">
      <p className="ticket-run-note">{active ? 'Assessment is optional. The agent can start with the evidence shown here.' : 'Reopen this error in PostHog to start an investigation.'} Work runs on {source.repository}.</p>
      {active && <div className="ticket-run-controls"><Button size="md" disabled={!details || !!busy} onClick={assess}>{busy === 'assess' ? 'Assessing…' : result ? 'Assess again' : 'Assess error'}</Button><button className="tickets-primary" disabled={!details || !!busy} onClick={start}><Play size={14} fill="currentColor"/>{busy === 'start' ? 'Starting…' : 'Start investigation'}</button></div>}
      {failure && <Notice tone="danger" role="alert">{failure}</Notice>}
      <div className="ticket-footer-links"><a href={url} target="_blank" rel="noreferrer">View in PostHog <ExternalLink size={13}/></a></div>
    </footer>
  </section></div>;
}
