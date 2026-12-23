import { isValidIp, type Ipv4Address } from '../core/addressing';
import type { L3Device } from '../devices/l3-device';
import type { Msdp, MsdpPeer, SaEntry } from '../services/msdp';
import { EXEC, int, requireL3, wrong, type Command, type Mode, type Session } from './common';
import { knobs } from './kept';

/** MSDP on routers and Layer 3 switches. */

const CONFIG: Mode[] = ['config'];
const PRIV: Mode[] = ['privileged'];
const msdp = (s: Session): Msdp => requireL3(s).msdp;
const ip = (text: string | undefined): Ipv4Address => {
  if (!isValidIp(text ?? '')) throw wrong(text);
  return text!;
};
const peer = (s: Session, a: string | undefined): MsdpPeer => {
  const p = msdp(s).peers.get(ip(a));
  if (!p) throw new Error(`%MSDP: Peer ${a} is not configured (ip msdp peer ${a})`);
  return p;
};
const hms = (ms: number): string => {
  const t = Math.max(0, Math.floor(ms / 1000));
  if (t >= 86_400) return `${Math.floor(t / 86_400)}d${String(Math.floor((t % 86_400) / 3600)).padStart(2, '0')}h`;
  return [t / 3600, (t / 60) % 60, t % 60].map((n) => String(Math.floor(n)).padStart(2, '0')).join(':');
};
const clock = (d: L3Device): number => d.network?.scheduler.now ?? 0;

function make(s: Session, address: string | undefined, source?: string, as?: string): string | void {
  const d = requireL3(s);
  const a = ip(address);
  if (d.answersTo(a)) throw new Error('%MSDP: The peer address is one of our own');
  const i = source === undefined ? undefined : d.findIface(source);
  if (source !== undefined && !i) throw wrong(source);
  const p = d.msdp.peer(a);
  if (i) p.source = i.name;
  if (as !== undefined) p.remoteAs = int(as, 1, 4_294_967_295);
  if (!d.multicast.enabled) return 'WARNING: "ip multicast-routing" is not configured, MSDP has nothing to tell.';
}

function summary(d: L3Device): string {
  const now = clock(d);
  const m = d.msdp;
  return [
    'MSDP Peer Status Summary',
    'Peer Address     AS    State    Uptime/  Reset SA    Peer Name',
    '                                Downtime Count Count',
    ...[...m.peers.values()].map((p) => `${p.address.padEnd(17)}${(p.remoteAs === undefined ? '?' : String(p.remoteAs)).padEnd(6)}${p.state.padEnd(9)}${hms(now - p.since).padEnd(9)}${String(p.resets).padEnd(6)}${String([...m.cache.values()].filter((e) => e.peer === p.address).length).padEnd(6)}${p.description ?? '?'}`),
  ].join('\n');
}

function detail(d: L3Device, p: MsdpPeer): string {
  const m = d.msdp;
  const filter = (f: MsdpPeer['filterIn']) => `filter: ${f === undefined ? 'none' : (f.list ?? 'all')}, route-map: none`;
  return [
    `MSDP Peer ${p.address} (?), AS ${p.remoteAs ?? '?'}${p.remoteAs === undefined ? '' : ' (configured AS)'}`,
    ...(p.description ? [`  Description: ${p.description}`] : []),
    '  Connection status:',
    `    State: ${p.state}, Resets: ${p.resets}, Connection source: ${p.source ? `${p.source} (${d.findIface(p.source)?.ip?.address ?? 'no address'})` : 'none configured'}`,
    `    Uptime(Downtime): ${hms(clock(d) - p.since)}, Messages sent/received: ${p.sent}/${p.received}`,
    '    Output messages discarded: 0',
    `    Connection and counters cleared ${hms(clock(d) - p.since)} ago`,
    '  SA Filtering:',
    `    Input (S,G) ${filter(p.filterIn)}`,
    `    Output (S,G) ${filter(p.filterOut)}`,
    '  Peer ttl threshold: 0',
    `  SAs learned from this peer: ${[...m.cache.values()].filter((e) => e.peer === p.address).length}${p.limit === undefined ? '' : `, SAs limit: ${p.limit}`}`,
    ...(m.meshOf(p.address) ? [`  Mesh group: ${m.meshOf(p.address)}`] : []),
    `  SA messages that failed the RPF check: ${p.rpfFailed}`,
    `  Signature: ${p.password ? 'MD5 authentication configured' : 'none'}`,
  ].join('\n');
}

