import type { IpDevice, PingOptions, PingResult, TraceHop, TracerouteResult } from '../devices/ip-device';
import { isGroup } from '../services/igmp';
import type { ShellJob } from './job';

/** Ping, traceroute and pathping as Windows, IOS and Linux print them, whole or one reply at a time. */

const isV6 = (a: string) => a.includes(':');
const loss = (lost: number, sent: number) => (sent ? Math.floor((lost / sent) * 100) : 0);

/** Sends one echo and lets the network run until it is answered or times out. */
function probe(d: IpDevice, dst: string, seq: number, o: PingOptions): PingResult {
  const r = d.pingAny(dst, 1, o.timeoutMs, o.dscp, { ...o, count: 1, seqStart: seq })[0]!;
  d.network?.run();
  return r;
}

// ---------------------------------------------------------------- Windows

export interface WindowsPing extends PingOptions {
  /** `-t`: until Ctrl+C. */
  forever?: boolean;
}

/** Windows shows whole milliseconds, and "<1ms" below one. */
const winTime = (ms: number) => (ms < 1 ? '<1ms' : `=${Math.floor(ms)}ms`);

export function windowsReply(dst: string, r: PingResult, bytes = 32): string {
  switch (r.status) {
    case 'success':
      // Windows leaves the bytes and TTL off IPv6 replies.
      return isV6(dst) ? `Reply from ${dst}: time${winTime(r.rttMs ?? 0)}` : `Reply from ${dst}: bytes=${bytes} time${winTime(r.rttMs ?? 0)} TTL=${r.ttl}`;
    case 'unreachable':
      return `Reply from ${r.from}: Destination ${r.code === 'net' ? 'net' : 'host'} unreachable.`;
    case 'ttl-exceeded':
      return `Reply from ${r.from}: TTL expired in transit.`;
    case 'frag-needed':
      return r.from ? `Reply from ${r.from}: Packet needs to be fragmented but DF set.` : 'Packet needs to be fragmented but DF set.';
    case 'no-route':
      return 'PING: transmit failed. General failure.';
    default:
      return 'Request timed out.';
  }
}

function windowsHead(dst: string, name: string | undefined, bytes: number): string {
  return `\nPinging ${name ? `${name} [${dst}]` : dst} with ${bytes} bytes of data:\n`;
}

function windowsStats(dst: string, results: PingResult[]): string {
  const received = results.filter((r) => r.status === 'success' || r.status === 'unreachable' || r.status === 'ttl-exceeded' || (r.status === 'frag-needed' && r.from)).length;
  const lost = results.length - received;
  const lines = ['', `Ping statistics for ${dst}:`, `    Packets: Sent = ${results.length}, Received = ${received}, Lost = ${lost} (${loss(lost, results.length)}% loss),`];
  const ok = results.filter((r) => r.success).map((r) => Math.floor(r.rttMs ?? 0));
  if (ok.length) lines.push('Approximate round trip times in milli-seconds:', `    Minimum = ${Math.min(...ok)}ms, Maximum = ${Math.max(...ok)}ms, Average = ${Math.floor(ok.reduce((a, b) => a + b, 0) / ok.length)}ms`);
  return lines.join('\n');
}

export function formatWindowsPing(dst: string, results: PingResult[], name?: string, bytes = 32): string {
  return [windowsHead(dst, name, bytes), ...results.map((r) => windowsReply(dst, r, bytes)), windowsStats(dst, results), ''].join('\n');
}

export function windowsPingJob(d: IpDevice, dst: string, name: string | undefined, o: WindowsPing): ShellJob {
  const results: PingResult[] = [];
  o = { ...o, id: d.newEchoId() };
  const count = o.forever ? Infinity : (o.count ?? 4);
  const bytes = o.bytes ?? 32;
  return {
    next() {
      const r = probe(d, dst, results.length, o);
      const first = results.length === 0;
      results.push(r);
      // Long runs keep only what the statistics need.
      if (results.length > 100_000) results.shift();
      const text = `${first ? `${windowsHead(dst, name, bytes)}\n` : ''}${windowsReply(dst, r, bytes)}\n`;
      const done = results.length >= count;
      return { text: done ? `${text}${windowsStats(dst, results)}\n\n` : text, waitMs: 1_000, done };
    },
    cancel: () => (results.length ? `${windowsStats(dst, results)}\nControl-C\n^C\n` : '^C\n'),
  };
}

