import {
  IpDevice,
  L3Device,
  LightweightAp,
  Pc,
  Server,
  Switch,
  WirelessController,
  cableWorks,
  isValidIp,
  networkAddress,
  packetFate,
  sameSubnet,
  shortName,
  type Device,
  type Drop,
  type Interface,
  type Packet,
  type Topology,
  type TraceEntry,
} from '@ccna-sim/engine';

export interface Journey {
  ok: boolean;
  /** Why it fails, in words that are the same for every pair that fails for the same reason. */
  cause?: string;
  /** The same fault in fewer words: pairs that share it belong together. */
  root?: string;
  /** Stopped by a rule, or at a router of the Internet that has no way to private addresses: mostly on purpose. */
  choice?: boolean;
  /** Everything there is to say, a line each. */
  lines: string[];
}

const at = (i: Interface) => `${i.device.hostname} ${shortName(i.name)}`;
const far = (i: Interface) => (i.link ? (i.link.a === i ? i.link.b : i.link.a) : undefined);
const deviceOf = (t: Topology, end: string) => t.find(end.split(' ')[0]!);
const portOf = (end: string) => end.slice(end.indexOf(' ') + 1);

const dialled = (d: Pc) => d.interfaces.find((i) => i !== d.nic && (i.kind === 'ppp' || i.kind === 'dialer') && i.ip && i.isUp);

/** The address people mean by the name of a device. */
export function addressOf(d: Device | undefined): string | undefined {
  if (!d) return undefined;
  // A computer that dials in (PPPoE) has its address on the dialled connection, not on the network card.
  if (d instanceof Pc) return d.nic.ip?.address ?? dialled(d)?.ip?.address ?? d.nic.ipv6?.addresses[0]?.address;
  const withIp = d.interfaces.filter((i) => i.ip);
  return (withIp.find((i) => i.kind === 'loopback') ?? withIp.find((i) => i.isUp) ?? withIp[0])?.ip?.address;
}

/** Whoever answers for an address, a virtual one of HSRP, VRRP or GLBP too. */
function ownerOf(t: Topology, address: string): Interface | undefined {
  const all = [...t.devices.values()].flatMap((d) => d.interfaces);
  return (
    all.find((i) => i.ip?.address === address || i.secondary?.some((s) => s.address === address) || i.ipv6?.addresses.some((a) => a.address === address)) ??
    all.find((i) => i.isUp && [...(i.hsrp?.groups ?? []), ...(i.vrrp ?? []), ...(i.glbp ?? [])].some((g) => g.vip === address))
  );
}

/** What travels inside a dialled line (PPPoE). */
const inner = (p: Packet | undefined): Packet | undefined => (p?.kind === 'pppoe' && p.ppp?.protocol === 'IP' ? p.ppp.packet : p);
const isEcho = (q: Packet | undefined, reply: boolean, p = inner(q)) => (p?.kind === 'icmp' || p?.kind === 'icmpv6') && p.type === (reply ? 'echo-reply' : 'echo-request');
const isSealed = (q: Packet | undefined, p = inner(q)) => p?.kind === 'gre' || p?.kind === 'esp' || p?.kind === 'ipip' || (p?.kind === 'udp' && (p.esp !== undefined || p.dtls !== undefined));
const vlanAt = (port: Interface, frame: { vlan?: number }) => frame.vlan ?? (port.device instanceof Switch && !port.routed ? (port.mode === 'trunk' ? port.nativeVlan : port.accessVlan) : undefined);

/** The hops that brought a frame to `end`, first one first. */
function wayTo(t: Topology, frames: TraceEntry[], end: Device): TraceEntry[] {
  const way: TraceEntry[] = [];
  let here: Device | undefined = end;
  for (let k = frames.length - 1; k >= 0 && way.length < 40; k--) {
    if (deviceOf(t, frames[k]!.to) !== here) continue;
    way.unshift(frames[k]!);
    here = deviceOf(t, frames[k]!.from);
  }
  return way;
}

