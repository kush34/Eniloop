'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export function StopRun({ id, csrf, onChanged }: { id: string; csrf: string; onChanged?: () => void }) {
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
  return <div><button type="button" className="secondary" onClick={stop} disabled={state === 'stopping'}>{state === 'stopping' ? 'Stopping…' : 'Stop run'}</button>{state === 'error' && <p className="notice" role="alert">Unable to stop the run. It may have already finished; refresh and try again.</p>}</div>;
}
