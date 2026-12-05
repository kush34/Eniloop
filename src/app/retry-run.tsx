'use client';

import { useState } from 'react';
import { Button } from '../components/ui';

export function RetryRun({ id, finishedAt, csrf, onChanged }: { id: string; finishedAt: string; csrf: string; onChanged: () => void }) {
  const [state, setState] = useState<'idle' | 'pending' | 'queued' | 'error'>('idle');

  async function retry() {
    setState('pending');
    try {
      const body = new FormData();
      body.set('run', id);
      body.set('finished_at', finishedAt);
      body.set('csrf', csrf);
      const response = await fetch('/api/runs/retry', { method: 'POST', body });
      if (response.ok) setState('queued');
      else setState('error');
      if (response.ok || response.status === 409) onChanged();
    } catch {
      setState('error');
    }
  }

  return <div>
    <Button onClick={retry} disabled={state === 'pending' || state === 'queued'}>
      {state === 'pending' ? 'Queuing retry…' : state === 'queued' ? 'Retry queued' : 'Retry execution'}
    </Button>
    {state === 'error' && <p className="notice" role="alert">Unable to retry the execution. Refresh and try again.</p>}
  </div>;
}
