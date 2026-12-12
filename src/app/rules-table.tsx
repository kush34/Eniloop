'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { Repository } from '../lib/github';
import type { ApprovedRule } from '../lib/rules';
import styles from './rules.module.css';
import { usePagination } from '../components/pagination';
import { Button, EmptyState, Notice, PageHeader, StatusPill, Tabs, Tag, Toggle } from '../components/ui';

export function RulesTable({ initialRules, repository, csrf }: {
  initialRules: ApprovedRule[];
  repository: Repository;
  csrf?: string;
}) {
  const [rules, setRules] = useState(initialRules);
  const [pending, setPending] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean }>({ message: '' });

  const [tab, setTab] = useState<'all' | 'enabled' | 'feedback'>('all');
  const [adding, setAdding] = useState(false);
  const requestsInFlight = useRef(false);
  requestsInFlight.current = adding || pending.length > 0;
  useEffect(() => { if (!requestsInFlight.current) setRules(initialRules); }, [initialRules]);
  const [showAddForm, setShowAddForm] = useState(false);
  const addFormId = useId();
  const addButton = useRef<HTMLButtonElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const requestId = useRef<string | null>(null);

  useEffect(() => { if (showAddForm) titleInput.current?.focus(); }, [showAddForm]);

  function closeAddForm() {
    setShowAddForm(false);
    addButton.current?.focus();
  }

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

  const shown = rules.filter(rule => tab === 'all' || (tab === 'enabled' ? rule.enabled : rule.source_run_id !== null));
  const { items: paged, control: pager } = usePagination(shown, tab);
  return <div className={styles.layout} data-panel-open={showAddForm}>
  <section className={styles.rules} aria-label="Repository rules">
    <PageHeader title="Rules" description={`Instructions the agent follows on ${repository.name}. Approved feedback adds new ones.`}
      actions={csrf ? <Button variant="primary" ref={addButton} aria-expanded={showAddForm} aria-controls={addFormId} onClick={() => setShowAddForm(open => !open)}>Add rule</Button> : undefined}/>
    <Tabs label="Rule filter" value={tab} onChange={setTab} items={[
      { id: 'all', label: 'All', count: rules.length },
      { id: 'enabled', label: 'Enabled', count: rules.filter(rule => rule.enabled).length },
      { id: 'feedback', label: 'From feedback', count: rules.filter(rule => rule.source_run_id !== null).length },
    ]}/>
    {!csrf && rules.length > 0 && <p className="muted">Repository maintainers can change whether a rule is enabled.</p>}
    {shown.length === 0 ? <EmptyState title={rules.length ? 'No rules in this view' : 'No rules yet'}>{rules.length ? 'Try another tab.' : 'Rules for this repository will appear here.'}</EmptyState>
      : <><ul className={styles.list}>{paged.map(rule => <li key={rule.id} className={styles.rule}>
        <div className={styles.ruleMain}>
          <div className={styles.ruleMeta}><Tag>{rule.rule_key}</Tag><span>v{rule.version}</span><span>{rule.source_run_id === null ? 'Added manually' : `From run #${rule.source_run_id}`}</span></div>
          <div className={styles.ruleTitle}>{rule.title}</div>
          <div className={styles.ruleApplies}>Applies when {rule.trigger}</div>
          <p className={styles.instructions}>{rule.instructions}</p>
          <details className={styles.history}><summary>History</summary>
            {[rule, ...rule.earlier_approvals].map(approval => <div className={styles.approval} key={approval.version}>
              <small>Version {approval.version} · {approval.approved_by} · <time dateTime={approval.approved_at}>{approval.approved_at.slice(0, 10)}</time></small>
              {approval.source_run_id !== null && <><small>Source execution #{approval.source_run_id}</small><p className={styles.instructions}>{approval.replay_summary}</p></>}
            </div>)}
          </details>
        </div>
        <div className={styles.ruleSwitch}>
          {csrf ? <label className={styles.switchLabel}>{pending.includes(rule.id) ? 'Saving…' : rule.enabled ? 'On' : 'Off'}
            <Toggle label={`Enable ${rule.title}`} checked={rule.enabled} disabled={pending.includes(rule.id)} onChange={event => void toggle(rule, event.target.checked)}/></label>
            : <StatusPill tone={rule.enabled ? 'success' : 'neutral'}>{rule.enabled ? 'On' : 'Off'}</StatusPill>}
        </div>
      </li>)}</ul>{pager}</>}
    <div className={styles.info}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h0"/></svg>
      <div>Rules come from you or from approved feedback on a run. Turning a rule on or off keeps its approval history. Applying rules to executions is pending.</div></div>
    <p role="status" className={feedback.error ? undefined : 'success'}>{feedback.error ? '' : feedback.message}</p>
    {feedback.error && !showAddForm && <Notice tone="danger" role="alert">{feedback.message} <a href="/?tab=rules">Refresh Rules</a></Notice>}
  </section>
  {csrf && <aside id={addFormId} className={styles.addPanel} hidden={!showAddForm} aria-labelledby={`${addFormId}-title`}
    onKeyDown={event => { if (event.key === 'Escape' && !adding) closeAddForm(); }}>
    <div className={styles.panelHeader}>
      <div><p>Repository rules</p><h2 id={`${addFormId}-title`}>Add rule</h2></div>
      <button type="button" className={styles.closePanel} aria-label="Close add rule panel" disabled={adding} onClick={closeAddForm}>×</button>
    </div>
    <form className={styles.addForm} onSubmit={addRule} onChange={() => { requestId.current = null; }}>
      <fieldset disabled={adding}>
        <p className={styles.panelDescription}>Add instructions for the agent to follow on future runs.</p>
        <label>Title<input ref={titleInput} name="title" required maxLength={120}/></label>
        <label>When it applies<input name="trigger" required maxLength={240}/></label>
        <label>Instructions<textarea name="instructions" required maxLength={4000} rows={6}/></label>
        {feedback.error && <Notice tone="danger" role="alert">{feedback.message}</Notice>}
        <div className={styles.panelActions}><Button type="button" onClick={closeAddForm}>Cancel</Button><Button type="submit" variant="primary">{adding ? 'Adding…' : 'Add rule'}</Button></div>
      </fieldset>
    </form>
  </aside>}
  </div>;
}
