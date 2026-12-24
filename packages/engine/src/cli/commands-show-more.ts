import { prefixToMask } from '../core/addressing';
import { IOS_STATE } from '../core/tcp';
import { shortName, type Interface } from '../devices/device';
import type { IosDevice } from '../devices/ios-device';
import type { IpDevice } from '../devices/ip-device';
import { Router } from '../devices/router';
import { Switch } from '../devices/switch';
import type { OspfProcess, OspfTraffic } from '../routing/ospf';
import { showCdpTraffic, showLldpTraffic } from '../services/discovery';
import { EXEC, INVALID, bundling, requireIos, requireIp, requireL3, requireRouter, requireSwitch, type Command, type Session } from './common';
import { showCef } from './commands-extra';
import { LICENSES } from './commands-reload';
import { showInterfacesStatus } from './show-switching';
import { formatVlanList, runningConfig, showTrunks } from './show';

/** `show` commands that read counters and tables the other files have no place for. */

const counted = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const EMPTY = { hello: 0, dbd: 0, lsu: 0 };
type Kind = keyof typeof EMPTY;

/** `show ip ospf traffic`: what each process and each interface sent and received. */
function ospfTraffic(p: OspfProcess): string {
  const all = [...p.traffic.values()];
  const sum = (dir: 'received' | 'sent', k: Kind) => all.reduce((n, t) => n + t[dir][k].packets, 0);
  const errors = (k: keyof OspfTraffic['errors']) => all.reduce((n, t) => n + t.errors[k], 0);
  const total = (dir: 'received' | 'sent') => sum(dir, 'hello') + sum(dir, 'dbd') + sum(dir, 'lsu');
  const table = (t: OspfTraffic) => [
    'OSPF packets received/sent',
    '  Type          Packets              Bytes',
    ...(['received', 'sent'] as const).flatMap((dir) => {
      const tag = dir === 'received' ? 'RX' : 'TX';
      const line = (name: string, packets: number, bytes: number) => `  ${`${tag} ${name}`.padEnd(14)}${String(packets).padEnd(21)}${bytes}`;
      const v = t[dir];
      return [
        line('Invalid', dir === 'received' ? Object.values(t.errors).reduce((a, b) => a + b, 0) : 0, 0),
        line('Hello', v.hello.packets, v.hello.bytes),
        line('DB des', v.dbd.packets, v.dbd.bytes),
        line('LS req', 0, 0),
        line('LS upd', v.lsu.packets, v.lsu.bytes),
        line('LS ack', 0, 0),
        line('Total', v.hello.packets + v.dbd.packets + v.lsu.packets, v.hello.bytes + v.dbd.bytes + v.lsu.bytes),
        '',
      ];
    }),
    'OSPF header errors',
    `  Length 0, Instance ID 0, Checksum 0, Auth Type ${t.errors.auth},`,
    `  Version 0, Bad Source 0, No Virtual Link 0,`,
    `  Area Mismatch ${t.errors.area}, No Sham Link 0, Self Originated 0,`,
    `  Duplicate ID ${t.errors.duplicate}, Hello ${t.errors.hello}, MTU Mismatch ${t.errors.mtu},`,
    `  Nbr Ignored 0, LLS 0, Unknown Neighbor ${t.errors.unknown},`,
    '  Authentication 0, TTL Check Fail 0, Adjacency Throttle 0,',
    '  BFD 0, Test discard 0',
    '',
  ];
  return [
    '',
    `            OSPF Router with ID (${p.routerId ?? '0.0.0.0'}) (Process ID ${p.pid})`,
    '',
    'OSPF queue statistics for process ID ' + p.pid + ':',
    '  Current size  InputQ 0, UpdateQ 0, OutputQ 0',
    '',
    `Rcvd: ${total('received')} total, ${errors('auth')} checksum errors`,
    `      ${sum('received', 'hello')} hello, ${sum('received', 'dbd')} database desc, 0 link state req`,
    `      ${sum('received', 'lsu')} link state updates, 0 link state acks`,
    `Sent: ${total('sent')} total`,
    `      ${sum('sent', 'hello')} hello, ${sum('sent', 'dbd')} database desc, 0 link state req`,
    `      ${sum('sent', 'lsu')} link state updates, 0 link state acks`,
    '',
    ...[...p.traffic].flatMap(([name, t]) => ['', `Interface ${name}`, '', ...table(t)]),
  ].join('\n');
}