/** "PC1 > Gi0/1 SW1 Gi0/8 > Gi0/0 R1": the port a frame came in by, the device, the port it left by. */
function wayText(way: TraceEntry[]): string {
  if (!way.length) return '';
  const out = [`${way[0]!.from.split(' ')[0]} ${portOf(way[0]!.from)}`];
  way.forEach((e, k) => {
    const next = way[k + 1];
    out.push(`${portOf(e.to)}${e.frame.vlan !== undefined ? ` (VLAN ${e.frame.vlan})` : ''} ${e.to.split(' ')[0]}${next ? ` ${portOf(next.from)}` : ''}`);
  });
  return out.join(' > ');
}

/** What is wrong with a cable or the ports at its ends. */
function linkFault(near: Interface, end: Interface): string | undefined {
  if (!end.device.powered) return `${end.device.hostname} is powered off`;
  for (const i of [near, end]) {
    if (!i.adminUp) return `${at(i)} is shut down`;
    if (i.errDisabled) return `${at(i)} is err-disabled (${i.errDisabled})`;
  }
  if (near.link && !cableWorks(near.link)) return `the cable between ${at(near)} and ${at(end)} is the wrong type or has no matching module`;
  if (!near.isUp || !end.isUp) return `the link between ${at(near)} and ${at(end)} is down`;
  return undefined;
}

type Reached = Map<Device, number | undefined>;

/** The devices a broadcast got to, each with the VLAN it had it in. */
function spread(t: Topology, start: Interface, frames: TraceEntry[], refused: Drop[]): Reached {
  const reached: Reached = new Map([[start.device, start.kind === 'svi' ? start.vlan : start.encapVlan]]);
  for (const e of frames) {
    const d = deviceOf(t, e.to);
    const port = d?.interfaces.find((i) => i.fullName === e.to);
    if (d && port && !reached.has(d) && !refused.some((r) => r.device === d)) reached.set(d, vlanAt(port, e.frame));
  }
  return reached;
}

