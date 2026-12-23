import { prefixToMask, isValidIp } from '../core/addressing';
import { NoSuchCommand } from '../core/input-error';
import type { Interface } from '../devices/device';
import { Firewall } from '../devices/firewall';
import { isV6 } from '../ipv6/convert';
import type { Capture } from '../security/capture';
import { DROP_TEXT, type FwConn } from '../security/engine';
import { anyAddress, blockText, formatAce } from '../security/policy';
import { IosDevice } from '../devices/ios-device';
import { digest } from '../core/digest';
import { SessionLink } from './remote';
import { EXEC, abbrev, int, wrong, type Command, type Session } from './common';
import { setDebug } from './commands-logging';
import { also } from './kept';
import { interfaceStatus } from './show';
import { clock, connections, showAccessList, showConn, showFailover, showIkeSa, showIpsecSa, showNat, showRoute, showServicePolicy, showXlate } from './show-firewall';

/** What an operator types on a firewall all day: captures, interface and connection views, clears and tests. */

function fw(s: Session): Firewall {
  if (!(s.device instanceof Firewall)) throw new NoSuchCommand();
  return s.device;
}
const words = (t: string | undefined) => (t ?? '').split(/\s+/).filter(Boolean);
const nowOf = (d: Firewall) => d.network?.scheduler.now ?? 0;
const PRIV: Command['modes'] = ['privileged'];

/** By nameif, or by the name of the port. */
function anyInterface(d: Firewall, word: string): Interface {
  const i = d.interfaceNamed(word) ?? d.findIface(word);
  if (!i) throw new Error(`Invalid input: there is no interface "${word}"`);
  return i;
}

// ---------------------------------------------------------------- captures

function setCapture(s: Session, name: string, text: string): void {
  const d = fw(s);
  const { captures, policy } = d.engine;
  if (!/^[\w-]{1,12}$/.test(name)) throw new Error('A capture name is 1 to 12 letters, digits, - or _');
  const w = words(text);
  const old = captures.list.get(name);
  const next: Capture = old ? { ...old, interfaces: [...old.interfaces], matches: [...old.matches] } : { name, type: 'raw-data', interfaces: [], matches: [], buffer: 524_288, circular: false, packets: [], seen: 0, bytes: 0 };
  for (let k = 0; k < w.length; k++) {
    const word = w[k]!.toLowerCase();
    const arg = () => {
      const x = w[++k];
      if (x === undefined) throw new Error('Incomplete command.');
      return x;
    };
    if (word === 'type') {
      const type = arg().toLowerCase();
      if (type === 'raw-data') next.type = 'raw-data';
      else if (type === 'asp-drop') {
        next.type = 'asp-drop';
        const reason = w[k + 1]?.toLowerCase();
        if (reason && (reason === 'all' || reason in DROP_TEXT)) {
          next.reason = reason === 'all' ? undefined : reason;
          k++;
        }
      } else throw wrong(type);
    } else if (word === 'interface') {
      const n = arg();
      if (!d.interfaceNamed(n)) throw new Error(`Interface "${n}" does not exist (set it with nameif)`);
      if (!next.interfaces.includes(n)) next.interfaces.push(n);
    } else if (word === 'access-list') {
      const n = arg();
      if (!policy.acls.has(n)) throw new Error(`access-list ${n} does not exist`);
      next.acl = n;
    } else if (word === 'buffer') next.buffer = int(arg(), 1534, 33_554_432);
    else if (word === 'circular-buffer') next.circular = true;
    else if (word === 'packet-length') int(arg(), 64, 9216);
    else if (word === 'match') {
      if (w.length - k < 4) throw new Error('Incomplete command.');
      next.matches.push(policy.parseAce(['permit', ...w.slice(k + 1)]));
      k = w.length;
    } else if (word === 'stop') next.stopped = true;
    else throw wrong(w[k]);
  }
  if (next.type === 'raw-data' && !next.interfaces.length && !next.acl) throw new Error('Name an interface: capture <name> interface <nameif> match ip any any');
  Object.assign(captures.open(name), next);
}

function captureOf(s: Session, name: string): Capture {
  const c = fw(s).engine.captures.list.get(name);
  if (!c) throw new Error(`Capture ${name} does not exist`);
  return c;
}

function captureLine(c: Capture): string[] {
  const what = c.type === 'asp-drop' ? `asp-drop ${c.reason ?? 'all'}` : 'raw-data';
  const state = c.stopped ? 'Stopped' : c.bytes > c.buffer - 1514 && !c.circular ? 'Buffer Full' : 'Capturing';
  return [`capture ${c.name} type ${what}${c.interfaces.map((i) => ` interface ${i}`).join('')}${c.circular ? ' circular-buffer' : ''}${c.acl ? ` access-list ${c.acl}` : ''} [${state} - ${c.bytes} bytes]`, ...c.matches.map((m) => `  match ${captureMatch(m)}`)];
}

const captureMatch = (m: Capture['matches'][number]): string => formatAce(m).replace(/^permit /, '');

const stamp = (ms: number) => `${String(Math.floor(ms / 3_600_000) % 24).padStart(2, '0')}:${String(Math.floor(ms / 60_000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(Math.floor((ms % 1000) * 1000)).padStart(6, '0')}`;

function showCapture(c: Capture, options = ''): string {
  let detail = false;
  let list = c.packets.map((p, k) => ({ p, n: k + 1 }));
  const w = words(options);
  for (let k = 0; k < w.length; k++) {
    if (abbrev(w[k], 'detail') || abbrev(w[k], 'dump')) detail = true;
    else if (abbrev(w[k], 'count')) list = list.slice(0, int(w[++k], 1, 1_000_000));
    else if (abbrev(w[k], 'packet-number')) list = list.filter((x) => x.n === int(w[k + 1], 1, 1_000_000)), k++;
    else throw wrong(w[k]);
  }
  return [`${c.seen} packet${c.seen === 1 ? '' : 's'} captured`, '', ...list.map(({ p, n }) => `${String(n).padStart(4)}: ${stamp(p.at)}       ${detail ? p.detail : p.text}`), `${list.length} packet${list.length === 1 ? '' : 's'} shown`].join('\n');
}

// ---------------------------------------------------------------- interfaces

