import { networkAddress, prefixToMask } from '../core/addressing';
import { shortName, type Interface } from '../devices/device';
import { IpDevice } from '../devices/ip-device';
import { IosDevice } from '../devices/ios-device';
import { L3Device } from '../devices/l3-device';
import { Router } from '../devices/router';
import { showSessionsDetail } from './commands-tunnel';
import { showCef } from './commands-extra';
import { EXEC, INVALID, ip, requireIos, requireIp, requireL3, type Command, type Session } from './common';
import { knobs } from './kept';
import { md5Hex } from '../security/crypto';

/** The everyday `show` commands an engineer runs beside the big ones, and settings that are only stored. */

const IF: Session['mode'][] = ['config-if', 'config-subif'];

function interfacesSummary(d: IosDevice): string {
  const line = (i: Interface) => {
    const q = i.queueStats;
    const c = i.counters;
    return `${i.isUp ? '*' : ' '} ${i.name.padEnd(28)}${['0', '0', String(q?.depth ?? 0), String(q?.drops ?? 0), String(Math.round(c.load?.inBps ?? 0)), String(Math.round(c.load?.inPps ?? 0)), String(Math.round(c.load?.outBps ?? 0)), String(Math.round(c.load?.outPps ?? 0)), '0'].map((v) => v.padStart(6)).join('')}`;
  };
  return [
    '',
    ' *: interface is up',
    ' IHQ: pkts in input hold queue     IQD: pkts dropped from input queue',
    ' OHQ: pkts in output hold queue    OQD: pkts dropped from output queue',
    ' RXBS: rx rate (bits/sec)          RXPS: rx rate (pkts/sec)',
    ' TXBS: tx rate (bits/sec)          TXPS: tx rate (pkts/sec)',
    ' TRTL: throttle count',
    '',
    `  ${'Interface'.padEnd(28)}${['IHQ', 'IQD', 'OHQ', 'OQD', 'RXBS', 'RXPS', 'TXBS', 'TXPS', 'TRTL'].map((v) => v.padStart(6)).join('')}`,
    '-'.repeat(86),
    ...d.interfaces.filter((i) => i.kind !== 'virtual-access').map(line),
  ].join('\n');
}

function cefFor(s: Session, dst: string): string {
  const d = requireIp(s);
  const path = d.lookup(ip(dst));
  if (!path) return '0.0.0.0/0\n  no route';
  const r = path.route;
  const same = d.routingTable().filter((x) => x.network === r.network && x.prefix === r.prefix && x.code === r.code);
  return [`${r.network}/${r.prefix}`, ...(r.code === 'C' ? [`  attached to ${r.iface!.name}`] : r.code === 'L' ? [`  receive for ${r.iface!.name}`] : same.map((x) => {
    const hop = x.nextHop ? (x.iface ?? d.lookup(x.nextHop)?.iface) : x.iface;
    return `  ${x.nextHop ? `nexthop ${x.nextHop} ` : 'attached to '}${hop?.name ?? 'unresolved'}`;
  }))].join('\n');
}

/** Every address this device listens on, by protocol. */
function sockets(d: L3Device): string {
  const rows: [number, string, number][] = [];
  if (d.dhcpServer.pools.size || d.interfaces.some((i) => i.helpers?.length)) rows.push([17, '--listen--', 67]);
  if (d.ntp.configured) rows.push([17, '--listen--', 123]);
  if (d.snmp.enabled) rows.push([17, '--listen--', 161]);
  if (d.ospf.size) rows.push([89, '--listen--', 0]);
  if (d.eigrp.size) rows.push([88, '--listen--', 0]);
  const own = d.interfaces.find((i) => i.ip)?.ip?.address ?? '--any--';
  return ['Proto        Remote      Port      Local       Port  In Out  Stat TTY OutputIF', ...rows.map(([p, remote, port]) => `${String(p).padStart(2)}       ${remote}          ${own.padEnd(16)}${String(port).padStart(5)}   0   0  2001011   0`)].join('\n');
}

function arpSummary(d: IpDevice): string {
  const own = d.interfaces.filter((i) => i.ip && i.isUp).length;
  const learned = [...d.arpTable.values()];
  return [`Total number of entries in the ARP table: ${own + learned.length}.`, `Total number of Dynamic ARP entries: ${learned.length}.`, 'Total number of Incomplete ARP entries: 0.', `Total number of Interface ARP entries: ${own}.`, 'Total number of Static ARP entries: 0.', 'Total number of Alias ARP entries: 0.', 'Total number of Simple Application ARP entries: 0.', 'Total number of Application Alias ARP entries: 0.', 'Total number of Application Timer ARP entries: 0.'].join('\n');
}