/** Where a broadcast from `start` stops on every way to `goal`: the VLAN, the trunk, spanning tree, the cable. */
function gaps(start: Interface, goal: Device, reached: Reached, refused: Drop[]): string[] {
  // Only the ways that lead to the goal matter; a broadcast stops in many places by right.
  const leads = (from: Device): boolean => {
    const seen = new Set<Device>([from, ...reached.keys()]);
    const queue = [from];
    for (let d = queue.pop(); d; d = queue.pop()) {
      if (d === goal) return true;
      if (d !== from && !(d instanceof Switch) && d.kind !== 'ap' && d.kind !== 'wlc') continue;
      for (const i of d.interfaces) {
        const next = far(i)?.device;
        if (next && !seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    return false;
  };
  const why = new Set<string>();
  for (const r of refused) if (r.iface && leads(r.device)) why.add(`${at(r.iface)}: ${r.why}`);
  for (const [d, vlan] of reached) {
    for (const i of d.interfaces) {
      const end = far(i);
      if (!end || reached.has(end.device) || !leads(end.device)) continue;
      if (d === start.device && !(d instanceof Switch) && i !== start && i !== start.parent && !(start.kind === 'port-channel' && i.channelGroup)) continue;
      const fault = linkFault(i, end);
      const block = !fault && d instanceof Switch && vlan !== undefined ? d.whyNotOut(i, vlan) : undefined;
      if (fault) why.add(fault);
      else if (block) why.add(`${at(i)} (to ${at(end)}): ${block}`);
    }
  }
  return [...why];
}

/** A neighbor did not answer an ARP request (or a neighbor solicitation). */
function silence(t: Topology, drop: Drop, frames: TraceEntry[], drops: Drop[]): string[] {
  const asked = drop.asked!;
  const [asker, iface] = [drop.device, drop.iface!];
  const asks = (p: Packet | undefined) => (p?.kind === 'arp' && p.op === 'request' && p.targetIp === asked) || (p?.kind === 'icmpv6' && p.type === 'ns' && p.target === asked);
  const requests = frames.filter((e) => asks(e.frame.payload));
  const refused = drops.filter((d) => asks(d.packet));
  const owner = ownerOf(t, asked);
  const reached = spread(t, iface, requests, refused);
  if (!owner) {
    const others = [...reached.keys()].filter((d) => d !== asker).flatMap((d) => d.interfaces.filter((i) => i.ip && i.isUp && (d.kind !== 'switch' || i.vlan === reached.get(d))).map((i) => `${at(i)} ${i.ip!.address}/${i.ip!.prefix}`));
    return [`no device in this network has the address ${asked}${others.length ? `; on that segment there are ${others.slice(0, 6).join(', ')}` : ''}`];
  }
  if (reached.has(owner.device) && owner.device !== asker) {
    const vlan = reached.get(owner.device);
    const replies = frames.filter((e) => e.frame.payload.kind === 'arp' && e.frame.payload.op === 'reply' && e.frame.payload.senderIp === asked);
    if (replies.length) {
      const lost = drops.find((d) => d.packet?.kind === 'arp' && d.packet.op === 'reply');
      return [`${owner.device.hostname} answers, but the ARP reply is lost${lost ? ` at ${lost.iface ? at(lost.iface) : lost.device.hostname}: ${lost.why}` : ` after ${replies.at(-1)!.to}`}`];
    }
    if (!owner.isUp) return [`${asked} is on ${at(owner)}, and that interface is ${owner.adminUp ? 'down' : 'shut down'}`];
    const came = requests.find((e) => deviceOf(t, e.to) === owner.device)!;
    return [`the request reaches ${came.to}${vlan !== undefined ? ` in VLAN ${vlan}` : ''}, but ${asked} is on ${at(owner)}${owner.kind === 'svi' ? ` (VLAN ${owner.vlan})` : owner.encapVlan !== undefined ? ` (VLAN ${owner.encapVlan})` : ''}`];
  }
  const vlan = reached.get(asker) ?? [...reached.values()].find((v) => v !== undefined);
  const search = `${asked.includes(':') ? 'neighbor solicitation' : 'ARP request'}${vlan === undefined ? '' : ` in VLAN ${vlan}`}`;
  const why = gaps(iface, owner.device, reached, refused);
  if (why.length) return why.slice(0, 5).map((w) => `the ${search} for ${asked} (${at(owner)}) does not get through: ${w}`);
  return [`the ${search} for ${asked} never reaches ${at(owner)}${owner.isUp ? '' : ` (that interface is ${owner.adminUp ? 'down' : 'shut down'})`}; it got to ${[...reached.keys()].map((d) => d.hostname).join(', ')}`];
}

/** Why a host has no way out at all, or nothing when it has one. */
function stranded(d: Device, address: string): string | undefined {
  if (!(d instanceof Pc) || address.includes(':')) return undefined;
  const { ip } = d.nic;
  if (!ip && dialled(d)) return undefined;
  if (!ip) return `${d.hostname} has no IPv4 address`;
  if (!d.nic.isUp) {
    const end = far(d.nic);
    return end ? (linkFault(d.nic, end) ?? `${at(d.nic)} is down`) : `${d.hostname} has no cable`;
  }
  if (sameSubnet(address, ip.address, ip.prefix)) return undefined;
  const gw = d.gateway;
  const own = `${networkAddress(ip.address, ip.prefix)}/${ip.prefix}`;
  if (!gw) return `${d.hostname} (${ip.address}/${ip.prefix}) has no default gateway`;
  return sameSubnet(gw, ip.address, ip.prefix) ? undefined : `${d.hostname} (${ip.address}/${ip.prefix}) cannot use its gateway ${gw}: it is outside its own subnet ${own}`;
}

/** Causes that are somebody's decision. */
const RULE = /\bACL\b|access list|traffic filter|zone-based|access map|web filter|source guard|port security|security level|configured rule|policy/i;
const PRIVATE = [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16]] as const;

/** Routes to networks like the one that is missing: a router that knows the neighbors of a network should know it too. */
const privateBlock = (address: string) => PRIVATE.find(([net, prefix]) => sameSubnet(address, net, prefix));
function siblings(d: Device, address: string): string[] {
  const block = privateBlock(address);
  if (!block || !(d instanceof L3Device)) return [];
  return d.routingTable().filter((r) => r.code !== 'C' && r.code !== 'L' && r.prefix >= block[1] && sameSubnet(r.network, block[0], block[1])).map((r) => `${r.network}/${r.prefix} (${r.code})`);
}

/** The router that let a private address out of its NAT outside interface as it was: the answer never finds back. */
function untranslated(way: TraceEntry[], t: Topology, address: string, to: string): string | undefined {
  for (const d of new Set(way.map((e) => deviceOf(t, e.from)))) {
    if (!(d instanceof L3Device)) continue;
    const out = d.lookup(to)?.iface;
    if (out?.nat !== 'outside') continue;
    const some = d.nat.rules.length || d.nat.statics.length;
    return `${at(out)} is its NAT outside, but ${d.hostname} sends the private address ${address} out untranslated: ${some ? 'its "ip nat inside source" rules do not cover that address (look at their ACL), or the packet comes in by an interface without "ip nat inside"' : 'it has no "ip nat inside source" rule at all'}`;
  }
  return undefined;
}

/** Pings from one device to another and follows the packets: where they went, and where and why they stopped. */
export function journey(t: Topology, from: Device, goal: string | Device): Journey {
  const to = typeof goal === 'string' ? goal : goal.hostname;
  const target = typeof goal !== 'string' ? goal : isValidIp(to) || to.includes(':') ? undefined : t.find(to);
  const address = target ? addressOf(target) : to;
  const label = `${from.hostname} > ${target ? `${target.hostname} (${address ?? 'no address'})` : to}`;
  const fail = (cause: string, lines: string[] = [], root = cause): Journey => ({ ok: false, cause, root, lines: [`${label}: FAILS`, ...lines, `  cause: ${cause}`] });
  const unaddressed = (d: Device | undefined) => (d instanceof Pc && d.nic.ip?.address.startsWith('169.254.') ? `${d.hostname} has only the self-assigned address ${d.nic.ip.address}: DHCP gave it none` : undefined);
  if (!(from instanceof IpDevice)) return fail(`${from.hostname} has no IP`);
  if (!from.powered) return fail(`${from.hostname} is powered off`);
  if (!addressOf(from)) return fail(`${from.hostname} has no IP address`);
  if (!address) return fail(target ? `${target.hostname} has no IP address` : `there is no device or address "${to}"`);
  if (!isValidIp(address) && !address.includes(':')) return fail(`there is no device or address "${to}"`);

  const lone = unaddressed(from) ?? unaddressed(target) ?? stranded(from, address);
  if (lone) return fail(lone);

  // Routers drop the packet that triggers ARP, so the path is warmed before it is judged.
  let good = false;
  for (let k = 0; k < 12 && !good; k++) {
    const probes = from.pingAny(address, k ? 1 : 4, 1000);
    t.run();
    good = probes.at(-1)!.success;
  }
  const mark = t.trace.at(-1)?.no ?? 0;
  let probe = false;
  const drops = packetFate.watch(() => {
    const [r] = from.pingAny(address, 1, 1000);
    t.run();
    probe = r!.success;
  });
  const frames = t.trace.filter((e) => e.no > mark);
  const end = target ?? ownerOf(t, address)?.device;
  const requests = frames.filter((e) => isEcho(e.frame.payload, false) || isSealed(e.frame.payload));
  const replies = frames.filter((e) => isEcho(e.frame.payload, true) || isSealed(e.frame.payload));
  if (probe) {
    const way = end ? wayTo(t, frames.filter((e) => isEcho(e.frame.payload, false)), end) : [];
    return { ok: true, lines: [`${label}: works${way.length ? `; path ${wayText(way)}` : ''}`] };
  }
  const answered = replies.some((e) => isEcho(e.frame.payload, true)) || (end !== undefined && drops.some((d) => isEcho(d.packet, true)));
  const arrived = answered || (end !== undefined && requests.some((e) => isEcho(e.frame.payload, false) && deviceOf(t, e.to) === end) && !drops.some((d) => d.device === end && isEcho(d.packet, false)));
  const [what, sent] = arrived ? ['reply', replies] : ['request', requests];
  const mine = drops.filter((d) => isEcho(d.packet, arrived) || isSealed(d.packet) || d.asked !== undefined);
  // A flooded copy may be dropped on the way without harm; what counts is the last place.
  const drop = mine.filter((d) => d.asked === undefined).at(-1) ?? mine.at(-1);
  const place = drop?.device ?? (sent.length ? deviceOf(t, sent.at(-1)!.to) : from);
  const way = place ? wayTo(t, sent, place) : [];
  const lines = [...(arrived ? [`  the request arrives at ${end?.hostname ?? address}; the reply is lost`] : []), ...(way.length ? [`  the ${what} goes ${wayText(way)}`] : [])];
  const alone = arrived && end ? stranded(end, addressOf(from)!) : undefined;
  if (alone) return fail(alone, lines);
  const strange = replies.map((e) => (deviceOf(t, e.to) === from ? inner(e.frame.payload) : undefined)).find((p) => p && 'src' in p && isEcho(p, true) && p.src !== address);
  if (!drop && strange && 'src' in strange) return { ...fail(`the reply comes back to ${from.hostname} from another address, ${strange.src} instead of ${address}: NAT changed it on the way`, lines), choice: true };
  if (!drop) return fail(`the ${what} disappears after ${place?.hostname ?? from.hostname}`, lines);
  const where = drop.iface ? at(drop.iface) : drop.device.hostname;
  if (drop.asked !== undefined && drop.iface) {
    const [first, ...more] = silence(t, drop, frames, drops);
    return fail(`at ${where} there is no ${drop.asked.includes(':') ? 'neighbor' : 'ARP'} answer from ${drop.asked}: ${first}`, [...lines, ...more.map((m) => `  also: ${m}`)], first!.split(' does not get through: ').at(-1));
  }
  const missing = /no route to (\S+)/.exec(drop.why)?.[1];
  const known = missing && isValidIp(missing) ? siblings(drop.device, missing) : [];
  if (known.length) lines.push(`  ${drop.device.hostname} does have routes to ${known.slice(0, 6).join(', ')}: ${missing} is missing among them`);
  // The routers of a provider have public addresses only, and nobody tells them about the networks behind NAT.
  const outside = missing && isValidIp(missing) && !known.length && privateBlock(missing) && drop.device.interfaces.every((i) => !i.ip || !privateBlock(i.ip.address));
  const bare = arrived && missing && end && privateBlock(missing) ? untranslated(wayTo(t, requests, end), t, missing, address) : undefined;
  if (bare) return fail(`${where} drops the reply: ${drop.why}; ${bare}`, lines, bare);
  return { ...fail(`${where} drops the ${what}: ${drop.why}`, lines), ...(outside || RULE.test(drop.why) ? { choice: true } : {}) };
}

/** Why a DHCP client got no address: where its DISCOVER went and who could have answered. */
export function dhcpJourney(t: Topology, pc: Pc): Journey {
  const fail = (cause: string): Journey => ({ ok: false, cause: `${pc.hostname} asks for DHCP and gets no address: ${cause}`, lines: [`${pc.hostname} asks for DHCP and gets no address: ${cause}`] });
  const end = far(pc.nic);
  if (!end && pc.wifi && !pc.wifi.connected) return fail(`it is not connected to Wi-Fi${pc.wifi.profile ? ` "${pc.wifi.profile.ssid}"` : ''}${pc.wifi.reason ? ` (${pc.wifi.reason})` : ''}`);
  if (!end && !pc.wifi) return fail('it has no cable');
  const fault = end && linkFault(pc.nic, end);
  if (fault) return fail(fault);
  const mark = t.trace.at(-1)?.no ?? 0;
  const drops = packetFate.watch(() => {
    pc.renew();
    t.run();
  });
  const ip = pc.nic.ip;
  if (ip && !ip.address.startsWith('169.254.')) return { ok: true, lines: [`${pc.hostname}: DHCP works, it gets ${ip.address}/${ip.prefix}${pc.gateway ? `, gateway ${pc.gateway}` : ''}`] };
  const talk = (e: { packet?: Packet }) => (e.packet?.kind === 'udp' ? e.packet.dhcp?.op : undefined);
  const frames = t.trace.filter((e) => e.no > mark && talk({ packet: e.frame.payload }) !== undefined);
  const op = (names: string[]) => frames.filter((e) => names.includes(talk({ packet: e.frame.payload })!));
  const lost = drops.filter((d) => talk(d) !== undefined || d.asked !== undefined);
  const answers = lost.find((d) => ['offer', 'ack'].includes(talk(d) ?? ''));
  if (answers) return fail(`the ${talk(answers)} of the server is refused at ${answers.iface ? at(answers.iface) : answers.device.hostname}: ${answers.why}`);
  if (op(['offer']).length) return fail(`a server offers an address, but the offer is lost after ${op(['offer']).at(-1)!.to}`);
  const refused = lost.filter((d) => talk(d) === 'discover');
  const broadcast = op(['discover']).filter((e) => e.frame.dst === 'ffff.ffff.ffff');
  const reached = spread(t, pc.nic, broadcast, refused);
  // Whoever could answer or pass it on: an interface with a helper address, or a device with pools.
  const devices = [...t.devices.values()];
  const relays = devices.flatMap((d) => d.interfaces.filter((i) => i.helpers?.length));
  const servers = devices.filter((d): d is L3Device | Server => (d instanceof L3Device || d instanceof Server) && d.dhcpServer.pools.size > 0 && !(d instanceof Server && !d.dhcpEnabled));
  const notes = [...relays.map((i) => ({ goal: i.device, text: `${at(i)} (relay to ${i.helpers!.join(', ')})` })), ...servers.map((d) => ({ goal: d as Device, text: `${d.hostname} (DHCP server for ${[...d.dhcpServer.pools.values()].flatMap((p) => (p.network ? [`${p.network}/${p.prefix}`] : [])).join(', ')})` }))];
  const why = [...new Set(notes.filter((n) => !reached.has(n.goal)).flatMap((n) => gaps(pc.nic, n.goal, reached, refused)))];
  const vlan = [...reached.values()].find((v) => v !== undefined);
  const got = `the DISCOVER${vlan !== undefined ? ` in VLAN ${vlan}` : ''} got to ${[...reached.keys()].filter((d) => d !== pc).map((d) => d.hostname).join(', ') || 'nobody'}`;
  const later = lost.find((d) => d.asked === undefined && !refused.includes(d)) ?? lost.find((d) => d.asked !== undefined);
  return fail(
    [
      `no server answers; ${got}`,
      ...(why.length ? [`it stops at ${why.slice(0, 3).join(' and ')}`] : []),
      ...refused.filter((d) => reached.has(d.device) || d.iface === undefined).slice(0, 2).map((d) => `${d.iface ? at(d.iface) : d.device.hostname}: ${d.why}`),
      ...(later ? [`${later.iface ? at(later.iface) : later.device.hostname}: ${later.why}`] : []),
      notes.length ? `servers and relays in this network: ${notes.slice(0, 8).map((n) => n.text).join('; ')}` : 'no device in this network is a DHCP server or relay',
    ].join('; '),
  );
}

/** Why an access point has not joined a wireless controller: without one it sends out no network. */
export function apJourney(t: Topology, ap: LightweightAp): Journey {
  const fail = (cause: string): Journey => ({ ok: false, cause, lines: [`${ap.hostname} has joined no wireless controller, so it offers no Wi-Fi: ${cause}`] });
  if (ap.controller) return { ok: true, lines: [`${ap.hostname} has joined ${ap.controller.name}`] };
  const end = far(ap.nic);
  if (!end) return fail('it has no cable');
  const fault = linkFault(ap.nic, end);
  if (fault) return fail(fault);
  if (!ap.nic.ip || ap.nic.ip.address.startsWith('169.254.')) return fail(dhcpJourney(t, ap).lines[0]!);
  const controllers = [...t.devices.values()].filter((d): d is WirelessController => d instanceof WirelessController);
  if (!controllers.length) return fail('there is no controller in this network');
  const own = `${ap.nic.ip.address}/${ap.nic.ip.prefix}${ap.defaultGateway ?? ap.gateway ? `, gateway ${ap.defaultGateway ?? ap.gateway}` : ''}`;
  for (const c of controllers) {
    const address = addressOf(c);
    if (!address) continue;
    const way = journey(t, ap, address);
    if (!way.ok) return fail(`it (${own}) does not reach the controller ${c.hostname} ${address}: ${way.cause}`);
    if (!ap.primaryBase && !ap.lease?.option43 && !sameSubnet(address, ap.nic.ip.address, ap.nic.ip.prefix)) return fail(`it (${own}) reaches ${c.hostname} ${address} but nobody tells it that address: no option 43 in its DHCP lease and no primary-base on it`);
  }
  return fail(`it (${own}) reaches the controller; look at \`show ap summary\` and the log of the access point`);
}