function cache(d: L3Device, which: (e: SaEntry) => boolean = () => true): string {
  const list = [...d.msdp.cache.values()].filter(which);
  const now = clock(d);
  return [`MSDP Source-Active Cache - ${list.length} entries`, ...list.map((e) => {
    const p = d.msdp.peers.get(e.peer);
    return `(${e.source}, ${e.group}), RP ${e.rp}, MBGP/AS ${p?.remoteAs ?? 0}, ${hms(now - e.since)}/${hms(390_000 - (now - e.last))}, Peer ${e.peer}`;
  })].join('\n');
}

const filterCommands = (['in', 'out'] as const).flatMap((dir): Command[] => {
  const key = dir === 'in' ? 'filterIn' : 'filterOut';
  const set = (s: Session, a: string | undefined, f: MsdpPeer['filterIn']): void => {
    peer(s, a)[key] = f;
    if (dir === 'in') msdp(s).forget((e) => e.peer === a && !(f?.list !== undefined));
  };
  return [
    { syntax: `ip msdp sa-filter ${dir} <peer>`, modes: CONFIG, help: `${dir === 'in' ? 'Take' : 'Tell'} no sources ${dir === 'in' ? 'from' : 'to'} this peer`, run: (s, [a]) => set(s, a, {}) },
    { syntax: `ip msdp sa-filter ${dir} <peer> list <acl>`, modes: CONFIG, help: 'Only the (source, group) pairs an extended access list permits', run: (s, [a, list]) => set(s, a, { list }) },
    { syntax: `no ip msdp sa-filter ${dir} <peer>`, modes: CONFIG, help: 'Every source', run: (s, [a]) => void delete peer(s, a)[key] },
    { syntax: `no ip msdp sa-filter ${dir} <peer> list <acl>`, modes: CONFIG, help: 'Every source', run: (s, [a]) => void delete peer(s, a)[key] },
  ];
});