function route6Summary(d: IpDevice): string {
  const t = d.ipv6.routingTable();
  const count = (codes: string[]) => t.filter((r) => codes.includes(r.code)).length;
  const kinds: [string, string[]][] = [['connected', ['C']], ['local', ['L']], ['static', ['S']], ['ospf', ['O', 'OI', 'OE1', 'OE2']], ['eigrp', ['D', 'EX']], ['rip', ['R']], ['bgp', ['B']], ['isis', ['I1', 'I2', 'IA']]];
  const lens = [...new Set(t.map((r) => r.prefix))].sort((a, b) => a - b);
  return ['IPv6 routing table name is default(0) global scope - ' + `${t.length} entries`, 'IPv6 routing table default maximum-paths is 16', 'Route Source    Networks    Overhead    Memory (bytes)', ...kinds.map(([n, c]) => `${n.padEnd(16)}${String(count(c)).padEnd(12)}0           ${count(c) * 160}`), `Total           ${String(t.length).padEnd(12)}0           ${t.length * 160}`, '', `  Number of prefixes:`, `    ${lens.map((n) => `/${n}: ${t.filter((r) => r.prefix === n).length}`).join(', ')}`].join('\n');
}

export const OPS_COMMANDS: Command[] = [
  { syntax: 'show interfaces summary', modes: EXEC, help: 'One line per interface: queues and rates', run: (s) => interfacesSummary(requireIos(s)) },
  { syntax: 'show ip cef <network-address>', modes: EXEC, help: 'How packets to one address are forwarded', run: (s, [a]) => cefFor(s, a!) },
  { syntax: 'show ip cef exact-route <src> <dst>', modes: EXEC, help: 'The path one flow takes', run: (s, [src, dst]) => {
    ip(src);
    const path = requireIp(s).lookup(ip(dst));
    return `${src} -> ${dst} => ${path ? `IP adj out of ${path.iface.name}, addr ${path.arpTarget}` : 'no route'}`;
  } },
  { syntax: 'show adjacency detail', modes: EXEC, help: 'Resolved next hops and the header put in front', run: (s) => {
    const d = requireIp(s);
    return ['Protocol Interface                 Address', ...[...d.arpTable].flatMap(([a, e]) => [`IP       ${e.iface.name.padEnd(26)}${a}`, '                                   Encap length 14', `                                   ${`${e.mac}${e.iface.mac}0800`.replace(/\./g, '').toUpperCase()}`, '                                   ARP'])].join('\n');
  } },
  { syntax: 'show ip sockets', modes: EXEC, help: 'Protocols the device listens for', run: (s) => sockets(requireL3(s)) },
  { syntax: 'show arp summary', modes: EXEC, help: 'Number of ARP entries', run: (s) => arpSummary(requireIp(s)) },
  { syntax: 'show ipv6 route summary', modes: EXEC, help: 'Number of IPv6 routes by source', run: (s) => route6Summary(requireIp(s)) },
  { syntax: 'show crypto session detail', modes: EXEC, help: 'Every peer with its packet counters', run: (s) => {
    const d = requireIos(s);
    if (!(d instanceof Router)) throw new Error(INVALID);
    return showSessionsDetail(d);
  } },
  { syntax: 'show processes memory sorted', modes: EXEC, help: 'Memory per process, largest first', run: (s) => s.execute('show processes memory') },
  { syntax: 'show ip http server status', modes: EXEC, help: 'The built-in web server', run: (s) => {
    const h = requireIos(s).http;
    return [`HTTP server status: ${h.server ? 'Enabled' : 'Disabled'}`, 'HTTP server port: 80', `HTTP server authentication method: ${h.authLocal ? 'local' : 'enable'}`, `HTTP secure server status: ${h.secure ? 'Enabled' : 'Disabled'}`, 'HTTP secure server port: 443'].join('\n');
  } },
  { syntax: 'show memory summary', modes: ['privileged'], help: 'Memory statistics', run: (s) => s.execute('show memory') },
  { syntax: 'show license summary', modes: EXEC, help: 'License information', run: (s) => s.execute('show license') },
  ...['vlan', 'aaa', 'class-map', 'policy-map', 'route-map', 'ip access-list', 'router', 'vrf'].map((part): Command => ({ syntax: `show running-config ${part === 'ip access-list' ? 'access-list' : part}`, modes: ['privileged'], help: `The ${part} part of the running configuration`, run: (s) => s.execute(`show running-config | section ^${part}`) })),
  ...['verify /md5 <file>', 'verify /md5 <file> <expected>'].map((syntax): Command => ({ syntax, modes: ['privileged'], help: 'MD5 of a file in flash, to compare with the one published', run: (s, [f, want]) => {
    const name = f!.replace(/^(flash|disk0|bootflash):\/?/, '');
    const body = requireIos(s).flash.get(name);
    if (body === undefined) throw new Error(`Error opening flash:${name} (No such file or directory)`);
    const sum = md5Hex(body);
    if (want === undefined) return `.Done!\nverify /md5 (flash:${name}) = ${sum}`;
    return want.toLowerCase() === sum ? `.Done!\nVerified (flash:${name}) = ${sum}` : `.Done!\n%Error verifying flash:${name}\nComputed signature  = ${sum}\nSubmitted signature = ${want}`;
  } })),
  { syntax: 'show running-config all', modes: ['privileged'], help: 'The running configuration', run: (s) => s.execute('show running-config') },
  { syntax: 'dir nvram:', modes: EXEC, help: 'Files in NVRAM', run: (s) => {
    const text = requireIos(s).startupConfig;
    const total = 524_288;
    return ['Directory of nvram:/', '', ...(text === undefined ? [] : [`  509  -rw-  ${String(text.length).padStart(10)}  <no date>  startup-config`]), '', `${total} bytes total (${total - (text?.length ?? 0)} bytes free)`].join('\n');
  } },
  { syntax: 'show ip verify source interface <name...>', modes: EXEC, help: 'Reverse path check on one interface', run: (s, [n]) => {
    const i = requireIp(s).iface(n!.replace(/\s+/g, ''));
    return i.rpf ? `Interface ${shortName(i.name)}: reachable-via ${i.rpf.mode}, ${i.rpf.drops} drops${i.ip ? ` (${networkAddress(i.ip.address, i.ip.prefix)} ${prefixToMask(i.ip.prefix)})` : ''}` : `Interface ${shortName(i.name)}: no source check`;
  } },
  ...knobs([
    { syntax: 'load-interval <30-600>', modes: IF, help: 'Seconds the interface rates are averaged over' },
    { syntax: 'carrier-delay <0-60>', modes: IF, help: 'Seconds before a lost link counts' },
    { syntax: 'carrier-delay msec <0-1000>', modes: IF, help: 'Milliseconds before a lost link counts', key: 1 },
    { syntax: 'hold-queue <0-65535> <in|out>', modes: IF, help: 'Size of the hold queue' },
    { syntax: 'negotiation auto', modes: IF, help: 'Negotiate speed and duplex', on: true },
    { syntax: 'media-type <rj45|sfp|auto-select>', modes: IF, help: 'Connector of a combo port' },
    { syntax: 'arp timeout <0-2147483>', modes: IF, help: 'Seconds an ARP entry is kept (14400 by default)', real: true },
    { syntax: 'ip redirects', modes: IF, help: 'Tell hosts about a better gateway', on: true },
    { syntax: 'ip directed-broadcast', modes: IF, help: 'Pass broadcasts for this subnet' },
    { syntax: 'ip mask-reply', modes: IF, help: 'Answer address mask requests' },
    { syntax: 'ip virtual-reassembly', modes: IF, help: 'Put fragments together before inspection' },
    { syntax: 'ip accounting output-packets', modes: IF, help: 'Count packets per address pair' },
    { syntax: 'mpls mtu <64-9216>', modes: IF, help: 'Largest labelled packet' },
    { syntax: 'fair-queue', modes: IF, help: 'Weighted fair queueing' },
    { syntax: 'max-reserved-bandwidth <1-100>', modes: IF, help: 'Percent of the bandwidth queues may reserve' },
    { syntax: 'logging event link-status', modes: IF, help: 'Log link changes' },
    { syntax: 'standby delay minimum <0-10000> reload <0-10000>', modes: IF, help: 'Wait before HSRP starts', key: 2 },
    { syntax: 'ip source-route', modes: ['config'], help: 'Obey source routes in packets', on: true },
    { syntax: 'ip gratuitous-arps', modes: ['config'], help: 'Send gratuitous ARP', on: true },
    { syntax: 'ip bootp server', modes: ['config'], help: 'Answer BOOTP clients', on: true },
    { syntax: 'ip options <drop|ignore>', modes: ['config'], help: 'What to do with IP options' },
    { syntax: 'ip cef', modes: ['config'], help: 'Cisco Express Forwarding', on: true },
    { syntax: 'ip cef load-sharing algorithm <original|tunnel|universal|include-ports>', modes: ['config'], help: 'How flows are spread over equal paths' },
    { syntax: 'ip forward-protocol nd', modes: ['config'], help: 'Forward Network Disk broadcasts', on: true },
    { syntax: 'ip tcp path-mtu-discovery', modes: ['config'], help: 'Find the path MTU for our own connections' },
    { syntax: 'ip tcp selective-ack', modes: ['config'], help: 'Selective acknowledgements' },
    { syntax: 'ip tcp window-size <0-1073741823>', modes: ['config'], help: 'TCP window for our own connections' },
    { syntax: 'ip tcp mss <68-10000>', modes: ['config'], help: 'MSS for our own connections' },
    { syntax: 'ip access-list logging interval <0-2147483647>', modes: ['config'], help: 'Milliseconds between ACL log lines' },
    { syntax: 'crypto isakmp nat keepalive <5-3600>', modes: ['config'], help: 'Seconds between NAT keepalives' },
    { syntax: 'crypto ipsec df-bit <clear|set|copy>', modes: ['config'], help: 'The DF bit of tunnel packets' },
  ]),
];
