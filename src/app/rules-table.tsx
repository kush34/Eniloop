'use client';

import { useId, useRef, useState, type FormEvent } from 'react';
import type { Repository } from '../lib/github';
import type { ApprovedRule } from '../lib/rules';
import styles from './rules.module.css';

export function RulesTable({ initialRules, repository, csrf }: {
  initialRules: ApprovedRule[];
  repository: Repository;
  csrf?: string;
}) {
  const [rules, setRules] = useState(initialRules);
  const [pending, setPending] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean }>({ message: '' });

  const [adding, setAdding] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const addFormId = useId();
  const addButton = useRef<HTMLButtonElement>(null);
  const requestId = useRef<string | null>(null);

  async function addRule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!csrf || adding) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    requestId.current ??= crypto.randomUUID();
    const body = new URLSearchParams({
      action: 'add-manual',
      csrf,
      rule: requestId.current,
      repository: String(repository.id),
      title: String(fields.get('title')),
      trigger: String(fields.get('trigger')),
      instructions: String(fields.get('instructions')),
    });
    setAdding(true);
    setFeedback({ message: '' });

    try {
      const response = await fetch('/api/rules', { method: 'POST', body });
      if ([400, 403, 409].includes(response.status)) throw new Error(await response.text());
      if (!response.ok) throw new Error('Unable to add the rule. Try again.');
      const saved: ApprovedRule = await response.json();
      setRules(current => [saved, ...current.filter(rule => rule.id !== saved.id)]);
      requestId.current = null;
      form.reset();
      setShowAddForm(false);
      addButton.current?.focus();
      setFeedback({ message: `${saved.title} added. Turn it on when ready.` });
    } catch (error) {
      setFeedback({ message: error instanceof Error && !(error instanceof TypeError) ? error.message : 'Unable to add the rule. Try again.', error: true });
    } finally {
      setAdding(false);
    }
  }

  async function toggle(rule: ApprovedRule, enabled: boolean) {
    if (!csrf || pending.includes(rule.id)) return;
    setFeedback({ message: '' });
    setPending(current => [...current, rule.id]);
    setRules(current => current.map(item => item.id === rule.id ? { ...item, enabled } : item));

    try {
      const body = new URLSearchParams({ csrf, rule: rule.id, repository: String(repository.id),
        enabled: String(enabled), revision: String(rule.activation_revision) });
      const response = await fetch('/api/rules', { method: 'POST', body });
      if (response.status === 403 || response.status === 409) throw new Error(await response.text());
      if (!response.ok) throw new Error('Unable to save the rule. Try again.');
      const saved: Pick<ApprovedRule, 'enabled' | 'activation_revision'> = await response.json();
      setRules(current => current.map(item => item.id === rule.id ? { ...item, ...saved } : item));
      setFeedback({ message: `${rule.title} ${enabled ? 'enabled' : 'disabled'}.` });
    } catch (error) {
      setRules(current => current.map(item => item.id === rule.id ? rule : item));
      setFeedback({ message: error instanceof Error && !(error instanceof TypeError) ? error.message : 'Unable to save the rule. Try again.', error: true });
    } finally {
      setPending(current => current.filter(id => id !== rule.id));
    }
  }

  return <section className={`runs ${styles.rules}`} aria-label="Repository rules">
    <div className={styles.toolbar}>
      <p className="muted">{rules.filter(rule => rule.enabled).length} enabled · {repository.name}</p>
      <div className={styles.toolbarActions}>
        <details>
          <summary>How rules are added</summary>
          <p>Maintainers can add rules manually or approve a rule version after reviewing replay evidence from a run.</p>
        </details>
        {csrf && <button type="button" ref={addButton} aria-expanded={showAddForm} aria-controls={addFormId}
          onClick={() => setShowAddForm(open => !open)}>Add rule</button>}
      </div>
    </div>
    {csrf && <form id={addFormId} className={styles.addPanel} hidden={!showAddForm}
      onSubmit={addRule} onChange={() => { requestId.current = null; }}>
      <fieldset disabled={adding}>
        <label>Title<input name="title" required maxLength={120}/></label>
        <label>When it applies<input name="trigger" required maxLength={240}/></label>
        <label>Instructions<textarea name="instructions" required maxLength={4000} rows={4}/></label>
        <button type="submit">{adding ? 'Adding…' : 'Add rule'}</button>
      </fieldset>
    </form>}
    {rules.length === 0 ? <section className={styles.empty}>
      <h2>No rules yet</h2>
      <p>Rules for this repository will appear here.</p>
    </section> : <>
      {!csrf && <p className="muted">Repository maintainers can change whether a rule is enabled.</p>}
      <div className="table-scroll" role="region" aria-label="Repository rules table" tabIndex={0}>
        <table>
          <thead><tr><th scope="col">Rule</th><th scope="col">Applies to</th><th scope="col">Approval</th><th scope="col" className={styles.enabledCell}>Enabled</th></tr></thead>
          <tbody>{rules.map(rule => <tr key={rule.id}>
            <td>
              <strong>{rule.title}</strong>
              <small>{rule.source_run_id === null ? 'Manual · ' : `${rule.rule_key} · `}Version {rule.version}</small>
              <p className={styles.instructions}>{rule.instructions}</p>
            </td>
            <td>{rule.trigger}</td>
            <td>
              <details>
                <summary>{rule.source_run_id === null ? 'Manually added' : 'Approved'}</summary>
                {[rule, ...rule.earlier_approvals].map(approval => <div className={styles.approval} key={approval.version}>
                  <small>Version {approval.version} · {approval.approved_by} · <time dateTime={approval.approved_at}>{approval.approved_at.slice(0, 10)}</time></small>
                  {approval.source_run_id !== null && <>
                    <small>Source execution #{approval.source_run_id}</small>
                    <p className={styles.instructions}>{approval.replay_summary}</p>
                  </>}
                </div>)}
              </details>
            </td>
            <td className={styles.enabledCell}>{csrf ? <label className={styles.switchLabel}>
              {pending.includes(rule.id) ? 'Saving…' : rule.enabled ? 'On' : 'Off'}
              <input type="checkbox" role="switch" className={styles.switch} aria-label={`Enable ${rule.title}`}
                checked={rule.enabled} disabled={pending.includes(rule.id)} onChange={event => void toggle(rule, event.target.checked)}/>
            </label> : rule.enabled ? 'On' : 'Off'}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <p className="muted">Enablement changes preserve approval history. Applying rules to executions is pending.</p>
    </>}
    <p role="status" className={feedback.error ? undefined : 'success'}>{feedback.error ? '' : feedback.message}</p>
    {feedback.error && <p className="notice" role="alert">{feedback.message} <a href="/?tab=rules">Refresh Rules</a></p>}
  </section>;
}
