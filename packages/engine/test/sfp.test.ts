import { expect, it } from 'vitest';
import { Switch, Topology, fitOptic } from '../src';
import { ios } from './helpers';

it('checks both optical modules and fiber type before allowing frames', () => {
  const net = new Topology();
  const left = net.add(new Switch('A', 26)),
    right = net.add(new Switch('B', 52));
  const a = left.iface('g0/25'),
    b = right.iface('g0/52');
  const link = net.connect(a, b, 'fiber-sm');
  expect(a.isUp).toBe(false);
  fitOptic(a, 'sm');
  fitOptic(b, 'sm');
  expect(a.isUp && b.isUp).toBe(true);
  expect(ios(left, 'show interfaces transceiver')).toContain('1310 nm');
  expect(ios(left, 'show inventory')).toContain('1000BASE-LX');
  net.converge();
  expect(net.trace.some((e) => e.link === link.id)).toBe(true);
  link.cable = 'fiber-mm';
  expect(a.isUp).toBe(false);
  expect(ios(left, 'show interfaces g0/25')).toContain('Fiber mismatch');
  fitOptic(a, 'mm');
  expect(b.isUp).toBe(false);
  fitOptic(b, 'mm');
  expect(b.isUp).toBe(true);
  fitOptic(a);
  expect(b.isUp).toBe(false);
});
