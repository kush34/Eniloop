'use client';

import { useState } from 'react';
import { Button } from '../components/ui';

export function CopyRunLogs({ logs, disabled }: { logs: string; disabled: boolean }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState(false);

  const copy = async () => {
    setCopied(false);
    setError(false);
    try {
      if (!navigator.clipboard) throw new Error('Clipboard access is unavailable.');
      await navigator.clipboard.writeText(logs);
      setCopied(true);
    } catch {
      setError(true);
    }
  };

  return <>
    <Button className="ui-btn-md" onClick={copy} disabled={disabled}>{copied ? 'Logs copied' : 'Copy logs'}</Button>
    {error && <span role="alert">Unable to copy logs. Check clipboard permissions and try again.</span>}
    {copied && <span className="sr-only" role="status">Run logs copied to clipboard.</span>}
  </>;
}