const processes = (s: Session): OspfProcess[] => [...requireL3(s).ospf.values()];

function ospfEvents(s: Session): string {
  const d = requireIos(s);
  return processes(s).map((p) => ['', `            OSPF Router with ID (${p.routerId ?? '0.0.0.0'}) (Process ID ${p.pid})`, '', ...[...p.events].reverse().map((e, k) => `${String(k + 1).padEnd(5)}${d.ntp.format(d.ntp.time - ((d.network?.scheduler.now ?? 0) - e.at), true)}: ${e.text}`)].join('\n')).join('\n');
}

function ipv6Traffic(d: IpDevice): string {
  const t = d.ipv6.stats;
  const n = (v: number | undefined) => v ?? 0;
  const sum = (o: Partial<Record<string, number>>) => Object.values(o).reduce<number>((a, b) => a + n(b), 0);
  const icmp = (o: Partial<Record<string, number>>) => [
    `        ${n(o['echo-request'])} echo request, ${n(o['echo-reply'])} echo reply`,
    `        ${n(o.unreachable)} unreachable, ${n(o['packet-too-big'])} too big, ${n(o['time-exceeded'])} hop count expired`,
    `        ${n(o['router-solicitation'])} router solicit, ${n(o['router-advertisement'])} router advert, ${n(o.redirect)} redirects`,
    `        ${n(o['neighbor-solicitation'])} neighbor solicit, ${n(o['neighbor-advertisement'])} neighbor advert`,
  ];
  return [
    'IPv6 statistics:',
    `  Rcvd:  ${t.received} total, ${t.delivered} local destination`,
    '         0 source-routed, 0 truncated',
    `         0 format errors, ${t.hopExceeded} hop count exceeded`,
    '         0 bad header, 0 unknown option, 0 bad source',
    `         0 unknown protocol, 0 not a router`,
    `  Sent:  ${t.sent} generated, ${t.forwarded} forwarded`,
    `         0 fragmented into 0 fragments, ${t.tooBig} failed`,
    `         0 encapsulation failed, ${t.noRoute} no route, ${t.tooBig} too big`,
    `         ${t.rpfDrops} RPF drops, ${t.denied} administratively prohibited`,
    '',
    'ICMP statistics:',
    `  Rcvd: ${sum(t.icmpIn)} input, 0 checksum errors, 0 too short`,
    ...icmp(t.icmpIn),
    `  Sent: ${sum(t.icmpOut)} output, 0 rate-limited`,
    ...icmp(t.icmpOut),
  ].join('\n');
}

function ipv6Routers(d: IpDevice): string {
  const now = d.network?.scheduler.now ?? 0;
  return [...d.ipv6.routers.values()].flatMap((r) => {
    const ra = r.ra;
    return [
      `Router ${r.address} on ${r.iface.name}, last update ${Math.floor((now - r.heardAt) / 60_000)} min`,
      `  Hops ${64}, Lifetime ${ra.lifetime ?? 1800} sec, AddrFlag=${ra.managed ? 1 : 0}, OtherFlag=${ra.other ? 1 : 0}, MTU=${r.iface.mtu ?? 1500}`,
      `  HomeAgentFlag=0, Preference=${(ra.preference ?? 'medium').replace(/^./, (c) => c.toUpperCase())}`,
      `  Reachable time ${ra.reachable ?? 0} (unspecified), Retransmit time ${ra.retransmit ?? 0} (unspecified)`.replace(/(\d+) \(unspecified\)/g, (all, v) => (v === '0' ? all : `${v} msec`)),
      ...(ra.prefixes ?? []).map((p) => `  Prefix ${p.prefix}/${p.length} onlink autoconfig\n    Valid lifetime 2592000, preferred lifetime 604800`),
    ];
  }).join('\n');
}

