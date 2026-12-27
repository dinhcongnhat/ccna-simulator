import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CableIcon, type CableKind } from './CableIcon';

/** Name, and what it is for. */
const TEXT: Record<CableKind, { vi: [string, string]; en: [string, string] }> = {
  auto: { vi: ['Tự chọn cáp', 'Hợp với hai cổng, lắp module giúp'], en: ['Automatic', 'Fits both ports, adds modules'] },
  'copper-straight': { vi: ['Cáp thẳng', 'RJ45 · PC, router ↔ switch · 100 m'], en: ['Straight-through', 'RJ45 · PC, router ↔ switch · 100 m'] },
  'copper-crossover': { vi: ['Cáp chéo', 'RJ45 · hai thiết bị cùng loại · 100 m'], en: ['Crossover', 'RJ45 · two of a kind · 100 m'] },
  console: { vi: ['Cáp Console', 'RJ45 ↔ DB9 · máy tính quản trị'], en: ['Console', 'RJ45 ↔ DB9 · from the admin PC'] },
  power: { vi: ['Dây nguồn', 'C13 ↔ C14 · PDU ↔ thiết bị'], en: ['Power cord', 'C13 ↔ C14 · PDU ↔ device'] },
  'sfp-dac': { vi: ['Cáp DAC', 'Đồng liền module SFP · 5–10 m'], en: ['Direct attach (DAC)', 'Copper with SFP ends · 5–10 m'] },
  'fiber-sm': { vi: ['Quang single-mode', 'LC · LX/LR 10 km, ER 40, ZR 80'], en: ['Single-mode fiber', 'LC · LX/LR 10 km, ER 40, ZR 80'] },
  'fiber-mm': { vi: ['Quang multimode', 'LC · SX/SR · 70 m–1 km'], en: ['Multimode fiber', 'LC · SX/SR · 70 m–1 km'] },
  stack: { vi: ['Cáp Stack', 'STACK 2 ↔ STACK 1 · tối đa 3 m'], en: ['Stack cable', 'STACK 2 ↔ STACK 1 · up to 3 m'] },
};
export const cableTitle = (kind: CableKind, vi: boolean) => TEXT[kind][vi ? 'vi' : 'en'][0];
export const cableUse = (kind: CableKind, vi: boolean) => TEXT[kind][vi ? 'vi' : 'en'][1];

/** The cables of the logical diagram, which has neither console nor power. */
export const LINK_CABLES = [
  { value: 'auto', kind: 'auto' },
  { value: 'straight', kind: 'copper-straight' },
  { value: 'crossover', kind: 'copper-crossover' },
  { value: 'fiber-mm', kind: 'fiber-mm' },
  { value: 'fiber-sm', kind: 'fiber-sm' },
  { value: 'sfp-dac', kind: 'sfp-dac' },
] as const satisfies readonly { value: string; kind: CableKind }[];
export type LinkCable = (typeof LINK_CABLES)[number]['value'];

/** Chooses a cable by its picture. Works like a select: arrows, Home and End, first letters, Enter, Escape. */
export function CableSelect<K extends string>({ options, value, vi, label, onChange, testId, compact = false }: { options: readonly { value: K; kind: CableKind }[]; value: K; vi: boolean; label: string; onChange: (value: K) => void; testId?: string; /** The picture alone on the button where there is little room. */ compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const [pos, setPos] = useState<React.CSSProperties>({ visibility: 'hidden' });
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const chosen = options.find((o) => o.value === value) ?? options[0]!;

  const show = () => {
    setAt(Math.max(0, options.indexOf(chosen)));
    setOpen(true);
  };
  const close = (back = true) => {
    setOpen(false);
    if (back) button.current?.focus();
  };
  const take = (i: number) => {
    const option = options[i];
    close();
    if (option && option.value !== value) onChange(option.value);
  };

  useLayoutEffect(() => {
    if (!open || !button.current || !list.current) return;
    const b = button.current.getBoundingClientRect();
    const box = list.current;
    const [w, h] = [box.offsetWidth, box.scrollHeight + 2];
    const [below, above] = [innerHeight - b.bottom - 12, b.top - 12];
    const up = below < h && above > below;
    const high = Math.min(h, up ? above : below);
    setPos({ left: Math.max(8, Math.min(b.left, innerWidth - w - 8)), top: up ? b.top - 4 - high : b.bottom + 4, maxHeight: high });
    box.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => {
    if (open) list.current?.children[at]?.scrollIntoView({ block: 'nearest' });
  }, [open, at]);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (!list.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false);
    };
    const gone = () => setOpen(false);
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('resize', gone);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('resize', gone);
    };
  }, [open]);

  const onKey = (e: React.KeyboardEvent) => {
    const last = options.length - 1;
    const to = { ArrowDown: Math.min(last, at + 1), ArrowUp: Math.max(0, at - 1), Home: 0, End: last }[e.key];
    const letter = e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey;
    // Escape and the arrows mean other things to the page around it.
    if (to !== undefined || letter || ['Enter', ' ', 'Escape', 'Tab'].includes(e.key)) e.stopPropagation();
    if (to !== undefined) setAt(to);
    else if (e.key === 'Enter' || e.key === ' ') take(at);
    else if (e.key === 'Escape') close();
    else if (e.key === 'Tab') return setOpen(false);
    else if (letter) {
      const next = [...options.keys()].map((i) => (at + 1 + i) % options.length).find((i) => cableTitle(options[i]!.kind, vi).toLowerCase().startsWith(e.key.toLowerCase()));
      if (next !== undefined) setAt(next);
    } else return;
    e.preventDefault();
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        className="cable-select"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={`${label}: ${cableTitle(chosen.kind, vi)}`}
        title={`${cableTitle(chosen.kind, vi)} · ${cableUse(chosen.kind, vi)}`}
        data-testid={testId}
        data-value={value}
        onClick={() => (open ? close() : show())}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
          e.preventDefault();
          e.stopPropagation();
          show();
        }}
      >
        <CableIcon kind={chosen.kind} size={38} />
        {!compact && <span>{cableTitle(chosen.kind, vi)}</span>}
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
      </button>
      {open &&
        createPortal(
          <ul ref={list} id={id} className="cable-list" role="listbox" aria-label={label} aria-activedescendant={`${id}-${at}`} tabIndex={-1} style={pos} onKeyDown={onKey}>
            {options.map((o, i) => (
              <li key={o.value} id={`${id}-${i}`} role="option" aria-selected={o.value === value} className={i === at ? 'at' : ''} data-testid={`${testId ?? 'cable'}-${o.value}`} onPointerMove={() => setAt(i)} onClick={() => take(i)}>
                <CableIcon kind={o.kind} size={56} />
                <span>
                  <b>{cableTitle(o.kind, vi)}</b>
                  <small>{cableUse(o.kind, vi)}</small>
                </span>
              </li>
            ))}
          </ul>,
          // Inside a dialog the list has to be part of it.
          button.current?.closest('dialog') ?? document.body,
        )}
    </>
  );
}
