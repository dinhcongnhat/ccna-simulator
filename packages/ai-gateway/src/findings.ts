import {
  Firewall,
  IpDevice,
  L3Device,
  Pc,
  Switch,
  networkAddress,
  normaliseIfName,
  prefixToMask,
  sameSubnet,
  shortName,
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

  // ------------------------------------------------------------ interfaces that have an address and are shut
  for (const d of devices) {
    if (!d.powered || !(d instanceof L3Device)) continue;
    for (const i of d.interfaces) {
      // A cabled port that is shut is reported with its cable.
      if (i.kind === 'port-channel' && !i.adminUp && d.interfaces.some((m) => m.channelGroup?.id === Number(/\d+$/.exec(i.name)?.[0]) && m.link)) add('error', 'L2-Switching', d, `${at(i)} is shut down, so the whole bundle carries nothing although its cables are plugged in.`);
      else if (i.ip && !i.adminUp && !i.link) add('warning', 'L3-Routing', d, `${at(i)} has the address ${i.ip.address}/${i.ip.prefix} but is shut down, so ${d.hostname} neither routes nor advertises that network.`);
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
      // A next hop may be reached by another route, such as the host route of a PPP link.
      if (!on && r.routingTable().some((t) => t.prefix > 0 && !(t.network === s.network && t.prefix === s.prefix) && sameSubnet(t.network, s.nextHop!, t.prefix))) continue;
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

  // Lines that promise something the router does not have.
  for (const r of routers) {
    const table = r.routingTable();
    // The standby unit of a firewall pair has the lines, not the routes.
    if (!table.some((t) => t.prefix === 0) && !(r instanceof Firewall && r.failover.passive)) {
      for (const p of r.ospf.values()) if (p.defaultOriginate && !p.defaultAlways) add('error', 'L3-Routing', r, `${r.hostname} has "default-information originate" in OSPF ${p.pid}, but no default route of its own, so it advertises none: a route 0.0.0.0 0.0.0.0 to its provider is missing.`);
    }
    const [inside, outside] = [r.interfaces.filter((i) => i.nat === 'inside'), r.interfaces.filter((i) => i.nat === 'outside')];
    if (inside.length && outside.length && !r.nat.configured) add('error', 'L3-Routing', r, `${r.hostname} has NAT inside (${inside.map((i) => shortName(i.name)).join(', ')}) and outside (${outside.map((i) => shortName(i.name)).join(', ')}) interfaces, but no "ip nat inside source" rule: nothing is translated.`);
    else if (r.nat.rules.length && (!inside.length || !outside.length)) add('error', 'L3-Routing', r, `${r.hostname} has a NAT rule, but no interface is marked "ip nat ${inside.length ? 'outside' : 'inside'}".`);
  }

  // A network that its router leaves out of the protocol that carries the others.
  for (const r of routers) {
    const users = r.interfaces.filter((i) => i.ip && i.isUp && i.kind !== 'loopback' && devices.some((d) => d instanceof Pc && d.nic.ip && sameSubnet(d.nic.ip.address, i.ip!.address, i.ip!.prefix)));
    const nets = (list: Interface[]) => list.map((i) => `${networkAddress(i.ip!.address, i.ip!.prefix)}/${i.ip!.prefix}`).join(', ');
    const compare = (name: string, has: (i: Interface) => boolean) => {
      const [inside, outside] = [users.filter(has), users.filter((i) => !has(i))];
      if (inside.length && outside.length) add('warning', 'L3-Routing', r, `${r.hostname} advertises ${nets(inside)} in ${name}, but not its connected ${nets(outside)}: a forgotten line, or on purpose when others need not reach it.`);
    };
    for (const p of r.ospf.values()) compare('OSPF', (i) => p.areaFor(i) !== undefined);
    if (r.bgp) {
      const table = r.bgp.networks;
      compare('BGP', (i) => table.some((n) => sameSubnet(i.ip!.address, n.network, n.prefix)));
    }
  }

  // One group of HSRP, VRRP or GLBP has one address and one active router.
  const groups = new Map<string, { iface: Interface; vip?: string; state: string }[]>();
  for (const r of routers) {
    for (const [name, list] of [['HSRP', r.hsrp.groups()], ['VRRP', r.vrrp.groups()], ['GLBP', r.glbp.groups()]] as const) {
      for (const { iface, config, state } of list) {
        if (!iface.ip) continue;
        const k = `${name} group ${config.group} in ${networkAddress(iface.ip.address, iface.ip.prefix)}/${iface.ip.prefix}`;
        groups.set(k, [...(groups.get(k) ?? []), { iface, vip: config.vip, state }]);
      }
    }
  }
  for (const [name, members] of groups) {
    if (new Set(members.flatMap((m) => m.vip ?? [])).size > 1) add('error', 'L3-Routing', members[0]!.iface.device, `${name} has different virtual addresses: ${members.map((m) => `${at(m.iface)} ${m.vip ?? 'none'}`).join(', ')}.`);
    const lead = members.filter((m) => /^(active|master)$/i.test(m.state) && m.iface.isUp);
    if (lead.length > 1) add('error', 'L2-Switching', lead[0]!.iface.device, `${name} has two active routers, ${lead.map((m) => at(m.iface)).join(' and ')}: they do not hear each other, so the VLAN is cut between them or the groups differ.`);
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
    // Two gateways of one network: what one does for the hosts, the other has to do as well.
    const [helps, idle] = [group.filter((i) => i.helpers?.length), group.filter((i) => !i.helpers?.length)];
    const shared = (i: Interface) => Boolean(i.hsrp?.groups.length || i.vrrp?.length || i.glbp?.length);
    if (helps.length && helps.some(shared)) for (const i of idle) if (shared(i)) add('warning', 'L3-Routing', i.device, `${at(i)} has no "ip helper-address", but ${at(helps[0]!)}, the other gateway of the same network, relays DHCP to ${helps[0]!.helpers!.join(', ')}.`);
  }
  // Interfaces that share a network but not its size.
  const gateways = ifaces.filter((i) => i.device instanceof L3Device && i.kind !== 'loopback' && i.kind !== 'tunnel');
  gateways.forEach((a, x) => {
    for (const b of gateways.slice(x + 1)) {
      if (a.device === b.device || a.ip!.prefix === b.ip!.prefix) continue;
      const prefix = Math.min(a.ip!.prefix, b.ip!.prefix);
      const together = vlanOf(a) !== undefined && vlanOf(a) === vlanOf(b) ? sameSubnet(a.ip!.address, b.ip!.address, prefix) : networkAddress(a.ip!.address, a.ip!.prefix) === networkAddress(b.ip!.address, b.ip!.prefix);
      if (together) add('error', 'L3-Routing', a.ip!.prefix > b.ip!.prefix ? a.device : b.device, `Mask mismatch in one network: ${at(a)} is ${a.ip!.address}/${a.ip!.prefix}, ${at(b)} is ${b.ip!.address}/${b.ip!.prefix}.`);
    }
  });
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
  if (Boolean(a.mpls) !== Boolean(b.mpls)) {
    const [on, off] = a.mpls ? [a, b] : [b, a];
    // Towards a customer there is no MPLS; between two routers of a core there is.
    if (off.device.interfaces.some((i) => i.mpls)) add('error', 'L3-Routing', off.device, `${at(on)} has "mpls ip", but ${at(off)} at the other end has not: no LDP session, so labelled traffic (MPLS VPN) stops here.`);
  } else if (a.mpls && b.mpls && da.mpls.enabled && db.mpls.enabled && ![...da.mpls.peers.values()].some((p) => p.state === 'Operational' && p.heard.has(a))) {
    add('error', 'L3-Routing', da, `No LDP session between ${at(a)} and ${at(b)} although both have "mpls ip": each needs a route to the other's LDP router ID (${da.mpls.routerId}, ${db.mpls.routerId}).`);
  }
  const [ea, eb] = [[...da.eigrp.keys()], [...db.eigrp.keys()]];
  if (ea.length && eb.length && !ea.some((as) => eb.includes(as))) add('error', 'L3-Routing', da, `EIGRP AS mismatch: ${da.hostname} runs AS ${ea.join(',')}, ${db.hostname} AS ${eb.join(',')}.`);
}