function showInterface(d: Firewall, i: Interface, stats = false): string {
  const { status, protocol } = interfaceStatus(i);
  const c = i.counters;
  const speed = /^Hundred/.test(i.name) ? 100_000 : /^Forty/.test(i.name) ? 40_000 : /^TwentyFive/.test(i.name) ? 25_000 : /^Ten/.test(i.name) ? 10_000 : 1000;
  const load = c.load;
  const traffic = i.nameif
    ? [
        `  Traffic Statistics for "${i.nameif}":`,
        `\t${c.in} packets input, ${c.inBytes} bytes`,
        `\t${c.out} packets output, ${c.outBytes} bytes`,
        `      1 minute input rate ${load?.inPps ?? 0} pkts/sec,  ${Math.round((load?.inBps ?? 0) / 8)} bytes/sec`,
        `      1 minute output rate ${load?.outPps ?? 0} pkts/sec,  ${Math.round((load?.outBps ?? 0) / 8)} bytes/sec`,
      ]
    : [];
  const head = `Interface ${i.name} "${i.nameif ?? ''}", is ${status}, line protocol is ${protocol}`;
  if (stats) return [head, ...traffic].join('\n');
  return [
    head,
    ...(i.parent ? [`\tVLAN identifier ${i.encapVlan ?? 'none'}`] : [`  Hardware is ${i.kind === 'port-channel' ? 'EtherChannel/LACP' : 'network module'}, BW ${speed} Mbps, DLY ${speed >= 1000 ? 10 : 100} usec`, '\tAuto-Duplex(Full-duplex), Auto-Speed']),
    ...(i.description ? [`\tDescription: ${i.description}`] : []),
    `\tMAC address ${i.mac}, MTU ${i.ipMtu ?? i.mtu ?? 1500}`,
    i.ip ? `\tIP address ${i.ip.address}, subnet mask ${prefixToMask(i.ip.prefix)}` : '\tIP address unassigned',
    ...(i.channelGroup ? [`\tMember of Port-channel${i.channelGroup.id}`] : []),
    ...(i.parent ? [] : [`\t${c.in} packets input, ${c.inBytes} bytes, 0 no buffer`, `\tReceived ${c.inGroup} broadcasts, 0 runts, 0 giants`, `\t${c.lost} input errors, ${c.lost} CRC, 0 frame, 0 overrun, 0 ignored, 0 abort`, `\t${c.out} packets output, ${c.outBytes} bytes, 0 underruns`, `\t0 output errors, ${c.collisions ?? 0} collisions, ${c.lateCollisions ?? 0} late collisions`]),
    ...traffic,
    ...(i.managementOnly ? ['  Management-only interface. Blocked through-the-device packets'] : []),
  ].join('\n');
}

function showIpAddress(d: Firewall): string {
  const row = (i: Interface, a: string) => `${i.name.padEnd(25)}${(i.nameif ?? '').padEnd(23)}${a.padEnd(16)}${prefixToMask(i.ip?.prefix ?? 24).padEnd(16)}${i.dhcpClient ? 'DHCP' : i.pppoe?.client ? 'PPPoE' : 'CONFIG'}`;
  const head = 'Interface                Name                   IP address      Subnet mask     Method';
  const named = d.interfaces.filter((i) => i.nameif && i.ip);
  return ['System IP Addresses:', head, ...named.map((i) => row(i, i.failoverIp?.active ?? i.ip!.address)), 'Current IP Addresses:', head, ...named.map((i) => row(i, i.ip!.address))].join('\n');
}

function showTraffic(d: Firewall): string {
  return d.interfaces.filter((i) => i.nameif).flatMap((i) => {
    const c = i.counters;
    const s = Math.max(1, Math.floor(nowOf(d) / 1000));
    const part = (what: string, n: number, bytes: number) => [`\t${what} (in ${s}.000 secs):`, `\t\t${n} packets\t${bytes} bytes`, `\t\t${Math.floor(n / s)} pkts/sec\t${Math.floor(bytes / s)} bytes/sec`];
    return [`${i.nameif}:`, ...part('received', c.in, c.inBytes), ...part('transmitted', c.out, c.outBytes)];
  }).join('\n');
}

// ---------------------------------------------------------------- connections

const PROTO = { tcp: 6, udp: 17, icmp: 1 } as const;

function connFilter(d: Firewall, text: string): { rows: FwConn[]; detail: boolean } {
  let rows = connections(d);
  let detail = false;
  const w = words(text);
  for (let k = 0; k < w.length; k++) {
    const arg = () => {
      const x = w[++k];
      if (x === undefined) throw new Error('Incomplete command.');
      return x;
    };
    if (abbrev(w[k], 'detail')) detail = true;
    else if (abbrev(w[k], 'long') || abbrev(w[k], 'all')) continue;
    else if (abbrev(w[k], 'address')) {
      const a = anyAddress(arg());
      rows = rows.filter((c) => [c.src, c.dst, c.mappedSrc, c.mappedDst].includes(a));
    } else if (abbrev(w[k], 'port')) {
      const n = int(arg(), 1, 65535);
      rows = rows.filter((c) => [c.srcPort, c.dstPort, c.mappedSrcPort, c.mappedDstPort].includes(n));
    } else if (abbrev(w[k], 'protocol')) {
      const p = arg().toLowerCase();
      if (!(p in PROTO)) throw wrong(p);
      rows = rows.filter((c) => c.protocol === p);
    } else if (abbrev(w[k], 'state')) {
      const st = arg().toLowerCase();
      if (st !== 'up' && st !== 'tcp_embryonic' && st !== 'finin') throw wrong(st);
      rows = rows.filter((c) => c.state === (st === 'up' ? 'up' : st === 'finin' ? 'closing' : 'embryonic'));
    } else throw wrong(w[k]);
  }
  return { rows, detail };
}

function connDetail(d: Firewall, c: FwConn): string[] {
  const now = nowOf(d);
  const limit = c.protocol === 'icmp' ? d.engine.timeouts.icmp : c.protocol === 'udp' ? d.engine.timeouts.udp : c.state === 'embryonic' ? d.engine.timeouts.embryonic : c.state === 'closing' ? d.engine.timeouts.halfClosed : d.engine.timeouts.conn;
  const mapped = (real: string, port: number, a: string, p: number) => (real === a && port === p ? '' : ` (${a}/${p})`);
  return [
    `${c.protocol.toUpperCase()} ${c.outIf.nameif}:${c.dst}/${c.dstPort}${mapped(c.dst, c.dstPort, c.mappedDst, c.mappedDstPort)} ${c.inIf.nameif}:${c.src}/${c.srcPort}${mapped(c.src, c.srcPort, c.mappedSrc, c.mappedSrcPort)},`,
    `    state ${c.state}, idle ${clock(now - c.last)}, uptime ${clock(now - c.created)}, timeout ${clock(limit)}, bytes ${c.bytes}, packets ${c.packets}`,
    ...(c.outVpn || c.inVpn ? [`    through the tunnel with ${c.outVpn ?? c.inVpn}`] : []),
    ...(c.tls ? ['    decrypted by ssl-policy'] : []),
  ];
}

