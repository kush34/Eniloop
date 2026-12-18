'use client';

import { useEffect, useState, type ReactNode } from 'react';
import './logo-stack.css';

export type StackLogo = { id: string; label: string; logo: ReactNode; className?: string };

/** Overlapping round logos, like an avatar group. Each logo runs its own timer and swaps places with its neighbour, so they move at different times. */
export function LogoStack({ logos, interval = 2600 }: { logos: StackLogo[]; interval?: number }) {
  const ids = logos.map(item => item.id).join();
  const [order, setOrder] = useState(() => logos.map(item => item.id));
  useEffect(() => {
    const list = ids.split(',');
    setOrder(list);
    if (list.length < 2 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timers = list.map((id, index) => window.setInterval(() => setOrder(current => {
      const from = current.indexOf(id);
      const next = [...current];
      const to = (from + 1) % next.length;
      [next[from], next[to]] = [next[to], next[from]];
      return next;
    }), interval + index * 900 + (index % 2) * 400));
    return () => timers.forEach(window.clearInterval);
  }, [ids, interval]);
  const count = logos.length;
  const label = logos.map(item => item.label).join(', ');
  return <span className="logo-stack" role="img" aria-label={label} title={label} style={{ '--count': count } as React.CSSProperties}>
    {logos.map(item => {
      const slot = Math.max(0, order.indexOf(item.id));
      return <span key={item.id} className={`logo-stack-disc${item.className ? ` ${item.className}` : ''}`} style={{ '--slot': slot, zIndex: count - slot } as React.CSSProperties}>{item.logo}</span>;
    })}
  </span>;
}
