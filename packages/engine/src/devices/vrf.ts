import type { MacAddress } from '../core/addressing';
import type { Frame, IpPacket, Ipv6Packet, Packet } from '../core/frames';
import type { Interface } from './device';
import type { L3Device } from './l3-device';
import type { HeldPath } from '../routing/bgp';
import type { Resolved, Route, StaticRoute } from './ip-device';
import { Router } from './router';

/**
 * A VRF: a router inside the router (or layer 3 switch). It has its own interfaces, routing table, ARP
 * table, routing protocols, NAT and connections, so two customers may use the same addresses. What
 * belongs to the box as a whole (its name, log, users, access lists, route maps, clock) it borrows.
 */
export class Vrf extends Router {
  /** `rd <asn>:<n>`: makes the prefixes of this VRF unique when BGP carries them. */
  rd?: string;
  readonly importTargets = new Set<string>();
  readonly exportTargets = new Set<string>();
  /** Address families turned on under `vrf definition`; `ip vrf` means IPv4. */
  readonly families = new Set<'ipv4' | 'ipv6'>();
  /** Made with `ip vrf` rather than `vrf definition`. */
  oldStyle = false;
  note?: string;

  constructor(readonly box: L3Device, readonly vrfName: string) {
    super(box.hostname, '');
    const live = <K extends string>(key: K, get: () => unknown) => Object.defineProperty(this, key, { get, set: () => {}, configurable: true });
    live('hostname', () => box.hostname);
    live('powered', () => box.powered);
    live('interfaces', () => box.interfaces.filter((i) => i.vrf === vrfName));
    live('ipv6Routing', () => box.routesIpv6);
    live('topology', () => box.network);
    const shared = ['acls', 'acls6', 'routeMaps', 'prefixLists', 'communityLists', 'asPathLists', 'prefixNotes', 'kept', 'objectGroups', 'keyChains', 'keyLives', 'timeRanges', 'pools', 'tracking', 'mgmt', 'aaa', 'extras', 'ntp', 'dns', 'syslog', 'debug', 'http', 'netconf', 'snmp', 'flash', 'pki', 'qos'] as const;
    for (const key of shared) live(key, () => box[key]);
    if (box instanceof Router) for (const key of ['tunnels', 'ipsec', 'zones'] as const) live(key, () => box[key]);
    this.log.push = (...lines: string[]) => box.log.push(...lines);
  }

  override get forwarding(): boolean {
    return this.box.forwarding;
  }

  override contextOf(iface: Interface): L3Device {
    return iface.vrf === this.vrfName ? this : this.box.contextOf(iface);
  }

  /** What BGP in this VRF knows of its own sites, for the other routers of the VPN. */
  exported(v6 = false): HeldPath[] {
    const t = v6 ? this.bgp?.family('ipv6') : this.bgp;
    return [...(t?.table.keys() ?? [])].flatMap((k) => {
      const p = t!.best(k);
      return p && !p.way && !p.aggregate ? [p] : [];
    });
  }

  protected override importedRoutes(v6: boolean): ReturnType<L3Device['vpnImports']> {
    return this.box.vpnImports(this, v6);
  }

  /** A packet whose VPN label was ours: from here on this VRF routes it. */
  fromCore(p: IpPacket): void {
    const ingress = this.ipInterfaces()[0];
    if (this.ownsIp(p.dst)) return this.deliverLocal(p);
    if (ingress) this.forward(p, ingress);
  }

  protected override output(p: IpPacket, path: Resolved, ours = true): void {
    const { vpn } = path.route;
    if (!vpn) return super.output(p, path, ours);
    if (ours) this.ipStats.sent++;
    this.box.sendVpn(p, vpn);
  }

  protected override sendVpn6(p: Ipv6Packet, vpn: NonNullable<Route['vpn']>): void {
    this.box.sendVpn(p, vpn);
  }

  /** `ip route vrf ... global`: out of an interface, or towards a next hop, that the global table knows. */
  protected override globalExit(s: StaticRoute): Interface | undefined {
    if (s.exitInterface) return this.box.findIface(s.exitInterface);
    return s.nextHop === undefined ? undefined : this.box.lookup(s.nextHop)?.iface;
  }

  /** The box does these once, for all of its VRFs. */
  protected override tickServices(): void {}

  protected override settleServices(): boolean {
    return false;
  }

  override runTimers(): boolean {
    this.reportAclFlows();
    return false;
  }

  protected override send(out: Interface, frame: Frame): void {
    this.box.sendFor(out, frame);
  }

  protected override transmitL3(iface: Interface, dstMac: MacAddress, payload: Packet, srcMac?: MacAddress): void {
    this.countSent(dstMac, payload);
    this.box.transmitFor(iface, dstMac, payload, srcMac);
  }
}

/** `vrf definition <name>`. */
export function defineVrf(d: L3Device, name: string): Vrf {
  let v = d.vrfs.get(name) as Vrf | undefined;
  if (!v) d.vrfs.set(name, (v = new Vrf(d, name)));
  return v;
}

/** `vrf forwarding <name>`: the interface changes routers, and loses its addresses on the way. */
export function moveInterface(d: L3Device, i: Interface, name: string | undefined): string | undefined {
  if (i.vrf === name) return undefined;
  if (name !== undefined && !d.vrfs.has(name)) throw new Error(`VRF ${name} does not exist or is not configured`);
  const had4 = i.ip !== undefined;
  const had6 = (i.ipv6?.addresses.length ?? 0) > 0;
  if (i.dhcpClient) d.contextOf(i).disableDhcpClient(i);
  i.ip = undefined;
  if (i.ipv6) Object.assign(i.ipv6, { addresses: [], linkLocal: undefined, enabled: false });
  i.hsrp = i.vrrp = i.glbp = undefined;
  const old = i.vrf;
  i.vrf = name;
  const why = name === undefined ? `disabling VRF ${old}` : `enabling VRF ${name}`;
  return [...(had4 ? [`% Interface ${i.name} IPv4 disabled and address(es) removed due to ${why}`] : []), ...(had6 ? [`% Interface ${i.name} IPv6 disabled and address(es) removed due to ${why}`] : [])].join('\n') || undefined;
}
