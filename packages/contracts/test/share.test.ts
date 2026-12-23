import { describe, expect, it } from 'vitest';
import { share } from '../src/share';

describe('share', () => {
  const lab = () => ({ revision: 1, devices: [{ id: 'r1', ports: [{ id: 'g0', up: true }] }, { id: 's1', ports: [{ id: 'g1', up: false }] }] });

  it('gives back the older object when nothing changed', () => {
    const a = lab();
    expect(share(a, lab())).toBe(a);
  });

  it('renews only the branch that changed', () => {
    const a = lab();
    const b = lab();
    b.devices[1]!.ports[0]!.up = true;
    const c = share(a, b);
    expect(c).toEqual(b);
    expect(c.devices[0]).toBe(a.devices[0]);
    expect(c.devices[1]).not.toBe(a.devices[1]);
    expect(a.devices[1]!.ports[0]!.up).toBe(false);
  });

  it('follows an item through a list by its id', () => {
    const a = lab();
    const c = share(a, { ...lab(), devices: lab().devices.slice(1) });
    expect(c.devices).toHaveLength(1);
    expect(c.devices[0]).toBe(a.devices[1]);
  });

  it('notices keys that come, go or hold undefined', () => {
    expect(share({ a: 1 }, { a: 1, b: undefined })).toEqual({ a: 1, b: undefined });
    expect(Object.keys(share({ a: 1, b: undefined }, { a: 1 }))).toEqual(['a']);
    expect(share({ a: undefined }, { b: undefined })).toHaveProperty('b');
  });

  it('never looks inside class instances', () => {
    class Port {
      up = true;
    }
    const [p, q] = [new Port(), new Port()];
    expect(share({ p }, { p: q }).p).toBe(q);
  });
});
