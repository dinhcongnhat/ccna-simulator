import {
  IpDevice,
  L3Device,
  Pc,
  Switch,
  networkAddress,
  normaliseIfName,
  prefixToMask,
  sameSubnet,
  type Device,
  type Interface,
  type Topology,
} from '@ccna-sim/engine';
import type { AiAutoFinding } from './context-compiler';

export interface AddressRow {
  device: string;
  iface: string;
  address: string;
  gateway?: string;
}

const other = (i: Interface) => (i.link ? (i.link.a === i ? i.link.b : i.link.a) : undefined);
const at = (i: Interface) => `${i.device.hostname} ${i.name}`;
const range = (v: Set<number> | 'all') => (v === 'all' ? 'all' : [...v].sort((a, b) => a - b).join(',') || 'none');
const isSwitchport = (i: Interface) => i.device instanceof Switch && (i.kind === 'physical' || i.kind === 'port-channel') && !i.routed;
/** The VLAN an interface with an address belongs to, seen from the switches. */
const vlanOf = (i: Interface) => (i.kind === 'svi' ? i.vlan : i.kind === 'subinterface' ? i.encapVlan : undefined);

/**
 * Faults that can be read from the state of the network alone: both ends of a cable, a host and its gateway,
 * neighbours that should talk. They point Nori at the place to look, so a wrong one costs more than a missing one.
 */
