/** Coloured zones and notes drawn on a topology. They describe the network to people and never affect it. */

interface Drawn {
  id: string;
  at: [number, number];
  size: [number, number];
  /** `#rrggbb` */
  color: string;
  /** Of the fill, 0 to 1. Text stays fully readable. */
  opacity: number;
  /** Stays where it is until it is unlocked. */
  locked?: boolean;
}

export interface ColorZone extends Drawn {
  type: 'zone';
  title: string;
  shape: 'rect' | 'ellipse';
  border: 'solid' | 'dashed' | 'none';
  /** Moving the zone leaves the devices in it behind. */
  alone?: boolean;
}

export interface Note extends Drawn {
  type: 'note';
  text: string;
  /** px */
  fontSize: number;
}

export type Annotation = ColorZone | Note;

export const MAX_ANNOTATIONS = 200;
export const ANNOTATION_LIMITS = { title: 80, text: 2_000, minSize: 40, maxSize: 20_000, minFont: 10, maxFont: 40 };

const number = (v: unknown, low: number, high: number, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(high, Math.max(low, v)) : fallback);
const pair = (v: unknown, low: number, high: number, fallback: [number, number]): [number, number] =>
  Array.isArray(v) ? [Math.round(number(v[0], low, high, fallback[0])), Math.round(number(v[1], low, high, fallback[1]))] : fallback;
const oneOf = <T extends string>(v: unknown, all: readonly T[]): T => (all.includes(v as T) ? (v as T) : all[0]!);

/** Zones and notes from a file someone may have edited by hand: what makes no sense is dropped or put right. */
export function readAnnotations(raw: unknown): Annotation[] {
  if (!Array.isArray(raw)) return [];
  const ids = new Set<string>();
  const out: Annotation[] = [];
  for (const v of raw.slice(0, MAX_ANNOTATIONS) as Record<string, unknown>[]) {
    if (!v || typeof v !== 'object' || (v.type !== 'zone' && v.type !== 'note')) continue;
    let id = typeof v.id === 'string' && /^[\w-]{1,64}$/.test(v.id) ? v.id : `a${out.length + 1}`;
    while (ids.has(id)) id += '-2';
    ids.add(id);
    const { minSize, maxSize, minFont, maxFont } = ANNOTATION_LIMITS;
    const base = {
      id,
      at: pair(v.at, -100_000, 100_000, [0, 0]),
      size: pair(v.size, minSize, maxSize, v.type === 'zone' ? [320, 220] : [200, 90]),
      color: typeof v.color === 'string' && /^#[0-9a-f]{6}$/i.test(v.color) ? v.color.toLowerCase() : '#2563eb',
      opacity: number(v.opacity, 0, 1, v.type === 'zone' ? 0.15 : 0.9),
      ...(v.locked === true ? { locked: true } : {}),
    };
    if (v.type === 'zone')
      out.push({
        ...base,
        type: 'zone',
        title: String(v.title ?? '').slice(0, ANNOTATION_LIMITS.title),
        shape: oneOf(v.shape, ['rect', 'ellipse']),
        border: oneOf(v.border, ['solid', 'dashed', 'none']),
        ...(v.alone === true ? { alone: true } : {}),
      });
    else out.push({ ...base, type: 'note', text: String(v.text ?? '').slice(0, ANNOTATION_LIMITS.text), fontSize: Math.round(number(v.fontSize, minFont, maxFont, 13)) });
  }
  return out;
}
