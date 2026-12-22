import { LightweightAp } from './ap';
import type { Device, DeviceKind } from './device';
import { Firewall } from './firewall';
import { Pc } from './pc';
import { Router } from './router';
import { Server } from './server';
import { Switch } from './switch';
import { WirelessController } from './wlc';

/** Builds a device of any kind with factory defaults. */
export function createDevice(
  kind: DeviceKind,
  hostname: string,
  options: { wireless?: boolean; camera?: boolean; printer?: boolean; scannerOnly?: boolean; voip?: boolean; portCount?: number } = {},
): Device {
  switch (kind) {
    case 'router':
      return new Router(hostname, options.portCount);
    case 'firewall':
      return new Firewall(hostname, options.portCount);
    case 'switch':
      return new Switch(hostname, options.portCount);
    case 'server':
      return new Server(hostname);
    case 'wlc':
      return new WirelessController(hostname);
    case 'ap':
      return new LightweightAp(hostname);
    default:
      return new Pc(hostname, options);
  }
}
