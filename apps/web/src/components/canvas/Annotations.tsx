import { NodeResizer, Panel, useReactFlow, type Node, type NodeProps } from '@xyflow/react';
import { ANNOTATION_LIMITS, MAX_ANNOTATIONS, type Annotation, type ColorZone, type Note } from '@ccna-sim/engine';
import { useUiPrefs } from '../../i18n/locale';
import { DeviceIcon, ICON_LABEL, type IconKind } from '../DeviceIcon';
import { isInside, rectOf } from './useCanvas';
import type { Rect } from './cableLayout';

export const COLORS = ['#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#a16207', '#0891b2', '#db2777', '#64748b'];
const NOTE_COLOR = '#fde68a';

const channels = (hex: string) => [1, 3, 5].map((k) => Number.parseInt(hex.slice(k, k + 2), 16));
export const rgba = (hex: string, opacity: number): string => `rgba(${channels(hex).join(', ')}, ${opacity})`;
/** Black or white, whichever reads better on a colour. */
export function inkOn(hex: string): string {
  const [r, g, b] = channels(hex).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.2 ? '#0b1b34' : '#ffffff';
}

type Actions = { change: (id: string, patch: Partial<ColorZone> & Partial<Note>) => void };
export type AnnotationNode = Node<{ item: Annotation } & Actions, 'zone' | 'note'>;

function Frame({ item, selected }: { item: Annotation; selected?: boolean }) {
  const { minSize, maxSize } = ANNOTATION_LIMITS;
  return <NodeResizer isVisible={Boolean(selected) && !item.locked} minWidth={minSize} minHeight={minSize} maxWidth={maxSize} maxHeight={maxSize} color={item.color} handleClassName="zone-handle" />;
}

function ZoneView({ data: { item }, selected }: NodeProps<AnnotationNode>) {
  const z = item as ColorZone;
  return (
    <>
      <Frame item={z} selected={selected} />
      <div
        className={`zone zone-${z.shape}${selected ? ' selected' : ''}`}
        data-testid="canvas-zone"
        style={{ background: rgba(z.color, z.opacity), borderColor: z.border === 'none' ? 'transparent' : z.color, borderStyle: z.border === 'dashed' ? 'dashed' : 'solid' }}
      >
        {(['t', 'b', 'l', 'r'] as const).map((s) => (
          <i key={s} className={`zone-grip ${s}`} />
        ))}
        {z.title && (
          <span className="zone-title" style={{ background: z.color, color: inkOn(z.color) }}>
            {z.title}
          </span>
        )}
      </div>
    </>
  );
}

function NoteView({ data: { item, change }, selected }: NodeProps<AnnotationNode>) {
  const n = item as Note;
  const isVi = useUiPrefs((s) => s.locale) === 'vi';
  return (
    <>
      <Frame item={n} selected={selected} />
      <div className={`canvas-note${selected ? ' selected' : ''}`} data-testid="canvas-note" style={{ background: rgba(n.color, n.opacity), borderColor: n.color, color: n.opacity >= 0.5 ? inkOn(n.color) : undefined, fontSize: n.fontSize }}>
        {selected && !n.locked ? (
          <textarea
            className="nodrag nowheel"
            aria-label={isVi ? 'Nội dung ghi chú' : 'Note text'}
            placeholder={isVi ? 'Nhập ghi chú…' : 'Write a note…'}
            maxLength={ANNOTATION_LIMITS.text}
            value={n.text}
            onChange={(e) => change(n.id, { text: e.target.value })}
          />
        ) : (
          <p>{n.text || (isVi ? 'Ghi chú trống' : 'Empty note')}</p>
        )}
      </div>
    </>
  );
}

export const annotationTypes = { zone: ZoneView, note: NoteView };

/** Zones lie under cables and devices, notes over the zones, each in the order they are kept in. */
export function annotationNodes(items: Annotation[], picked: ReadonlySet<string>, change: Actions['change']): AnnotationNode[] {
  return items.map((item, n) => ({
    id: item.id,
    type: item.type,
    position: { x: item.at[0], y: item.at[1] },
    width: item.size[0],
    height: item.size[1],
    measured: { width: item.size[0], height: item.size[1] },
    zIndex: (item.type === 'zone' ? -5000 : -3000) + n,
    data: { item, change },
    selected: picked.has(item.id),
    draggable: !item.locked,
    connectable: false,
    ariaLabel: item.type === 'zone' ? item.title || 'zone' : 'note',
    // The inside of a zone lets the pointer through, so the canvas under it still pans and selects.
    style: item.type === 'zone' && !picked.has(item.id) ? { pointerEvents: 'none' as const } : undefined,
  }));
}

