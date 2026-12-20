'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronRight, ExternalLink, Folder, Play, Terminal, X } from 'lucide-react';
import { BrandMark, Button, ButtonLink, Card, Notice, StatusPill, type Tone } from '../components/ui';
import { LoadingIndicator } from '../components/loading-indicator';
import { postHogInvestigationPrompt } from '../worker/posthog/evidence-text';
import type { PostHogIssue } from '../worker/posthog/issues';
import type { IssueAssessment } from '../worker/posthog/classifier';

export type PostHogPage = { issues: PostHogIssue[]; hasMore: boolean; scope: string; repository: string; repositoryId: number; host: string; projectId: string };
/** `offset` is the PostHog page the issue came from; the server re-reads that page before assessing. */
export type PostHogError = PostHogIssue & { offset: number };

async function postHogResponse(csrf: string, body: Record<string, unknown>, signal?: AbortSignal) {
  const response = await fetch('/api/posthog', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify(body), signal });
  if (!response.ok) throw Object.assign(new Error(await response.text()), { status: response.status });
  return response;
}

export async function callPostHog(csrf: string, body: Record<string, unknown>, signal?: AbortSignal) {
  return (await postHogResponse(csrf, body, signal)).json();
}

async function streamEvidence(response: Response, update: (evidence: string, complete: boolean) => void) {
  const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader();
  if (!reader) throw new Error('Exception evidence is unavailable.');
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const { evidence, complete } = JSON.parse(line) as { evidence: string; complete: boolean };
        update(evidence, complete);
        if (complete) return;
      }
    }
    throw new Error('Unable to finish loading exception evidence.');
  } finally {
    reader.releaseLock();
  }
}

const verdicts = { suitable: 'Ready for a coding task', needs_context: 'Could use more detail', unsuitable: 'Probably not a code fix' };
const verdictTones: Record<IssueAssessment['verdict'], Tone> = { suitable: 'success', needs_context: 'warning', unsuitable: 'neutral' };
const humanInputLabels = { none: 'None required', review: 'Review requested', required: 'Required' };

