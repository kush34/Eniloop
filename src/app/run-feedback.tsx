import { ExecutionForm, ExecutionLink } from './execution-cache';
import type { ExecutionProposals as Proposals, ExecutionRun as Run } from '../lib/execution-data';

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

export function RunFeedback({ run, proposals, selected, csrf, repositoryId }: { run: Run; proposals: Proposals; selected?: string; csrf?: string; repositoryId?: number }) {
  const repositoryParam = repositoryId ? `&repo=${repositoryId}` : '';
  if (!run.feedback_run) return null;
  const excerpts = excerptsOf(run.feedback_excerpts);
  const commit = run.feedback_commit && /^[0-9a-f]{40}$/.test(run.feedback_commit) ? run.feedback_commit : null;
  const shown = proposals?.find(item => String(item.version) === selected) ?? proposals?.[0];
  return <section id="feedback" className="workflow-feedback">
    <h2>Feedback &amp; improvement</h2>
    <h3 id="linked-feedback">Linked feedback</h3>
    <p>Continues <ExecutionLink href={`/?tab=executions&run=${run.feedback_run}${repositoryParam}`}>run #{run.feedback_run}</ExecutionLink>.</p>
    {(run.feedback_author || run.feedback_submitted_by) && <p>{run.feedback_author && `Feedback from ${run.feedback_author}`}{run.feedback_submitted_by && run.feedback_author !== run.feedback_submitted_by && `${run.feedback_author ? ' · ' : ''}Submitted by ${run.feedback_submitted_by}`}</p>}
    {run.feedback_notes && <p>{run.feedback_notes}</p>}
    <p className="muted">Source: {run.feedback_url?.startsWith('https://github.com/') ? <a href={run.feedback_url} target="_blank" rel="noreferrer">{run.feedback_url}</a> : 'unknown'} · Affected commit: {commit ? <code>{commit.slice(0, 7)}</code> : 'unknown'}</p>
    {excerpts.length > 0 && <ul>{excerpts.map((excerpt, index) => <li key={index}>
      {excerpt.path && <p className="muted"><code>{excerpt.path}{excerpt.line ? `:${excerpt.line}` : ''}</code></p>}
      <p>{excerpt.body}</p>
    </li>)}</ul>}
    <div id="proposal" className="workflow-proposal">
      <h3>Proposed improvement</h3>
      {!proposals ? <p className="notice" role="alert">Unable to load the proposal. Refresh to try again.</p>
        : !shown ? <p className="muted">No proposal yet.</p>
        : <>
          <p><strong>Version {shown.version}</strong> <span className="muted">· Saved {new Date(shown.created_at).toLocaleString()}{shown.version === proposals[0].version ? ' · Latest' : ''}</span></p>
          {shown.rule_title ? <><h4>{shown.rule_title}</h4><p>{shown.rule_instructions}</p></> : <p className="notice">This older proposal has no rule change and cannot be approved.</p>}
          {shown.test_path && <><p>File: <code>{shown.test_path}</code></p>
          <p>Command: <code>{shown.test_command}</code></p>
          <p>Expected failure: {shown.expected_failure || 'Not specified; replay cannot verify this test.'}</p>
          <pre><code>{shown.test_code}</code></pre></>}
          {shown.rationale && <p>{shown.rationale}</p>}
          {shown.pending && <p>Replay queued or running.</p>}
          {shown.replay && <div><p>Replay: <strong>{shown.replay.result.replaceAll('_', ' ')}</strong>{shown.stale && ' · Out of date'}</p>
            {shown.cases.map(item => <details key={item.case_name}><summary>{item.case_name}: {item.result.replaceAll('_', ' ')} · {item.commit_sha ?? 'unknown'}</summary><p>Command: <code>{item.command}</code> · Exit: {item.exit_code ?? 'unknown'}</p><pre>{item.output}</pre></details>)}
          </div>}
          {shown.decision && <p>{shown.decision.decision} by {shown.decision.decided_by} · {new Date(shown.decision.decided_at).toLocaleString()}{shown.decision.reason && ` · ${shown.decision.reason}`}</p>}
          {csrf && !shown.decision && shown.version === proposals[0].version && ['completed', 'failed', 'stopped'].includes(run.status) && <>
            {shown.test_path && <ExecutionForm action="/api/runs/proposal"><input type="hidden" name="csrf" value={csrf}/><input type="hidden" name="run" value={run.id}/><input type="hidden" name="version" value={shown.version}/><button name="action" value="replay" disabled={shown.pending || !shown.expected_failure}>Run replay</button></ExecutionForm>}
            <ExecutionForm action="/api/runs/proposal"><input type="hidden" name="csrf" value={csrf}/><input type="hidden" name="run" value={run.id}/><input type="hidden" name="version" value={shown.version}/><button name="action" value="approve" disabled={!shown.rule_title || !shown.rule_instructions || shown.pending || (!!shown.test_path && (!shown.replay || shown.stale || shown.replay.result !== 'reproduced'))}>Approve rule</button></ExecutionForm>
            <ExecutionForm action="/api/runs/proposal"><input type="hidden" name="csrf" value={csrf}/><input type="hidden" name="run" value={run.id}/><input type="hidden" name="version" value={shown.version}/><label>Reason for rejection <input name="reason" maxLength={1000} required/></label><button name="action" value="reject">Reject</button></ExecutionForm>
          </>}
          {proposals.length > 1 && <p className="muted">Other versions: {proposals.filter(item => item !== shown).map((item, index) => <span key={item.version}>{index > 0 && ', '}<ExecutionLink href={`/?tab=executions&run=${run.id}&proposal=${item.version}${repositoryParam}#proposal`}>v{item.version}</ExecutionLink></span>)}</p>}
        </>}
    </div>
  </section>;
}
