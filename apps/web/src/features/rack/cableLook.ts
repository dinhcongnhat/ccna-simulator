import type { Id, ProjectedPort, SessionProjection } from '@ccna-sim/contracts';
import type { CableColorBy } from '../../state/studio';
import { cableName } from './messages';

export interface CableLook {
  color: string;
  label: string;
}

const VLAN_COLORS = ['#3b82f6', '#f59e0b', '#10b981', '#ec4899', '#8b5cf6', '#14b8a6', '#ef4444', '#84cc16', '#f97316', '#06b6d4'];
const GRAY = '#94a3b8';

/**
 * Colour and meaning of every cable, by type, VLAN or state. A run through a patch panel is one
 * link, so all of its segments look alike.
 */
export function cableLooks(projection: SessionProjection, by: CableColorBy, vi: boolean): Map<Id, CableLook> {
  const out = new Map<Id, CableLook>();
  if (by === 'type') {
    for (const c of projection.cables) out.set(c.id, { color: c.color, label: cableName(c.media, vi) });
    return out;
  }
  const other: CableLook = { color: GRAY, label: vi ? 'Khác' : 'Other' };
  const pathOf = new Map(projection.resolvedPaths.flatMap((p) => p.segmentIds.map((id) => [id, p] as const)));
  const ports = new Map<string, ProjectedPort>();
  for (const d of projection.devices) for (const p of d.ports) if (p.cabled) ports.set(`${d.id}::${p.id}`, p);
  const links = new Map(projection.logicalLinks.map((l) => [l.pathId, l]));
  const power = new Map(projection.powerLinks.map((l) => [l.cableId, l.deliveringPower]));
  const stacked = new Set(projection.logicalLinks.flatMap((l) => (l.isStack && l.up ? [l.pathId.replace(/^stack:/, '')] : [])));
  const up = { color: '#22c55e', label: vi ? 'Đang chạy' : 'Up' };
  const blocked = { color: '#f59e0b', label: vi ? 'STP chặn' : 'STP blocked' };
  const down = { color: '#ef4444', label: vi ? 'Không có tín hiệu' : 'Down' };

  for (const c of projection.cables) {
    const path = pathOf.get(c.id);
    if (by === 'state') {
      const link = path && links.get(path.pathId);
      if (c.media === 'power') out.set(c.id, power.get(c.id) ? up : down);
      else if (c.media === 'console') out.set(c.id, other);
      else if (c.media === 'stack') out.set(c.id, stacked.has(c.id) ? up : down);
      else if (!link?.up) out.set(c.id, down);
      else out.set(c.id, link.sourceLight === 'blocked' || link.targetLight === 'blocked' ? blocked : up);
      continue;
    }
    const modes = [path?.a, path?.b].map((ref) => ref && ports.get(`${ref.deviceId}::${ref.portId}`)?.vlanSummary);
    const vlan = modes.map((m) => /Access VLAN (\d+)/.exec(m ?? '')?.[1]).find(Boolean);
    if (vlan) out.set(c.id, { color: VLAN_COLORS[Number(vlan) % VLAN_COLORS.length]!, label: `VLAN ${vlan}` });
    else if (modes.some((m) => m?.startsWith('Trunk'))) out.set(c.id, { color: '#e2e8f0', label: 'Trunk' });
    else out.set(c.id, other);
  }
  return out;
}

/** Cables that belong to what is picked; undefined when nothing with a cable is. */
export function relatedCables(
  projection: SessionProjection,
  pick: { cableId?: Id; port?: { deviceId: Id; portId: Id }; deviceIds: Id[] },
): Set<Id> | undefined {
  const start = pick.cableId
    ? [pick.cableId]
    : projection.cables
        .filter((c) =>
          pick.port
            ? [c.a, c.b].some((e) => e.deviceId === pick.port!.deviceId && e.portId === pick.port!.portId)
            : pick.deviceIds.includes(c.a.deviceId) || pick.deviceIds.includes(c.b.deviceId),
        )
        .map((c) => c.id);
  if (!start.length) return undefined;
  const out = new Set(start);
  for (const p of projection.resolvedPaths) if (p.segmentIds.some((id) => out.has(id))) p.segmentIds.forEach((id) => out.add(id));
  return out;
}