export const MSDP_COMMANDS: Command[] = [
  { syntax: 'ip msdp peer <peer>', modes: CONFIG, help: 'Another rendezvous point to exchange sources with', run: (s, [a]) => make(s, a) },
  { syntax: 'ip msdp peer <peer> connect-source <interface>', modes: CONFIG, help: 'Speak from the address of this interface', run: (s, [a, i]) => make(s, a, i) },
  { syntax: 'ip msdp peer <peer> remote-as <as>', modes: CONFIG, help: 'The AS the peer is in', run: (s, [a, n]) => make(s, a, undefined, n) },
  { syntax: 'ip msdp peer <peer> connect-source <interface> remote-as <as>', modes: CONFIG, help: 'Our address, and the AS of the peer', run: (s, [a, i, n]) => make(s, a, i, n) },
  { syntax: 'no ip msdp peer <peer>', modes: CONFIG, help: 'Remove the peer', run: (s, [a]) => msdp(s).remove(ip(a)) },
  { syntax: 'no ip msdp peer <peer> <rest...>', modes: CONFIG, help: 'Remove the peer', run: (s, [a]) => msdp(s).remove(ip(a)) },
  { syntax: 'ip msdp description <peer> <text...>', modes: CONFIG, help: 'A note', run: (s, [a, t]) => void (peer(s, a).description = t) },
  { syntax: 'no ip msdp description <peer>', modes: CONFIG, help: 'Remove the note', run: (s, [a]) => void delete peer(s, a).description },
  { syntax: 'ip msdp shutdown <peer>', modes: CONFIG, help: 'Close the session and keep the settings', run: (s, [a]) => void (peer(s, a).shutdown = true) },
  { syntax: 'no ip msdp shutdown <peer>', modes: CONFIG, help: 'Open the session again', run: (s, [a]) => void delete peer(s, a).shutdown },
  { syntax: 'ip msdp mesh-group <name> <peer>', modes: CONFIG, help: 'Peers that all speak with each other: news from one is not passed on to the others', run: (s, [n, a]) => {
    const { meshes } = msdp(s);
    peer(s, a);
    for (const m of meshes.values()) m.delete(a!);
    if (!meshes.has(n!)) meshes.set(n!, new Set());
    meshes.get(n!)!.add(a!);
  } },
  { syntax: 'no ip msdp mesh-group <name> <peer>', modes: CONFIG, help: 'Take the peer out of the group', run: (s, [n, a]) => {
    const { meshes } = msdp(s);
    meshes.get(n!)?.delete(ip(a));
    if (!meshes.get(n!)?.size) meshes.delete(n!);
  } },
  { syntax: 'ip msdp originator-id <interface...>', modes: CONFIG, help: 'The address our sources are told with (needed with Anycast RP)', run: (s, [n]) => {
    const i = requireL3(s).findIface(n!);
    if (!i) throw wrong(n);
    msdp(s).originator = i.name;
  } },
  ...['no ip msdp originator-id', 'no ip msdp originator-id <interface...>'].map((syntax): Command => ({ syntax, modes: CONFIG, help: 'The address of the rendezvous point', run: (s) => void delete msdp(s).originator })),
  ...filterCommands,
  { syntax: 'ip msdp sa-limit <peer> <1-2147483646>', modes: CONFIG, help: 'Most sources to take from a peer', run: (s, [a, n]) => void (peer(s, a).limit = int(n, 1, 2_147_483_646)) },
  ...['no ip msdp sa-limit <peer>', 'no ip msdp sa-limit <peer> <1-2147483646>'].map((syntax): Command => ({ syntax, modes: CONFIG, help: 'No limit', run: (s, [a]) => void delete peer(s, a).limit })),
  { syntax: 'ip msdp redistribute', modes: CONFIG, help: 'Tell none of our own sources', run: (s) => void (msdp(s).redistribute = {}) },
  { syntax: 'ip msdp redistribute list <acl>', modes: CONFIG, help: 'Tell only the sources an extended access list permits', run: (s, [list]) => void (msdp(s).redistribute = { list }) },
  ...['no ip msdp redistribute', 'no ip msdp redistribute list <acl>'].map((syntax): Command => ({ syntax, modes: CONFIG, help: 'Tell all of our sources', run: (s) => void delete msdp(s).redistribute })),
  { syntax: 'ip msdp default-peer <peer>', modes: CONFIG, help: 'Take everything from this peer, without looking where it comes from', run: (s, [a]) => {
    const { defaults } = msdp(s);
    if (!defaults.some((x) => x.peer === ip(a))) defaults.push({ peer: a! });
  } },
  { syntax: 'no ip msdp default-peer <peer>', modes: CONFIG, help: 'Check where news comes from', run: (s, [a]) => {
    const { defaults } = msdp(s);
    const k = defaults.findIndex((x) => x.peer === a);
    if (k >= 0) defaults.splice(k, 1);
  } },
  { syntax: 'ip msdp password peer <peer> <password>', modes: CONFIG, help: 'MD5 signature; both ends need the same', run: (s, [a, p]) => void (peer(s, a).password = p) },
  { syntax: 'no ip msdp password peer <peer>', modes: CONFIG, help: 'No signature', run: (s, [a]) => void delete peer(s, a).password },
  { syntax: 'ip msdp cache-sa-state', modes: CONFIG, help: 'Remember sources (always on)', run: (s) => void msdp(s) },
  ...knobs([
    { syntax: 'ip msdp ttl-threshold <peer> <0-255>', modes: CONFIG, help: 'Least TTL of data inside SA messages', key: 4 },
    { syntax: 'ip msdp keepalive <peer> <1-60> <1-75>', modes: CONFIG, help: 'Keepalive and hold time', key: 4 },
    { syntax: 'ip msdp timer <1-60>', modes: CONFIG, help: 'Seconds between attempts to connect' },
    { syntax: 'ip msdp cache-rejected-sa <1-32766>', modes: CONFIG, help: 'Remember refused sources' },
  ]),
  { syntax: 'show ip msdp summary', modes: EXEC, help: 'MSDP peers', run: (s) => summary(requireL3(s)) },
  { syntax: 'show ip msdp peer', modes: EXEC, help: 'MSDP peers in full', run: (s) => [...msdp(s).peers.values()].map((p) => detail(requireL3(s), p)).join('\n') },
  { syntax: 'show ip msdp peer <peer>', modes: EXEC, help: 'One peer', run: (s, [a]) => detail(requireL3(s), peer(s, a)) },
  { syntax: 'show ip msdp sa-cache', modes: EXEC, help: 'Sources other rendezvous points told us of', run: (s) => cache(requireL3(s)) },
  { syntax: 'show ip msdp sa-cache <address>', modes: EXEC, help: 'One group or source', run: (s, [a]) => cache(requireL3(s), (e) => e.group === ip(a) || e.source === a) },
  { syntax: 'show ip msdp count', modes: EXEC, help: 'Sources by peer', run: (s) => ['SA State per Peer Counters, <Peer>: <# SA learned>', ...[...msdp(s).peers.keys()].map((a) => `    ${a}: ${[...msdp(s).cache.values()].filter((e) => e.peer === a).length}`), '', `Total entries: ${msdp(s).cache.size}`].join('\n') },
  { syntax: 'clear ip msdp sa-cache', modes: PRIV, help: 'Forget the sources until they are told again', run: (s) => msdp(s).forget(() => true) },
  { syntax: 'clear ip msdp peer <peer>', modes: PRIV, help: 'Close the session; it opens again', run: (s, [a]) => {
    const p = peer(s, a);
    if (p.tcb) requireL3(s).tcp.close(p.tcb);
    Object.assign(p, { state: 'Down', tcb: undefined, tries: 0, since: clock(requireL3(s)), resets: p.resets + 1 });
  } },
  { syntax: 'clear ip msdp statistics', modes: PRIV, help: 'Counters of the peers', run: (s) => { for (const p of msdp(s).peers.values()) Object.assign(p, { sent: 0, received: 0, resets: 0, rpfFailed: 0 }); } },
];

