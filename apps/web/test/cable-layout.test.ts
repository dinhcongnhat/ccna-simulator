import { describe, expect, it } from 'vitest';
import { labelWidth, layoutCables, type CableInput, type Rect } from '../src/components/canvas/cableLayout';
import operations from '../../../docs/examples/enterprise-operations.cnetlab.json';
import security from '../../../docs/examples/enterprise-security.cnetlab.json';

const box = (x: number, y: number): Rect => ({ x, y, w: 96, h: 82 });
const overlap = (a: { x: number; y: number; text: string }, b: { x: number; y: number; text: string }) => Math.abs(a.x - b.x) < (labelWidth(a.text) + labelWidth(b.text)) / 2 - 1 && Math.abs(a.y - b.y) < 13;
/** From the middle of a name to the edge of a device. */
const gap = (l: { x: number; y: number; text: string }, r: Rect) => Math.hypot(Math.max(0, r.x - l.x - labelWidth(l.text) / 2, l.x - labelWidth(l.text) / 2 - r.x - r.w), Math.max(0, r.y - l.y, l.y - r.y - r.h));

describe('cables on the canvas', () => {
  it('gives parallel cables a line each', () => {
    const rects = new Map([['a', box(0, 0)], ['b', box(400, 0)]]);
    const cables: CableInput[] = [1, 2, 3].map((k) => ({ id: `c${k}`, a: 'a', b: 'b', la: `Hu0/${k}`, lb: `Hu0/${k}` }));
    const shapes = [...layoutCables(rects, cables).values()];
    expect(new Set(shapes.map((s) => s.path)).size).toBe(3);
    const labels = shapes.flatMap((s) => s.ends);
    for (const [i, x] of labels.entries()) for (const y of labels.slice(i + 1)) expect(overlap(x, y), `${x.text} ${y.text}`).toBe(false);
  });

  it.each([['operations', operations], ['security', security]] as const)('keeps every port name of the %s network next to its own device', (_n, lab) => {
    const rects = new Map(lab.topology.devices.map((d) => [d.hostname, box(d.at[0]!, d.at[1]!)]));
    const cables = (lab.topology.links as unknown as [string, string][]).map(([a, b], k): CableInput => ({ id: String(k), a: a.split(' ')[0]!, b: b.split(' ')[0]!, la: a.split(' ')[1]!, lb: b.split(' ')[1]! }));
    const shapes = layoutCables(rects, cables);
    expect(shapes.size).toBe(cables.length);
    for (const c of cables) {
      const s = shapes.get(c.id)!;
      expect(s.ends.map((e) => e.text)).toEqual([c.la, c.lb]);
      expect(gap(s.ends[0], rects.get(c.a)!), `${c.a} ${c.la}`).toBeLessThan(70);
      expect(gap(s.ends[1], rects.get(c.b)!), `${c.b} ${c.lb}`).toBeLessThan(70);
    }
  });
});
