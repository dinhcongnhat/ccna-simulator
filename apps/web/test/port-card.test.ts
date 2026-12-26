import { describe, expect, it } from 'vitest';
import { Topology, createDevice } from '@ccna-sim/engine';
import { bestPlace, placesBeside } from '../src/components/canvas/portCardPlace';
import { takesCable } from '../src/state/network';

const canvas = { w: 800, h: 460 };
const card = { w: 300, h: 120 };
const at = (x: number, y: number) => ({ x, y, w: 60, h: 60 });
const hits = (a: { x: number; y: number; w: number; h: number }, b: typeof a) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe('where the ports of a device are shown', () => {
  it('stays inside the canvas and off the device, in every corner', () => {
    for (const d of [at(0, 0), at(740, 0), at(0, 400), at(740, 400), at(370, 200)]) {
      const p = placesBeside(d, card, canvas)[bestPlace(d, [], card, canvas)]!;
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.x + p.w).toBeLessThanOrEqual(canvas.w);
      expect(p.y + p.h).toBeLessThanOrEqual(canvas.h);
      expect(hits(p, d)).toBe(false);
    }
  });

  it('goes to the side where no other device stands', () => {
    const d = at(370, 200);
    const others = [at(370, 330), at(500, 200), at(370, 60)];
    const p = placesBeside(d, card, canvas)[bestPlace(d, others, card, canvas)]!;
    expect(others.some((o) => hits(p, o))).toBe(false);
  });
});

describe('ports a cable goes into', () => {
  const net = new Topology();
  const a = net.add(createDevice('router', 'A', { portCount: '2ge+1sfp+1qsfp28' }));
  const b = net.add(createDevice('router', 'B', { portCount: '2ge+1sfp+' }));
  const [ge, , sfp, quad] = a.interfaces;
  const [geB, , plus] = b.interfaces;

  it('takes anything when the cable is chosen by itself', () => {
    expect([ge, sfp, quad].every((p) => takesCable(p!, 'auto', geB))).toBe(true);
  });
  it('asks for a cage at both ends of a fiber', () => {
    expect(takesCable(ge!, 'fiber-mm')).toBe(false);
    expect(takesCable(sfp!, 'fiber-mm')).toBe(true);
    expect(takesCable(sfp!, 'fiber-mm', geB)).toBe(false);
    expect(takesCable(sfp!, 'fiber-mm', plus)).toBe(true);
  });
  it('asks for cages of one size for a direct attach cable', () => {
    expect(takesCable(sfp!, 'sfp-dac', plus)).toBe(true);
    expect(takesCable(quad!, 'sfp-dac', plus)).toBe(false);
  });
  it('never takes a port that has a cable, nor the one it comes from', () => {
    net.connect(ge!, geB!, 'crossover');
    expect(takesCable(ge!, 'auto')).toBe(false);
    expect(takesCable(sfp!, 'auto', sfp)).toBe(false);
  });
});