export function networkFindings(topology: Topology, addressing: readonly AddressRow[] = []): AiAutoFinding[] {
  const out: AiAutoFinding[] = [];
  const devices = [...topology.devices.values()];
  const add = (severity: AiAutoFinding['severity'], layer: AiAutoFinding['layer'], device: Device | undefined, message: string) =>
    out.push({ severity, layer, device: device?.hostname, message });

  // ------------------------------------------------------------ both ends of each cable
  for (const { a, b } of topology.links) {
    if (isSwitchport(a) && isSwitchport(b)) {
      if (!!a.channelGroup !== !!b.channelGroup) {
        const [inside, outside] = a.channelGroup ? [a, b] : [b, a];
        add('error', 'L2-Switching', outside.device, `${at(inside)} is in channel-group ${inside.channelGroup!.id}, but its other end ${at(outside)} is in none.`);
      } else if (a.channelGroup && b.channelGroup) {
        const modes = [a.channelGroup.mode, b.channelGroup.mode].sort().join('+');
        if (!['on+on', 'active+active', 'active+passive', 'desirable+desirable', 'auto+desirable'].includes(modes))
          add('error', 'L2-Switching', a.device, `EtherChannel modes do not match: ${at(a)} is "${a.channelGroup.mode}", ${at(b)} is "${b.channelGroup.mode}". No bundle forms.`);
      }
      if (a.mode !== b.mode) add('error', 'L2-Switching', a.device, `${at(a)} is ${a.mode} but its other end ${at(b)} is ${b.mode}.`);
      else if (a.mode === 'trunk') {
        if (a.nativeVlan !== b.nativeVlan) add('error', 'L2-Switching', a.device, `Native VLAN mismatch: ${at(a)} uses ${a.nativeVlan}, ${at(b)} uses ${b.nativeVlan}.`);
        const [left, right] = [a.device as Switch, b.device as Switch];
        const lost = [...left.vlans.keys()].filter((v) => v !== 1 && right.vlans.has(v) && [a, b].some((p) => p.allowedVlans !== 'all' && !p.allowedVlans.has(v)));
        if (lost.length) add('warning', 'L2-Switching', a.device, `The trunk ${at(a)} - ${at(b)} does not carry VLAN ${lost.join(',')}, which exists on both switches (allowed: ${range(a.allowedVlans)} / ${range(b.allowedVlans)}).`);
      } else if (a.accessVlan !== b.accessVlan) add('error', 'L2-Switching', a.device, `${at(a)} is in access VLAN ${a.accessVlan}, its other end ${at(b)} in VLAN ${b.accessVlan}.`);
      continue;
    }
    const port = isSwitchport(a) ? a : isSwitchport(b) ? b : undefined;
    const far = port === a ? b : a;
    if (port) {
      const subs = far.device.interfaces.filter((i) => i.kind === 'subinterface' && i.parent === far && i.encapVlan !== undefined);
      if (subs.length && port.mode !== 'trunk')
        add('error', 'L2-Switching', port.device, `${at(port)} is an access port, but ${at(far)} has 802.1Q subinterfaces (${subs.map((s) => s.name).join(', ')}): the switch port has to be a trunk.`);
      if (subs.length && port.mode === 'trunk' && port.allowedVlans !== 'all') {
        const lost = subs.filter((s) => !(port.allowedVlans as Set<number>).has(s.encapVlan!));
        if (lost.length) add('error', 'L2-Switching', port.device, `The trunk ${at(port)} does not allow VLAN ${lost.map((s) => s.encapVlan).join(',')} that ${far.device.hostname} routes.`);
      }
      if (far.device instanceof Pc && port.mode === 'trunk' && !far.device.hostname.toLowerCase().includes('ap')) add('warning', 'L2-Switching', port.device, `${at(port)} goes to the end device ${far.device.hostname} but is a trunk.`);
    } else if (a.ip && b.ip && (a.ip.prefix !== b.ip.prefix || !sameSubnet(a.ip.address, b.ip.address, a.ip.prefix))) {
      add('error', 'L3-Routing', a.device, `The two ends of one cable are in different subnets: ${at(a)} ${a.ip.address}/${a.ip.prefix}, ${at(b)} ${b.ip.address}/${b.ip.prefix}.`);
    }
  }

  // ------------------------------------------------------------ VLANs that ports use but the switch does not have
  for (const d of devices) {
    if (!(d instanceof Switch)) continue;
    for (const p of d.interfaces) {
      if (isSwitchport(p) && p.link && p.mode === 'access' && !d.vlans.has(p.accessVlan)) add('error', 'L2-Switching', d, `${at(p)} is in VLAN ${p.accessVlan}, which does not exist on ${d.hostname}.`);
      if (p.kind === 'svi' && p.vlan !== undefined && p.ip && !d.vlans.has(p.vlan)) add('error', 'L2-Switching', d, `${at(p)} has an address, but VLAN ${p.vlan} does not exist on ${d.hostname}, so the SVI stays down.`);
    }
  }

  // ------------------------------------------------------------ addresses
  const ifaces = devices.flatMap((d) => d.interfaces.filter((i) => i.ip && i.kind !== 'virtual-access'));
  const byAddress = new Map<string, Interface[]>();
  for (const i of ifaces) byAddress.set(i.ip!.address, [...(byAddress.get(i.ip!.address) ?? []), i]);
  for (const [address, same] of byAddress) {
    if (same.length > 1 && new Set(same.map((i) => i.device)).size > 1 && !address.startsWith('169.254.')) add('error', 'L3-Routing', same[0]!.device, `Duplicate address ${address}: ${same.map(at).join(' and ')}.`);
  }

  // HSRP, VRRP and GLBP: the gateway is an address of the group.
  const virtual = new Set(devices.flatMap((d) => d.interfaces.flatMap((i) => [...(i.hsrp?.groups ?? []), ...(i.vrrp ?? []), ...(i.glbp ?? [])].map((g) => g.vip))));
  for (const d of devices) {
    if (!(d instanceof Pc)) continue;
    const nic = d.interfaces.find((i) => i.ip);
    if (!nic?.ip) continue;
    if (nic.ip.address.startsWith('169.254.')) {
      add('error', 'L3-Routing', d, `${d.hostname} has the self-assigned address ${nic.ip.address}: it asked for DHCP and got no answer.`);
      continue;
    }
    const gw = d.defaultGateway;
    if (!gw) continue;
    if (!sameSubnet(nic.ip.address, gw, nic.ip.prefix)) {
      add('error', 'L3-Routing', d, `The gateway ${gw} of ${d.hostname} is outside its own subnet ${networkAddress(nic.ip.address, nic.ip.prefix)}/${nic.ip.prefix} (address ${nic.ip.address}, mask ${prefixToMask(nic.ip.prefix)}).`);
      continue;
    }
    const owner = byAddress.get(gw)?.find((i) => i.device !== d);
    if (!owner) {
      if (!virtual.has(gw) && !devices.some((x) => x !== d && x instanceof IpDevice && x.answersTo(gw))) add('error', 'L3-Routing', d, `No device has the gateway address ${gw} that ${d.hostname} uses.`);
      continue;
    }
    if (owner.ip!.prefix !== nic.ip.prefix) add('error', 'L3-Routing', d, `Mask mismatch: ${d.hostname} uses /${nic.ip.prefix}, its gateway ${at(owner)} uses /${owner.ip!.prefix}.`);
    const port = other(nic);
    const vlan = vlanOf(owner);
    if (port && isSwitchport(port) && port.mode === 'access' && vlan !== undefined && port.accessVlan !== vlan && port.voiceVlan !== vlan)
      add('error', 'L2-Switching', port.device, `${d.hostname} is plugged into ${at(port)} in VLAN ${port.accessVlan}, but its gateway ${gw} is ${at(owner)} in VLAN ${vlan}.`);
  }

  // ------------------------------------------------------------ the addressing table of the task
  for (const row of addressing) {
    const d = devices.find((x) => x.hostname.toLowerCase() === row.device.toLowerCase());
    const want = /^(\d+\.\d+\.\d+\.\d+)(?:\s*\/\s*(\d+)|\s+(255\.[\d.]+))?/.exec(row.address.trim());
    if (!d || !want) continue;
    const name = normaliseIfName(row.iface);
    const i = d.interfaces.find((x) => normaliseIfName(x.name) === name) ?? (d instanceof Pc ? d.interfaces.find((x) => x.ip) : undefined);
    const mask = want[2] ? `/${want[2]}` : want[3] ? ` ${want[3]}` : '';
    if (!i?.ip) add('info', 'L3-Routing', d, `Not configured yet: ${row.device} ${row.iface} should have ${want[1]}${mask}.`);
    else if (i.ip.address !== want[1] || (want[2] && i.ip.prefix !== Number(want[2])) || (want[3] && prefixToMask(i.ip.prefix) !== want[3]))
      add('error', 'L3-Routing', d, `${at(i)} has ${i.ip.address}/${i.ip.prefix}, the addressing table says ${want[1]}${mask}.`);
  }

  // ------------------------------------------------------------ routing
  const routers = devices.filter((d): d is L3Device => d instanceof L3Device && d.powered && !(d instanceof Switch && !d.ipRouting) && d.interfaces.some((i) => i.ip && i.isUp));
  for (const r of routers) {
    for (const s of r.staticRoutes) {
      if (!s.nextHop || s.exitInterface) continue;
      const on = r.interfaces.find((i) => i.ip && sameSubnet(i.ip.address, s.nextHop!, i.ip.prefix));
      const label = `ip route ${s.network} ${prefixToMask(s.prefix)} ${s.nextHop}`;
      if (!on) add('warning', 'L3-Routing', r, `${r.hostname}: the next hop of "${label}" is in none of its connected subnets.`);
      else if (!devices.some((x) => x !== r && x instanceof IpDevice && x.answersTo(s.nextHop!))) add('error', 'L3-Routing', r, `${r.hostname}: no device has the next-hop address of "${label}".`);
    }
  }
  if (routers.length > 1) {
    const hostNets = new Map<string, { network: string; prefix: number; who: string }>();
    for (const d of devices) {
      const ip = d instanceof Pc ? d.interfaces.find((i) => i.ip)?.ip : undefined;
      if (!ip || ip.address.startsWith('169.254.')) continue;
      const network = networkAddress(ip.address, ip.prefix);
      if (!hostNets.has(network)) hostNets.set(network, { network, prefix: ip.prefix, who: d.hostname });
    }
    for (const r of routers) {
      const table = r.routingTable();
      const lost = [...hostNets.values()].filter((n) => !table.some((t) => t.prefix <= n.prefix && sameSubnet(t.network, n.network, t.prefix)));
      if (lost.length) add('info', 'L3-Routing', r, `${r.hostname} has no route to ${lost.map((n) => `${n.network}/${n.prefix} (${n.who})`).join(', ')}. Traffic and replies that need it are dropped here; normal only when NAT hides that network or the task keeps it apart.`);
    }
  }

  // Neighbours: interfaces of different routers in one subnet.
  const segments = new Map<string, Interface[]>();
  for (const i of ifaces) {
    if (!(i.device instanceof L3Device) || i.kind === 'loopback') continue;
    const key = networkAddress(i.ip!.address, i.ip!.prefix);
    segments.set(key, [...(segments.get(key) ?? []), i]);
  }
  for (const group of segments.values()) {
    for (let x = 0; x < group.length; x++) {
      for (let y = x + 1; y < group.length; y++) {
        const [a, b] = [group[x]!, group[y]!];
        if (a.device !== b.device) neighbours(a, b, add);
      }
    }
  }
  for (const r of routers) {
    for (const n of r.bgp?.neighbors.values() ?? []) {
      const peer = devices.find((x): x is L3Device => x !== r && x instanceof L3Device && x.answersTo(n.address));
      if (peer?.bgp && peer.bgp.as !== n.remoteAs) add('error', 'L3-Routing', r, `${r.hostname} expects AS ${n.remoteAs} at BGP neighbor ${n.address}, but ${peer.hostname} runs AS ${peer.bgp.as}.`);
      else if (n.state !== 'Established') add('warning', 'L3-Routing', r, `${r.hostname}: the BGP session with ${n.address} is ${n.state}.`);
    }
  }

  const rank = { error: 0, warning: 1, info: 2 };
  const seen = new Set<string>();
  return out.filter((f) => !seen.has(f.message) && seen.add(f.message)).sort((p, q) => rank[p.severity] - rank[q.severity]);
}

