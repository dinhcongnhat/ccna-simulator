import { beforeEach, describe, expect, it } from 'vitest';
import type { DomainCommand } from '@ccna-sim/contracts';
import { DEVICE_PROFILES } from '@ccna-sim/device-catalog';
import { benchLayout, rowsOf, standsOf } from '@ccna-sim/lab-domain';
import { Switch } from '@ccna-sim/engine';
import { useStudio } from '../src/state/studio';
import { cableLooks } from '../src/features/rack/cableLook';
import { lift, pileUnder } from '../src/features/rack/hardwareDrop';
import { pileChoices, pileOf, pileOn, removeRacks, ringOf, stackUp, stepOnStand, unpile } from '../src/features/rack/actions';
import { stackLine } from '../src/features/rack/messages';
import { deskPlace, deskUnder } from '../src/features/rack/room3d/desk';
import { partsOf } from '../src/features/rack/room3d/hardware';
import { placeOf, socketSize } from '../src/features/rack/room3d/scene';
import { fanSize, fanSpots } from '../src/features/rack/room3d/skins';
import type { V3 } from '../src/features/rack/room3d/wire';

const s = () => useStudio.getState();
const lab = () => s().runtime.currentPhysical;
const rows = () => standsOf(lab()).flatMap(rowsOf);
const device = (id: string) => s().projection.devices.find((d) => d.id === id)!;
const run = (c: DomainCommand) => {
  const r = s().dispatch(c);
  if (!r.ok) throw new Error(r.error.message);
};

beforeEach(() => {
  removeRacks();
  for (const d of s().projection.devices.map((x) => x.id)) run({ type: 'device.remove', deviceId: d });
  for (const id of ['s1', 's2', 's3']) run({ type: 'device.create', deviceId: id, profileId: 'generic-switch-stackable', hostname: id.toUpperCase() });
  run({ type: 'device.create', deviceId: 'r1', profileId: 'generic-router-1u' });
  run({ type: 'device.create', deviceId: 'pc1', profileId: 'generic-pc' });
  s().selectDevice(undefined);
});

describe('switches piled up in the room', () => {
  it('go on top of each other and come out again', () => {
    expect(pileChoices(lab(), 's2')).toEqual({ onto: expect.arrayContaining(['s1', 's3', 'r1']), out: false });
    expect(pileChoices(lab(), 'pc1')).toEqual({ onto: [], out: false });
    expect(pileOn(['s2', 's3'], 's1')).toBe(true);
    expect(pileOf(lab(), 's3')).toEqual(['s1', 's2', 's3']);
    // Only the top of another pile is on offer, never the pile it is in.
    expect(pileChoices(lab(), 's2')).toEqual({ onto: ['r1'], out: true });
    expect(pileChoices(lab(), 'r1').onto).toEqual(['s3']);
    const high = (id: string) => placeOf(lab(), s().projection.racks, device(id)).at[1];
    expect(high('s2') - high('s1')).toBeCloseTo(0.0467, 3);
    // Where it lies already nothing changes, so there is nothing to undo.
    const before = lab();
    expect(pileOn(['s2'], 's1')).toBe(true);
    expect(lab()).toBe(before);
    expect(unpile('s2')).toBe(true);
    expect(rows()).toContainEqual(['s1', 's3']);
    expect(pileOn(['s1'], 's3')).toBe(false);
    expect(s().lastError?.code).toBe('VALIDATION_ERROR');
  });

  it('move along the desk as one', () => {
    pileOn(['s2'], 's1');
    const at = rows().findIndex((r) => r.includes('s2'));
    expect(stepOnStand('s2', 1)).toBe(true);
    expect(rows()[at + 1]).toEqual(['s1', 's2']);
  });

  it('are what a device held over the middle of another one is put on', () => {
    pileOn(['s2'], 's1');
    const { desks } = benchLayout(lab());
    const desk = desks[0]!;
    const place = desk.rows.findIndex((r) => r.includes('s1'));
    const eye: V3 = [0.5, 1.6, 7];
    const over = (aside: number) => {
      const [x, y] = deskPlace(desk, place);
      const d = [x + aside - eye[0], y + 0.05 - eye[1], desk.zMm / 1000 - eye[2]];
      const l = Math.hypot(...d);
      return deskUnder(desks, eye, d.map((v) => v / l) as unknown as V3);
    };
    lift('s3');
    expect(pileUnder(desks, over(0))).toMatchObject({ onto: { id: 's2' } });
    expect(pileUnder(desks, over(0.28))).toEqual({ desk: desk.id, place });
    // A computer does not lie on a switch.
    lift('pc1');
    expect(pileUnder(desks, over(0))!.onto).toBeUndefined();
    // Its own place: back on the one it came from, and the lowest one just stays.
    lift('s2');
    expect(pileUnder(desks, over(0))).toMatchObject({ onto: { id: 's1' } });
    lift('s1');
    expect(pileUnder(desks, over(0))!.onto).toBeUndefined();
    lift(undefined);
  });
});

describe('stack cables in the room', () => {
  it('close a ring around a pile and make one switch of it', () => {
    pileOn(['s2', 's3'], 's1');
    expect(ringOf(lab(), 's1', ['s1'])).toEqual(['s1', 's2', 's3']);
    expect(ringOf(lab(), 'r1', ['r1'])).toEqual([]);
    expect(stackUp(['s1', 's2', 's3'])).toBe(true);
    expect(lab().cables.filter((c) => c.media === 'stack')).toHaveLength(3);
    expect(ringOf(lab(), 's1', ['s1'])).toEqual([]);
    const one = s().runtime.engineAdapter.getEngineDevice('s1');
    expect(one).toBeInstanceOf(Switch);
    expect(s().runtime.engineAdapter.getEngineDevice('s3')).toBe(one);
    expect(device('s3').stack).toMatchObject({ leadId: 's1', number: 3 });
    expect(stackLine(device('s1').stack!, false)).toBe('Stack #1 · Active');
    expect(stackLine(device('s2').stack!, true)).toBe('Stack #2 · Đang vào cụm');
    const looks = cableLooks(s().projection, 'state', false);
    for (const c of lab().cables) expect(looks.has(c.id)).toBe(true);
  });

  it('show a plug in the socket, and fans that keep clear of everything at the back', () => {
    pileOn(['s2'], 's1');
    stackUp(['s1', 's2']);
    const cable = lab().cables[0]!;
    const bare = partsOf(device('s1'), true, new Map());
    const plugged = partsOf(device('s1'), true, new Map([[cable.id, { media: 'stack', color: '#475569' }]]));
    expect(plugged.solid.length).toBeGreaterThan(bare.solid.length);
    for (const profile of DEVICE_PROFILES.filter((p) => ['switch', 'router', 'firewall', 'server'].includes(p.category) && p.rackMountable)) {
      const seen = { ...device('s1'), ...profile, ports: profile.ports.map((p) => ({ ...p })) } as unknown as Parameters<typeof fanSpots>[0];
      const half = (fanSize(profile.heightU * 44.45 - 1.6) * 1.12) / 2;
      const spots = fanSpots(seen);
      expect(spots.length, profile.id).toBeGreaterThan(0);
      for (const x of spots)
        for (const p of seen.ports.filter((q) => q.face === 'rear')) expect(Math.abs(p.anchorMm[0] - x), `${profile.id} ${p.id}`).toBeGreaterThanOrEqual(half + socketSize(p, true)[0] * 500);
    }
  });
});
