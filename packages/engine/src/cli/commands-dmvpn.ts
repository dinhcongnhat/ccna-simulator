import { displayIfName, shortName, type Interface } from '../devices/device';
import { Firewall } from '../devices/firewall';
import { Router } from '../devices/router';
import { age as formatDuration } from '../routing/policy';
import { NHRP_HOLD, type NhrpConfig } from '../services/nhrp';
import type { TunnelConfig } from '../services/tunnels';
import { EXEC, IF_MODES, INVALID, NoSuchCommand, iface, int, ip, requireRouter, type Command, type Session } from './common';

/** DMVPN: multipoint GRE tunnels whose far ends are found by NHRP. */

function tunnel(s: Session): TunnelConfig {
  if (requireRouter(s) instanceof Firewall) throw new NoSuchCommand();
  const t = iface(s).tunnel;
  if (!t) throw new Error(INVALID);
  return t;
}
function nhrp(s: Session): NhrpConfig {
  const t = tunnel(s);
  if (t.mode !== 'gre') throw new Error('NHRP needs a GRE tunnel');
  return (t.nhrp ??= { maps: new Map(), multicast: [], nhs: [] });
}

function server(s: Session, address: string | undefined, nbma?: string, multicast?: boolean): void {
  const c = nhrp(s);
  c.nhs = [...c.nhs.filter((n) => n.address !== ip(address)), { address: ip(address), ...(nbma ? { nbma: ip(nbma) } : {}), ...(multicast ? { multicast } : {}) }];
}

const ports = (s: Session, name?: string): [Interface, Router][] => {
  const d = requireRouter(s);
  if (d instanceof Firewall) throw new NoSuchCommand();
  const only = name === undefined ? undefined : d.iface(name).name;
  return d.tunnels.list().filter((i) => i.tunnel!.nhrp && (only === undefined || i.name === only)).map((i) => [i, d]);
};
const nowOf = (d: Router): number => d.network?.scheduler.now ?? 0;

function showNhrp(s: Session, filter: (address: string) => boolean = () => true): string {
  return ports(s).flatMap(([i, d]) => {
    const port = d.tunnels.nhrp(i);
    const now = nowOf(d);
    return port.entries().filter((e) => filter(e.address)).map((e) => [
      `${e.address}/32 via ${e.address}`,
      `   ${i.name} created ${formatDuration(now - e.createdAt)}, ${e.expires === undefined ? 'never expire' : `expire ${formatDuration(e.expires - now)}`}`,
      `   Type: ${e.kind === 'static' ? 'static' : 'dynamic'}, Flags: ${e.kind === 'static' ? 'used' : e.kind === 'registered' ? 'registered nhop' : 'router nhop'}`,
      `   NBMA address: ${e.nbma}`,
    ].join('\n')).concat(port.shortcuts.filter((x) => filter(x.network)).map((x) => [
      `${x.network}/${x.prefix} via ${x.nextHop}`,
      `   ${i.name} expire ${formatDuration(x.expires - now)}`,
      '   Type: dynamic, Flags: router rib',
      `   NBMA address: ${x.nbma}`,
    ].join('\n')));
  }).join('\n');
}

function showBrief(s: Session): string {
  return ['   Target             Via            NBMA           Mode   Intfc   Claimed', ...ports(s).flatMap(([i, d]) => d.tunnels.nhrp(i).entries().map((e) => `${`${e.address}/32`.padStart(18)}  ${e.address.padEnd(15)}${e.nbma.padEnd(15)}${(e.kind === 'static' ? 'static' : 'dynamic').padEnd(8)}${shortName(i.name).padEnd(8)}<   >`))].join('\n');
}

function showNhs(s: Session, detail: boolean): string {
  const rows = ports(s).filter(([i]) => i.tunnel!.nhrp!.nhs.length);
  if (!rows.length) return '';
  return ['Legend: E=Expecting replies, R=Responding, W=Waiting', ...rows.flatMap(([i, d]) => {
    const port = d.tunnels.nhrp(i);
    return [`${i.name}:`, ...i.tunnel!.nhrp!.nhs.map((n) => {
      const up = port.answered.has(n.address);
      return `${n.address}  ${up ? 'RE' : ' E'}${port.nbmaOf(n.address) ? ` NBMA Address: ${port.nbmaOf(n.address)}` : ''} priority = 0 cluster = 0${detail ? `  req-sent ${port.traffic.sent.registration}  req-failed ${Math.max(0, port.traffic.sent.registration - port.traffic.received.reply)}  repl-recv ${port.traffic.received.reply}` : ''}`;
    })];
  })].join('\n');
}

