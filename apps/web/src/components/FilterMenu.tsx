import { useEffect, useRef, type ReactNode } from 'react';
import { useUiPrefs } from '../i18n/locale';
import { Glyph } from './Glyph';

/** A button that holds what is not needed all the time. Closes on a click elsewhere or Escape. */
export function Popover({ label, icon, count = 0, testId, iconOnly = false, children }: { label: string; icon: Parameters<typeof Glyph>[0]['name']; /** How many of its choices are on. */ count?: number; testId?: string; iconOnly?: boolean; children: ReactNode }) {
  const box = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: Event) => {
      const el = box.current;
      if (!el?.open) return;
      if (e instanceof KeyboardEvent) {
        if (e.key !== 'Escape') return;
        el.querySelector('summary')?.focus();
      } else if (el.contains(e.target as Node)) return;
      el.open = false;
    };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', close);
    };
  }, []);
  return (
    <details className="popover-menu" ref={box}>
      <summary data-testid={testId} aria-label={iconOnly ? label : undefined} title={iconOnly ? label : undefined} className={count ? 'on' : ''}>
        <Glyph name={icon} size={iconOnly ? 19 : 16} />
        {!iconOnly && label}
        {count > 0 && <b>{count}</b>}
      </summary>
      <div>{children}</div>
    </details>
  );
}

/** Every filter of a list behind one button that says how many are on. */
export function FilterMenu({ count, onClear, children }: { count: number; onClear: () => void; children: ReactNode }) {
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  return (
    <Popover label={vi ? 'Bộ lọc' : 'Filters'} icon="filter" count={count} testId="filter-btn">
      {children}
      {count > 0 && (
        <button type="button" className="link" onClick={onClear}>
          {vi ? 'Xóa bộ lọc' : 'Clear filters'}
        </button>
      )}
    </Popover>
  );
}
