import { Pc, Topology, type PortType } from '@ccna-sim/engine';
import { beforeEach, describe, expect, it } from 'vitest';
import { cablePorts, useNetwork } from '../src/state/network';

const net = () => useNetwork.getState();
const last = () => [...net().topology.devices.values()].at(-1)!;
const add = (kind: Parameters<ReturnType<typeof net>['addDevice']>[0], options?: { ports?: string }) => {
  net().addDevice(kind, undefined, options);
  return last();
};

describe('cabling in the sandbox', () => {
  beforeEach(() => net().load(new Topology(), new Map()));

  it('joins every kind of port to every other, with the modules it takes', () => {
    const kinds: PortType[] = ['ge', 'sfp', 'sfp+', 'sfp28', 'qsfp28'];
    const layout = '1ge+1sfp+1sfp++1sfp28+1qsfp28';
    const [a, b] = [add('switch', { ports: layout }), add('switch', { ports: layout })];
    for (const x of kinds.keys())
      for (const y of kinds.keys()) {
        const [pa, pb] = [cablePorts(a)[x]!.iface, cablePorts(b)[y]!.iface];
        expect(net().connectPorts(a.id, pa.name, b.id, pb.name, 'auto'), `${kinds[x]} to ${kinds[y]}: ${net().error}`).toBe(true);
        expect(net().error).toBeUndefined();
        expect(pa.isUp && pb.isUp, `${kinds[x]} to ${kinds[y]}`).toBe(true);
        net().disconnect(pa.link!.id);
        pa.transceiver = pb.transceiver = undefined;
      }
  });

  it('changes a module that does not suit the cable asked for', () => {
    const [a, b] = [add('switch', { ports: '4sfp+' }), add('switch', { ports: '4sfp+' })];
    const [pa, pb] = [cablePorts(a)[0]!.iface, cablePorts(b)[0]!.iface];
    for (const cable of ['fiber-sm', 'straight', 'fiber-mm', 'sfp-dac'] as const) {
      expect(net().connectPorts(a.id, pa.name, b.id, pb.name, cable), cable).toBe(true);
      expect(pa.isUp, cable).toBe(true);
      net().disconnect(pa.link!.id);
    }
  });

  it('gives a laptop a cable, and its Wi-Fi back afterwards', () => {
    const sw = add('switch');
    const laptop = add('laptop') as Pc;
    expect(cablePorts(laptop)).toHaveLength(1);
    net().connect(laptop.id, sw.id);
    expect(net().error).toBeUndefined();
    expect(laptop.nic.isUp).toBe(true);
    net().disconnect(laptop.nic.link!.id);
    expect(laptop.wifi).toBeDefined();
  });
});