function connView(d: Firewall, text: string): string {
  const { rows, detail } = connFilter(d, text);
  if (detail) return [`${d.engine.conns.size} in use, ${d.engine.peak} most used`, ...rows.flatMap((c) => connDetail(d, c))].join('\n');
  const [head, ...lines] = showConn(d).split('\n');
  const all = connections(d);
  return [head!, ...lines.filter((_, k) => rows.includes(all[k]!))].join('\n');
}

function localHosts(d: Firewall, only?: string): string {
  const all = connections(d);
  const hosts = new Map<string, { nameif: string; conns: FwConn[] }>();
  const add = (ip: string, nameif: string, c: FwConn) => {
    if (only && ip !== only) return;
    if (!hosts.has(ip)) hosts.set(ip, { nameif, conns: [] });
    hosts.get(ip)!.conns.push(c);
  };
  for (const c of all) add(c.src, c.inIf.nameif!, c), add(c.dst, c.outIf.nameif!, c);
  return d.interfaces.filter((i) => i.nameif).flatMap((i) => {
    const here = [...hosts].filter(([, h]) => h.nameif === i.nameif);
    return [`Interface ${i.nameif}: ${here.length} active`, ...here.flatMap(([ip, h]) => {
      const n = (p: FwConn['protocol'], half = false) => h.conns.filter((c) => c.protocol === p && (!half || c.state === 'embryonic')).length;
      return [`local host: <${ip}>,`, `    TCP flow count/limit = ${n('tcp')}/${d.engine.limits.perClient ?? 'unlimited'}`, `    TCP embryonic count to host = ${n('tcp', true)}`, `    UDP flow count/limit = ${n('udp')}/unlimited`, ...h.conns.flatMap((c) => [`  Conn:`, ...connDetail(d, c).map((l) => `    ${l}`)])];
    })];
  }).join('\n');
}

// ---------------------------------------------------------------- the box

function showCpu(d: Firewall): string {
  const { seconds, minutes } = d.cpu;
  const mean = (l: number[]) => (l.length ? Math.round(l.reduce((a, b) => a + b, 0) / l.length) : 0);
  return `CPU utilization for 5 seconds = ${mean(seconds.slice(0, 5))}%; 1 minute: ${mean(seconds)}%; 5 minutes: ${mean(minutes.slice(0, 5)) || mean(seconds)}%`;
}

function memory(d: Firewall): { total: number; used: number } {
  const e = d.engine;
  return { total: 2_147_483_648, used: 612_368_384 + e.conns.size * 1_536 + e.nat.xlates.length * 512 + [...e.policy.acls.values()].reduce((n, a) => n + a.entries.length * 256, 0) };
}

function showMemory(d: Firewall): string {
  const { total, used } = memory(d);
  const row = (what: string, n: number) => `${what.padEnd(16)}${String(n).padStart(13)} bytes (${String(Math.round((100 * n) / total)).padStart(2)}%)`;
  return [row('Free memory:', total - used), row('Used memory:', used), '-------------     ------------------', row('Total memory:', total)].join('\n');
}

function showResources(d: Firewall): string {
  const e = d.engine;
  const row = (what: string, current: number, peak: number, limit: string) => `${what.padEnd(24)}${String(current).padStart(8)}${String(peak).padStart(10)}${limit.padStart(12)}         0 System`;
  connections(d);
  return ['Resource              Current        Peak       Limit    Denied Context', row('Conns', e.conns.size, e.peak, String(e.limits.conns ?? 'unlimited')), row('Xlates', e.nat.xlates.length, e.nat.xlates.length, 'unlimited'), row('Hosts', new Set([...e.conns.values()].flatMap((c) => [c.src, c.dst])).size, e.peak * 2, 'unlimited'), row('VPN Users', d.users.sessions.size, d.users.peak, 'unlimited'), row('Site-to-site tunnels', [...d.vpn.tunnels.values()].filter((t) => t.state === 'up').length, d.vpn.tunnels.size, 'unlimited')].join('\n');
}

function perfmon(d: Firewall): string {
  const s = Math.max(1, nowOf(d) / 1000);
  const e = d.engine;
  const rate = (n: number) => `${Math.floor(n / s)}/s`;
  const count = (p: string) => e.inspected.get(p)?.packets ?? 0;
  const row = (what: string, n: number) => `${what.padEnd(28)}${rate(n)}`;
  return ['PERFMON STATS:                Average', row('Connections', e.created), row('DNS Inspect', count('dns')), row('HTTP Inspect', count('http')), row('FTP Inspect', count('ftp')), row('ICMP Inspect', count('icmp')), row('Dropped packets', [...e.drops.values()].reduce((a, b) => a + b, 0))].join('\n');
}

const span = (ms: number): string => {
  const s = Math.floor(ms / 1000);
  const [d, h, m] = [Math.floor(s / 86_400), Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60];
  return [d && `${d} day${d > 1 ? 's' : ''}`, h && `${h} hour${h > 1 ? 's' : ''}`, m && `${m} min${m > 1 ? 's' : ''}`, `${s % 60} secs`].filter(Boolean).join(' ');
};

function uptime(d: Firewall): string {
  const f = d.failover;
  return [`${d.hostname} up ${span(nowOf(d) - d.bootedAt)}`, ...(f.enabled ? [`failover cluster up ${span(nowOf(d) - d.bootedAt)}`] : [])].join('\n');
}

// ---------------------------------------------------------------- failover

function failoverState(d: Firewall): string {
  const f = d.failover;
  if (!f.enabled) return 'Failover is off';
  const title = (r: string | undefined) => (r === 'active' ? 'Active' : r === 'standby' ? 'Standby Ready' : r === 'negotiation' ? 'Negotiation' : r === undefined ? 'Not Detected' : 'Failed');
  const other = f.unit === 'primary' ? 'Secondary' : 'Primary';
  return ['               State          Last Failure Reason      Date/Time', `This host  -   ${f.unit === 'primary' ? 'Primary' : 'Secondary'}`, `               ${title(f.role).padEnd(15)}${f.lastReason}`, `Other host -   ${other}`, `               ${title(f.peer?.role).padEnd(15)}${f.peer ? 'None' : 'Comm Failure'}`, '', '====Configuration State===', `\t${f.peer ? 'Sync Done' : 'Not synchronised'}`, '====Communication State===', `\t${f.peer ? 'Mac set' : 'No peer'}`].join('\n');
}