function neighbours(a: Interface, b: Interface, add: (s: AiAutoFinding['severity'], l: AiAutoFinding['layer'], d: Device, m: string) => void) {
  const [da, db] = [a.device as L3Device, b.device as L3Device];
  const run = (d: L3Device, i: Interface) => [...d.ospf.values()].find((p) => p.areaFor(i) !== undefined);
  const [pa, pb] = [run(da, a), run(db, b)];
  if (pa && pb) {
    const [areaA, areaB] = [pa.areaFor(a), pb.areaFor(b)];
    if (areaA !== areaB) add('error', 'L3-Routing', da, `OSPF area mismatch: ${at(a)} is in area ${areaA}, ${at(b)} in area ${areaB}.`);
    if (pa.helloInterval(a) !== pb.helloInterval(b) || pa.deadInterval(a) !== pb.deadInterval(b))
      add('error', 'L3-Routing', da, `OSPF timer mismatch: ${at(a)} hello ${pa.helloInterval(a)}/dead ${pa.deadInterval(a)}, ${at(b)} hello ${pb.helloInterval(b)}/dead ${pb.deadInterval(b)}.`);
    // Both ends passive is a choice, as on a LAN of users behind HSRP.
    for (const [p, i, q, far] of [[pa, a, pb, b], [pb, b, pa, a]] as const) if (p.isPassive(i) && !q.isPassive(far)) add('error', 'L3-Routing', i.device, `${at(i)} is passive in OSPF, so it never becomes a neighbor of ${at(far)}.`);
    if (areaA !== undefined && areaB !== undefined && pa.authType(a, areaA) !== pb.authType(b, areaB)) add('error', 'L3-Routing', da, `OSPF authentication differs: ${at(a)} uses ${pa.authType(a, areaA)}, ${at(b)} uses ${pb.authType(b, areaB)}.`);
    if (pa.routerId && pa.routerId === pb.routerId) add('error', 'L3-Routing', da, `${da.hostname} and ${db.hostname} use the same OSPF router ID ${pa.routerId}.`);
  } else if (da.ospf.size && db.ospf.size && (pa || pb)) {
    const [off, on] = pa ? [b, a] : [a, b];
    add('warning', 'L3-Routing', off.device, `OSPF runs on ${at(on)} but not on ${at(off)} in the same subnet: no network statement or "ip ospf area" covers it.`);
  }
  const [ea, eb] = [[...da.eigrp.keys()], [...db.eigrp.keys()]];
  if (ea.length && eb.length && !ea.some((as) => eb.includes(as))) add('error', 'L3-Routing', da, `EIGRP AS mismatch: ${da.hostname} runs AS ${ea.join(',')}, ${db.hostname} AS ${eb.join(',')}.`);
}
