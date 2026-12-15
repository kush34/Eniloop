'use client';

import { useEffect } from 'react';
import { Button, ButtonLink, EmptyState } from '../components/ui';
import { reportClientError } from './telemetry';

/** Route-level recovery: the root layout (theme, telemetry, toasts) stays mounted. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    reportClientError({ kind: 'react-error', message: error.message || 'Unknown error', stack: error.stack, digest: error.digest });
  }, [error]);

  return <main style={{ display: 'grid', placeItems: 'center', minHeight: '100vh', padding: 'var(--space-6)' }}>
    <div role="alert" style={{ width: '100%', maxWidth: 520 }}>
      <EmptyState title="This screen failed to load" action={<div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
        <Button variant="primary" onClick={() => reset()}>Try again</Button>
        <ButtonLink href="/">Go to Home</ButtonLink>
      </div>}>
        The error was recorded. Try this screen again or return to Home.
      </EmptyState>
      {error.digest && <p style={{ margin: 0, color: 'var(--faint)', fontSize: 'var(--text-sm)', textAlign: 'center' }}>Reference: {error.digest}</p>}
    </div>
  </main>;
}
