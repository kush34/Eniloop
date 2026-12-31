import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Square } from 'lucide-react';
import type { SessionView } from '../../shared/types';

export function Composer({ session, onSend, onCancel }: {
  session: SessionView;
  onSend: (text: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  const disabled = session.busy || Boolean(session.pendingPrompt);

  useEffect(() => { setText(''); }, [session.id]);
  useEffect(() => { if (!disabled) ref.current?.focus(); }, [session.id, disabled]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text]);

  const submit = () => {
    const value = text.trim();
    if (!value || disabled) return;
    onSend(value);
    setText('');
  };

  return (
    <div className="composer-area">
      <div className="composer">
        <textarea
          ref={ref}
          rows={1}
          value={text}
          disabled={disabled}
          placeholder={session.busy ? session.activity : session.pendingPrompt ? 'Answer the question above to continue…' : 'Message EniLoop…'}
          onChange={event => setText(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
          aria-label="Message EniLoop"
        />
        <div className="composer-bar">
          <span className="usage" title={session.usage.detail}>{session.usage.label || '\u00a0'}</span>
          <span className="hint">Enter to send · Shift+Enter newline · Shift+Tab mode</span>
          {session.busy ? (
            <button className="composer-btn stop" onClick={onCancel} title="Stop (Esc)" aria-label="Stop">
              <Square size={13} fill="currentColor" />
            </button>
          ) : (
            <button className="composer-btn send" onClick={submit} disabled={disabled || !text.trim()} title="Send (Enter)" aria-label="Send">
              <ArrowUp size={16} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
