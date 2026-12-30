import { isValidIp, networkAddress, parsePrefix, prefixToMask } from '../core/addressing';
import { portSpeedMbps, type Interface } from '../devices/device';
import type { Pc } from '../devices/pc';
import { Server } from '../devices/server';
import { SECURITY_LABEL } from '../wireless/wifi';
import { linuxSs, windowsNetstat } from './commands-tcp';

/**
 * Windows and Linux commands that read a host's live state, and `show ...` for hosts. Windows has no
 * `show`; it is a OneNetLab convenience so that a learner can check a PC the way they check a router.
 */

/** 00-1A-2B-3C-4D-5E, as Windows writes a MAC address. */
export const dashed = (mac: string) => mac.replace(/[.:-]/g, '').toUpperCase().match(/../g)!.join('-');
const now = (pc: Pc) => pc.network?.scheduler.now ?? 0;

function duration(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 86400)} days, ${Math.floor(s / 3600) % 24} hours, ${Math.floor(s / 60) % 60} minutes, ${s % 60} seconds`;
}

/** What kind of host this is, for `systeminfo` and `show version`. */
export function hostModel(pc: Pc): string {
  if (pc.kind === 'server') return 'OneNetLab Server';
  if (pc.isVoip) return 'OneNetLab IP Phone';
  if (pc.isCamera) return 'OneNetLab IP Camera';
  if (pc.scannerOnly) return 'OneNetLab Network Scanner';
  if (pc.isPrinter) return 'OneNetLab Network Printer';
  return pc.wifi ? 'OneNetLab Laptop' : 'OneNetLab Desktop PC';
}

export function systemInfo(pc: Pc): string {
  const ip = pc.nic.ip;
  const rows: [string, string][] = [
    ['Host Name', pc.hostname],
    ['OS Name', 'Windows-style command environment (OneNetLab simulator)'],
    ['System Manufacturer', 'OneNetLab'],
    ['System Model', hostModel(pc)],
    ['System Up Time', duration(now(pc))],
    ['Domain', pc.dnsSuffix ?? pc.lease?.domain ?? 'WORKGROUP'],
    ['Network Card(s)', '1 NIC(s) Installed.'],
  ];
  const out = rows.map(([k, v]) => `${`${k}:`.padEnd(27)}${v}`);
  const under = (t: string) => `${' '.repeat(27)}${t}`;
  out.push(under(`[01]: ${pc.wifi ? 'Wireless adapter' : 'Ethernet adapter'}`), under(`      Connection Name: ${pc.nic.name}`), under(`      Status:          ${pc.nic.isUp ? 'Connected' : 'Media disconnected'}`), under(`      DHCP Enabled:    ${pc.dhcp ? 'Yes' : 'No'}`));
  if (pc.lease?.serverId) out.push(under(`      DHCP Server:     ${pc.lease.serverId}`));
  if (ip) out.push(under('      IP address(es)'), under(`      [01]: ${ip.address}`));
  return ['', ...out].join('\n');
}

export interface HostProcess {
  image: string;
  pid: number;
  /** Ends it, with its effect; missing on what the system needs. */
  stop?: () => void;
}

/** Processes that really run something here: one per service that listens or talks. */
export function hostProcesses(pc: Pc, linux = false): HostProcess[] {
  const rows: HostProcess[] = linux ? [{ image: '/sbin/init', pid: 1 }] : [{ image: 'System', pid: 4 }, { image: 'svchost.exe (DNS Client)', pid: 1208 }];
  if (pc.dhcp) rows.push(linux ? { image: 'dhclient eth0', pid: 640 } : { image: 'svchost.exe (DHCP Client)', pid: 1216 });
  const names: Record<number, [string, string]> = { 80: ['httpd.exe (HTTP)', 'nginx: http'], 443: ['httpd.exe (HTTPS)', 'nginx: https'], 445: ['System (SMB)', 'smbd'], 21: ['ftpd.exe', 'vsftpd'], 22: ['sshd.exe', 'sshd'], 53: ['named.exe', 'named'], 49: ['tacacsd.exe', 'tac_plus'], 631: ['spoolsv.exe (IPP)', 'cupsd'], 9100: ['spoolsv.exe (JetDirect)', 'cupsd'] };
  const stops: Record<number, () => void> = { 80: () => (pc.httpEnabled = false), 443: () => (pc.httpsEnabled = false) };
  for (const port of [...new Set(pc.tcpListening)].sort((a, b) => a - b)) rows.push({ image: names[port]?.[linux ? 1 : 0] ?? `service (TCP ${port})`, pid: 2000 + port, stop: stops[port] });
  pc.flows.forEach((f, k) => rows.push({ image: `trafgen${linux ? '' : '.exe'} (${f.name})`, pid: 3000 + k, stop: () => void pc.flows.splice(pc.flows.indexOf(f), 1) }));
  return rows;
}

/** `tasklist`. */
export function taskList(pc: Pc): string {
  return ['', 'Image Name                     PID Session Name', '========================= ======== ================', ...hostProcesses(pc).map(({ image, pid }) => `${image.padEnd(26)}${String(pid).padStart(8)} Services`)].join('\n');
}

export function routePrint(pc: Pc): string {
  const ip = pc.nic.ip;
  const row = (dest: string, mask: string, gw: string, metric: number) => `${dest.padStart(17)}${mask.padStart(17)}${gw.padStart(16)}${(ip?.address ?? '').padStart(16)}${String(metric).padStart(7)}`;
  const out = ['===========================================================================', 'Interface List', `  1...${dashed(pc.nic.mac).toLowerCase().replaceAll('-', ' ')} ......${pc.nic.name}`, ...pc.interfaces.filter((i) => i !== pc.nic).map((i, k) => ` ${String(k + 2).padStart(2)}...........................${i.name}`), '===========================================================================', '', 'IPv4 Route Table', '===========================================================================', 'Active Routes:', 'Network Destination        Netmask          Gateway       Interface  Metric'];
  if (ip && pc.nic.isUp) {
    if (pc.defaultGateway) out.push(row('0.0.0.0', '0.0.0.0', pc.defaultGateway, 25));
    out.push(row(networkAddress(ip.address, ip.prefix), prefixToMask(ip.prefix), 'On-link', 281), row(ip.address, '255.255.255.255', 'On-link', 281));
    for (const r of pc.hostRoutes) out.push(row(r.network, prefixToMask(r.prefix), r.nextHop!, 26));
  }
  // What the VPN and the dial-up line add; their own address stands for the interface.
  for (const r of pc.remote.routes()) {
    const via = r.exitInterface ? pc.findIface(r.exitInterface) : pc.nic;
    out.push(`${r.network.padStart(17)}${prefixToMask(r.prefix).padStart(17)}${(r.exitInterface ? 'On-link' : (r.nextHop ?? '')).padStart(16)}${(via?.ip?.address ?? '').padStart(16)}${'1'.padStart(7)}`);
  }
  out.push('===========================================================================', 'Persistent Routes:');
  if (pc.hostRoutes.length) out.push('  Network Address          Netmask  Gateway Address  Metric', ...pc.hostRoutes.map((r) => `${r.network.padStart(17)}${prefixToMask(r.prefix).padStart(17)}${r.nextHop!.padStart(17)}       1`));
  else out.push('  None');
  out.push('', 'IPv6 Route Table', '===========================================================================', 'Active Routes:', ' If Metric Network Destination             Gateway');
  if (pc.gateway6) out.push(`  1    281 ::/0                            ${pc.gateway6}`);
  for (const a of pc.ipv6.globals(pc.nic)) out.push(`  1    281 ${`${a.address}/128`.padEnd(32)}On-link`);
  out.push(`  1    281 ${`${pc.ipv6.linkLocal(pc.nic)}/128`.padEnd(32)}On-link`);
  return out.join('\n');
}

/** `route add 10.9.0.0 mask 255.255.0.0 192.168.1.2`, `route delete 10.9.0.0`. */
export function routeCommand(pc: Pc, args: string[]): string {
  const w = args.filter((a) => a.toLowerCase() !== '-p').map((a) => a.toLowerCase());
  if (w[0] === 'print') return routePrint(pc);
  if (w[0] === 'add') {
    const mask = w[2] === 'mask' ? w[3] : undefined;
    const gateway = mask ? w[4] : w[2];
    if (!isValidIp(w[1] ?? '') || !gateway || !isValidIp(gateway)) return 'Usage: route add <destination> mask <netmask> <gateway>';
    let prefix = 32;
    try {
      if (mask) prefix = parsePrefix(mask);
    } catch {
      return 'The route addition failed: The specified mask parameter is invalid. (Destination & Mask) != Destination.';
    }
    if (networkAddress(w[1]!, prefix) !== w[1]) return 'The route addition failed: The specified mask parameter is invalid. (Destination & Mask) != Destination.';
    const ip = pc.nic.ip;
    if (!ip || networkAddress(gateway, ip.prefix) !== networkAddress(ip.address, ip.prefix)) return 'The route addition failed: Either the interface index is wrong or the gateway does not lie on the same network as the interface. Check the IP Address Table for the machine.';
    if (pc.hostRoutes.some((r) => r.network === w[1] && r.prefix === prefix)) return 'The route addition failed: The object already exists.';
    pc.hostRoutes.push({ network: w[1]!, prefix, nextHop: gateway, ad: 1 });
    return ' OK!';
  }
  if (w[0] === 'delete') {
    const kept = pc.hostRoutes.filter((r) => r.network !== w[1]);
    if (kept.length === pc.hostRoutes.length) return 'The route deletion failed: Element not found.';
    pc.hostRoutes.splice(0, pc.hostRoutes.length, ...kept);
    return ' OK!';
  }
  return 'Usage: route print | route add <destination> mask <netmask> <gateway> | route delete <destination>';
}

export function arpCommand(pc: Pc, args: string[]): string {
  const flag = args[0]?.toLowerCase().replace('/', '-');
  if (flag === '-a' || flag === '-g') {
    const rows = [...pc.arpTable].filter(([ip]) => !args[1] || ip === args[1]).map(([ip, e]) => `  ${ip.padEnd(22)}${dashed(e.mac).toLowerCase().padEnd(22)}${e.static ? 'static' : 'dynamic'}`);
    if (!rows.length) return 'No ARP Entries Found.';
    return ['', `Interface: ${pc.nic.ip?.address ?? '0.0.0.0'} --- 0x1`, '  Internet Address      Physical Address      Type', ...rows].join('\n');
  }
  if (flag === '-d') {
    if (!args[1] || args[1] === '*') pc.arpTable.clear();
    else if (!pc.arpTable.delete(args[1])) return 'The ARP entry deletion failed: Element not found.';
    return '';
  }
  if (flag === '-s') {
    const hex = (args[2] ?? '').replace(/[.:-]/g, '').toLowerCase();
    if (!isValidIp(args[1] ?? '') || !/^[0-9a-f]{12}$/.test(hex)) return 'ARP: bad argument: usage arp -s <ip> <xx-xx-xx-xx-xx-xx>';
    pc.arpTable.set(args[1]!, { mac: `${hex.slice(0, 4)}.${hex.slice(4, 8)}.${hex.slice(8)}`, iface: pc.nic, learnedAt: now(pc), static: true });
    return '';
  }
  return 'Displays and modifies the IP-to-Physical address translation tables.\n\nARP -s inet_addr eth_addr\nARP -d [inet_addr]\nARP -a [inet_addr]';
}

export function netstatCommand(pc: Pc, args: string[]): string {
  const flags = args.join('').toLowerCase().replace(/[-/]/g, '');
  const s = pc.ipStats;
  const c = pc.nic.counters;
  if (flags.includes('r')) return routePrint(pc);
  if (flags.includes('e')) {
    const row = (n: string, a: number, b: number) => `${n.padEnd(28)}${String(a).padStart(14)}${String(b).padStart(16)}`;
    return ['Interface Statistics', '', `${''.padEnd(28)}${'Received'.padStart(14)}${'Sent'.padStart(16)}`, '', row('Bytes', c.inBytes, c.outBytes), row('Unicast packets', c.in - c.inGroup, c.out - c.outGroup), row('Non-unicast packets', c.inGroup, c.outGroup), row('Discards', 0, 0), row('Errors', c.lost, 0)].join('\n');
  }
  if (flags.includes('s')) {
    const row = (n: string, v: number) => `  ${n.padEnd(34)}= ${v}`;
    const two = (n: string, a: number, b: number) => `  ${n.padEnd(28)}${String(a).padEnd(12)}${b}`;
    return ['', 'IPv4 Statistics', '', row('Packets Received', s.received), row('Received Packets Delivered', s.delivered), row('Output Requests', s.sent), row('Output Packet No Route', s.noRoute), row('Datagrams Failing Fragmentation', s.cantFragment), '', 'ICMPv4 Statistics', '', `  ${''.padEnd(28)}${'Received'.padEnd(12)}Sent`, two('Destination Unreachable', s.icmpIn.unreachable, s.icmpOut.unreachable), two('Time Exceeded', s.icmpIn['time-exceeded'], s.icmpOut['time-exceeded']), two('Echos', s.icmpIn['echo-request'], s.icmpOut['echo-request']), two('Echo Replies', s.icmpIn['echo-reply'], s.icmpOut['echo-reply']), '', 'TCP Statistics for IPv4', '', row('Current Connections', pc.tcp.list().length)].join('\n');
  }
  return windowsNetstat(pc);
}

export function getMac(pc: Pc, verbose: boolean): string {
  const state = pc.nic.isUp ? `\\Device\\Tcpip_${pc.nic.name}` : 'Media disconnected';
  if (!verbose) return ['', 'Physical Address    Transport Name', '=================== ==========================================================', `${dashed(pc.nic.mac)}   ${state}`].join('\n');
  return ['', 'Connection Name Network Adapter Physical Address    Transport Name', '=============== =============== =================== =============================', `${pc.nic.name.padEnd(16)}${(pc.wifi ? 'Wireless' : 'Ethernet').padEnd(16)}${dashed(pc.nic.mac)}   ${state}`].join('\n');
}

// ---------------------------------------------------------------- Linux

/** The network ports as Linux names them: eth0, then those of extra network cards. */
export function linuxPorts(pc: Pc): { name: string; port: Interface }[] {
  return [pc.nic, ...pc.interfaces.filter((i) => i.kind === 'physical' && i !== pc.nic)].map((port, k) => ({ name: `eth${k}`, port }));
}
export function linuxIp(pc: Pc, args: string[]): string {
  const [what = '', verb] = args.filter((a) => !a.startsWith('-'));
  const all = linuxPorts(pc);
  const starts = (w: string) => what.length > 0 && w.startsWith(what);
  const nameOf = (port?: Interface) => all.find((p) => p.port === port)?.name ?? 'eth0';
  const macOf = (port: Interface) => port.mac.replaceAll('.', '').match(/../g)!.join(':');
  if (verb && !'show'.startsWith(verb) && !'list'.startsWith(verb)) return pc instanceof Server ? changeIp(pc, args) : `Usage: ip ${what} show`;
  // `ip addr show eth1`, with or without `dev`.
  const only = args.filter((a) => !a.startsWith('-') && a !== 'dev')[2];
  if (only && only !== 'lo' && !all.some((p) => p.name === only) && (starts('address') || starts('link'))) return `Device "${only}" does not exist.`;
  const shown = all.filter((p) => !only || p.name === only);
  const head = ({ name, port }: (typeof all)[number]) => [`${all.findIndex((p) => p.port === port) + 2}: ${name}: <BROADCAST,MULTICAST${port.adminUp ? ',UP' : ''}${port.isUp ? ',LOWER_UP' : ''}> mtu ${port.mtu ?? 1500} state ${port.isUp ? 'UP' : 'DOWN'}`, `    link/ether ${macOf(port)} brd ff:ff:ff:ff:ff:ff`];
  if (starts('address')) {
    const lines = only ? [] : ['1: lo: <LOOPBACK,UP,LOWER_UP> mtu 65536', '    inet 127.0.0.1/8 scope host lo'];
    for (const one of shown) {
      const { name, port } = one;
      lines.push(...head(one));
      if (port.ip) lines.push(`    inet ${port.ip.address}/${port.ip.prefix} scope global ${pc.dhcp && port === pc.nic ? 'dynamic ' : ''}${name}`);
      if (port !== pc.nic) continue;
      for (const a of pc.ipv6.globals(port)) lines.push(`    inet6 ${a.address}/${a.prefix} scope global`);
      lines.push(`    inet6 ${pc.ipv6.linkLocal(port)}/64 scope link`);
    }
    return lines.join('\n');
  }
  if (starts('route')) {
    const { ip, isUp } = pc.nic;
    const out = ip && isUp ? [...(pc.defaultGateway ? [`default via ${pc.defaultGateway} dev eth0 ${pc.dhcp ? 'proto dhcp' : 'proto static'}`] : []), ...pc.hostRoutes.map((r) => `${r.network}/${r.prefix} via ${r.nextHop} dev eth0`)] : [];
    for (const { name, port } of all) if (port.ip && port.isUp) out.push(`${networkAddress(port.ip.address, port.ip.prefix)}/${port.ip.prefix} dev ${name} proto kernel scope link src ${port.ip.address}`);
    return out.join('\n');
  }
  if (starts('neighbour') || starts('neighbor')) return [...pc.arpTable].map(([a, e]) => `${a} dev ${nameOf(e.iface)} lladdr ${e.mac.replaceAll('.', '').match(/../g)!.join(':')} ${e.static ? 'PERMANENT' : 'REACHABLE'}`).join('\n');
  if (starts('link')) return shown.flatMap(head).join('\n');
  return 'Usage: ip [ address | link | route | neigh ] show';
}
/** `ip addr add|del|flush`, `ip link set` and `ip route add|del default` on a server. */
function changeIp(server: Server, args: string[]): string {
  const [what = '', verb = '', ...rest] = args.filter((a) => !a.startsWith('-'));
  const dev = rest.indexOf('dev');
  const name = dev >= 0 ? rest[dev + 1] : 'link'.startsWith(what) ? rest[0] : undefined;
  const port = linuxPorts(server).find((p) => p.name === name)?.port;
  const applied = () => {
    server.network?.converge();
    return '';
  };
  if ('route'.startsWith(what) && (verb === 'add' || verb === 'del') && rest[0] === 'default') {
    if (verb === 'del') server.defaultGateway = undefined;
    else if (rest[1] !== 'via' || !isValidIp(rest[2] ?? '')) return 'Usage: ip route add default via <gateway>';
    else server.defaultGateway = rest[2];
    return applied();
  }
  if (!name) return "Usage: ip addr { add | del } <ip/prefix> dev <eth0>, ip addr flush dev <eth0>, ip link set <eth0> { up | down }, ip route { add | del } default via <ip>";
  if (!port) return `Cannot find device "${name}"`;
  if ('link'.startsWith(what) && verb === 'set') {
    const to = rest.find((a) => a === 'up' || a === 'down');
    if (!to) return 'Usage: ip link set <eth0> { up | down }';
    port.adminUp = to === 'up';
    return applied();
  }
  if (!'address'.startsWith(what)) return `Usage: ip ${what} show`;
  const put = (address?: string, prefix?: number) => {
    if (port !== server.nic) server.addressCard(port, address, prefix);
    else if (address) server.configure(address, prefix!, server.defaultGateway);
    else {
      server.dhcp = false;
      server.nic.ip = undefined;
    }
  };
  if (verb === 'flush') put();
  else if (verb === 'add') {
    const [address = '', length = ''] = (rest[0] ?? '').split('/');
    if (!isValidIp(address) || !/^([1-9]|[12]\d|3[0-2])$/.test(length)) return `Error: any valid prefix is expected rather than "${rest[0] ?? ''}".`;
    if (port.ip) return port.ip.address === address ? 'RTNETLINK answers: File exists' : `${name} has an address already. Take it off first: ip addr flush dev ${name}`;
    put(address, Number(length));
  } else if (verb === 'del') {
    if (port.ip?.address !== (rest[0] ?? '').split('/')[0]) return 'RTNETLINK answers: Cannot assign requested address';
    put();
  } else return 'Usage: ip addr { add | del } <ip/prefix> dev <eth0>';
  return applied();
}

// ---------------------------------------------------------------- show

interface ShowTopic {
  name: string;
  help: string;
  when?: (pc: Pc) => boolean;
  run: (pc: Pc, history: readonly string[]) => string;
}

function table(head: string[], rows: string[][]): string {
  const width = head.map((h, k) => Math.max(h.length, ...rows.map((r) => (r[k] ?? '').length)) + 2);
  return [head, ...rows].map((r) => r.map((c, k) => c.padEnd(width[k]!)).join('').trimEnd()).join('\n');
}

const fields = (rows: [string, string | number | undefined][]) => rows.filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k.padEnd(18)}: ${v}`).join('\n');