/** `show dhcp lease`: addresses this device itself got from a server. */
function dhcpLeases(s: Session): string {
  return [...requireL3(s).dhcpClients].flatMap(([i, c]) => {
    const l = c.lease;
    if (c.state !== 'bound' || !l) return [];
    const secs = (l.leaseDays ?? 1) * 86_400;
    return [
      `Temp IP addr: ${l.yiaddr}  for peer on Interface: ${i.name}`,
      `Temp  sub net mask: ${prefixToMask(l.prefix ?? 24)}`,
      `   DHCP Lease server: ${l.serverId}, state: 5 Bound`,
      `   Lease: ${secs} secs,  Renewal: ${Math.floor(secs / 2)} secs,  Rebind: ${Math.floor((secs * 7) / 8)} secs`,
      ...(l.router ? [`Temp default-gateway addr: ${l.router}`] : []),
      `   Client-ID: cisco-${i.mac}-${shortName(i.name)}`,
      `   Hostname: ${s.device.hostname}`,
    ];
  }).join('\n');
}

function dhcpServers(s: Session): string {
  const seen = new Map<string, number>();
  for (const c of requireL3(s).dhcpClients.values()) if (c.lease?.serverId) seen.set(c.lease.serverId, (seen.get(c.lease.serverId) ?? 0) + 1);
  if (!seen.size) return '   DHCP server: ANY (255.255.255.255)\n    Leases:   0';
  return [...seen].map(([a, n]) => `   DHCP server: ${a}\n    Leases:   ${n}`).join('\n');
}

export function engineId(d: IosDevice): string {
  const set = d.setting('', 'snmp-server engineID local');
  return (set ?? `800000090300${d.interfaces[0]!.mac.replace(/\./g, '')}`).toUpperCase();
}

/** What each table of this device takes, at the size IOS gives an entry. */
function memoryByProcess(d: IosDevice): string {
  const total = d instanceof Router ? 491_520 * 1024 : 65_536 * 1024;
  const used = Math.round(total * 0.27);
  const rows: [string, number][] = [];
  const add = (name: string, entries: number, bytes: number) => entries && rows.push([name, entries * bytes]);
  const ip = d as unknown as IpDevice;
  add('ARP Input', ip.arpTable?.size ?? 0, 112);
  add('IP RIB Update', ip.routingTable?.().length ?? 0, 432);
  add('CDP Protocol', d.discovery.neighbors('cdp').length, 1_024);
  add('LLDP Protocol', d.discovery.neighbors('lldp').length, 1_024);
  add('TCP Protocols', ip.tcp?.list().length ?? 0, 712);
  add('Logger', d.log.length, 128);
  const l3 = d as unknown as { ospf?: Map<number, OspfProcess> };
  for (const p of l3.ospf?.values() ?? []) add(`OSPF-${p.pid} Router`, p.lsdb.size + 1, 660);
  if (d instanceof Switch) {
    add('MAC table', d.macTable.length, 64);
    add('Spanning Tree', [...d.stp.vlans.values()].reduce((n, v) => n + v.ports.size, 0), 328);
  }
  const listed = rows.reduce((n, [, b]) => n + b, 0);
  rows.push(['*Init*', used - listed]);
  rows.sort(([, a], [, b]) => b - a);
  return [
    `Processor Pool Total: ${total} Used: ${used} Free: ${total - used}`,
    '',
    ' PID TTY  Allocated      Freed    Holding    Getbufs    Retbufs Process',
    ...rows.map(([name, b], k) => `${String(name === '*Init*' ? 0 : k + 1).padStart(4)}   0 ${String(b).padStart(10)}          0 ${String(b).padStart(10)}          0          0 ${name}`),
    `${String(used).padStart(35)} Total`,
  ].join('\n');
}