function showDmvpn(s: Session, detail: boolean): string {
  const rows = ports(s);
  const head = ['Legend: Attrb --> S - Static, D - Dynamic, I - Incomplete', '        N - NATed, L - Local, X - No Socket', '        # Ent --> Number of NHRP entries with same NBMA peer', '        NHS Status: E --> Expecting Replies, R --> Responding, W --> Waiting', '        UpDn Time --> Up or Down Time for a Tunnel', '==========================================================================', ''];
  return [...head, ...rows.flatMap(([i, d]) => {
    const t = i.tunnel!;
    const port = d.tunnels.nhrp(i);
    const now = nowOf(d);
    const hub = !t.nhrp!.nhs.length;
    const list = port.entries();
    const state = (e: (typeof list)[number]): string => {
      if (t.protection !== undefined && !d.ipsec.isUp(e.nbma)) return 'IKE';
      return e.kind === 'static' && t.nhrp!.nhs.some((n) => n.address === e.address) && !port.answered.has(e.address) ? 'NHRP' : 'UP';
    };
    return [
      `Interface: ${i.name}, IPv4 NHRP Details `,
      ...(detail ? [`Type:${hub ? 'Hub' : 'Spoke'}, Total NBMA Peers (v4/v6): ${list.length}`] : [`Type:${hub ? 'Hub' : 'Spoke'}, NHRP Peers:${list.length}, `]),
      '',
      ' # Ent  Peer NBMA Addr Peer Tunnel Add State  UpDn Tm Attrb',
      ' ----- --------------- --------------- ----- -------- -----',
      ...list.map((e) => `     1 ${e.nbma.padEnd(15)} ${e.address.padStart(15)} ${state(e).padStart(5)} ${formatDuration(now - e.createdAt).padStart(8)} ${(e.kind === 'static' ? 'S' : 'D').padStart(5)}`),
      '',
      ...(detail && t.protection !== undefined ? ['Crypto Session Details:', '-'.repeat(80), '', ...d.tunnels.farEnds(i).flatMap(({ peer }) => [`Interface: ${i.name}`, `  Session: ${d.ipsec.isUp(peer) ? 'UP-ACTIVE' : 'DOWN'}    remote ${peer}  profile ${t.protection}`, '']) ] : []),
    ];
  })].join('\n');
}