function windowsHop(hop: TraceHop): string {
  const cells = hop.probes.map((p) => (p.from ? `${(p.rttMs! < 1 ? '<1' : String(Math.floor(p.rttMs!))).padStart(3)} ms` : '  *   ').padEnd(9));
  const who = hop.probes.find((p) => p.from);
  const tail = who ? (who.unreachable ? `${who.from} reports: Destination host unreachable.` : who.from) : 'Request timed out.';
  return `${String(hop.ttl).padStart(3)}   ${cells.join('')}${tail}`;
}

const windowsTraceHead = (dst: string, name: string | undefined, maxHops: number) => `\nTracing route to ${name ? `${name} [${dst}]` : dst} over a maximum of ${maxHops} hops:\n`;

export function formatWindowsTracert(t: TracerouteResult, name?: string, maxHops = 30): string {
  return [windowsTraceHead(t.destination, name, maxHops), ...t.hops.map(windowsHop), '', 'Trace complete.', ''].join('\n');
}

// ---------------------------------------------------------------- traceroute, one hop at a time

interface TraceOptions {
  maxHops?: number;
  firstTtl?: number;
  probes?: number;
  source?: string;
  timeoutMs?: number;
}

/** Runs traceroute hop by hop: `line` prints a finished hop. */
function traceJob(d: IpDevice, dst: string, o: TraceOptions, head: string, line: (h: TraceHop) => string, tail: string): ShellJob {
  const maxHops = o.maxHops ?? 30;
  let ttl = 0;
  const probes = o.probes ?? 3;
  return {
    next() {
      if (ttl === 0) {
        ttl = o.firstTtl ?? 1;
        return { text: `${head}\n`, waitMs: 0, done: false };
      }
      const t = d.tracerouteAny(dst, ttl, probes, o.timeoutMs, ttl, o.source);
      d.network?.run();
      const hop = t.hops[t.hops.length - 1]!;
      const waitMs = hop.probes.reduce((ms, p) => ms + (p.from ? (p.rttMs ?? 0) : (o.timeoutMs ?? 2_000)), 0);
      const done = t.reached || ttl >= maxHops || hop.probes.some((p) => p.unreachable) || !hop.probes.length || (hop.probes.length < probes && !hop.probes[0]!.from);
      ttl++;
      return { text: `${line(hop)}\n${done ? tail : ''}`, waitMs: Math.max(120, waitMs), done };
    },
    cancel: () => '^C\n',
  };
}

export function windowsTraceJob(d: IpDevice, dst: string, name: string | undefined, o: TraceOptions): ShellJob {
  return traceJob(d, dst, o, windowsTraceHead(dst, name, o.maxHops ?? 30), windowsHop, '\nTrace complete.\n\n');
}

/** `pathping`: the route, then loss and delay to every hop from a hundred echoes each. */
export function pathping(d: IpDevice, dst: string, name: string | undefined, maxHops = 30): string {
  const t = d.tracerouteAny(dst, maxHops, 1);
  d.network?.run();
  const own = d.ipInterfaces()[0]?.ip?.address ?? '0.0.0.0';
  const hops = t.hops.map((h) => h.probes.find((p) => p.from)?.from).filter((h): h is string => h !== undefined);
  const lines = ['', `Tracing route to ${name ? `${name} [${dst}]` : dst} over a maximum of ${maxHops} hops:`, '', `  0  ${d.hostname} [${own}]`, ...hops.map((h, i) => `${String(i + 1).padStart(3)}  ${h}`)];
  if (hops.length < t.hops.length) lines.push(`${String(hops.length + 1).padStart(3)}     *        *        *`);
  lines.push('', `Computing statistics for ${hops.length * 25} seconds...`, '            Source to Here   This Node/Link', 'Hop  RTT    Lost/Sent = Pct  Lost/Sent = Pct  Address', `  0                                           ${d.hostname} [${own}]`);
  const SENT = 100;
  const cell = (lost: number) => `${String(lost).padStart(4)}/ ${SENT} =${String(lost).padStart(3)}%`;
  let before = 0;
  hops.forEach((h, i) => {
    const r = d.pingAny(h, SENT, 1_000);
    d.network?.run();
    const ok = r.filter((x) => x.success);
    const lost = SENT - ok.length;
    const link = Math.max(0, Math.min(lost, lost - before));
    const rtt = ok.length ? `${Math.round(ok.reduce((a, x) => a + (x.rttMs ?? 0), 0) / ok.length)}ms` : '---';
    lines.push(`                              ${cell(link)}   |`, `${String(i + 1).padStart(3)}  ${rtt.padStart(5)}  ${cell(lost)}  ${cell(Math.max(0, lost - link - before))}  ${h}`);
    before = Math.max(before, lost);
  });
  lines.push('', 'Trace complete.', '');
  return lines.join('\n');
}

