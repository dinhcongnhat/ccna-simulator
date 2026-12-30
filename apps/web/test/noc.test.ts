import { describe, expect, it } from 'vitest';
import { LabSessionRuntime } from '@ccna-sim/lab-runtime';
import { floorLimits, standsOf } from '@ccna-sim/lab-domain';
import { Traffic, bits, nocFacts, nocLine } from '../src/features/rack/room3d/noc';
import { ROOM_HIGH, coolers, fittings, wallScreens, wallsOf } from '../src/features/rack/room3d/lab';
import { coolerSolid } from '../src/features/rack/room3d/cooler';
import { cabinetSolid } from '../src/features/rack/room3d/cabinet';

const watch = () => {
  const lab = LabSessionRuntime.createHall();
  const traffic = new Traffic();
  return { lab, look: () => nocFacts(lab.getProjection(), (id) => lab.engineAdapter.ownDevice(id), traffic) };
};

describe('the screens on the wall', () => {
  it('tell the state of the lab, and follow it', () => {
    const { lab, look } = watch();
    const first = look();
    // One server is not plugged in yet: that is the first task of the room.
    expect(first.alarms.filter((a) => a.code === 'power').map((a) => a.host)).toEqual(['SRV-BACKUP']);
    expect(first.up).toBe(first.devices.length - 1);
    expect(first.cameras).toEqual([4, 4]);
    expect(first.traffic).toEqual([]);
    expect(first.firewalls.map((f) => [f.name, f.role])).toEqual([['FW1', 'active'], ['FW2', 'standby']]);
    expect(first.pdus).toHaveLength(6);

    for (let s = 0; s < 45; s++) {
      lab.tick(1000);
      if (s % 2) look();
    }
    const later = look();
    expect(later.phones).toEqual([3, 3]);
    // What is measured is what the ports counted.
    expect(later.traffic.length).toBeGreaterThan(10);
    expect(Math.max(...later.traffic)).toBeGreaterThan(0);
    expect(later.talkers[0]!.bps).toBeGreaterThan(0);

    // Both cords of the active firewall are pulled: the other one takes over, and the wall says so.
    const cords = lab.currentPhysical.cables.filter((c) => c.media === 'power' && [c.a.deviceId, c.b.deviceId].includes('fw1'));
    expect(cords.length).toBeGreaterThan(0);
    expect(lab.execute({ type: 'batch', commands: cords.map((c) => ({ type: 'cable.disconnect', cableId: c.id })) }).ok).toBe(true);
    for (let s = 0; s < 30; s++) lab.tick(1000);
    const after = look();
    expect(after.alarms.map((a) => `${a.host} ${a.code}`)).toEqual(expect.arrayContaining(['FW1 power']));
    expect(after.firewalls.map((f) => [f.name, f.on, f.role])).toEqual([['FW1', false, expect.anything()], ['FW2', true, 'active']]);
    expect(after.links.some((l) => !l.up)).toBe(true);
    expect(after.events[0]!.at).toBeGreaterThan(first.events[0]!.at);
    expect(nocLine(after, true)).toContain(`${after.up}/${after.devices.length} thiết bị`);
  });

  it('is quick enough to be asked every second', () => {
    const { lab, look } = watch();
    const projection = lab.getProjection();
    const t = new Traffic();
    look();
    const from = performance.now();
    for (let i = 0; i < 20; i++) nocFacts(projection, (id) => lab.engineAdapter.ownDevice(id), t);
    expect((performance.now() - from) / 20).toBeLessThan(25);
  });

  it('writes speeds the way people do', () => {
    expect([12, 4200, 3_500_000, 2e9].map(bits)).toEqual(['12 b/s', '4.2 kb/s', '3.5 Mb/s', '2.0 Gb/s']);
  });
});

describe('the room of the three racks', () => {
  const { lab } = watch();
  const walls = wallsOf(floorLimits(lab.currentPhysical, standsOf(lab.currentPhysical)));

  it('has its screens and air conditioners on the walls, clear of each other', () => {
    const { x, y, w, h } = wallScreens(walls);
    expect(x - w / 2).toBeGreaterThan(walls.left);
    expect(y + h / 2).toBeLessThan(ROOM_HIGH - 0.3);
    const all = coolers(walls);
    expect(all.length).toBeGreaterThanOrEqual(4);
    for (const c of all.filter((o) => o.yaw === 0)) {
      expect(Math.abs(c.at[0] - x) - 0.7).toBeGreaterThan(w / 2 - 0.05);
      expect(c.at[2]).toBe(walls.back);
    }
  });

  it('is drawn with more on faster machines, never with less', () => {
    const triangles = (g: { getAttribute(n: string): { count: number }; dispose(): void }) => {
      const n = g.getAttribute('position').count / 3;
      g.dispose();
      return n;
    };
    expect(triangles(fittings(walls, true, true))).toBeGreaterThan(triangles(fittings(walls, true)) * 2);
    expect(triangles(coolerSolid(2.98, true, true))).toBeGreaterThan(triangles(coolerSolid(2.98, true, false)));
    const rack = lab.currentPhysical.racks[0]!;
    expect(triangles(cabinetSolid(rack, true))).toBeGreaterThan(triangles(cabinetSolid(rack)) * 2);
  });
});
