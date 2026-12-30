import { ipToInt } from '../core/addressing';
import { IosDevice } from '../devices/ios-device';
import { fitOptic, Topology } from '../core/topology';
import type { Device, Interface } from '../devices/device';
import { createDevice } from '../devices/factory';
import { Pc } from '../devices/pc';
import { cageOf, layoutOf, opticOf } from '../devices/ports';
import { Server } from '../devices/server';
import { captureDevice, configureDevice, startClients } from './capture';

export interface NetworkCopy {
  topology: Topology;
  /** From a device of the original to its double. */
  twin: Map<Device, Device>;
}

const physical = (d: Device) => d.interfaces.filter((i) => i.kind === 'physical');

/**
 * A second network, wired, addressed and configured like the first, to try things on. Nothing done to it reaches
 * the original. What a network has only learned (ARP, MAC tables, leases) is learned again.
 */
export function copyNetwork(original: Topology): NetworkCopy {
  const topology = new Topology();
  const twin = new Map<Device, Device>();
  const specs = new Map<Device, ReturnType<typeof captureDevice>>();
  const port = (i: Interface): Interface => twin.get(i.device)!.iface(i.name);
  for (const d of original.devices.values()) {
    const spec = captureDevice(d);
    specs.set(d, spec);
    // Two devices may have been given one hostname since; the double keeps the name, the topology only refuses to add it.
    const taken = topology.find(d.hostname) !== undefined;
    const copy = createDevice(d.kind, taken ? `${d.hostname}-${twin.size}` : d.hostname, {
      wireless: spec.wireless,
      camera: spec.camera,
      printer: spec.printer,
      scannerOnly: spec.scannerOnly === true,
      voip: spec.voip,
      portCount: d instanceof IosDevice || d instanceof Server ? layoutOf(physical(d)) : undefined,
      nic: d instanceof Server ? cageOf(d.nic) : undefined,
    });
    topology.add(copy);
    twin.set(d, copy);
    for (const i of physical(d)) {
      const mine = copy.findIface(i.name);
      if (!mine) continue;
      // Spanning tree and HSRP decide by MAC address: the copy has to elect the same devices.
      mine.mac = i.mac;
      const optic = i.transceiver && opticOf(i);
      if (optic) fitOptic(mine, optic);
    }
  }
  for (const { a, b, cable, conditions } of original.links) {
    const link = topology.connect(port(a), port(b), cable);
    link.conditions = conditions && { ...conditions };
  }
  const order = [...original.devices.values()].sort((a, b) => Number(b.kind === 'switch') - Number(a.kind === 'switch'));
  topology.hold(() => {
    for (const d of order) {
      try {
        configureDevice(twin.get(d)!, specs.get(d)!);
      } catch {
        // One line the double refuses must not cost the rest of the network.
      }
      for (const i of physical(d)) {
        const mine = twin.get(d)!.findIface(i.name);
        if (mine && i.mdix !== undefined) mine.mdix = i.mdix;
      }
      const mine = twin.get(d)!;
      if (d instanceof IosDevice && mine instanceof IosDevice) Object.assign(mine, { startupConfig: d.startupConfig, configRegister: d.configRegister, nextConfigRegister: d.nextConfigRegister });
      if (!d.powered) mine.powered = false;
    }
  });
  // Servers hand out addresses in order, so asking in the order of the addresses gives everybody the one they have.
  const leased = (d: Device) => (d instanceof Pc && d.dhcp && d.nic.ip ? ipToInt(d.nic.ip.address) : Infinity);
  for (const d of [...original.devices.values()].sort((a, b) => (leased(a) < leased(b) ? -1 : leased(a) > leased(b) ? 1 : 0))) if (d.powered) startClients(twin.get(d)!, specs.get(d)!);
  topology.converge();
  return { topology, twin };
}
