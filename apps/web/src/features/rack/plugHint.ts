import type { Id, PhysicalTopology, PortRef } from '@ccna-sim/contracts';
import { planCable, planReplug } from '@ccna-sim/lab-domain';
import { opticsFor, type Cage } from '@ccna-sim/engine';
import { resolveDevicePortSpec } from '@ccna-sim/lab-domain';
import { cableName, explain } from './messages';

export const portKeyOf = (ref: PortRef) => `${ref.deviceId}::${ref.portId}`;

/** What the 3D room knows: where a port is on the screen, and which one is under the pointer. */
export const room3d: { where?: (ref: PortRef) => { x: number; y: number } | undefined; over?: PortRef; /** The machine under a point of the screen. */ deviceAt?: (x: number, y: number) => Id | undefined } = {};

/** The port under a point of the screen. */
export function portUnder(x: number, y: number): PortRef | undefined {
  const at = document.elementFromPoint(x, y);
  if (at instanceof HTMLCanvasElement && at.closest('.r3d-container')) return room3d.over;
  const key = at?.closest<HTMLElement>('[data-port-key]')?.dataset.portKey;
  const [deviceId, portId] = key?.split('::') ?? [];
  return deviceId && portId ? { deviceId, portId } : undefined;
}

export interface PlugHint {
  ref: PortRef;
  ok: boolean;
  text: string;
}

/** What would happen if the cable in hand went into this port: the cable and modules used, or why it does not fit. */
export function plugHint(state: PhysicalTopology, fixed: PortRef, moving: { cableId: Id; from: PortRef } | undefined, ref: PortRef, vi: boolean): PlugHint {
  const plan = moving ? planReplug(state, moving.cableId, moving.from, ref) : planCable(state, fixed, ref, 'hint');
  if (!plan.ok) return { ref, ok: false, text: explain(plan.error, vi) };
  const wire = plan.commands.find((c) => c.type === 'cable.connect');
  const modules = plan.commands.flatMap((c) => {
    if (c.type !== 'device.optic' || !c.fiber) return [];
    const device = state.devices.find((d) => d.id === c.deviceId)!;
    const cage = resolveDevicePortSpec(device, c.portId)?.cage ?? 'sfp';
    return [opticsFor(cage as Cage).find((o) => o.optic === c.fiber)?.module.type ?? c.fiber];
  });
  const text = [wire?.type === 'cable.connect' && cableName(wire.media, vi), modules.length > 0 && `+ module ${[...new Set(modules)].join(', ')}`];
  return { ref, ok: true, text: text.filter(Boolean).join(' ') };
}
