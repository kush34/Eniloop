'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export function RunPoller({ quiet = false }: { quiet?: boolean }) {
  const router = useRouter();
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible') router.refresh(); };
    const timer = window.setInterval(refresh, 10000);
    document.addEventListener('visibilitychange', refresh);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [router]);
  return quiet ? null : <span className="muted">Updates automatically</span>;
}
