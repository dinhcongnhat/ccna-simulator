import { useRef, useState, type ReactNode } from 'react';
import { useStudio } from '../../state/studio';
import { useUiPrefs } from '../../i18n/locale';

const KEY = 'academy:rack-split';
const clamp = (n: number) => Math.min(75, Math.max(30, n));

/** The flat rack and the 3D rack side by side. The bar between them can be dragged, or either side hidden. */
export function RackSplit({ flat, solid }: { flat: ReactNode; solid: ReactNode }) {
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  const { viewMode, setViewMode } = useStudio();
  const box = useRef<HTMLDivElement>(null);
  const [share, setShare] = useState(() => clamp(Number(localStorage.getItem(KEY)) || 56));
  const save = (n: number) => {
    setShare(clamp(n));
    localStorage.setItem(KEY, String(Math.round(clamp(n))));
  };
  const both = viewMode === 'rack-split';
  return (
    <div className="rack-split" ref={box} data-mode={viewMode} style={{ '--share': `${share}%` } as React.CSSProperties}>
      {viewMode !== 'rack-3d' && <div className="rack-pane flat">{flat}</div>}
      {both && (
        <div
          className="rack-bar"
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label={vi ? 'Chia màn hình 2D và 3D' : 'Resize 2D and 3D'}
          aria-valuemin={30}
          aria-valuemax={75}
          aria-valuenow={Math.round(share)}
          data-testid="rack-split-bar"
          onKeyDown={(e) => {
            const step = { ArrowLeft: -3, ArrowUp: -3, ArrowRight: 3, ArrowDown: 3 }[e.key];
            if (!step) return;
            e.preventDefault();
            save(share + step);
          }}
          onDoubleClick={() => save(56)}
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest('button')) return;
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
            const r = box.current!.getBoundingClientRect();
            const across = getComputedStyle(box.current!).flexDirection === 'row';
            save(across ? ((e.clientX - r.left) / r.width) * 100 : ((e.clientY - r.top) / r.height) * 100);
          }}
        >
          <button type="button" title={vi ? 'Ẩn 2D' : 'Hide 2D'} aria-label={vi ? 'Ẩn 2D' : 'Hide 2D'} onClick={() => setViewMode('rack-3d')}>
            ‹
          </button>
          <button type="button" title={vi ? 'Ẩn 3D' : 'Hide 3D'} aria-label={vi ? 'Ẩn 3D' : 'Hide 3D'} onClick={() => setViewMode('rack-2d')}>
            ›
          </button>
        </div>
      )}
      {viewMode !== 'rack-2d' && <div className="rack-pane solid">{solid}</div>}
    </div>
  );
}
