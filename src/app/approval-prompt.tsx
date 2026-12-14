'use client';

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import { approvalChoiceForKey, type ApprovalChoice } from '../lib/approval-choice';
import styles from './approval-prompt.module.css';

export function ApprovalPrompt({ question, disabled, retryAfterMs, confirmation, onDecision }: { question: string; disabled?: boolean; retryAfterMs?: number; confirmation?: boolean; onDecision: (choice: ApprovalChoice) => Promise<boolean> }) {
  const [choice, setChoice] = useState<ApprovalChoice>('yes');
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const sending = useRef(false), focused = useRef(false);
  const yes = useRef<HTMLButtonElement>(null), no = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (disabled || focused.current) return;
    focused.current = true;
    const active = document.activeElement;
    if (!(active instanceof HTMLTextAreaElement && active.value.trim())) yes.current?.focus();
  }, [disabled]);
  useEffect(() => {
    if (!sent || !retryAfterMs) return;
    const timer = window.setTimeout(() => setSent(false), retryAfterMs);
    return () => window.clearTimeout(timer);
  }, [sent, retryAfterMs]);
  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    const next = approvalChoiceForKey(event);
    if (!next || disabled || pending || sent) return;
    event.preventDefault(); setChoice(next); (next === 'yes' ? yes : no).current?.focus();
  }
  async function decide(answer: ApprovalChoice) {
    if (disabled || pending || sent || sending.current) return;
    sending.current = true; setPending(true);
    try { if (await onDecision(answer)) setSent(true); }
    finally { sending.current = false; setPending(false); }
  }
  return <section className={styles.prompt} aria-label="Permission request" aria-live="polite">
    <div className={styles.heading}><ShieldCheck size={16} aria-hidden="true"/><strong>{confirmation ? 'Confirmation requested' : 'Permission requested'}</strong></div>
    <pre className={styles.question}>{question}</pre>
    {sent ? <p className={styles.status} role="status">Decision sent. Waiting for the agent…</p> : <div className={styles.choices} onKeyDown={keyDown}>
      <button ref={yes} type="button" className={styles.choice} data-selected={choice === 'yes' || undefined} aria-pressed={choice === 'yes'} disabled={disabled || pending} onFocus={() => setChoice('yes')} onClick={() => void decide('yes')}><span className={styles.marker} aria-hidden="true">{choice === 'yes' ? '›' : ''}</span><span>{confirmation ? 'Yes' : 'Yes, allow'}</span></button>
      <button ref={no} type="button" className={styles.choice} data-selected={choice === 'no' || undefined} aria-pressed={choice === 'no'} disabled={disabled || pending} onFocus={() => setChoice('no')} onClick={() => void decide('no')}><span className={styles.marker} aria-hidden="true">{choice === 'no' ? '›' : ''}</span><span>{confirmation ? 'No' : 'No, deny'}</span></button>
    </div>}
    {!sent && <p className={styles.hint}>{disabled ? 'This request must be answered in the CLI or when the machine is online.' : '↑ ↓ choose · Enter confirm'}</p>}
  </section>;
}
