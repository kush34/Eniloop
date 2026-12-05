'use client';

import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { StatusPill, Tag } from '../components/ui';
import type { IssueSummary } from '../lib/github';

const token = /(#\d+|@[\w./-]+)/g;
const age = (iso: string) => {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  return !iso || Number.isNaN(days) ? '' : days < 1 ? 'today' : days === 1 ? '1 day ago' : `${days} days ago`;
};

function IssueCard({ issue, repository }: { issue: IssueSummary; repository: string }) {
  return <div className="issue-card" role="tooltip">
    <div className="issue-card-top"><span>{repository} · #{issue.number}</span><StatusPill tone={issue.state === 'open' ? 'success' : 'neutral'}>{issue.state === 'open' ? 'Open' : 'Closed'}</StatusPill></div>
    <strong>{issue.title}</strong>
    {issue.body && <p>{issue.body}</p>}
    {!!issue.labels.length && <div className="issue-card-labels">{issue.labels.map(label => <Tag key={label}>{label}</Tag>)}</div>}
    <div className="issue-card-foot"><span>{issue.created && `Opened ${age(issue.created)}`}{issue.author && ` by ${issue.author}`}</span><span>{issue.runs} run{issue.runs === 1 ? '' : 's'}</span></div>
  </div>;
}

/** A textarea with `#issue` and `@file` tokens highlighted as chips; hovering an issue chip shows its details. */
export function ComposerField({ value, onChange, onSubmit, issues, repository, disabled, placeholder, id, describedBy }: {
  value: string; onChange: (value: string) => void; onSubmit: () => void; issues: IssueSummary[]; repository: string; disabled?: boolean; placeholder?: string; id: string; describedBy?: string;
}) {
  const field = useRef<HTMLTextAreaElement>(null), mirror = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [caret, setCaret] = useState(0);
  const [picked, setPicked] = useState(0);
  const byNumber = new Map(issues.map(issue => [issue.number, issue]));

  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 280)}px`;
    if (mirror.current) mirror.current.scrollTop = el.scrollTop;
  }, [value]);

  // "#12" typed at the caret opens the issue list.
  const query = /(?:^|\s)#(\w*)$/.exec(value.slice(0, caret));
  const options = query ? issues.filter(issue => `${issue.number} ${issue.title}`.toLowerCase().includes(query[1].toLowerCase())).slice(0, 6) : [];
  function choose(issue: IssueSummary) {
    const start = caret - (query?.[1].length ?? 0) - 1;
    const next = `${value.slice(0, start)}#${issue.number} ${value.slice(caret)}`;
    onChange(next);
    requestAnimationFrame(() => { const at = start + String(issue.number).length + 2; field.current?.setSelectionRange(at, at); field.current?.focus(); });
  }
  function key(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (options.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) { event.preventDefault(); setPicked(current => (current + (event.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length); return; }
    if (options.length && (event.key === 'Enter' || event.key === 'Tab')) { event.preventDefault(); choose(options[picked % options.length]); return; }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); onSubmit(); }
  }
  const parts = value.split(token);
  const hoverIssue = hover !== null ? byNumber.get(Number(parts[hover]?.slice(1))) : undefined;
  return <div className="composer-field">
    <textarea ref={field} id={id} rows={2} value={value} disabled={disabled} placeholder={placeholder} aria-describedby={describedBy} spellCheck={false}
      onChange={event => { onChange(event.target.value); setCaret(event.target.selectionStart); setPicked(0); }}
      onSelect={event => setCaret(event.currentTarget.selectionStart)} onKeyDown={key} onScroll={event => { if (mirror.current) mirror.current.scrollTop = event.currentTarget.scrollTop; }}/>
    <div className="composer-mirror" ref={mirror} aria-hidden="true">{parts.map((part, index) => {
      if (index % 2 === 0) return part;
      const issue = part[0] === '#' ? byNumber.get(Number(part.slice(1))) : undefined;
      if (part[0] === '#') return <span key={index} className={`chip chip-issue${hover === index ? ' chip-active' : ''}`} onMouseEnter={() => issue && setHover(index)} onMouseLeave={() => setHover(null)} onClick={() => field.current?.focus()}>{part}</span>;
      return <span key={index} className="chip chip-file">{part}</span>;
    })}{'\n'}</div>
    {hoverIssue && <IssueCard issue={hoverIssue} repository={repository}/>}
    {!!options.length && <ul className="composer-suggest" role="listbox" aria-label="Issues">{options.map((issue, index) => <li key={issue.number} role="option" aria-selected={index === picked % options.length} onMouseDown={event => { event.preventDefault(); choose(issue); }}><b>#{issue.number}</b> {issue.title}</li>)}</ul>}
  </div>;
}
