import { LoaderCircle } from 'lucide-react';

export function LoadingIndicator({ label = 'Loading', compact = false }: { label?: string; compact?: boolean }) {
  return <div className={`loading-indicator${compact ? ' loading-indicator-compact' : ''}`} role="status" aria-live="polite">
    <LoaderCircle size={20} className="loading-indicator-icon" aria-hidden="true"/>
    <span>{label}…</span>
  </div>;
}
