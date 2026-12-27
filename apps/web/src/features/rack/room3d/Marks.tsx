import { memo, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { CableSegment, Id, PortRef, ProjectedDevice, Rack } from '@ccna-sim/contracts';
import { BENCH, UNIT_HEIGHT_MM, mmToMeters as m, placementCenterYMm, standFootprint, type Desk, type Pole } from '@ccna-sim/lab-domain';
import { useStudio } from '../../../state/studio';
import { Boxes, Labels, Outlines, type Box, type Group, type Label, type Outline } from './gpu';
import { faced, standKey, useRoomKit } from './Stage';
import { deskFoot, deskPlace, deskSpan } from './desk';
import { GEAR_WIDTH, gearHeight, portKey, rackFrame, socketSize, toRoom, yawOf, type Placed } from './scene';
import { onDesk, onPole, useHand } from './state';
import { poleFoot, polePlace } from './pole';

/** What is drawn over the room to say what is picked, what fits, and where something would go. */

const PICKED = '#35dcff';
const FITS = '#34f58a';
const SOURCE = '#ffb11f';
const REFUSED = '#ff4d63';
const AIMED = '#ffffff';
const TRADES = '#ffb11f';

const socketFrame = (p: Placed, portId: Id, color: string, grow = 0.0022): Outline | undefined => {
  const port = p.device.ports.find((x) => x.id === portId);
  if (!port) return undefined;
  const [w, h] = socketSize(port, p.gear);
  const [x, y, z] = port.anchorMm;
  return { id: p.device.id, at: p.at, yaw: p.yaw, scale: p.scale, middle: [x / 1000, y / 1000, z / 1000 + (port.outwardNormal[2] || 1) * 0.0042], size: [w + grow, h + grow], color };
};

/** Frames around what is picked and lit sockets for the cable in the hand. */
export const Marks = memo(function Marks({ places, compatible, yaw }: { places: readonly Placed[]; /** Ports the cable in the hand fits, as `device::port`. */ compatible: ReadonlySet<string>; /** Direction to the viewer. */ yaw: number }) {
  const { surfaces, models } = useRoomKit();
  const { selectedIds, port, source } = useStudio(useShallow((s) => ({ selectedIds: s.selectedIds, port: s.selectedPortRef, source: s.cableTool.active ? s.cableTool.source : undefined })));
  const aimed = useHand((s) => (s.over?.portId ? portKey(s.over.deviceId, s.over.portId) : undefined));

  const devices = useMemo(() => {
    const out: Outline[] = [];
    for (const p of places) {
      if (!selectedIds.includes(p.device.id)) continue;
      const base = { id: p.device.id, at: p.at, yaw: p.yaw, scale: p.scale, color: PICKED };
      if (p.gear) {
        const size = [GEAR_WIDTH + 0.003, gearHeight(p.device.heightU) + 0.0016] as const;
        out.push({ ...base, size, middle: [0, 0, faced(p.yaw, yaw) * (m(p.device.depthMm) / 2 + 0.0026)] });
      } else {
        const { middle, size } = models.of(p).bounds;
        // What hangs on a pole gets its frame around it, not on a desk.
        if (p.device.aim) out.push({ ...base, size: [size[0] + 0.012, size[1] + 0.012], middle: [middle[0], middle[1], 0.05] });
        else out.push({ ...base, size: [size[0] + 0.02, size[2] + 0.02], middle: [middle[0], -0.0425, middle[2]], flat: true });
      }
    }
    return out;
  }, [places, selectedIds, models, yaw]);

  const sockets = useMemo(() => {
    const frames: Outline[] = [];
    const fills: Group[] = [];
    const bars: Group[] = [];
    const add = (o: Outline | undefined) => o && frames.push(o);
    for (const p of places) {
      const { device } = p;
      const place = { id: device.id, at: p.at, yaw: p.yaw, scale: p.scale };
      const fits = compatible.size ? device.ports.filter((x) => compatible.has(portKey(device.id, x.id))) : [];
      if (fits.length) {
        fills.push({
          ...place,
          boxes: fits.map((x): Box => {
            const [w, h] = socketSize(x, p.gear);
            return [m(x.anchorMm[0]), m(x.anchorMm[1]), m(x.anchorMm[2]) + (x.outwardNormal[2] || 1) * 0.0036, w, h, 0.0004, FITS];
          }),
        });
        // Readable from across the room, where the sockets are too small to see.
        if (p.gear) {
          const z = m(device.depthMm) / 2 + 0.002;
          bars.push({ ...place, boxes: [1, -1].flatMap((side) => [1, -1].map((face): Box => [side * (GEAR_WIDTH / 2 + 0.006), 0, face * z, 0.006, gearHeight(device.heightU) - 0.004, 0.003, FITS])) });
        } else {
          const { middle, size } = models.of(p).bounds;
          if (device.aim) frames.push({ ...place, size: [size[0] + 0.012, size[1] + 0.012], middle: [middle[0], middle[1], 0.05], color: FITS });
          else frames.push({ ...place, size: [size[0] + 0.02, size[2] + 0.02], middle: [middle[0], -0.042, middle[2]], flat: true, color: FITS });
        }
        for (const x of fits) add(socketFrame(p, x.id, FITS));
      }
      if (source?.deviceId === device.id) add(socketFrame(p, source.portId, SOURCE, 0.004));
      else if (port?.deviceId === device.id) add(socketFrame(p, port.portId, PICKED, 0.004));
    }
    return { frames, fills, bars };
  }, [places, compatible, source, port, models]);

  const aim = useMemo(() => {
    if (!aimed) return [];
    const [deviceId, portId] = aimed.split('::') as [Id, Id];
    const p = places.find((x) => x.device.id === deviceId);
    const refused = p?.device.ports.find((x) => x.id === portId)?.supported === false;
    const frame = p && socketFrame(p, portId, refused ? REFUSED : AIMED, 0.005);
    return frame ? [frame] : [];
  }, [places, aimed]);

  return (
    <>
      <Outlines items={devices} width={2.4} />
      <Boxes groups={sockets.fills} material={surfaces.mark} order={4} />
      <Boxes groups={sockets.bars} material={surfaces.lit} />
      <Outlines items={sockets.frames} width={1.6} />
      <Outlines items={aim} width={2.4} />
    </>
  );
});

/** The units (or the desk) that what is in the hand would take, green when it may. */
export const Landing = memo(function Landing({ racks, desks, posts }: { racks: readonly Rack[]; desks: readonly Desk[]; posts: readonly Pole[] }) {
  const { surfaces } = useRoomKit();
  const slot = useHand((s) => s.slot);
  const { frames, fills, bars } = useMemo((): Record<'fills' | 'bars', Group[]> & { frames: Outline[] } => {
    const none = { frames: [], fills: [], bars: [] };
    if (onDesk(slot)) {
      const desk = desks.find((d) => d.id === slot.desk);
      if (!desk) return none;
      const [x, y, z] = deskPlace(desk, slot.place);
      const [w, d] = [m(BENCH.pitchMm) - 0.05, m(BENCH.backMm + BENCH.frontMm) - 0.04];
      if (slot.onto) {
        // On the lid of the one below.
        const [wide, deep] = [GEAR_WIDTH, m(BENCH.backMm + BENCH.frontMm) * 0.6];
        const lid = { id: '-slot', at: [x, y + slot.onto.high + 0.002, m(desk.zMm + BENCH.frontMm - 20) - deep / 2] as const, yaw: 0, scale: 1 };
        return { frames: [{ ...lid, middle: [0, 0, 0], size: [wide, deep], color: FITS, flat: true }], fills: [], bars: [{ ...lid, boxes: [[0, 0.002, deep / 2 + 0.004, wide, 0.005, 0.004, FITS], ...[-1, 1].map((side): Box => [side * (wide / 2 + 0.012), 0.022, deep / 2, 0.012, 0.042, 0.004, FITS])] }] };
      }
      const place = { id: '-slot', at: [x, y + 0.0016, z] as const, yaw: 0, scale: 1 };
      // From the front the board is nearly edge on: the bar on its edge is what one sees.
      return { frames: [{ ...place, middle: [0, 0, 0], size: [w, d], color: FITS, flat: true }], fills: [], bars: [{ ...place, boxes: [[0, -0.012, d / 2 + 0.024, w, 0.016, 0.004, FITS]] }] };
    }
    if (onPole(slot)) {
      const pole = posts.find((p) => p.id === slot.pole);
      if (!pole) return none;
      const place = { id: '-slot', at: polePlace(pole, slot.place), yaw: 0, scale: 1 };
      return { frames: [{ ...place, middle: [0, 0, 0.06], size: [0.17, 0.2], color: FITS }], fills: [{ ...place, boxes: [[0, 0, 0.03, 0.16, 0.19, 0.002, FITS]] }], bars: [] };
    }
    const rack = slot && racks.find((r) => r.id === slot.rackId);
    if (!slot || !rack) return none;
    const { startU, heightU } = slot.land ?? { startU: slot.startU, heightU: 1 };
    const [w, h] = [GEAR_WIDTH, m(heightU * UNIT_HEIGHT_MM)];
    const color = slot.land?.error ? REFUSED : slot.land?.swapWith ? TRADES : FITS;
    const z = (slot.mountFace === 'front' ? 1 : -1) * (rackFrame(rack).railZ + 0.0035);
    const place = { id: '-slot', at: [m(rack.positionMm[0]), m(rack.positionMm[1] + placementCenterYMm(startU, heightU)), m(rack.positionMm[2])] as const, yaw: yawOf(rack), scale: 1 };
    // What is in the hand hides the place itself, so there is a bar on either side of it.
    const bars = [-1, 1].map((side): Box => [side * (w / 2 + 0.02), 0, z, 0.02, h - 0.002, 0.004, color]);
    return { frames: [{ ...place, middle: [0, 0, z], size: [w, h], color }], fills: [{ ...place, boxes: [[0, 0, z, w, h, 0.002, color]] }], bars: [{ ...place, boxes: bars }] };
  }, [slot, racks, desks, posts]);
  return (
    <>
      <Boxes groups={fills} material={surfaces.spot} order={4} />
      <Boxes groups={bars} material={surfaces.lit} />
      <Outlines items={frames} width={2.4} />
    </>
  );
});

/** Around the foot of the picked desk or pole; under what is being put somewhere, red where something else stands. */
export const FloorMarks = memo(function FloorMarks({ desks, posts }: { desks: readonly Desk[]; posts: readonly Pole[] }) {
  const { surfaces } = useRoomKit();
  const picked = useHand((s) => s.stand);
  const floor = useHand((s) => s.floor);
  const { frames, fills } = useMemo((): { frames: Outline[]; fills: Group[] } => {
    const y = 0.006;
    if (floor) {
      const f = standFootprint(floor);
      const color = floor.free ? FITS : REFUSED;
      const place = { id: '-floor', at: [m(f.left + f.right) / 2, y, m(f.back + f.front) / 2] as const, yaw: 0, scale: 1 };
      const [w, d] = [m(f.right - f.left), m(f.front - f.back)];
      return { frames: [{ ...place, middle: [0, 0, 0], size: [w, d], color, flat: true }], fills: [{ ...place, boxes: [[0, 0, 0, w, 0.002, d, color]] }] };
    }
    const desk = desks.find((d) => d.id === picked);
    const pole = posts.find((p) => p.id === picked);
    if (desk) {
      const { left, right, back, front } = deskSpan(desk);
      const [x, , z] = deskFoot(desk);
      return { frames: [{ id: standKey(desk.id), at: [x, y, z], yaw: 0, scale: 1, middle: [0, 0, (back + front) / 2 - z], size: [right - left + 0.08, front - back + 0.06], color: PICKED, flat: true }], fills: [] };
    }
    if (pole) return { frames: [{ id: standKey(pole.id), at: [poleFoot(pole)[0], y + 0.012, poleFoot(pole)[2]], yaw: 0, scale: 1, middle: [0, 0, 0], size: [0.38, 0.38], color: PICKED, flat: true }], fills: [] };
    return { frames: [], fills: [] };
  }, [desks, posts, picked, floor]);
  return (
    <>
      <Boxes groups={fills} material={surfaces.spot} order={4} />
      <Outlines items={frames} width={2.8} />
    </>
  );
});

const nameOf = (devices: readonly ProjectedDevice[], ref: PortRef) => {
  const device = devices.find((d) => d.id === ref.deviceId);
  const port = device?.ports.find((p) => p.id === ref.portId);
  return `${device?.hostname ?? ref.deviceId} · ${port?.nativeName ?? port?.label ?? ref.portId}`;
};

/** Names over what stands on the desk, and at both ends of the picked cable where it goes. */
export const Names = memo(function Names({ places, cables, dark }: { places: readonly Placed[]; cables: readonly CableSegment[]; dark: boolean }) {
  const { models } = useRoomKit();
  const picked = useStudio((s) => s.selectedCableId);
  const items = useMemo(() => {
    const out: Label[] = [];
    // Of a pile only the top has its name in the air, with how many lie under it; the others have theirs on the front.
    const spot = (p: Placed) => `${p.at[0].toFixed(2)}/${p.at[2].toFixed(1)}/${Math.floor((p.at[1] - 0.7) / 0.56)}`;
    const piles = new Map<string, Placed[]>();
    for (const p of places) if (!p.device.placement && p.gear) piles.set(spot(p), [...(piles.get(spot(p)) ?? []), p]);
    for (const p of places) {
      if (p.device.placement) continue;
      const under = p.gear ? (piles.get(spot(p)) ?? []).filter((x) => x !== p) : [];
      if (under.some((x) => x.at[1] > p.at[1])) continue;
      const top = p.gear ? gearHeight(p.device.heightU) / 2 : models.of(p).bounds.middle[1] + models.of(p).bounds.size[1] / 2;
      out.push({ id: p.device.id, at: toRoom(p, [p.gear ? 0 : models.of(p).bounds.middle[0], top, 0]), home: p.at, text: under.length ? `${p.device.hostname} +${under.length}` : p.device.hostname, up: 17 });
    }
    const cable = cables.find((c) => c.id === picked);
    if (cable) {
      const devices = places.map((p) => p.device);
      for (const [here, there] of [[cable.a, cable.b], [cable.b, cable.a]] as const) {
        const p = places.find((x) => x.device.id === here.deviceId);
        const port = p?.device.ports.find((x) => x.id === here.portId);
        if (!p || !port) continue;
        const [x, y, z] = port.anchorMm.map(m) as [number, number, number];
        out.push({ id: p.device.id, at: toRoom(p, [x, y, z + (port.outwardNormal[2] || 1) * 0.03]), home: p.at, text: `→ ${nameOf(devices, there)}`, up: 21, small: true, tone: 'cable' });
      }
    }
    return out;
  }, [places, cables, picked, models]);
  return <Labels items={items} dark={dark} />;
});