export function PostHogIssuePanel({ error, source, csrf, closeRef, onClose }: { error: PostHogError; source: Omit<PostHogPage, 'issues' | 'hasMore'>; csrf: string; closeRef: RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const router = useRouter();
  const [result, setResult] = useState<IssueAssessment>();
  const [details, setDetails] = useState<{ evidence?: string; failure?: string; pending?: boolean }>();
  const request = useRef<{ prompt: string; key: string } | null>(null);
  const [context, setContext] = useState('');
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState<'assess' | 'start' | ''>('');
  const active = error.status === 'active';
  const url = `${source.host}/project/${source.projectId}/error_tracking/${encodeURIComponent(error.id)}`;

  useEffect(() => {
    const controller = new AbortController();
    void postHogResponse(csrf, { action: 'details', stream: true, scope: source.scope, issueId: error.id, offset: error.offset }, controller.signal)
      .then(response => streamEvidence(response, (evidence, complete) => {
        if (!controller.signal.aborted) setDetails({ evidence, pending: !complete });
      }))
      .catch(err => {
        if (!controller.signal.aborted) setDetails(current => ({ evidence: current?.evidence, failure: err instanceof Error ? err.message : 'Unable to load exception evidence.' }));
      });
    return () => controller.abort();
  }, [csrf, error.id, error.offset, source.scope]);

  const replayUrls = [...new Set(details?.evidence?.split('\n').flatMap(line => {
    const match = /^PostHog replay: (https:\/\/(?:us|eu)\.posthog\.com\/project\/\d+\/replay\/[a-f0-9-]+)$/i.exec(line);
    return match?.[1] ? [match[1]] : [];
  }))];
  const ready = !!details && !details.pending;
  const prompt = ready && [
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

  return <div className="ticket-overlay" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}><section className="ticket-panel posthog-panel" role="dialog" aria-modal="true" aria-labelledby="posthog-panel-title">
    <header className="ticket-panel-header">
      <div className="ticket-panel-top">
        <span className="platform-badge platform-posthog"><BrandMark slug="posthog" mono size={16}/></span>
        <span>{error.description ? `PostHog · ${error.name}` : 'PostHog'}</span>
        <Button ref={closeRef} variant="ghost" size="sm" aria-label="Close" onClick={onClose}><X size={18} aria-hidden="true"/></Button>
      </div>
      <h2 id="posthog-panel-title">{error.description || error.name}</h2>
      <div className="ticket-panel-meta">
        <StatusPill tone={active ? 'success' : 'neutral'} solid>{active ? 'Open' : 'Closed'}</StatusPill>
        {error.firstSeen && <span>First seen <time dateTime={error.firstSeen}>{new Date(error.firstSeen).toLocaleString()}</time></span>}
        <ButtonLink variant="ghost" size="sm" href={url} external>View in PostHog <ExternalLink size={13} aria-hidden="true"/></ButtonLink>
      </div>
    </header>
    <div className="ticket-panel-body">
      {(result || busy === 'assess') && <Card className="posthog-assessment">
        <h3>Assessment</h3>
        {busy === 'assess' ? <LoadingIndicator label="Assessing error" compact/> : result && <>
          <StatusPill tone={verdictTones[result.verdict]} solid>{verdicts[result.verdict]}</StatusPill>
          <p>{result.reason}</p>
          <dl className="ticket-assessment-metrics">
            <div><dt>Human input</dt><dd>{humanInputLabels[result.humanInput]}</dd></div>
            <div><dt>Complexity</dt><dd>{result.complexity}/5</dd></div>
          </dl>
          {result.missing.length > 0 && <p><strong>{result.humanInput === 'required' ? 'Needs input' : 'To investigate'}</strong> {result.missing.join(', ')}</p>}
        </>}
      </Card>}
      <Card className="posthog-evidence">
        <div className="posthog-evidence-head"><Terminal size={16} aria-hidden="true"/><h3>Exception evidence</h3></div>
        <div className="posthog-evidence-body">
          {!details && <LoadingIndicator label="Loading stack traces" compact/>}
          {details?.evidence && <pre className="ticket-evidence">{details.evidence}</pre>}
          {details?.pending && <LoadingIndicator label="Resolving frames and loading replay links" compact/>}
          {details?.failure && <Notice tone="danger">{details.failure}</Notice>}
        </div>
        {details && !details.pending && !details.failure && <div className="posthog-replays">{replayUrls.length
          ? replayUrls.map((replay, index) => <ButtonLink key={replay} href={replay} external size="sm" variant="ghost">View replay{replayUrls.length > 1 ? ` ${index + 1}` : ''} <ExternalLink size={13} aria-hidden="true"/></ButtonLink>)
          : <span>No accessible recording for the sampled errors.</span>}</div>}
      </Card>
      {active && <label className="ticket-context">Investigation notes <textarea value={context} rows={4} maxLength={10000} onChange={event => setContext(event.target.value)} placeholder="Steps to reproduce, affected files, or how to check the fix"/></label>}
      {prompt && <details className="ui-card posthog-prompt"><summary><ChevronRight size={16} aria-hidden="true"/>Preview coding agent prompt</summary><pre className="ticket-evidence">{prompt}</pre></details>}
    </div>
    <footer className="ticket-panel-footer">
      <p className="posthog-repository"><Folder size={15} aria-hidden="true"/><span className="sr-only">Repository</span>{source.repository}</p>
      <p className="ticket-run-note">{active ? 'Assessment is optional.' : 'Reopen this error in PostHog to start an investigation.'}</p>
      {failure && <Notice tone="danger" role="alert">{failure}</Notice>}
      {active && <div className="posthog-actions"><Button disabled={!ready || !!busy} onClick={assess}>{busy === 'assess' ? 'Assessing…' : result ? 'Assess again' : 'Assess error'}</Button><Button variant="primary" disabled={!ready || !!busy} onClick={start}><Play size={14} aria-hidden="true"/>{busy === 'start' ? 'Starting…' : 'Investigate and fix'}</Button></div>}
    </footer>
  </section></div>;
}
