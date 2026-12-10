'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '../components/ui';

export function StopRun({ id, csrf, onChanged, iconOnly = false, disabled = false }: { id: string; csrf: string; onChanged?: () => void; iconOnly?: boolean; disabled?: boolean }) {
  const [state, setState] = useState<'idle' | 'stopping' | 'error'>('idle');
  const router = useRouter();
  async function stop() {
    setState('stopping');
    try {
      const body = new FormData();
      body.set('run', id);
      body.set('csrf', csrf);
      const response = await fetch('/api/runs/stop', { method: 'POST', body });
      if (!response.ok) throw new Error('Unable to stop the run. It may have already finished.');
      if (onChanged) onChanged();
      else router.refresh();
    } catch {
      setState('error');
    }
  }
  return <div className={iconOnly ? "run-stop-action" : undefined}>{iconOnly ? <Button type="button" className="run-icon-btn run-stop-button" onClick={stop} disabled={disabled || state === 'stopping'} aria-label={disabled ? 'Run finished' : state === 'stopping' ? 'Stopping run' : 'Stop run'} title={disabled ? 'Run finished' : state === 'stopping' ? 'Stopping…' : 'Stop run'}><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg></Button> : <button type="button" className="secondary" onClick={stop} disabled={disabled || state === 'stopping'}>{state === 'stopping' ? 'Stopping…' : 'Stop run'}</button>}{state === 'error' && <p className="notice" role="alert">Unable to stop the run. It may have already finished; refresh and try again.</p>}</div>;
}
