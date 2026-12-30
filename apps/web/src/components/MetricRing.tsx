import type { ReactNode } from 'react';
import './metric-ring.css';

/** A fraction with an explicit remainder. The caller supplies the text equivalent. */
export function MetricRing({ value, total, children }: { value: number; total: number; children: ReactNode }) {
  const fraction = total > 0 ? Math.max(0, Math.min(1, value / total)) : 0;
  return (
    <div className="metric-ring" data-empty={!total}>
      <svg viewBox="0 0 100 100" aria-hidden="true" fill="none" strokeWidth="9">
        <circle cx="50" cy="50" r="43" className="ring-track" />
        {fraction > 0 && <circle cx="50" cy="50" r="43" pathLength="100" stroke="currentColor"
          transform="rotate(-90 50 50)" strokeDasharray={`${fraction * 100} 100`} />}
      </svg>
      <div>{children}</div>
    </div>
  );
}