function failoverHistory(d: Firewall): string {
  const f = d.failover;
  const line = '==========================================================================';
  if (!f.history.length) return 'No failover history: failover has not run on this unit';
  return [line, 'From State                 To State                   Reason', line, ...f.history.flatMap((h) => [stamp(h.at), `${h.from.padEnd(27)}${h.to.padEnd(27)}${h.reason}`]), line].join('\n');
}

/** The other unit of the pair, on the far end of the failover link. */
function mateOf(d: Firewall): Firewall | undefined {
  const { peer } = d.failover;
  return peer && [...(d.network?.devices.values() ?? [])].find((x): x is Firewall => x instanceof Firewall && x !== d && x.failover.enabled && x.failover.unit !== d.failover.unit && x.hostname === peer.hostname);
}

function failoverExec(s: Session, where: string, line: string): string {
  const d = fw(s);
  const f = d.failover;
  const side = where.toLowerCase();
  if (!['active', 'standby', 'mate'].includes(side)) throw wrong(where);
  if (!f.enabled) throw new Error('Failover is not enabled');
  if (side !== 'mate' && (f.role === 'active') === (side === 'active')) return s.execute(line);
  // The other unit answers over the failover link: whoever is on the other end of it.
  const mate = mateOf(d);
  if (!mate || !f.peer) return 'ERROR: The other unit does not answer';
  return IosDevice.openShell!(mate).execute(line);
}

// ---------------------------------------------------------------- tests

function tcpPing(s: Session, dst: string, port: string): string {
  const d = fw(s);
  const target = anyAddress(dst);
  const n = int(port, 1, 65535);
  const results: string[] = [];
  let ok = 0;
  for (let k = 0; k < 5; k++) {
    const r = d.connect(target, n);
    d.network?.run();
    results.push(r.status === 'open' ? '!' : r.status === 'refused' ? 'R' : '?');
    if (r.status !== 'open') continue;
    ok++;
    new SessionLink(d, r, 'telnet').closeFromServer();
  }
  return ['Type escape sequence to abort.', `Sending 5 TCP SYN requests to ${target} port ${n}`, `from this firewall, timeout is 2 seconds:`, results.join(''), `Success rate is ${ok * 20} percent (${ok}/5)`].join('\n');
}

/**
 * What a firewall reads in a line before it is parsed: `nat (a, b)` with a space is one word all the same,
 * and `ping inside 10.0.0.5` names the interface first.
 */
export function firewallLine(d: Firewall, line: string): string {
  let text = line.replace(/\(\s*([\w.-]+)\s*,\s*([\w.-]+)\s*\)/, '($1,$2)');
  if (/^\s*(?:do\s+)?(?:copy|more|delete|dir|boot|verify)\b/i.test(text)) text = text.replace(/\bdisk0:/gi, 'flash:');
  const m = /^(\s*(?:do\s+)?ping\s+)(\S+)\s+(\S+)(.*)$/i.exec(text);
  const i = m && !/^(ip|ipv6|tcp)$/i.test(m[2]!) ? d.interfaceNamed(m[2]!) : undefined;
  if (!i) return text;
  return `${m![1]}${m![3]} source ${isV6(m![3]!) || !i.ip ? i.name : i.ip.address}${m![4]}`;
}

const alias = (syntax: string, help: string, line: string | ((args: string[]) => string), modes = EXEC): Command => ({ syntax, modes, help, run: (s, args) => s.execute(typeof line === 'string' ? line : line(args)) });

