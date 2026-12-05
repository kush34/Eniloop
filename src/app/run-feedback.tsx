import Link from 'next/link';
import type { getProposals, getRuns } from '../lib/runs';

type Run = Awaited<ReturnType<typeof getRuns>>[number];
type Proposals = Awaited<ReturnType<typeof getProposals>> | null;

// Server-written snapshot data, checked anyway so a malformed row cannot break the page.
function excerptsOf(value: unknown): { body: string; path?: string; line?: number }[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    if (typeof item !== 'object' || !item) return [];
    const { body, path, line } = item as { body?: unknown; path?: unknown; line?: unknown };
    if (typeof body !== 'string' || !body) return [];
    return [{ body, ...(typeof path === 'string' && path ? { path, ...(typeof line === 'number' ? { line } : {}) } : {}) }];
  });
}

export function RunFeedback({ run, proposals, selected }: { run: Run; proposals: Proposals; selected?: string }) {
  if (!run.feedback_run) return null;
  const excerpts = excerptsOf(run.feedback_excerpts);
  const commit = run.feedback_commit && /^[0-9a-f]{40}$/.test(run.feedback_commit) ? run.feedback_commit : null;
  const shown = proposals?.find(item => String(item.version) === selected) ?? proposals?.[0];
  return <section id="feedback" className="workflow-feedback">
    <h2>Feedback &amp; improvement</h2>
    <h3 id="linked-feedback">Linked feedback</h3>
    <p>Continues <Link href={`/?tab=executions&run=${run.feedback_run}`}>run #{run.feedback_run}</Link>.</p>
    {run.feedback_notes && <p>{run.feedback_notes}</p>}
    <p className="muted">Source: {run.feedback_url?.startsWith('https://github.com/') ? <a href={run.feedback_url} target="_blank" rel="noreferrer">{run.feedback_url}</a> : 'unknown'} · Affected commit: {commit ? <code>{commit.slice(0, 7)}</code> : 'unknown'}</p>
    {excerpts.length > 0 && <ul>{excerpts.map((excerpt, index) => <li key={index}>
      {excerpt.path && <p className="muted"><code>{excerpt.path}{excerpt.line ? `:${excerpt.line}` : ''}</code></p>}
      <p>{excerpt.body}</p>
    </li>)}</ul>}
    <div id="proposal" className="workflow-proposal">
      <h3>Proposed regression test</h3>
      {!proposals ? <p className="notice" role="alert">Unable to load the proposal. Refresh to try again.</p>
        : !shown ? <p className="muted">No proposal yet. The agent saves one when it writes a regression test for this feedback.</p>
        : <>
          <p><strong>Version {shown.version}</strong> <span className="muted">· Saved {new Date(shown.created_at).toLocaleString()}{shown.version === proposals[0].version ? ' · Latest' : ''}</span></p>
          <p>File: <code>{shown.test_path}</code></p>
          <p>Command: <code>{shown.test_command}</code></p>
          {shown.rationale && <p>{shown.rationale}</p>}
          <pre><code>{shown.test_code}</code></pre>
          {proposals.length > 1 && <p className="muted">Other versions: {proposals.filter(item => item !== shown).map((item, index) => <span key={item.version}>{index > 0 && ', '}<Link href={`/?tab=executions&run=${run.id}&proposal=${item.version}#proposal`}>v{item.version}</Link></span>)}</p>}
        </>}
    </div>
  </section>;
}