export function msdpConfig(m: Msdp): string[] {
  const filter = (dir: 'in' | 'out', p: MsdpPeer, f: MsdpPeer['filterIn']) => (f ? [`ip msdp sa-filter ${dir} ${p.address}${f.list === undefined ? '' : ` list ${f.list}`}`] : []);
  return [
    ...[...m.peers.values()].flatMap((p) => [
      `ip msdp peer ${p.address}${p.source ? ` connect-source ${p.source}` : ''}${p.remoteAs === undefined ? '' : ` remote-as ${p.remoteAs}`}`,
      ...(p.description ? [`ip msdp description ${p.address} ${p.description}`] : []),
      ...(p.password ? [`ip msdp password peer ${p.address} ${p.password}`] : []),
      ...filter('in', p, p.filterIn),
      ...filter('out', p, p.filterOut),
      ...(p.limit === undefined ? [] : [`ip msdp sa-limit ${p.address} ${p.limit}`]),
      ...(p.shutdown ? [`ip msdp shutdown ${p.address}`] : []),
    ]),
    ...[...m.meshes].flatMap(([n, all]) => [...all].map((a) => `ip msdp mesh-group ${n} ${a}`)),
    ...m.defaults.map((x) => `ip msdp default-peer ${x.peer}`),
    ...(m.redistribute ? [`ip msdp redistribute${m.redistribute.list === undefined ? '' : ` list ${m.redistribute.list}`}`] : []),
    ...(m.originator ? [`ip msdp originator-id ${m.originator}`] : []),
  ];
}