export const FIREWALL_OPS_COMMANDS: Command[] = [
  // ---- debug
  ...(['icmp trace', 'icmp trace <level>'].flatMap((x): Command[] => [
    { syntax: `debug ${x}`, modes: PRIV, help: 'Pings to and from the firewall', run: (s) => s.execute('debug ip icmp') },
    { syntax: `no debug ${x}`, modes: PRIV, help: 'Stop', run: (s) => s.execute('no debug ip icmp') },
  ])),
  ...(['ikev1', 'ikev2 protocol', 'ikev2 platform', 'ipsec'].flatMap((x) => ['', ' <1-255>'].flatMap((level): Command[] => {
    const flag = x === 'ikev1' ? 'crypto isakmp' : x === 'ipsec' ? 'crypto ipsec' : 'crypto ikev2';
    return [
      { syntax: `debug crypto ${x}${level}`, modes: PRIV, help: 'Negotiations with VPN peers as they happen', run: (s) => setDebug(s, flag, true) },
      { syntax: `no debug crypto ${x}${level}`, modes: PRIV, help: 'Stop', run: (s) => setDebug(s, flag, false) },
    ];
  }))),
  // ---- captures
  { syntax: 'capture <name> <options...>', modes: PRIV, help: 'interface <nameif> | match <protocol> <source> <destination> | access-list <acl> | type asp-drop [all|<reason>] | buffer <bytes> | circular-buffer: keep a copy of packets', choices: ['type', 'interface', 'match', 'access-list', 'buffer', 'circular-buffer', 'stop'], run: (s, [n, t]) => setCapture(s, n!, t!) },
  { syntax: 'no capture <name>', modes: PRIV, help: 'Stop and forget a capture', run: (s, [n]) => void (captureOf(s, n!), fw(s).engine.captures.list.delete(n!)) },
  { syntax: 'no capture <name> stop', modes: PRIV, help: 'Go on capturing', run: (s, [n]) => void (captureOf(s, n!).stopped = undefined) },
  { syntax: 'show capture', modes: EXEC, help: 'Captures and how full they are', run: (s) => [...fw(s).engine.captures.list.values()].flatMap(captureLine).join('\n') },
  { syntax: 'show capture <name>', modes: EXEC, help: 'The packets of a capture', run: (s, [n]) => showCapture(captureOf(s, n!)) },
  { syntax: 'show capture <name> <options...>', modes: EXEC, help: 'detail | count <n> | packet-number <n>', choices: ['detail', 'count', 'packet-number', 'dump'], run: (s, [n, o]) => showCapture(captureOf(s, n!), o) },
  { syntax: 'clear capture <name>', modes: PRIV, help: 'Empty a capture (/all: every one)', run: (s, [n]) => {
    const { list } = fw(s).engine.captures;
    for (const c of n === '/all' ? list.values() : [captureOf(s, n!)]) Object.assign(c, { packets: [], seen: 0, bytes: 0 });
  } },
  { syntax: 'copy /pcap <source> <destination>', modes: PRIV, help: 'capture:<name> disk0:<file>: keep a capture as text', run: (s, [from, to]) => {
    const name = /^capture:(\S+)$/i.exec(from!)?.[1];
    const file = /^(?:disk0|flash):\/?(\S+)$/i.exec(to!)?.[1];
    if (!name || !file) throw new Error('Use copy /pcap capture:<name> disk0:<file>');
    const c = captureOf(s, name);
    fw(s).flash.set(file, showCapture(c, 'detail'));
    return `${c.packets.length} packets copied in 0.1 secs`;
  } },
  { syntax: 'ip verify reverse-path interface <nameif>', modes: ['config'], help: 'Drop packets whose source is not reached through the interface they came in by', run: (s, [n]) => {
    if (!fw(s).interfaceNamed(n!)) throw new Error(`Interface "${n}" does not exist (set it with nameif)`);
    fw(s).engine.rpf.add(n!);
  } },
  { syntax: 'no ip verify reverse-path interface <nameif>', modes: ['config'], help: 'Do not check sources', run: (s, [n]) => void fw(s).engine.rpf.delete(n!) },
  { syntax: 'show ip verify statistics', modes: EXEC, help: 'Packets dropped by the reverse-path check', run: (s) => [...fw(s).engine.rpf].map((n) => `interface ${n}: ${fw(s).engine.drops.get('rpf-violated') ?? 0} unicast rpf drops (all interfaces)`).join('\n') },

  // ---- interfaces and routes
  { syntax: 'show interface', modes: EXEC, help: 'Every interface with its counters', run: (s) => fw(s).interfaces.map((i) => showInterface(fw(s), i)).join('\n') },
  { syntax: 'show interface <name>', modes: EXEC, help: 'One interface, by its name or port', run: (s, [n]) => showInterface(fw(s), anyInterface(fw(s), n!)) },
  { syntax: 'show interface <name> stats', modes: EXEC, help: 'Only the traffic', run: (s, [n]) => showInterface(fw(s), anyInterface(fw(s), n!), true) },
  { syntax: 'show interface <name> detail', modes: EXEC, help: 'One interface in full', run: (s, [n]) => showInterface(fw(s), anyInterface(fw(s), n!)) },
  { syntax: 'show ip address', modes: EXEC, help: 'Addresses of the named interfaces', run: (s) => showIpAddress(fw(s)) },
  { syntax: 'show ip address <nameif>', modes: EXEC, help: 'Address of one interface', run: (s, [n]) => {
    const i = anyInterface(fw(s), n!);
    return showIpAddress(fw(s)).split('\n').filter((l) => !l.startsWith('Gig') && !l.startsWith('Ten') && !l.startsWith('Port') || l.startsWith(i.name.padEnd(25))).join('\n');
  } },
  { syntax: 'show ip', modes: EXEC, help: 'Addresses of the named interfaces', run: (s) => showIpAddress(fw(s)) },
  { syntax: 'show route <what>', modes: EXEC, help: 'static | connected | ospf | bgp | eigrp | rip | summary | <nameif> | <address>: part of the routing table', choices: ['static', 'connected', 'ospf', 'bgp', 'eigrp', 'rip'], run: (s, [w]) => {
    const text = showRoute(fw(s)).split('\n');
    if (isValidIp(w!)) return s.execute(`show ip route ${w}`);
    const code = { static: /^S/, connected: /^[CL]/, ospf: /^O/, bgp: /^B/, eigrp: /^D/, rip: /^R/ }[w!.toLowerCase()];
    const at = fw(s).interfaceNamed(w!);
    if (!code && !at) throw wrong(w);
    const start = text.findIndex((l) => /^Gateway/.test(l));
    return [...text.slice(0, start + 2), ...text.slice(start + 2).filter((l) => (code ? code.test(l) : l.endsWith(w!)))].join('\n');
  } },
  { syntax: 'show arp statistics', modes: EXEC, help: 'The ARP table in numbers', run: (s) => {
    const d = fw(s);
    const { arpIn, arpOut } = d.ipStats;
    return [`Number of ARP entries: ${d.arpTable.size}`, `ARP requests sent: ${arpOut.request}`, `ARP replies received: ${arpIn.reply}`, `ARP requests received: ${arpIn.request}`, `ARP replies sent: ${arpOut.reply}`].join('\n');
  } },
  { syntax: 'show traffic', modes: EXEC, help: 'Packets and bytes by interface', run: (s) => showTraffic(fw(s)) },
  { syntax: 'clear traffic', modes: PRIV, help: 'Reset the interface counters', run: (s) => s.execute('clear counters') },
  { syntax: 'clear interface <nameif>', modes: PRIV, help: 'Reset the counters of an interface', run: (s, [n]) => void Object.assign(anyInterface(fw(s), n!).counters, { in: 0, out: 0, inBytes: 0, outBytes: 0, inGroup: 0, outGroup: 0, lost: 0 }) },

  // ---- connections, translations, lists
  { syntax: 'show conn <options...>', modes: EXEC, help: 'detail | long | all | protocol tcp|udp|icmp | port <n> | address <ip> | state up|finin|tcp_embryonic', choices: ['detail', 'long', 'all', 'protocol', 'port', 'address', 'state'], run: (s, [o]) => connView(fw(s), o!) },
  { syntax: 'clear conn <options...>', modes: PRIV, help: 'protocol | port | address | state: drop those connections', choices: ['all', 'protocol', 'port', 'address', 'state'], run: (s, [o]) => {
    const { rows } = connFilter(fw(s), o!);
    return `${fw(s).engine.clear((c) => rows.includes(c))} connection(s) deleted.`;
  } },
  { syntax: 'show xlate count', modes: EXEC, help: 'How many translations there are', run: (s) => showXlate(fw(s)).split('\n')[0]! },
  { syntax: 'show xlate <what> <ip>', modes: EXEC, help: 'global | local <address>: translations of one address', choices: ['global', 'local'], run: (s, [w, a]) => {
    if (!abbrev(w, 'global') && !abbrev(w, 'local')) throw wrong(w);
    const [count, flags, ...rows] = showXlate(fw(s)).split('\n');
    const at = anyAddress(a!);
    return [count, flags, ...rows.filter((r) => new RegExp(`:${at.replace(/\./g, '\\.')}(?![\\d.])`).test(r))].join('\n');
  } },
  { syntax: 'show local-host', modes: EXEC, help: 'Hosts with connections, by interface', run: (s) => localHosts(fw(s)) },
  { syntax: 'show local-host <ip>', modes: EXEC, help: 'One host and its connections', run: (s, [a]) => localHosts(fw(s), anyAddress(a!)) },
  { syntax: 'clear local-host', modes: PRIV, help: 'Forget every host and its connections', run: (s) => `${fw(s).engine.clear()} connection(s) deleted.` },
  { syntax: 'clear local-host <ip>', modes: PRIV, help: 'Forget one host', run: (s, [a]) => `${fw(s).engine.clear((c) => c.src === anyAddress(a!) || c.dst === anyAddress(a!))} connection(s) deleted.` },
  { syntax: 'show nat detail', modes: EXEC, help: 'NAT rules with the addresses behind the names', run: (s) => {
    const { nat, policy } = fw(s).engine;
    const text = (x: Parameters<typeof policy.blocks>[0]) => policy.blocks(x).map(blockText).join(', ') || 'none';
    const rules = [...nat.manual.filter((r) => !r.after), ...nat.rules().filter((r) => r.object), ...nat.manual.filter((r) => r.after)];
    let k = 0;
    return showNat(fw(s)).split('\n').flatMap((l) => {
      if (!l.includes('translate_hits')) return [l];
      const r = rules[k++]!;
      const to = r.to.k === 'egress' ? `${fw(s).interfaceNamed(r.mapped)?.ip?.address ?? 'unassigned'}/32` : text(r.to);
      return [l, `    Source - Origin: ${text(r.source)}, Translated: ${to}`, ...(r.destination ? [`    Destination - Origin: ${text(r.destination.mapped)}, Translated: ${text(r.destination.real)}`] : []), ...(r.service ? [`    Service - Protocol: ${r.service.protocol} Real: ${r.service.real} Mapped: ${r.service.mapped}`] : [])];
    }).join('\n');
  } },
  { syntax: 'show nat pool', modes: EXEC, help: 'Ports in use on every address used for port translation', run: (s) => {
    connections(fw(s));
    const pools = new Map<string, number>();
    for (const x of fw(s).engine.nat.xlates) if (x.pat) pools.set(`${x.protocol.toUpperCase()} PAT pool ${x.mappedIf}, address ${x.mapped}`, (pools.get(`${x.protocol.toUpperCase()} PAT pool ${x.mappedIf}, address ${x.mapped}`) ?? 0) + 1);
    return [...pools].map(([p, n]) => `${p}, range 1024-65535, allocated ${n}`).join('\n') || 'No PAT pool is in use';
  } },
  { syntax: 'clear nat counters', modes: PRIV, help: 'Reset the hits of the NAT rules', run: (s) => {
    const { nat } = fw(s).engine;
    for (const r of [...nat.manual, ...nat.byObject.values()]) Object.assign(r, { translated: 0, untranslated: 0 });
  } },
  { syntax: 'show access-list <name> brief', modes: EXEC, help: 'Only the lines that matched', run: (s, [n]) => showAccessList(fw(s), n).split('\n').filter((l, k) => k === 0 || (/hitcnt=\d/.test(l) && !/hitcnt=0\b/.test(l))).join('\n') },
  { syntax: 'show service-policy flow <flow...>', modes: EXEC, help: 'tcp host <ip> host <ip> eq <port>: which classes a flow falls in', run: (s, [t]) => {
    const d = fw(s);
    const ace = d.engine.policy.parseAce(['permit', ...words(t)]);
    if (ace.src.k !== 'host' || ace.dst.k !== 'host') throw new Error('Name both hosts: tcp host <ip> host <ip> eq <port>');
    const [src, dst] = [ace.src.ip, ace.dst.ip];
    const [i, o] = [d.outOf(src), d.outOf(dst)];
    if (!i || !o) return 'No route to one of the hosts';
    const base = { src, dst, ttl: 64 };
    const port = ace.dstPort && 'ports' in ace.dstPort ? ace.dstPort.ports[0]! : 0;
    const kind = ace.protocol.k === 'protocol' ? ace.protocol.name : 'tcp';
    const p = kind === 'icmp' ? { kind: 'icmp' as const, type: 'echo-request' as const, id: 1, seq: 0, ...base } : kind === 'udp' ? { kind: 'udp' as const, srcPort: 1024, dstPort: port, ...base } : { kind: 'tcp' as const, flags: 'syn' as const, srcPort: 1024, dstPort: port, ...base };
    const hits = d.engine.mpf.select(i, o, p);
    return ['Global policy:', '  Service-policy: global_policy', '    Class-map: inspection_default', ...hits.flatMap((c) => [`  Class-map: ${c.name}`, `    Match: ${kind} ${src} -> ${dst}`])].join('\n');
  } },
  { syntax: 'show asp table routing', modes: EXEC, help: 'The routes the fast path uses', run: (s) => fw(s).routingTable().map((r) => `in   ${r.network.padEnd(16)}${prefixToMask(r.prefix).padEnd(16)}${r.iface?.nameif ?? r.iface?.name ?? 'Null0'}${r.nextHop ? ` via ${r.nextHop}` : ''}`).join('\n') },
  { syntax: 'show asp table socket', modes: EXEC, help: 'Ports the firewall itself listens on', run: (s) => {
    const d = fw(s);
    const rows = d.management.flatMap((m) => ({ ssh: d.mgmt.sshEnabled ? [22] : [], telnet: [23], http: d.http.secure || d.http.server ? [443] : [] })[m.service].map((p) => [m.nameif, p] as const));
    for (const n of d.users.enabled) rows.push([n, 443]);
    return ['Protocol  Socket    State      Local Address          Foreign Address', ...[...new Set(rows.map(([n, p]) => `TCP       ${(0x1000 + p).toString(16).padStart(8, '0')}  LISTEN     ${`${d.interfaceNamed(n)?.ip?.address ?? '0.0.0.0'}:${p}`.padEnd(23)}0.0.0.0:*`))]].join('\n');
  } },
  { syntax: 'show asp table classify', modes: EXEC, help: 'Rules by interface, in the order they are tried', run: (s) => {
    const { groups, policy } = fw(s).engine;
    return ['Input Table', ...[...groups.in].flatMap(([n, a]) => (policy.acls.get(a)?.entries ?? []).filter((e) => e.action !== 'remark').map((e) => `in  hits=${e.hits}, ${e.action === 'permit' ? 'deny=false' : 'deny=true'}, input_ifc=${n}: ${formatAce(e)}`))].join('\n');
  } },

  // ---- failover
  { syntax: 'show failover state', modes: EXEC, help: 'Both units in short', run: (s) => failoverState(fw(s)) },
  { syntax: 'show failover history', modes: EXEC, help: 'When the units changed roles, and why', run: (s) => failoverHistory(fw(s)) },
  { syntax: 'show failover statistics', modes: EXEC, help: 'What the active unit copies to the other one', run: (s) => showFailover(fw(s)).split('\n').filter((l) => /^(Failover|Stateful)/.test(l)).join('\n') },
  { syntax: 'show failover interface', modes: EXEC, help: 'The failover link and its addresses', run: (s) => {
    const f = fw(s).failover;
    if (!f.link) return 'No failover link is configured';
    return [`\tinterface ${f.link.name} ${f.link.iface}`, ...(f.linkIp ? [`\t\tSystem IP Address: ${f.linkIp.active} ${f.linkIp.mask}`, `\t\tMy IP Address    : ${f.unit === 'primary' ? f.linkIp.active : f.linkIp.standby}`, `\t\tOther IP Address : ${f.unit === 'primary' ? f.linkIp.standby : f.linkIp.active}`] : [])].join('\n');
  } },
  { syntax: 'failover exec <unit> <command...>', modes: PRIV, help: 'active | standby | mate: run a command on that unit', choices: ['active', 'standby', 'mate'], run: (s, [u, l]) => failoverExec(s, u!, l!) },
  { syntax: 'failover reset', modes: PRIV, help: 'Look at the other unit and the interfaces afresh', run: (s) => {
    if (!fw(s).failover.enabled) throw new Error('Failover is not enabled');
    fw(s).failover.lastReason = 'Reset by the administrator';
  } },
  { syntax: 'failover reload-standby', modes: PRIV, help: 'Restart the unit in reserve', run: (s) => {
    const f = fw(s).failover;
    if (!f.enabled || f.role !== 'active' || !f.peer) throw new Error('There is no standby unit to reload');
    const mate = mateOf(fw(s));
    mate?.reload('Reload requested by the active unit');
    return 'Reload command sent to the standby unit';
  } },
  { syntax: 'write standby', modes: PRIV, help: 'Copy the configuration to the other unit again', run: (s) => {
    const f = fw(s).failover;
    if (!f.enabled || !f.peer) throw new Error('There is no standby unit');
    f.resync();
    return 'Building configuration...\n[OK]';
  } },
  { syntax: 'write terminal', modes: PRIV, help: 'Show the running configuration', run: (s) => s.execute('show running-config') },

  // ---- the box
  { syntax: 'show cpu', modes: EXEC, help: 'How busy the firewall is', run: (s) => showCpu(fw(s)) },
  { syntax: 'show cpu usage', modes: EXEC, help: 'How busy the firewall is', run: (s) => showCpu(fw(s)) },
  { syntax: 'show cpu detailed', modes: EXEC, help: 'By core', run: (s) => `Break down of per-core data path versus control point cpu usage:\nCore         5 sec              1 min              5 min\nCore 0       ${fw(s).cpu.seconds[0] ?? 0}%\n${showCpu(fw(s))}` },
  { syntax: 'show memory', modes: EXEC, help: 'Free and used memory', run: (s) => showMemory(fw(s)) },
  { syntax: 'show memory detail', modes: EXEC, help: 'Free and used memory', run: (s) => showMemory(fw(s)) },
  { syntax: 'show perfmon', modes: EXEC, help: 'Connections and inspections per second', run: (s) => perfmon(fw(s)) },
  { syntax: 'show blocks', modes: EXEC, help: 'Packet buffers', run: (s) => {
    const n = fw(s).engine.conns.size;
    return ['  SIZE    MAX    LOW    CNT', ...([[80, 400], [256, 1600], [1550, 6000], [2048, 1100], [9344, 2000]] as const).map(([size, max]) => `${String(size).padStart(6)}${String(max).padStart(7)}${String(max - Math.min(max, n)).padStart(7)}${String(max).padStart(7)}`)].join('\n');
  } },
  { syntax: 'show resource usage', modes: EXEC, help: 'Connections, translations and users against their limits', run: (s) => showResources(fw(s)) },
  { syntax: 'show uptime', modes: EXEC, help: 'Time since the last boot', run: (s) => uptime(fw(s)) },
  { syntax: 'show mode', modes: EXEC, help: 'One context or several', run: () => 'Security context mode: single' },
  { syntax: 'show context', modes: EXEC, help: 'Security contexts', run: (s) => `Context Name      Class      Interfaces           Mode         URL\n*single_vf        default    ${fw(s).interfaces.filter((i) => i.nameif).map((i) => i.nameif).join(',') || 'none'}      Routed       disk0:/startup-config` },
  { syntax: 'show checksum', modes: EXEC, help: 'Checksum of the configuration', run: (s) => `Cryptochecksum: ${digest(s.execute('show running-config')).padEnd(32, '0').slice(0, 32).replace(/(.{8})(?=.)/g, '$1 ')}` },
  { syntax: 'show crashinfo', modes: EXEC, help: 'Whether the firewall ever crashed', run: () => 'INFO: This system has never crashed' },
  { syntax: 'show module', modes: EXEC, help: 'Hardware modules', run: (s) => {
    const d = fw(s);
    const i = d.interfaces[0]!;
    return ['Mod  Card Type                                    Model              Serial No.', '---- -------------------------------------------- ------------------ -----------', `   0 ${d.platform} with SW, ${d.interfaces.filter((x) => x.kind === 'physical').length} ports`.padEnd(50) + d.platform.split(' ').at(-1), '', 'Mod  MAC Address Range                 Hw Version   Fw Version   Sw Version', `   0 ${i.mac} and up          1.0          1.1.8        9.16(4)`, '', 'Mod  Status', '   0 Up Sys'].join('\n');
  } },
  { syntax: 'show curpriv', modes: EXEC, help: 'Who you are and what you may do', run: (s) => [`Username : ${s.remote ? s.user.split('@')[0] : 'enable_15'}`, `Current privilege level : ${s.mode === 'user' ? (s.level ?? 1) : (s.level ?? 15)}`, `Current Mode/s : P_UNPR${s.mode === 'user' ? '' : ' P_PRIV'}`].join('\n') },
  { syntax: 'show priority-queue statistics', modes: EXEC, help: 'Packets sent first', run: (s) => {
    const d = fw(s);
    const first = [...d.engine.mpf.on].flatMap(([n, m]) => [...(d.engine.mpf.maps.get(m)?.classes.values() ?? [])].filter((c) => c.priority).map((c) => ['', `Priority-Queue Statistics interface ${n}`, 'Queue Type         = LLQ', `Packets Transmit   = ${c.packets}`, 'Packets Enqueued   = 0', 'Queue Length       = 0'].join('\n')));
    return first.join('\n') || 'No class has priority';
  } },
  { syntax: 'show ipv6 access-list', modes: EXEC, help: 'Access lists with IPv6 rules', run: (s) => showAccessList(fw(s)).split('\n').filter((l) => l.includes(':') || / elements$/.test(l)).join('\n') },

  // ---- VPN views
  alias('show vpn-sessiondb summary', 'VPN sessions by type', 'show vpn-sessiondb'),
  alias('show vpn-sessiondb detail', 'VPN sessions by type', 'show vpn-sessiondb'),
  ...['anyconnect', 'l2l', 'ra-ikev2-ipsec'].map((k) => alias(`show vpn-sessiondb detail ${k}`, `Sessions of this kind in full`, `show vpn-sessiondb ${k}`)),
  { syntax: 'show vpn-sessiondb ratio encryption', modes: EXEC, help: 'Ciphers in use', run: (s) => {
    const d = fw(s);
    const n = new Map<string, number>();
    for (const t of d.vpn.tunnels.values()) if (t.state === 'up') n.set(t.esp ?? 'none', (n.get(t.esp ?? 'none') ?? 0) + 1);
    for (const u of d.users.sessions.values()) n.set(u.ike?.esp ?? 'DTLS AES-256', (n.get(u.ike?.esp ?? 'DTLS AES-256') ?? 0) + 1);
    const all = [...n.values()].reduce((a, b) => a + b, 0);
    return ['Filter Group         : All', `Total Active Sessions: ${all}`, '', 'Encryption               Sessions       Percent', ...[...n].map(([k, v]) => `${k.padEnd(25)}${String(v).padEnd(15)}${Math.round((100 * v) / all)}%`)].join('\n');
  } },
  { syntax: 'show crypto isakmp sa', modes: EXEC, help: 'Negotiations with VPN peers, both versions', run: (s) => `${s.execute('show crypto ikev1 sa')}\n\n${showIkeSa(fw(s))}` },
  { syntax: 'show crypto ikev2 sa detail', modes: EXEC, help: 'Negotiations with VPN peers in full', run: (s) => showIkeSa(fw(s)) },
  { syntax: 'show crypto ipsec sa peer <ip>', modes: EXEC, help: 'The tunnel with one peer', run: (s, [p]) => {
    const peer = anyAddress(p!);
    const parts = showIpsecSa(fw(s)).split(/(?=^interface: )/m).filter((x) => x.includes(`current_peer: ${peer}\n`));
    return parts.length ? parts.join('').trimEnd() : `There are no ipsec sas for peer ${peer}`;
  } },
  { syntax: 'show crypto ipsec stats', modes: EXEC, help: 'Packets of all tunnels together', run: (s) => {
    const d = fw(s);
    const t = [...d.vpn.tunnels.values()];
    const sum = (side: 'sent' | 'received', k: 'packets' | 'bytes') => t.reduce((n, x) => n + x[side][k], 0);
    return ['IPsec Global Statistics', '-----------------------', `Active tunnels: ${t.filter((x) => x.state === 'up').length}`, `Previous tunnels: ${t.filter((x) => x.state !== 'up').length}`, 'Inbound', `    Bytes: ${sum('received', 'bytes')}`, `    Packets: ${sum('received', 'packets')}`, 'Outbound', `    Bytes: ${sum('sent', 'bytes')}`, `    Packets: ${sum('sent', 'packets')}`, `Protocol failures: 0`].join('\n');
  } },
  { syntax: 'show crypto accelerator statistics', modes: EXEC, help: 'Packets the crypto hardware worked on', run: (s) => {
    const t = [...fw(s).vpn.tunnels.values()];
    return ['Crypto Accelerator Status', '-------------------------', '[Capability]', '   Supports hardware crypto: True', '[Global Statistics]', `   Input packets: ${t.reduce((n, x) => n + x.received.packets, 0)}`, `   Output packets: ${t.reduce((n, x) => n + x.sent.packets, 0)}`].join('\n');
  } },
  alias('clear crypto isakmp sa', 'Take all tunnels down', 'clear crypto ikev2 sa', PRIV),

  // ---- the same as on a router, without `ip`
  ...also('show ospf', EXEC, 'OSPF', 'show ip ospf'),
  ...also('show bgp', EXEC, 'BGP table', 'show ip bgp'),
  ...also('show eigrp', EXEC, 'EIGRP', 'show ip eigrp').slice(1),
  ...also('show prefix-list', EXEC, 'Prefix lists', 'show ip prefix-list'),
  alias('clear ospf process', 'Start OSPF again', 'clear ip ospf process', PRIV),
  alias('clear bgp <what>', 'Start BGP sessions again', ([w]) => `clear ip bgp ${w}`, PRIV),
  alias('clear route', 'Learn the routes again', 'clear ip route *', PRIV),
  alias('clear logging buffer', 'Empty the log', 'clear logging', PRIV),
  { syntax: 'clear shun', modes: PRIV, help: 'Let every shunned host talk again', run: (s) => fw(s).engine.shunned.clear() },
  { syntax: 'show dns-hosts', modes: EXEC, help: 'Names the firewall has looked up', run: (s) => s.execute('show hosts') },
  { syntax: 'show dns', modes: EXEC, help: 'Addresses behind the names in objects', run: (s) => {
    const list = [...fw(s).engine.policy.networks.values()].filter((o) => o.value?.k === 'fqdn');
    return list.flatMap((o) => (o.value?.k === 'fqdn' ? [`Name:    ${o.value.name}`, ...(o.value.ips.length ? o.value.ips.map((a) => `  Address: ${a}`) : ['  (not resolved)'])] : [])).join('\n') || 'No object holds a name (object network X, fqdn <name>)';
  } },

  // ---- tests
  { syntax: 'ping tcp <host> <port>', modes: EXEC, help: 'Does a TCP port answer?', run: (s, [h, p]) => tcpPing(s, h!, p!) },
  { syntax: 'traceroute <host> source <nameif>', modes: EXEC, help: 'The way to a host from a named interface', run: (s, [h, n]) => s.execute(`traceroute ${h} source ${fw(s).interfaceNamed(n!)?.ip?.address ?? n} numeric`) },
  { syntax: 'test aaa-server authentication <group> host <ip> username <user> password <password>', modes: PRIV, help: 'Ask a server to check a login', run: (s, [g, h, u, p]) => {
    const r = fw(s).aaa.serversOf(g!).some((x) => x.address === h) ? fw(s).testAaa(g!, u!, p!) : undefined;
    if (!r) return `ERROR: aaa-server ${g} has no host ${h}`;
    return `INFO: Attempting Authentication test to IP address (${h}) (timeout: 12 seconds)\n${r === 'pass' ? 'INFO: Authentication Successful' : r === 'fail' ? 'ERROR: Authentication Rejected: AAA failure' : 'ERROR: Authentication Server not responding: No error'}`;
  } },
  { syntax: 'reload noconfirm', modes: PRIV, help: 'Restart without questions', run: (s) => void (s.reloadRequested = 'Reload Command') },
  alias('terminal pager <lines>', 'Lines shown before a pause (0: no pause)', ([n]) => `terminal length ${n}`, EXEC),
];