function tcpDetail(d: IpDevice): string {
  return d.tcp.list().map((c) => [
    `Connection state is ${IOS_STATE[c.state]}, I/O status: 1, unread input bytes: 0`,
    'Connection is ECN Disabled, Mininum incoming TTL 0, Outgoing TTL 255',
    `Local host: ${c.local}, Local port: ${c.localPort}`,
    `Foreign host: ${c.remote}, Foreign port: ${c.remotePort}`,
    '',
    `snduna: ${c.snd}  sndnxt: ${c.snd}`,
    `rcvnxt: ${c.rcv}`,
    '',
    `Status Flags: ${c.active ? 'active' : 'passive'} open`,
    '',
    `Datagrams (max data segment is ${c.mss} bytes):`,
  ].join('\n')).join('\n\n');
}

function radiusStatistics(d: IosDevice): string {
  const list = [...d.aaa.servers.values()].filter((x) => x.protocol === 'radius').map((x) => x.stats);
  const sum = (k: 'requests' | 'accepts' | 'rejects' | 'timeouts' | 'retransmits') => list.reduce((n, t) => n + t[k], 0);
  const row = (name: string, n: number) => `${name.padStart(35)}:${String(n).padStart(10)}${'0'.padStart(10)}${String(n).padStart(10)}`;
  return [
    '                                       Auth.      Acct.       Both',
    row('Packets with responses', sum('accepts') + sum('rejects')),
    row('Packets without responses', sum('timeouts')),
    row('Access Accepts', sum('accepts')),
    row('Access Rejects', sum('rejects')),
    row('Retransmissions', sum('retransmits')),
  ].join('\n');
}

function vlanSubinterfaces(d: IosDevice): string {
  if (!(d instanceof Router)) throw new Error(INVALID);
  const subs = d.interfaces.filter((i) => i.encapVlan !== undefined).sort((a, b) => a.encapVlan! - b.encapVlan!);
  if (!subs.length) return 'No Virtual LANs configured.';
  return subs.map((i) => [
    '',
    `Virtual LAN ID:  ${i.encapVlan} (IEEE 802.1Q Encapsulation)`,
    '',
    `   vLAN Trunk Interface:   ${i.name}`,
    ...(i.encapNative ? ['', ` This is configured as native Vlan for the following interface(s) :`, i.name.split('.')[0]!] : []),
    '',
    '   Protocols Configured:   Address:              Received:        Transmitted:',
    ...(i.ip ? [`           IP              ${i.ip.address.padEnd(22)}${String(i.counters.in).padStart(9)}${String(i.counters.out).padStart(20)}`] : []),
  ].join('\n')).join('\n');
}

function controllers(d: IosDevice): string {
  return d.interfaces.filter((i) => i.kind === 'physical').map((i) => `Interface ${i.name}\nHardware address is ${i.mac}\n  Link is ${i.isUp ? 'UP' : 'DOWN'}`).join('\n\n');
}

const portOf = (s: Session, name: string): Interface => requireIos(s).iface(name);

/** One port by its name in one word or two: `gi0/1 trunk`, `gigabitEthernet 0/1 trunk`. */
function ofPort(tail: string, help: string, run: (s: Session, i: Interface) => string): Command[] {
  return [
    { syntax: `show interfaces <name> ${tail}`, modes: EXEC, help, run: (s, [n]) => run(s, portOf(s, n!)) },
    { syntax: `show interfaces <type> <number> ${tail}`, modes: EXEC, help, run: (s, [t, n]) => run(s, portOf(s, t! + n!)) },
  ];
}

const PRUNING_HEAD = 'Port                Vlans pruned for lack of request by neighbor';