const TOPICS: ShowTopic[] = [
  {
    name: 'arp',
    help: 'ARP cache: IP and MAC addresses this host knows',
    run: (pc) => {
      const rows = [...pc.arpTable].map(([ip, e]) => ['Internet', ip, e.static ? '-' : String(Math.floor((now(pc) - e.learnedAt) / 60_000)), e.mac, 'ARPA', e.iface.name]);
      if (pc.nic.ip) rows.unshift(['Internet', pc.nic.ip.address, '-', pc.nic.mac, 'ARPA', pc.nic.name]);
      return table(['Protocol', 'Address', 'Age (min)', 'Hardware Addr', 'Type', 'Interface'], rows);
    },
  },
  {
    name: 'connections',
    help: 'TCP connections and listening ports',
    run: (pc) => (pc.kind === 'server' ? linuxSs(pc) : windowsNetstat(pc).trimStart()),
  },
  {
    name: 'dhcp',
    help: 'DHCP client state and lease',
    run: (pc) => {
      if (!pc.dhcp) return 'This host uses a static address: DHCP is off.';
      const l = pc.lease;
      return fields([['State', pc.dhcpState], ['Address', pc.apipa ? `${pc.nic.ip?.address} (self-assigned: no DHCP server answered)` : pc.nic.ip?.address], ['Server', l?.serverId], ['Gateway', l?.router], ['DNS', l?.dns], ['Domain', l?.domain], ['Lease', l?.leaseDays !== undefined ? `${l.leaseDays} day(s)` : undefined]]);
    },
  },
  {
    name: 'dns',
    help: 'DNS server and cached names',
    run: (pc) => {
      const cached = pc.dnsCache();
      return `${fields([['Server', pc.dnsServer ?? 'not set'], ['Suffix', pc.dnsSuffix ?? pc.lease?.domain]])}\n\n${cached.length ? table(['Name', 'Address', 'TTL (s)'], cached.map((r) => [r.name, r.address, String(r.ttl)])) : 'No cached names.'}`;
    },
  },
  { name: 'history', help: 'Commands typed in this window', run: (_pc, history) => history.map((h) => `  ${h}`).join('\n') },
  {
    name: 'interfaces',
    help: 'Adapter state, speed and counters',
    run: (pc) => {
      const i = pc.nic;
      const far = i.link && (i.link.a === i ? i.link.b : i.link.a);
      return [
        `${i.name} is ${i.adminUp ? (i.isUp ? 'up' : 'down') : 'disabled'}${far ? `, cabled to ${far.device.hostname} ${far.name}` : pc.wifi?.connected ? `, on Wi-Fi "${pc.wifi.bss?.wlan.ssid}"` : ', not connected'}`,
        `  Hardware address is ${i.mac}, MTU ${i.mtu ?? 1500} bytes${pc.wifi ? '' : `, ${portSpeedMbps(i)} Mbps`}`,
        ...(i.ip ? [`  Internet address is ${i.ip.address}/${i.ip.prefix}`] : []),
        `     ${i.counters.in} packets input, ${i.counters.inBytes} bytes, ${i.counters.inGroup} broadcasts and multicasts`,
        `     ${i.counters.lost} input errors`,
        `     ${i.counters.out} packets output, ${i.counters.outBytes} bytes`,
      ].join('\n');
    },
  },
  {
    name: 'ip',
    help: 'IPv4 address, mask, gateway and DNS',
    run: (pc) => fields([['Interface', pc.nic.name], ['IPv4 address', pc.nic.ip ? `${pc.nic.ip.address}/${pc.nic.ip.prefix} (${prefixToMask(pc.nic.ip.prefix)})` : 'not set'], ['Assigned by', pc.apipa ? 'self (169.254, no DHCP answer)' : pc.dhcp ? 'DHCP' : 'static'], ['Default gateway', pc.defaultGateway ?? 'not set'], ['DNS server', pc.dnsServer ?? 'not set'], ['MAC address', pc.nic.mac]]),
  },
  { name: 'ip route', help: 'Routing table of this host', run: (pc) => table(['Network', 'Next hop', 'Interface', 'Source'], pc.routingTable().filter((r) => r.code !== 'L').map((r) => [`${r.network}/${r.prefix}`, r.nextHop ?? 'on-link', pc.nic.name, r.code === 'C' ? 'connected' : r.prefix === 0 ? 'default gateway' : 'route add'])) },
  { name: 'ipv6', help: 'IPv6 addresses and gateway', run: (pc) => fields([['Link-local', pc.ipv6.linkLocal(pc.nic)], ...pc.ipv6.globals(pc.nic).map((a): [string, string] => ['Global', `${a.address}/${a.prefix}`]), ['Gateway', pc.gateway6 ?? 'not set']]) },
  { name: 'version', help: 'Kind of host, name and uptime', run: (pc) => fields([['Host name', pc.hostname], ['Model', hostModel(pc)], ['Software', 'OneNetLab host simulator'], ['Uptime', duration(now(pc))]]) },
  {
    name: 'wifi',
    help: 'Wi-Fi association',
    when: (pc) => pc.wifi !== undefined,
    run: (pc) => {
      const w = pc.wifi!;
      return fields([['State', w.connected ? 'connected' : w.state], ['SSID', w.bss?.wlan.ssid], ['Access point', w.bss?.apName], ['Channel', w.bss?.channel], ['Security', w.bss && SECURITY_LABEL[w.bss.wlan.security].auth], ['Last error', w.connected ? undefined : w.reason]]);
    },
  },
  {
    name: 'phone',
    help: 'Extension, registration and call state',
    when: (pc) => pc.isVoip,
    run: (pc) => fields([['Extension', pc.voipConfig?.extension], ['Name', pc.voipConfig?.displayName], ['Call manager', pc.voipConfig?.callManagerIp], ['Registered', pc.voipConfig?.registered ? 'yes' : 'no'], ['State', pc.phone?.state], ['Voice VLAN', pc.phone?.vlan], ['In call with', pc.phone?.peer || undefined], ['RTP received', pc.phone?.received]]),
  },
  {
    name: 'camera',
    help: 'Stream settings',
    when: (pc) => pc.isCamera,
    run: (pc) => fields([['Location', pc.cameraConfig?.location], ['Resolution', pc.cameraConfig?.resolution], ['RTSP', pc.cameraConfig && `rtsp://${pc.nic.ip?.address ?? '0.0.0.0'}:${pc.cameraConfig.rtspPort}${pc.cameraConfig.streamPath}`], ['Motion detection', pc.cameraConfig?.motionDetect ? 'on' : 'off'], ['Direction', `pan ${pc.cameraAim.pan}, tilt ${pc.cameraAim.tilt}, zoom ${pc.cameraAim.zoom}x`]]),
  },
  {
    name: 'printer',
    help: 'Status, paper and jobs',
    when: (pc) => pc.isPrinter,
    run: (pc) => fields([['Model', pc.printerConfig?.model], ['Location', pc.printerConfig?.location], ['Status', pc.printerConfig?.status], ['Paper', pc.printerConfig && `${pc.printerConfig.paperTrayPercent}%`], ['Jobs completed', pc.printerConfig?.jobsCompleted], ['IPP port', pc.printerConfig?.ippPort], ['JetDirect port', pc.printerConfig?.jetDirectPort]]),
  },
];

/** `show ...` on a host. Words may be shortened, as on IOS (`sh ip ro`). */
export function hostShow(pc: Pc, args: string[], history: readonly string[]): string {
  const topics = TOPICS.filter((t) => t.when?.(pc) ?? true);
  const words = args.map((a) => a.toLowerCase());
  const help = () => ['show is a OneNetLab utility for checking a host; Windows and Linux do not have it.', '', ...topics.map((t) => `  show ${t.name.padEnd(14)}${t.help}`)].join('\n');
  if (!words.length || words[0] === '?') return help();
  const hits = topics.filter((t) => {
    const w = t.name.split(' ');
    return w.length === words.length && w.every((x, k) => x.startsWith(words[k]!));
  });
  const exact = hits.find((t) => t.name === words.join(' '));
  if (exact) return exact.run(pc, history);
  if (hits.length > 1) return `% Ambiguous command:  "show ${args.join(' ')}"\nCould be: ${hits.map((t) => t.name).join(', ')}`;
  return hits[0] ? hits[0].run(pc, history) : `% Unknown topic "${args.join(' ')}". Type "show ?" for the list.`;
}

/** `ver`. */
export const windowsVersion = () => '\nWindows-style command prompt [OneNetLab host simulator]';