/** The topmost zone at a point, for a click on its coloured inside. */
export const zoneAt = (items: Annotation[], x: number, y: number): Annotation | undefined => [...items].reverse().find((a) => a.type === 'zone' && isInside({ x, y, w: 0, h: 0 }, rectOf(a)));

let made = 0;
const newId = () => `a${Date.now().toString(36)}${(++made).toString(36)}`;

export interface DevicePick {
  id: string;
  icon: IconKind;
  icons: readonly IconKind[];
  choose: (icon: IconKind) => void;
}

/** Buttons that add zones and notes, and the look of whatever is picked. */
export function AnnotationPanel({
  items,
  picked,
  rects,
  device,
  onChange,
  pick,
}: {
  items: Annotation[];
  picked: ReadonlySet<string>;
  rects: ReadonlyMap<string, Rect>;
  device?: DevicePick;
  onChange: (next: Annotation[]) => void;
  pick: (ids: string[]) => void;
}) {
  const isVi = useUiPrefs((s) => s.locale) === 'vi';
  const flow = useReactFlow();
  const full = items.length >= MAX_ANNOTATIONS;
  const chosen = [...rects].filter(([id]) => picked.has(id)).map(([, r]) => r);
  const own = items.filter((a) => picked.has(a.id));
  const one = own.length === 1 ? own[0]! : undefined;
  const patch = (p: Partial<ColorZone> & Partial<Note>) => onChange(items.map((a) => (a.id === one?.id ? ({ ...a, ...p } as Annotation) : a)));

  const centre = (from: HTMLElement): { x: number; y: number } => {
    const box = from.closest('.react-flow')!.getBoundingClientRect();
    // A little lower and to the right each time, so that new ones do not cover each other.
    const nudge = (items.length % 6) * 18;
    return flow.screenToFlowPosition({ x: box.left + box.width / 2 + nudge, y: box.top + box.height / 2 + nudge });
  };
  const add = (a: Annotation) => {
    onChange([...items, a]);
    pick([a.id]);
  };
  const addZone = (from: HTMLElement) => {
    const c = centre(from);
    let [x, y, w, h] = [c.x - 160, c.y - 110, 320, 220];
    if (chosen.length > 1) {
      [x, y] = [Math.min(...chosen.map((r) => r.x)) - 28, Math.min(...chosen.map((r) => r.y)) - 44];
      [w, h] = [Math.max(...chosen.map((r) => r.x + r.w)) + 28 - x, Math.max(...chosen.map((r) => r.y + r.h)) + 28 - y];
    }
    const zones = items.filter((a) => a.type === 'zone').length;
    add({ id: newId(), type: 'zone', at: [Math.round(x), Math.round(y)], size: [Math.round(w), Math.round(h)], color: COLORS[zones % COLORS.length]!, opacity: 0.15, title: `${isVi ? 'Vùng' : 'Zone'} ${zones + 1}`, shape: 'rect', border: 'solid' });
  };
  const addNote = (from: HTMLElement) => {
    const c = centre(from);
    add({ id: newId(), type: 'note', at: [Math.round(c.x - 100), Math.round(c.y - 45)], size: [200, 90], color: NOTE_COLOR, opacity: 0.95, text: '', fontSize: 13 });
  };
  const restack = (front: boolean) => {
    const rest = items.filter((a) => a.id !== one!.id);
    onChange(front ? [...rest, one!] : [one!, ...rest]);
  };

  return (
    <Panel position="top-left" className="canvas-tools">
      <div className="canvas-tools-row">
        <button type="button" data-testid="add-zone" disabled={full} onClick={(e) => addZone(e.currentTarget)} title={isVi ? 'Giữ Shift và kéo để chọn nhiều thiết bị, rồi bấm để khoanh vùng' : 'Hold Shift and drag over devices, then click to put a zone around them'}>
          <i className="tool-zone" aria-hidden /> {chosen.length > 1 ? (isVi ? `Khoanh vùng ${chosen.length} thiết bị` : `Zone around ${chosen.length} devices`) : isVi ? 'Vùng màu' : 'Zone'}
        </button>
        <button type="button" data-testid="add-note" disabled={full} onClick={(e) => addNote(e.currentTarget)}>
          <i className="tool-note" aria-hidden /> {isVi ? 'Ghi chú' : 'Note'}
        </button>
        {!own.length && device && device.icons.length > 1 && (
          <div role="group" aria-label={isVi ? 'Biểu tượng' : 'Icon'} className="icon-choices" data-testid="icon-choice">
            {device.icons.map((k) => (
              <button key={k} type="button" aria-pressed={k === device.icon} title={ICON_LABEL[k]} aria-label={ICON_LABEL[k]} data-testid={`icon-${k}`} onClick={() => device.choose(k)}>
                <DeviceIcon kind={k} size={24} />
              </button>
            ))}
          </div>
        )}
      </div>
      {one && (
        <div className="canvas-props" data-testid="annotation-props">
          {one.type === 'zone' && (
            <label>
              <span>{isVi ? 'Tên vùng' : 'Name'}</span>
              <input data-testid="zone-title" value={one.title} maxLength={ANNOTATION_LIMITS.title} onChange={(e) => patch({ title: e.target.value })} />
            </label>
          )}
          <div role="group" aria-label={isVi ? 'Màu' : 'Colour'} className="swatches">
            {[...(one.type === 'note' ? [NOTE_COLOR] : []), ...COLORS].map((c) => (
              <button key={c} type="button" aria-label={c} aria-pressed={one.color === c} style={{ background: c }} onClick={() => patch({ color: c })} />
            ))}
            <input type="color" aria-label={isVi ? 'Màu khác' : 'Another colour'} value={one.color} onChange={(e) => patch({ color: e.target.value })} />
          </div>
          <label>
            <span>{isVi ? 'Độ đậm' : 'Opacity'}</span>
            <input type="range" data-testid="zone-opacity" min={0} max={100} step={5} value={Math.round(one.opacity * 100)} onChange={(e) => patch({ opacity: Number(e.target.value) / 100 })} />
            <output>{Math.round(one.opacity * 100)}%</output>
          </label>
          {one.type === 'zone' ? (
            <>
              <label>
                <span>{isVi ? 'Viền' : 'Border'}</span>
                <select value={one.border} onChange={(e) => patch({ border: e.target.value as ColorZone['border'] })}>
                  <option value="solid">{isVi ? 'Nét liền' : 'Solid'}</option>
                  <option value="dashed">{isVi ? 'Nét đứt' : 'Dashed'}</option>
                  <option value="none">{isVi ? 'Không viền' : 'None'}</option>
                </select>
              </label>
              <label>
                <span>{isVi ? 'Hình' : 'Shape'}</span>
                <select value={one.shape} onChange={(e) => patch({ shape: e.target.value as ColorZone['shape'] })}>
                  <option value="rect">{isVi ? 'Chữ nhật' : 'Rectangle'}</option>
                  <option value="ellipse">{isVi ? 'Bầu dục' : 'Ellipse'}</option>
                </select>
              </label>
              <label className="check">
                <input type="checkbox" checked={!one.alone} onChange={(e) => patch({ alone: e.target.checked ? undefined : true })} />
                <span>{isVi ? 'Kéo theo thiết bị bên trong' : 'Move the devices inside with it'}</span>
              </label>
            </>
          ) : (
            <label>
              <span>{isVi ? 'Cỡ chữ' : 'Text size'}</span>
              <select value={one.fontSize} onChange={(e) => patch({ fontSize: Number(e.target.value) })}>
                {[...new Set([11, 13, 16, 20, 28, 40, one.fontSize])].sort((a, b) => a - b).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="check">
            <input type="checkbox" checked={Boolean(one.locked)} onChange={(e) => patch({ locked: e.target.checked || undefined })} />
            <span>{isVi ? 'Khóa vị trí' : 'Lock in place'}</span>
          </label>
          <div className="canvas-tools-row">
            <button type="button" onClick={() => restack(true)}>
              {isVi ? 'Lên trên' : 'To front'}
            </button>
            <button type="button" onClick={() => restack(false)}>
              {isVi ? 'Xuống dưới' : 'To back'}
            </button>
            <button type="button" disabled={full} onClick={() => add({ ...one, id: newId(), at: [one.at[0] + 30, one.at[1] + 30] })}>
              {isVi ? 'Nhân bản' : 'Duplicate'}
            </button>
            <button type="button" className="danger" data-testid="annotation-delete" onClick={() => onChange(items.filter((a) => a.id !== one.id))}>
              {isVi ? 'Xóa' : 'Delete'}
            </button>
          </div>
        </div>
      )}
    </Panel>
  );
}