// ---------------------------------------------------------------- IOS

const IOS_SYMBOL: Record<PingResult['status'], string> = {
  pending: '.',
  success: '!',
  timeout: '.',
  'no-route': '.',
  unreachable: 'U',
  'ttl-exceeded': '&',
  'frag-needed': 'M',
};

export interface IosPing extends PingOptions {
  /** `size`: the whole IP packet, 100 bytes unless set. */
  size?: number;
}

const iosMs = (ms: number) => Math.max(1, Math.round(ms));

function iosHead(dst: string, count: number, o: IosPing): string {
  const lines = ['Type escape sequence to abort.', `Sending ${count}, ${o.size ?? 100}-byte ICMP Echos to ${dst}, timeout is ${Math.round((o.timeoutMs ?? 2_000) / 1000)} seconds:`];
  if (o.source) lines.push(`Packet sent with a source address of ${o.source} `);
  if (o.df) lines.push('Packet sent with the DF bit set');
  return lines.join('\n');
}

function iosRate(results: PingResult[]): string {
  const ok = results.filter((r) => r.success);
  const pct = results.length ? Math.floor((ok.length / results.length) * 100) : 0;
  if (!ok.length) return `Success rate is 0 percent (0/${results.length})`;
  const rtts = ok.map((r) => iosMs(r.rttMs ?? 0));
  const avg = Math.round(rtts.reduce((a, b) => a + b, 0) / rtts.length);
  return `Success rate is ${pct} percent (${ok.length}/${results.length}), round-trip min/avg/max = ${Math.min(...rtts)}/${avg}/${Math.max(...rtts)} ms`;
}

/** IOS wraps the row of symbols every 70. */
const wrap = (symbols: string) => symbols.replace(/(.{70})(?=.)/g, '$1\n');

export function formatIosPing(dst: string, results: PingResult[], o: IosPing = {}): string {
  return [iosHead(dst, results.length, o), wrap(results.map((r) => IOS_SYMBOL[r.status]).join('')), iosRate(results)].join('\n');
}

export function iosPingJob(d: IpDevice, dst: string, count: number, o: IosPing, banner = ''): ShellJob {
  const results: PingResult[] = [];
  o = { ...o, id: d.newEchoId() };
  let started = false;
  /** A ping to a group: everybody who joined answers, and each is listed. */
  const toGroup = (): { text: string; waitMs: number; done: boolean } => {
    const seq = results.length;
    const key = `${o.id}:${seq}`;
    const heard: { from: string; at: number }[] = [];
    d.groupReplies.set(key, heard);
    const sentAt = d.network?.scheduler.now ?? 0;
    results.push(probe(d, dst, seq, o));
    d.groupReplies.delete(key);
    // A router that sends out of several interfaces may hear the same member more than once.
    const rows = heard.map((h) => `Reply to request ${seq} from ${h.from}, ${iosMs(h.at - sentAt)} ms\n`).join('');
    return { text: rows ? `${seq ? '' : '\n'}${rows}` : '.', waitMs: rows ? 40 : (o.timeoutMs ?? 2_000), done: results.length >= count };
  };
  return {
    next() {
      if (!started) {
        started = true;
        return { text: `${banner}${iosHead(isV6(dst) ? dst.toUpperCase() : dst, count, o)}\n`, waitMs: 0, done: false };
      }
      if (isGroup(dst)) return toGroup();
      const r = probe(d, dst, results.length, o);
      results.push(r);
      const done = results.length >= count;
      const answered = r.status !== 'timeout' && r.status !== 'no-route';
      const symbol = `${IOS_SYMBOL[r.status]}${results.length % 70 === 0 && !done ? '\n' : ''}`;
      return { text: done ? `${symbol}\n${iosRate(results)}\n` : symbol, waitMs: answered ? Math.max(40, r.rttMs ?? 0) : (o.timeoutMs ?? 2_000), done };
    },
    cancel: () => `\n${results.length ? `${iosRate(results)}\n` : ''}`,
  };
}

// IOS prints IPv6 addresses in upper case.
const shown = (a: string) => (isV6(a) ? a.toUpperCase() : a);

