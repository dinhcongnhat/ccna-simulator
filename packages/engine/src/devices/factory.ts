import { LightweightAp } from './ap';
import type { Device, DeviceKind } from './device';
import { Firewall } from './firewall';
import { Pc } from './pc';
import { setPortType, type Cage, type PortPlan } from './ports';
import { Router } from './router';
import { Server } from './server';
import { Switch } from './switch';
import { WirelessController } from './wlc';

/** A server with an optical network card instead of its RJ45 port. */
function withCard(server: Server, nic: Cage | undefined): Server {
  if (nic) setPortType(server.nic, nic);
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
      return withCard(new Server(hostname), options.nic);
    case 'wlc':
      return new WirelessController(hostname);
    case 'ap':
      return new LightweightAp(hostname);
    default:
      return new Pc(hostname, options);
  }
}