const routerShows: Command[] = [
  { syntax: 'show controllers', modes: EXEC, help: 'Interface controller status', run: (s) => controllers(requireIos(s)) },
  { syntax: 'show ip cef detail', modes: EXEC, help: 'Forwarding table with what each prefix resolves to', run: (s) => {
    const rows = showCef(requireIp(s)).split('\n').slice(1);
    return ['IPv4 CEF is enabled and running', `VRF Default`, ` ${counted(rows.length, 'prefix', 'prefixes')} (${rows.length}/0 fwd/non-fwd)`, ...rows.flatMap((r) => {
      const [prefix, hop, ...rest] = r.split(/\s+/);
      const port = rest.join(' ');
      return [`${prefix}, epoch 0${hop === 'attached' ? ', flags [attached, connected]' : hop === 'receive' ? ', flags [receive]' : ''}`, hop === 'attached' ? `  attached to ${port}` : hop === 'receive' ? `  receive${port ? ` for ${port}` : ''}` : hop === 'drop' || hop === 'no' ? `  ${hop === 'no' ? 'no route' : 'drop'}` : `  nexthop ${hop} ${port}`];
    })].join('\n');
  } },
  { syntax: 'show cdp traffic', modes: EXEC, help: 'CDP packets sent and received', run: (s) => showCdpTraffic(requireIos(s).discovery) },
  { syntax: 'show lldp traffic', modes: EXEC, help: 'LLDP frames sent and received', run: (s) => showLldpTraffic(requireIos(s).discovery) },
  { syntax: 'show ip ospf traffic', modes: EXEC, help: 'OSPF packets sent, received and refused', run: (s) => processes(s).map(ospfTraffic).join('\n') },
  { syntax: 'show ip ospf events', modes: EXEC, help: 'What OSPF did lately, newest first', run: ospfEvents },
  { syntax: 'show ipv6 routers', modes: EXEC, help: 'Routers heard on the links', run: (s) => ipv6Routers(requireIp(s)) },
  { syntax: 'show ipv6 traffic', modes: EXEC, help: 'IPv6 and ICMPv6 packets', run: (s) => ipv6Traffic(requireIp(s)) },
  { syntax: 'show ip dhcp database', modes: EXEC, help: 'Database agents of the DHCP server', run: (s) => {
    requireL3(s);
    return '';
  } },
  { syntax: 'show dhcp lease', modes: EXEC, help: 'Addresses this device got by DHCP', run: dhcpLeases },
  { syntax: 'show dhcp server', modes: EXEC, help: 'Servers this device got addresses from', run: dhcpServers },
  { syntax: 'show snmp engineID', modes: EXEC, help: 'SNMP engine identifier', run: (s) => `Local SNMP engineID: ${engineId(requireIos(s))}\nRemote Engine ID          IP-addr    Port` },
  { syntax: 'show processes memory', modes: EXEC, help: 'Memory each process holds', run: (s) => memoryByProcess(requireIos(s)) },
  { syntax: 'show license udi', modes: EXEC, help: 'Product and serial number for licensing', run: (s) => {
    const d = requireRouter(s);
    return ['Device#   PID                   SN              UDI', '-----------------------------------------------------------------------------', `*0        ${d.partNumber.padEnd(22)}${d.serialNumber.padEnd(16)}${d.partNumber}:${d.serialNumber}`].join('\n');
  } },
  { syntax: 'show license all', modes: EXEC, help: 'Every license in full', run: (s) => {
    requireRouter(s);
    return LICENSES.map(([, pkg], k) => [`License Store: Primary License Storage`, `StoreIndex: ${k}  Feature: ${pkg.padEnd(34)}Version: 1.0`, '        License Type: Permanent', '        License State: Active, In Use', '        License Count: Non-Counted', '        License Priority: Medium'].join('\n')).join('\n');
  } },
  { syntax: 'show diag', modes: EXEC, help: 'Hardware of the chassis', run: (s) => {
    const d = requireRouter(s);
    const ports = d.interfaces.filter((i) => i.kind === 'physical');
    return ['Slot 0:', `\t${d.partNumber} Mother board ${counted(ports.length, 'port')}, analyzed`, '\tPort adapter is analyzed', `\tPCB Serial Number        : ${d.serialNumber}`, `\tProduct (FRU) Number     : ${d.partNumber}`, `\tChassis MAC Address      : ${ports[0]!.mac}`, `\tMAC Address block size   : ${ports.length}`].join('\n');
  } },
  { syntax: 'show tcp', modes: EXEC, help: 'TCP connections in full', run: (s) => tcpDetail(requireIp(s)) },
  { syntax: 'show udp', modes: EXEC, help: 'UDP ports the device listens on', run: (s) => s.execute('show ip sockets') },
  { syntax: 'show radius statistics', modes: EXEC, help: 'RADIUS packets of all servers', run: (s) => radiusStatistics(requireIos(s)) },
  { syntax: 'show configuration', modes: ['privileged'], help: 'The saved configuration', run: (s) => s.execute('show startup-config') },
  { syntax: 'show vlans', modes: EXEC, help: 'VLANs of the sub-interfaces', run: (s) => vlanSubinterfaces(requireIos(s)) },
  { syntax: 'show ppp multilink', modes: EXEC, help: 'Bundles of PPP links', run: (s) => {
    requireRouter(s);
    return 'No active bundles';
  } },
  { syntax: 'show ip http server all', modes: EXEC, help: 'The web server in full', run: (s) => s.execute('show ip http server status') },
  { syntax: 'show running-config linenum', modes: ['privileged'], help: 'The configuration with line numbers', run: (s) => runningConfig(requireIp(s)).split('\n').map((l, k) => (k < 3 ? l : `${String(k - 2).padStart(5)} : ${l}`)).join('\n') },
];

