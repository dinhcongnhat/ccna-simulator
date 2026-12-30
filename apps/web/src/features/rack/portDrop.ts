import type { DragEvent } from 'react';
import type { DomainError, Id } from '@ccna-sim/contracts';
import { modulesFor, takesModules } from '@ccna-sim/device-catalog';
import { useStudio } from '../../state/studio';
import { useUiPrefs } from '../../i18n/locale';
import { addModule } from './actions';
import { explain, moduleName } from './messages';
import { room3d } from './plugHint';
import { useHand } from './room3d/state';

/** Ports out of the catalog, dragged onto a device in any of the three views, or fitted to the picked one. */

const portType = 'application/x-cnet-port';
export const PORT_KINDS = ['ge', 'sfp', 'sfp+', 'sfp28', 'qsfp28'] as const;
export type PortKind = (typeof PORT_KINDS)[number];

/** Known while it is dragged; the browser hides the data until the drop. */
let dragged: PortKind | undefined;
export function portDrag(e: DragEvent, kind: PortKind) {
  e.dataTransfer.effectAllowed = 'copy';
  e.dataTransfer.setData(portType, kind);
  dragged = kind;
}
export const portDragEnd = () => {
  dragged = undefined;
  point(undefined);
};

/** The card with this kind of port that a device takes, or why it takes none. */
export function cardFor(deviceId: Id, kind: PortKind): { ok: true; module: string } | { ok: false; error: DomainError } {
  const device = useStudio.getState().runtime.currentPhysical.devices.find((d) => d.id === deviceId);
  if (!device) return { ok: false, error: { code: 'DEVICE_NOT_FOUND', message: `Device "${deviceId}" not found.` } };
  if (!takesModules(device.profileId)) return { ok: false, error: { code: 'LIMIT_EXCEEDED', message: `${device.hostname} has no slot for more ports.` } };
  const module = modulesFor(device).find((m) => m.replace(/^\d+/, '') === kind);
  return module ? { ok: true, module } : { ok: false, error: { code: 'LIMIT_EXCEEDED', message: `${device.hostname} has no room for the module ${kind}.` } };
}

/** Fits the ports. False, with the reason on the screen, when they do not go in. */
export function fitPorts(deviceId: Id, kind: PortKind): boolean {
  const card = cardFor(deviceId, kind);
  if (!card.ok) {
    useStudio.setState({ lastError: card.error, statusNotice: undefined });
    return false;
  }
  if (!addModule(deviceId, card.module)) return false;
  const { projection, selectDevice } = useStudio.getState();
  const vi = useUiPrefs.getState().locale === 'vi';
  const name = projection.devices.find((d) => d.id === deviceId)?.hostname ?? deviceId;
  selectDevice(deviceId);
  useStudio.setState({ statusNotice: vi ? `Đã lắp ${moduleName(card.module, vi)} vào ${name}.` : `Fitted ${moduleName(card.module, vi)} to ${name}.` });
  return true;
}

/** The device under the pointer: a chassis or a card of the 2D rack, a node of the diagram, or a machine of the room. */
export function deviceUnder(target: EventTarget | null, x: number, y: number): { id: Id; el?: HTMLElement } | undefined {
  if (!(target instanceof Element)) return undefined;
  // The name tags of the room lie over the picture.
  if (target.closest('.r3d-container')) {
    const id = room3d.deviceAt?.(x, y);
    return id ? { id } : undefined;
  }
  const el = target.closest<HTMLElement>('[data-chassis], [data-bench], .react-flow__node');
  const id = el && (el.dataset.chassis ?? el.dataset.bench ?? el.dataset.id);
  return id && useStudio.getState().projection.devices.some((d) => d.id === id) ? { id, el } : undefined;
}

let marked: HTMLElement | undefined;
function point(at: { id: Id; el?: HTMLElement } | undefined, ok = false) {
  if (marked !== at?.el) marked?.removeAttribute('data-fit');
  marked = at?.el;
  marked?.setAttribute('data-fit', ok ? 'ok' : 'no');
  const now = useHand.getState().fit;
  if (now?.deviceId !== at?.id || now?.kind !== (at && dragged)) useHand.setState({ fit: at && dragged ? { deviceId: at.id, kind: dragged } : undefined, over: at && !at.el ? { deviceId: at.id } : undefined });
}

/** Put on the area around the views: they never see a port being dragged. */
export const portTarget = {
  onDragOverCapture: (e: DragEvent) => {
    if (!dragged || !e.dataTransfer.types.includes(portType)) return;
    e.stopPropagation();
    e.preventDefault();
    const at = deviceUnder(e.target, e.clientX, e.clientY);
    const ok = Boolean(at && cardFor(at.id, dragged).ok);
    e.dataTransfer.dropEffect = ok ? 'copy' : 'none';
    point(at, ok);
  },
  onDragLeave: (e: DragEvent) => {
    if (dragged && !e.currentTarget.contains(e.relatedTarget as Node | null)) point(undefined);
  },
  onDropCapture: (e: DragEvent) => {
    const kind = PORT_KINDS.find((k) => k === e.dataTransfer.getData(portType));
    if (!kind) return;
    e.stopPropagation();
    e.preventDefault();
    const at = deviceUnder(e.target, e.clientX, e.clientY);
    portDragEnd();
    if (at) fitPorts(at.id, kind);
  },
};

/** What letting go here would do, in words. */
export function fitText(fit: { deviceId: Id; kind: string }, vi: boolean): { ok: boolean; text: string } {
  const name = useStudio.getState().projection.devices.find((d) => d.id === fit.deviceId)?.hostname ?? fit.deviceId;
  const card = cardFor(fit.deviceId, fit.kind as PortKind);
  return card.ok ? { ok: true, text: `${name} · + ${moduleName(card.module, vi)}` } : { ok: false, text: `${name} · ${explain(card.error, vi)}` };
}
