import { LightweightAp } from './ap';
import type { Device, DeviceKind } from './device';
import { Firewall } from './firewall';
import { Pc } from './pc';
import { parseLayout, setPortType, type Cage, type PortPlan } from './ports';
import { Router } from './router';
import { Server } from './server';
import { Switch } from './switch';
import { WirelessController } from './wlc';

/** A server with an optical network card instead of its RJ45 port, and with the ports of its extra cards. */
function withCard(server: Server, nic: Cage | undefined, plan: PortPlan | undefined): Server {
  if (nic) setPortType(server.nic, nic);
  if (typeof plan === 'string') {
    // The first port is the one it always has.
    const [first, ...rest] = parseLayout('switch', plan).flatMap((g) => Array.from({ length: g.count }, () => g.type));
    if (first) setPortType(server.nic, first);
    for (const type of rest) server.addPorts(1, type);
  }
  return server;
}

/** Builds a device of any kind with factory defaults. */
export function createDevice(
  kind: DeviceKind,
  hostname: string,
  options: { wireless?: boolean; camera?: boolean; printer?: boolean; scannerOnly?: boolean; voip?: boolean; /** How many ports, or which: `8ge+2sfp+`. */ portCount?: PortPlan; /** Servers: a 10G or faster network card. */ nic?: Cage } = {},
): Device {
  switch (kind) {
    case 'router':
      return new Router(hostname, options.portCount);
    case 'firewall':
      return new Firewall(hostname, options.portCount);
    case 'switch':
      return new Switch(hostname, options.portCount);
    case 'server':
      return withCard(new Server(hostname), options.nic, options.portCount);
    case 'wlc':
      return new WirelessController(hostname);
    case 'ap':
      return new LightweightAp(hostname);
    default:
      return new Pc(hostname, options);
  }
}