export const DMVPN_COMMANDS: Command[] = [
  { syntax: 'tunnel mode gre multipoint', modes: IF_MODES, help: 'GRE with many far ends, found by NHRP (DMVPN)', run: (s) => {
    const t = tunnel(s);
    t.mode = 'gre';
    t.multipoint = true;
    delete t.destination;
    delete t.keepalive;
  } },
  { syntax: 'tunnel protection ipsec profile <profile> shared', modes: IF_MODES, help: 'Encrypt; several tunnels from the same source share the protection', run: (s, [n]) => {
    const out = s.execute(`tunnel protection ipsec profile ${n}`);
    tunnel(s).shared = true;
    return out;
  } },
  { syntax: 'ip nhrp network-id <1-4294967295>', modes: IF_MODES, help: 'Turn NHRP on for this tunnel', run: (s, [n]) => void (nhrp(s).networkId = int(n, 1, 4_294_967_295)) },
  { syntax: 'no ip nhrp network-id', modes: IF_MODES, help: 'Turn NHRP off', run: (s) => void delete nhrp(s).networkId },
  { syntax: 'no ip nhrp network-id <n>', modes: IF_MODES, help: 'Turn NHRP off', run: (s) => void delete nhrp(s).networkId },
  { syntax: 'ip nhrp authentication <text>', modes: IF_MODES, help: 'A word that hub and spokes share (at most 8 characters)', run: (s, [w]) => {
    if (w!.length > 8) throw new Error('NHRP authentication string can be at most 8 characters');
    nhrp(s).authentication = w;
  } },
  { syntax: 'no ip nhrp authentication', modes: IF_MODES, help: 'No shared word', run: (s) => void delete nhrp(s).authentication },
  { syntax: 'ip nhrp map <ip> <nbma>', modes: IF_MODES, help: 'Outside address of a tunnel address', run: (s, [a, n]) => void nhrp(s).maps.set(ip(a), ip(n)) },
  { syntax: 'no ip nhrp map <ip> <nbma>', modes: IF_MODES, help: 'Forget it', run: (s, [a]) => void nhrp(s).maps.delete(ip(a)) },
  { syntax: 'ip nhrp map multicast <nbma>', modes: IF_MODES, help: 'Outside address that multicast (routing protocols) goes to, or dynamic: every registered spoke', choices: ['dynamic'], run: (s, [n]) => {
    const c = nhrp(s);
    const to = 'dynamic'.startsWith(n!.toLowerCase()) ? 'dynamic' : ip(n);
    if (!c.multicast.includes(to)) c.multicast.push(to);
  } },
  { syntax: 'no ip nhrp map multicast <nbma>', modes: IF_MODES, help: 'No multicast there', run: (s, [n]) => {
    const c = nhrp(s);
    c.multicast = c.multicast.filter((x) => x !== n);
  } },
  { syntax: 'ip nhrp nhs <ip>', modes: IF_MODES, help: 'Tunnel address of the hub', run: (s, [a]) => server(s, a) },
  { syntax: 'ip nhrp nhs <ip> nbma <nbma>', modes: IF_MODES, help: 'The hub, with its outside address', run: (s, [a, n]) => server(s, a, n) },
  { syntax: 'ip nhrp nhs <ip> nbma <nbma> multicast', modes: IF_MODES, help: 'The hub, with its outside address, which also gets multicast', run: (s, [a, n]) => server(s, a, n, true) },
  ...['no ip nhrp nhs <ip>', 'no ip nhrp nhs <ip> nbma <nbma>', 'no ip nhrp nhs <ip> nbma <nbma> multicast'].map((syntax): Command => ({ syntax, modes: IF_MODES, help: 'Remove the hub', run: (s, [a]) => {
    const c = nhrp(s);
    c.nhs = c.nhs.filter((n) => n.address !== a);
  } })),
  { syntax: 'ip nhrp holdtime <1-65535>', modes: IF_MODES, help: 'Seconds others remember our address', run: (s, [n]) => void (nhrp(s).holdtime = int(n, 1, 65535)) },
  { syntax: 'no ip nhrp holdtime', modes: IF_MODES, help: `${NHRP_HOLD} seconds`, run: (s) => void delete nhrp(s).holdtime },
  { syntax: 'ip nhrp redirect', modes: IF_MODES, help: 'Hub: tell spokes that there is a shorter way (phase 3)', run: (s) => void (nhrp(s).redirect = true) },
  { syntax: 'no ip nhrp redirect', modes: IF_MODES, help: 'Do not tell them', run: (s) => void delete nhrp(s).redirect },
  { syntax: 'ip nhrp shortcut', modes: IF_MODES, help: 'Spoke: follow redirects and install shortcuts (phase 3)', run: (s) => void (nhrp(s).shortcut = true) },
  { syntax: 'no ip nhrp shortcut', modes: IF_MODES, help: 'Keep going through the hub', run: (s) => void delete nhrp(s).shortcut },
  { syntax: 'ip nhrp registration no-unique', modes: IF_MODES, help: 'Our outside address may change: let the hub replace it', run: (s) => void (nhrp(s).noUnique = true) },
  { syntax: 'no ip nhrp registration no-unique', modes: IF_MODES, help: 'The address belongs to us until it expires', run: (s) => void delete nhrp(s).noUnique },
  { syntax: 'if-state nhrp', modes: IF_MODES, help: 'The line protocol follows the hub: down while no next hop server answers', run: (s) => void (tunnel(s).ifState = true) },
  { syntax: 'no if-state nhrp', modes: IF_MODES, help: 'Up with the source', run: (s) => void delete tunnel(s).ifState },
  { syntax: 'show dmvpn', modes: EXEC, help: 'DMVPN peers', run: (s) => showDmvpn(s, false) },
  { syntax: 'show dmvpn detail', modes: EXEC, help: 'DMVPN peers and their IPsec sessions', run: (s) => showDmvpn(s, true) },
  { syntax: 'show ip nhrp', modes: EXEC, help: 'NHRP cache', run: (s) => showNhrp(s) },
  { syntax: 'show ip nhrp brief', modes: EXEC, help: 'NHRP cache, one line each', run: (s) => showBrief(s) },
  { syntax: 'show ip nhrp shortcut', modes: EXEC, help: 'Destinations reached directly (phase 3)', run: (s) => ports(s).flatMap(([i, d]) => d.tunnels.nhrp(i).shortcuts.map((x) => `${x.network}/${x.prefix} via ${x.nextHop}, ${i.name}, NBMA ${x.nbma}`)).join('\n') },
  { syntax: 'show ip nhrp multicast', modes: EXEC, help: 'Where multicast goes', run: (s) => ['  I/F     NBMA address', ...ports(s).flatMap(([i, d]) => d.tunnels.nhrp(i).groups.map((n) => `${displayIfName(shortName(i.name)).padEnd(10)}${n.padEnd(16)}Flags: ${i.tunnel!.nhrp!.multicast.includes(n) ? 'static' : 'dynamic'}`))].join('\n') },
  { syntax: 'show ip nhrp nhs', modes: EXEC, help: 'Next hop servers', run: (s) => showNhs(s, false) },
  { syntax: 'show ip nhrp nhs detail', modes: EXEC, help: 'Next hop servers, with counters', run: (s) => showNhs(s, true) },
  { syntax: 'show ip nhrp traffic', modes: EXEC, help: 'NHRP messages', run: (s) => ports(s).map(([i, d]) => {
    const { sent, received } = d.tunnels.nhrp(i).traffic;
    const block = (x: typeof sent) => `            ${x.resolution} Resolution Request  ${x.registration} Registration Request  ${x.reply} Replies  ${x.redirect} Traffic Indication`;
    return `${i.name}: Max-send limit:10000Pkts/10Sec, Usage:0%\n   Sent: Total ${Object.values(sent).reduce((a, b) => a + b, 0)}\n${block(sent)}\n   Rcvd: Total ${Object.values(received).reduce((a, b) => a + b, 0)}\n${block(received)}`;
  }).join('\n') },
  { syntax: 'clear ip nhrp', modes: ['privileged'], help: 'Forget what NHRP learned', run: (s) => ports(s).forEach(([i, d]) => d.tunnels.forget(i)) },
  { syntax: 'clear dmvpn session', modes: ['privileged'], help: 'Start all DMVPN sessions again', run: (s) => ports(s).forEach(([i, d]) => {
    const ends = d.tunnels.farEnds(i);
    d.tunnels.forget(i);
    if (i.tunnel!.protection !== undefined) for (const { peer } of ends) d.ipsec.drop(peer, 'Administrator Reset');
  }) },
];

export function nhrpConfig(t: TunnelConfig): string[] {
  const c = t.nhrp;
  if (!c) return [];
  return [
    ...(c.authentication !== undefined ? [` ip nhrp authentication ${c.authentication}`] : []),
    ...[...c.maps].map(([a, n]) => ` ip nhrp map ${a} ${n}`),
    ...c.multicast.map((n) => ` ip nhrp map multicast ${n}`),
    ...(c.networkId !== undefined ? [` ip nhrp network-id ${c.networkId}`] : []),
    ...(c.holdtime !== undefined ? [` ip nhrp holdtime ${c.holdtime}`] : []),
    ...c.nhs.map((n) => ` ip nhrp nhs ${n.address}${n.nbma ? ` nbma ${n.nbma}` : ''}${n.multicast ? ' multicast' : ''}`),
    ...(c.noUnique ? [' ip nhrp registration no-unique'] : []),
    ...(c.shortcut ? [' ip nhrp shortcut'] : []),
    ...(c.redirect ? [' ip nhrp redirect'] : []),
  ];
}
