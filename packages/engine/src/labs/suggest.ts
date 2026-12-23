import type { Topology } from '../core/topology';
import { networkAddress } from '../core/addressing';
import { LightweightAp } from '../devices/ap';
import { shortName, type Device } from '../devices/device';
import { Firewall } from '../devices/firewall';
import { IosDevice } from '../devices/ios-device';
import { L3Device } from '../devices/l3-device';
import { Pc } from '../devices/pc';
import { Router } from '../devices/router';
import { Switch } from '../devices/switch';
import { WirelessController, wlanSecurity } from '../devices/wlc';
import { channelProtocol } from '../switching/etherchannel';
import { evaluate } from './checks';
import type { Check } from './types';

export type SuggestionTopic = 'routing' | 'switching' | 'redundancy' | 'services' | 'firewall' | 'wireless';

export interface ObjectiveSuggestion {
  topic: SuggestionTopic;
  text: string;
  check: Check;
}

/**
 * What a network that works can be graded on: every fact below is read from the running devices and
 * is true at this moment. An author builds the finished network, picks the facts that matter, and
 * hands out a version without the configuration. Nothing here sends traffic.
 */
export function suggestObjectives(topology: Topology): ObjectiveSuggestion[] {
  const out: ObjectiveSuggestion[] = [];
  const add = (topic: SuggestionTopic, text: string, check: Check) => void out.push({ topic, text, check });
  for (const d of topology.devices.values()) {
    if (!d.powered) continue;
    const device = d.hostname;
    if (d instanceof L3Device) {
      routing(d, device, add);
      redundancy(d, device, add);
      for (const i of d.interfaces) {
        for (const direction of ['in', 'out'] as const) {
          const acl = i.accessGroup?.[direction];
          if (acl) add('firewall', `${device} · ACL ${acl} ${direction} · ${shortName(i.name)}`, { type: 'accessGroup', device, interface: i.name, direction, acl });
        }
      }
    }
    if (d instanceof IosDevice && d.ntp.sync) add('services', `${device} · NTP ${d.ntp.sync.server}`, { type: 'ntpSynced', device, server: d.ntp.sync.server });
    if (d instanceof Firewall) firewall(d, device, add);
    else if (d instanceof L3Device) {
      for (const m of d.nat.statics) add('services', `${device} · NAT ${m.local} → ${m.global}`, { type: 'natStatic', device, local: m.local, global: m.global });
      if (d.nat.rules.some((r) => r.overload)) add('services', `${device} · NAT overload`, { type: 'natOverload', device });
    }
    if (d instanceof Switch) switching(d, device, add);
    if (d instanceof Pc) {
      host(d, device, add);
      if (d.remote.dialSession) add('services', `${device} · PPPoE ${d.remote.dial?.username ?? ''}`.trim(), { type: 'pppoeSession', device });
      if (d.remote.connected) add('firewall', `${device} · VPN ${d.remote.state.user}`, { type: 'vpnUser', device, user: d.remote.state.user });
    }
    if (d instanceof Router || d instanceof Firewall) {
      if ([...d.pppoe.dials.values()].some((x) => x.session?.state === 'up')) add('services', `${device} · PPPoE`, { type: 'pppoeSession', device });
      for (const x of d.pppoe.served.values()) if (x.state === 'up' && x.user) add('services', `${device} · PPPoE ${x.user}`, { type: 'pppoeSession', device, user: x.user });
    }
    if (d instanceof LightweightAp && d.controller) add('wireless', `${device} · ${d.controller.name}`, { type: 'apJoined', device });
    if (d instanceof WirelessController) {
      for (const w of d.wlans.values()) if (w.enabled) add('wireless', `${device} · WLAN ${w.ssid}`, { type: 'wlan', device, ssid: w.ssid, enabled: true, security: wlanSecurity(w) as never });
    }
  }
  const lookup = (name: string): Device => topology.get(name);
  return out.filter((s) => {
    try {
      return evaluate(s.check, lookup).pass;
    } catch {
      return false;
    }
  });
}

type Add = (topic: SuggestionTopic, text: string, check: Check) => void;