function lacpCounters(sw: Switch | Router): string {
  const rows = sw.channels().filter((c) => c.protocol === 'lacp').flatMap((c) => [`Channel group: ${c.id}`, ...c.members.map(({ port }) => {
    const n = sw.bundles.counters(port);
    return `${shortName(port.name).padEnd(12)}${String(n.sent).padEnd(7)}${String(n.received).padEnd(8)}0      0        0      0       0`;
  })]);
  return ['             LACPDUs         Marker      Marker Response    LACPDUs', 'Port       Sent   Recv     Sent   Recv     Sent   Recv      Pkts Err', '---------------------------------------------------------------------', ...rows].join('\n');
}

function pagpInternal(sw: Switch): string {
  return ['Flags:  S - Device is sending Slow hello.  C - Device is in Consistent state.', '        A - Device is in Auto mode.        d - PAgP is down.', ...sw.channels().filter((c) => c.protocol === 'pagp').flatMap((c) => ['', `Channel group ${c.id}`, '                                  Hello    Partner  PAgP       Learning  Group', 'Port      Flags State   Timers  Interval Count   Priority   Method  Ifindex', ...c.members.map(({ port, flag }) => `${shortName(port.name).padEnd(10)}${(flag === 'P' ? 'SC' : port.channelGroup!.mode === 'auto' ? 'A' : 'd').padEnd(6)}${(flag === 'P' ? 'U6/S7' : 'U1/S1').padEnd(8)}${''.padEnd(8)}${'30s'.padEnd(9)}${(flag === 'P' ? '1' : '0').padEnd(8)}128        Any      0`)])].join('\n');
}

