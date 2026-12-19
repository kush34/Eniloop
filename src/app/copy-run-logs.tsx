'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '../components/ui';

export function CopyRunLogs({ logs, disabled, label = 'logs', showText = false }: { logs: string; disabled: boolean; label?: string; showText?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async () => {
    setCopied(false);
    setError(false);
    try {
      if (!navigator.clipboard) throw new Error('Clipboard access is unavailable.');
      await navigator.clipboard.writeText(logs);
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError(true);
    }
  };

  return <>
    <Button type="button" className={showText ? undefined : 'run-icon-btn'} onClick={copy} disabled={disabled} aria-label={`Copy ${label}`} title={copied ? 'Copied' : `Copy ${label}`}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{copied ? <path d="M5 12l5 5 9-10"/> : <><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/></>}</svg>
      {showText && (copied ? 'Copied' : 'Copy')}
    </Button>
    {error && <span role="alert">Unable to copy {label}. Check clipboard permissions and try again.</span>}
    {copied && <span className="sr-only" role="status">{label} copied to clipboard.</span>}
  </>;
}