function routing(d: L3Device, device: string, add: Add): void {
  for (const { n } of [...d.ospf.values()].flatMap((p) => p.neighbors()))
    if (n.state === 'FULL') add('routing', `${device} · OSPF ${n.routerId} FULL`, { type: 'ospfNeighbor', device, neighbor: n.routerId, state: 'FULL' });
  for (const [as, p] of d.eigrp) for (const [neighbor, n] of p.neighborTable) if (n.up) add('routing', `${device} · EIGRP ${as} · ${neighbor}`, { type: 'eigrpNeighbor', device, as, neighbor });
  for (const p of d.isis.values()) for (const a of p.adjacencies.values()) if (a.state === 'UP') add('routing', `${device} · IS-IS L${a.level} ${p.nameOf(a.system)}`, { type: 'isisNeighbor', device, neighbor: p.nameOf(a.system), level: a.level });
  for (const [neighbor, n] of d.bgp?.neighbors ?? []) add('routing', `${device} · BGP ${neighbor} (AS ${n.remoteAs})`, { type: 'bgpNeighbor', device, neighbor, remoteAs: n.remoteAs });
  const known = new Set<string>();
  for (const r of d.routingTable()) {
    const key = `${r.network}/${r.prefix}`;
    if (['C', 'L', 'LC'].includes(r.code) || known.has(key)) continue;
    known.add(key);
    add('routing', `${device} · ${r.code} ${key}`, { type: 'route', device, network: r.network, prefix: r.prefix, code: r.code });
  }
}

function redundancy(d: L3Device, device: string, add: Add): void {
  for (const t of d.tracking.tracks.values()) if (t.up) add('redundancy', `${device} · Track ${t.id}`, { type: 'track', device, id: t.id, state: 'up' });
  for (const g of d.hsrp.groups()) {
    if (g.state !== 'Active' && g.state !== 'Standby') continue;
    const { group, vip } = g.config;
    add('redundancy', `${device} · HSRP ${group} ${g.state}${vip ? ` · ${vip}` : ''}`, { type: 'hsrp', device, interface: g.iface.name, group, state: g.state, ...(vip ? { vip } : {}) });
  }
  for (const g of d.vrrp.groups()) {
    if (g.state !== 'Master' && g.state !== 'Backup') continue;
    const { group, vip } = g.config;
    add('redundancy', `${device} · VRRP ${group} ${g.state}${vip ? ` · ${vip}` : ''}`, { type: 'vrrp', device, interface: g.iface.name, group, state: g.state, ...(vip ? { vip } : {}) });
  }
}

function firewall(d: Firewall, device: string, add: Add): void {
  for (const i of d.interfaces) if (i.nameif) add('firewall', `${device} · ${shortName(i.name)} = ${i.nameif} (${i.securityLevel ?? 0})`, { type: 'firewallZone', device, interface: i.name, zone: i.nameif, level: i.securityLevel });
  for (const peer of d.vpn.tunnels.keys()) add('firewall', `${device} · VPN ${peer}`, { type: 'vpnTunnel', device, peer });
  if (d.failover.enabled) add('redundancy', `${device} · Failover`, { type: 'failover', device });
}

function switching(d: Switch, device: string, add: Add): void {
  for (const [id, name] of d.vlans) if (id !== 1 && id < 1002) add('switching', `${device} · VLAN ${id} ${name}`, { type: 'vlan', device, id, name });
  for (const i of d.interfaces) {
    if (!i.isUp || i.routed) continue;
    if (i.kind === 'port-channel') {
      const members = d.bundledMembers(i);
      const mode = members[0]?.channelGroup;
      if (mode) add('switching', `${device} · EtherChannel ${mode.id} (${members.length})`, { type: 'etherchannel', device, group: mode.id, bundled: members.length, protocol: channelProtocol(mode.mode) as 'lacp' | 'pagp' | 'on' });
    }
    if (i.kind !== 'physical' && i.kind !== 'port-channel') continue;
    if (i.mode === 'trunk') add('switching', `${device} · Trunk ${shortName(i.name)}`, { type: 'trunk', device, interface: i.name, nativeVlan: i.nativeVlan, ...(i.allowedVlans === 'all' ? {} : { allowed: [...i.allowedVlans] }) });
    else if (i.accessVlan !== 1) add('switching', `${device} · ${shortName(i.name)} → VLAN ${i.accessVlan}`, { type: 'accessVlan', device, interface: i.name, vlan: i.accessVlan });
  }
  for (const vlan of d.stp.mst ? d.vlans.keys() : d.stp.vlans.keys()) if (vlan !== 1 && d.stp.isRoot(d.stp.treeOf(vlan))) add('switching', `${device} · STP root VLAN ${vlan}`, { type: 'stpRoot', device, vlan });
}

function host(d: Pc, device: string, add: Add): void {
  const ip = d.nic.ip;
  if (!ip) return;
  const network = networkAddress(ip.address, ip.prefix);
  add('services', `${device} · DHCP ${network}/${ip.prefix}`, { type: 'dhcpLease', device, network, prefix: ip.prefix, ...(d.gateway ? { gateway: d.gateway } : {}) });
  const ssid = d.wifi?.connected ? d.wifi.bss?.wlan.ssid : undefined;
  if (ssid) add('wireless', `${device} · Wi-Fi ${ssid}`, { type: 'wirelessClient', device, ssid, network, prefix: ip.prefix });
}
