'use client';

import { useEffect } from 'react';
import { reportClientError } from './telemetry';

const accent = '#e8855b';

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    reportClientError({ kind: 'react-error', message: error.message || 'Unknown error', stack: error.stack, digest: error.digest });
  }, [error]);

  return <html lang="en" data-theme="dark"><body style={{ margin: 0, minHeight: '100vh', background: '#111112', color: '#f5f3f0', fontFamily: 'Inter, system-ui, sans-serif', display: 'grid', placeItems: 'center' }}>
    <main style={{ maxWidth: 520, padding: 32 }}>
      <p style={{ color: accent, fontSize: 12, letterSpacing: '0.08em', textTransform: 'uppercase', margin: '0 0 12px' }}>Application error</p>
      <h1 style={{ fontSize: 28, lineHeight: 1.2, margin: '0 0 12px' }}>Eniloop hit an unexpected error.</h1>
      <p style={{ color: '#a8a29e', lineHeight: 1.6, margin: '0 0 24px' }}>The error was recorded. Reload the page to continue.</p>
      <div style={{ display: 'flex', gap: 12 }}>
        <button type="button" onClick={() => location.reload()} style={{ background: accent, color: '#1b0e08', border: 0, borderRadius: 8, padding: '10px 16px', font: 'inherit', fontWeight: 600, cursor: 'pointer' }}>Reload</button>
        <button type="button" onClick={() => reset()} style={{ background: 'transparent', color: '#f5f3f0', border: '1px solid #2e2e31', borderRadius: 8, padding: '10px 16px', font: 'inherit', cursor: 'pointer' }}>Try again</button>
        <a href="/" style={{ background: 'transparent', color: '#f5f3f0', border: '1px solid #2e2e31', borderRadius: 8, padding: '10px 16px', font: 'inherit', textDecoration: 'none' }}>Go to Home</a>
      </div>
      {error.digest && <p style={{ color: '#78716c', fontSize: 12, marginTop: 24 }}>Reference: {error.digest}</p>}
    </main>
  </body></html>;
}