const switchShows: Command[] = [
  { syntax: 'show vlan internal usage', modes: EXEC, help: 'VLANs taken by routed ports', run: (s) => {
    const sw = requireSwitch(s);
    const up = sw.setting('', 'vlan internal allocation policy') !== 'descending';
    return ['', 'VLAN Usage', '---- --------------------', ...sw.interfaces.filter((i) => i.routed && i.kind !== 'svi').map((i, k) => `${up ? 1006 + k : 4094 - k} ${i.name}`)].join('\n');
  } },
  ...['show mac-address-table', 'show mac-address-table <rest...>'].map((syntax): Command => ({ syntax, modes: EXEC, help: 'The MAC address table (older spelling)', run: (s, [rest]) => {
    requireSwitch(s);
    return s.execute(`show mac address-table ${rest ?? ''}`.trim());
  } })),
  ...ofPort('trunk', 'Trunking on one port', (s, i) => showTrunks(requireSwitch(s), i)),
  ...ofPort('status', 'State of one port', (s, i) => showInterfacesStatus(requireSwitch(s)).split('\n').filter((l, k) => k === 0 || l.startsWith(`${shortName(i.name)} `)).join('\n')),
  ...ofPort('pruning', 'VLANs pruned on one trunk', (s, i) => {
    const sw = requireSwitch(s);
    if (i.mode !== 'trunk') return `${PRUNING_HEAD}\n\nPort                Vlan traffic requested of neighbor`;
    const all = [...sw.vlans.keys()].filter((v) => i.allowedVlans === 'all' || i.allowedVlans.has(v));
    const kept = all.filter((v) => sw.carriesVlan(i, v));
    const cut = all.filter((v) => !kept.includes(v));
    return [PRUNING_HEAD, `${shortName(i.name).padEnd(20)}${formatVlanList(cut) || 'none'}`, '', 'Port                Vlan traffic requested of neighbor', `${shortName(i.name).padEnd(20)}${formatVlanList(kept) || 'none'}`].join('\n');
  }),
  { syntax: 'show spanning-tree summary totals', modes: EXEC, help: 'Settings and totals only', run: (s) => {
    const sw = requireSwitch(s);
    const lines = s.execute('show spanning-tree summary').split('\n');
    const at = lines.findIndex((l) => l.startsWith('Name  '));
    let blocking = 0, total = 0;
    for (const v of sw.stp.vlans.values()) for (const p of v.ports.keys()) (total++, sw.stp.open(p, v.vlan) || blocking++);
    const n = sw.stp.vlans.size;
    return [...lines.slice(0, at + 2), `${counted(n, 'vlan').padEnd(25)}${String(blocking).padStart(8)}${'0'.padStart(10)}${'0'.padStart(9)}${String(total - blocking).padStart(11)}${String(total).padStart(11)}`].join('\n');
  } },
  { syntax: 'show spanning-tree interface <name> portfast', modes: EXEC, help: 'Whether the port is an edge port', run: (s, [n]) => {
    const sw = requireSwitch(s);
    const i = portOf(s, n!);
    const rows = [...sw.stp.vlans.values()].filter((v) => v.ports.has(i)).sort((a, b) => a.vlan - b.vlan).map((v) => `${sw.stp.label(v.vlan).padEnd(20)}${v.ports.get(i)!.edge ? 'enabled' : 'disabled'}`);
    return rows.length ? rows.join('\n') : `no spanning tree info available for ${i.name}`;
  } },
  { syntax: 'show spanning-tree active', modes: EXEC, help: 'Spanning tree on the ports that are up', run: (s) => s.execute('show spanning-tree') },
  { syntax: 'show spanning-tree pathcost method', modes: EXEC, help: 'Short or long path costs', run: (s) => {
    const { stp } = requireSwitch(s);
    return `Spanning tree default pathcost method used is ${stp.mst || stp.longCost ? 'long' : 'short'}`;
  } },
  ...(['uplinkfast', 'backbonefast'] as const).map((w): Command => ({ syntax: `show spanning-tree ${w}`, modes: EXEC, help: `Whether ${w} is on`, run: (s) => `${w === 'uplinkfast' ? 'UplinkFast' : 'BackboneFast'} is ${requireSwitch(s).setting('', `spanning-tree ${w}`) === undefined ? 'disabled' : 'enabled'}` })),
  { syntax: 'show etherchannel', modes: EXEC, help: 'Channel groups in short', run: (s) => {
    const list = bundling(s).channels();
    if (!list.length) return '';
    return ['                Channel-group listing:', '                ----------------------', ...list.flatMap((c) => ['', `Group: ${c.id}`, '----------', `Group state = ${c.po.routed || s.device.kind === 'router' ? 'L3' : 'L2'}`, `Ports: ${c.members.length}   Maxports = ${c.protocol === 'lacp' ? 16 : 8}`, `Port-channels: 1 Max Port-channels = ${c.protocol === 'lacp' ? 16 : 1}`, `Protocol:   ${c.protocol === 'on' ? '-' : c.protocol === 'pagp' ? 'PAgP' : 'LACP'}`])].join('\n');
  } },
  { syntax: 'show etherchannel protocol', modes: EXEC, help: 'Protocol of every channel group', run: (s) => ['                Channel-group listing:', '                -----------------------', ...bundling(s).channels().flatMap((c) => ['', `Group: ${c.id}`, '----------', `Protocol:  ${c.protocol === 'on' ? '- (Mode ON)' : c.protocol === 'pagp' ? 'PAgP' : 'LACP'}`])].join('\n') },
  { syntax: 'show lacp counters', modes: EXEC, help: 'LACP frames per port', run: (s) => lacpCounters(bundling(s)) },
  { syntax: 'show pagp internal', modes: EXEC, help: 'Our side of every PAgP port', run: (s) => pagpInternal(requireSwitch(s)) },
  { syntax: 'show errdisable flap-values', modes: EXEC, help: 'How many flaps shut a port', run: (s) => {
    requireSwitch(s);
    return ['ErrDisable Reason    Flaps    Time (sec)', '-----------------    ------   ----------', 'pagp-flap              3       30', 'dtp-flap               3       30', 'link-flap              5       10'].join('\n');
  } },
  { syntax: 'show power inline <name>', modes: EXEC, help: 'Power of one port', run: (s, [n]) => {
    const i = portOf(s, n!);
    requireSwitch(s);
    return s.execute('show power inline').split('\n').filter((l) => !/^[A-Z][a-z]+\d/.test(l) || l.startsWith(`${shortName(i.name)} `)).join('\n');
  } },
  { syntax: 'show power inline consumption', modes: EXEC, help: 'Power planned per device', run: (s) => {
    const set = requireSwitch(s).setting('', 'power inline consumption default');
    return `Default PD consumption : ${set ?? 15_400} mW`;
  } },
  { syntax: 'show udld <name>', modes: EXEC, help: 'UDLD on one port', run: (s, [n]) => {
    const i = portOf(s, n!);
    requireSwitch(s);
    return s.execute('show udld').split('\n\n').find((b) => b.startsWith(`Interface ${shortName(i.name)}\n`)) ?? '';
  } },
  { syntax: 'show env all', modes: EXEC, help: 'Temperature, fans and power supply', run: (s) => s.execute('show environment') },
  { syntax: 'show ip default-gateway', modes: EXEC, help: 'Where the switch itself sends its packets', run: (s) => requireSwitch(s).defaultGateway ?? '' },
  { syntax: 'show ip redirects', modes: EXEC, help: 'Default gateway and redirects received', run: (s) => {
    const gw = requireSwitch(s).defaultGateway;
    return gw ? `Default gateway is ${gw}\n\nHost               Gateway           Last Use    Total Uses  Interface\nICMP redirect cache is empty` : 'Default gateway is not set\n\nICMP redirect cache is empty';
  } },
  { syntax: 'show controllers ethernet-controller <name...>', modes: EXEC, help: 'Frames the port hardware counted', run: (s, [n]) => {
    requireSwitch(s);
    const i = portOf(s, n!.replace(/\s+/g, ''));
    const c = i.counters;
    const row = (a: number, x: string, b: number, y: string) => `${String(a).padStart(12)} ${x.padEnd(27)}${String(b).padStart(12)} ${y}`;
    return ['', `     Transmit ${i.name.padEnd(28)}Receive`, row(c.outBytes, 'Bytes', c.inBytes, 'Bytes'), row(c.out - c.outGroup, 'Unicast frames', c.in - c.inGroup, 'Unicast frames'), row(c.outGroup, 'Multicast/broadcast frames', c.inGroup, 'Multicast/broadcast frames'), row(0, 'Too old frames', c.lost, 'Frames lost on the link')].join('\n');
  } },
  { syntax: 'show system mtu', modes: EXEC, help: 'Largest frames', run: (s) => {
    const sw = requireSwitch(s);
    const [plain, jumbo, routing] = ['system mtu', 'system mtu jumbo', 'system mtu routing'].map((k) => sw.setting('', k));
    return ['', `System MTU size is ${plain ?? 1500} bytes`, `System Jumbo MTU size is ${jumbo ?? plain ?? 1500} bytes`, `System Alternate MTU size is ${plain ?? 1500} bytes`, `Routing MTU size is ${routing ?? plain ?? 1500} bytes`].join('\n');
  } },
  { syntax: 'show vtp interface', modes: EXEC, help: 'VTP on every port', run: (s) => ['', 'Interface                       VTP Status', '------------------------------------', ...requireSwitch(s).ports.map((p) => `${p.name.padEnd(32)}enabled`)].join('\n') },
];

export const SHOW_MORE_COMMANDS: Command[] = [...routerShows, ...switchShows];