function iosHop(hop: TraceHop): string {
  let line = `${String(hop.ttl).padStart(3)}`;
  let last: string | undefined;
  for (const p of hop.probes) {
    if (!p.from) {
      line += ' *';
      continue;
    }
    if (p.from !== last) line += ` ${shown(p.from)}`;
    last = p.from;
    line += p.unreachable ? ' !H' : ` ${iosMs(p.rttMs ?? 0)} msec`;
  }
  return line;
}

const iosTraceHead = (dst: string) => ['Type escape sequence to abort.', `Tracing the route to ${shown(dst)}`, 'VRF info: (vrf in name/id, vrf out name/id)'].join('\n');

export function formatIosTraceroute(t: TracerouteResult): string {
  return [iosTraceHead(t.destination), ...t.hops.map(iosHop)].join('\n');
}

export function iosTraceJob(d: IpDevice, dst: string, o: TraceOptions, banner = ''): ShellJob {
  return traceJob(d, dst, o, `${banner}${iosTraceHead(dst)}`, iosHop, '');
}

// ---------------------------------------------------------------- Linux

function linuxReply(dst: string, r: PingResult, seq: number, bytes: number): string | undefined {
  switch (r.status) {
    case 'success':
      return `${bytes + 8} bytes from ${dst}: icmp_seq=${seq} ttl=${r.ttl} time=${(r.rttMs ?? 0).toFixed((r.rttMs ?? 0) < 1 ? 3 : 2)} ms`;
    case 'unreachable':
      return `From ${r.from} icmp_seq=${seq} ${r.code === 'admin' ? 'Packet filtered' : r.code === 'net' ? 'Destination Net Unreachable' : 'Destination Host Unreachable'}`;
    case 'ttl-exceeded':
      return `From ${r.from} icmp_seq=${seq} Time to live exceeded`;
    case 'frag-needed':
      return r.from ? `From ${r.from} icmp_seq=${seq} Frag needed and DF set` : 'ping: local error: message too long';
    default:
      return undefined;
  }
}

function linuxStats(dst: string, results: PingResult[]): string {
  const ok = results.filter((r) => r.success).map((r) => r.rttMs ?? 0);
  const sent = results.length;
  const lines = ['', `--- ${dst} ping statistics ---`, `${sent} packets transmitted, ${ok.length} received, ${loss(sent - ok.length, sent)}% packet loss, time ${Math.max(0, sent - 1) * 1001}ms`];
  if (ok.length) {
    const avg = ok.reduce((a, b) => a + b, 0) / ok.length;
    const mdev = Math.sqrt(ok.reduce((a, b) => a + (b - avg) ** 2, 0) / ok.length);
    lines.push(`rtt min/avg/max/mdev = ${[Math.min(...ok), avg, Math.max(...ok), mdev].map((n) => n.toFixed(3)).join('/')} ms`);
  }
  return lines.join('\n');
}

export function linuxPingJob(d: IpDevice, dst: string, name: string | undefined, o: WindowsPing): ShellJob {
  const results: PingResult[] = [];
  o = { ...o, id: d.newEchoId() };
  const bytes = o.bytes ?? 56;
  const count = o.forever ? Infinity : (o.count ?? 4);
  return {
    next() {
      const first = results.length === 0;
      const r = probe(d, dst, results.length, { ...o, bytes });
      results.push(r);
      const head = first ? `PING ${name ?? dst} (${dst}) ${bytes}(${bytes + 28}) bytes of data.\n` : '';
      if (r.status === 'no-route') return { text: 'ping: connect: Network is unreachable\n', waitMs: 0, done: true };
      const reply = linuxReply(dst, r, results.length, bytes);
      const done = results.length >= count;
      return { text: `${head}${reply ? `${reply}\n` : ''}${done ? `${linuxStats(name ?? dst, results)}\n` : ''}`, waitMs: 1_000, done };
    },
    cancel: () => `^C${linuxStats(name ?? dst, results)}\n`,
  };
}

export function linuxTraceJob(d: IpDevice, dst: string, name: string | undefined, o: TraceOptions): ShellJob {
  const line = (h: TraceHop) => {
    let last: string | undefined;
    const cells = h.probes.map((p) => {
      if (!p.from) return '*';
      const who = p.from === last ? '' : `${p.from} (${p.from})  `;
      last = p.from;
      return `${who}${(p.rttMs ?? 0).toFixed(3)} ms${p.unreachable ? ' !X' : ''}`;
    });
    return `${String(h.ttl).padStart(2)}  ${cells.join('  ')}`;
  };
  return traceJob(d, dst, o, `traceroute to ${name ?? dst} (${dst}), ${o.maxHops ?? 30} hops max, 60 byte packets`, line, '');
}
