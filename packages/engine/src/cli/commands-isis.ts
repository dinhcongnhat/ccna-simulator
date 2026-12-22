import { networkAddress, parsePrefix } from '../core/addressing';
import type { IsisLevel, IsisStyle } from '../core/frames';
import { ipv6Network, parseIpv6Prefix } from '../core/ipv6';
import type { Interface } from '../devices/device';
import type { L3Device } from '../devices/l3-device';
import type { Vrf } from '../devices/vrf';
import { ISIS_AD, DEFAULT_METRIC, type InterfaceIsisConfig, type IsisFamily, type IsisProcess, type Summary } from '../routing/isis';
import { EXEC, IF_MODES, abbrev, iface, int, ip, requireL3, requireRouting, wrong, type Command, type Mode, type Session } from './common';
import { layer3 } from './commands-vrf';
import { ROUTERS, passiveCommands, redistributeCommands } from './commands-routing';

/** IS-IS: `router isis [tag]`, `ip router isis`, `isis ...` on interfaces, and what it shows. */

const R: Mode[] = ['config-router-isis'];
const AF: Mode[] = ['config-router-isis-af'];
const isis = (s: Session): IsisProcess => s.currentIsis!;
const contexts = (d: L3Device): L3Device[] => [d, ...d.vrfs.values()];
/** Every process on the box, those in VRFs too. */
const all = (s: Session): IsisProcess[] => contexts(requireL3(s)).flatMap((d) => [...d.isis.values()]);
const each = (s: Session, show: (p: IsisProcess) => string): string => all(s).map(show).join('\n');

const settings = (s: Session): InterfaceIsisConfig => (layer3(s).isis ??= {});
/** Settings go when the last of them does, so that nothing is left in the configuration. */
function change(s: Session, patch: Partial<InterfaceIsisConfig>): void {
  const i = layer3(s);
  const next = Object.fromEntries(Object.entries({ ...i.isis, ...patch }).filter(([, v]) => v !== undefined)) as InterfaceIsisConfig;
  i.isis = Object.keys(next).length ? next : undefined;
}

const LEVEL: Record<string, IsisLevel[]> = { 'level-1': [1], 'level-2': [2], 'level-1-2': [1, 2] };
const oneLevel = (text: string | undefined): 0 | IsisLevel => {
  if (text === undefined) return 0;
  const l = LEVEL[text.toLowerCase()];
  if (l?.length !== 1) throw wrong(text);
  return l[0]!;
};

function perLevel(s: Session, key: 'metric' | 'priority', level: 0 | IsisLevel, n: number | undefined): void {
  const next = Object.fromEntries(Object.entries({ ...layer3(s).isis?.[key], [level]: n }).filter(([, v]) => v !== undefined));
  change(s, { [key]: Object.keys(next).length ? next : undefined });
}

/** The process with this tag, in whichever VRF it runs. */
function find(d: L3Device, tag: string): IsisProcess | undefined {
  return contexts(d).map((x) => x.isis.get(tag)).find((p) => p !== undefined);
}

const enter = (s: Session, tag = ''): void => {
  const d = requireRouting(s);
  s.currentIsis = find(d, tag) ?? d.isisProcess(tag);
  s.mode = 'config-router-isis';
};

function remove(s: Session, tag = ''): void {
  for (const d of contexts(requireL3(s))) {
    d.isis.get(tag)?.reset();
    d.isis.delete(tag);
  }
  // The interfaces leave with it.
  for (const i of requireL3(s).interfaces) {
    if (!i.isis) continue;
    if (i.isis.ip === tag) delete i.isis.ip;
    if (i.isis.ipv6 === tag) delete i.isis.ipv6;
  }
}

function join(s: Session, v: 'ip' | 'ipv6', tag = ''): void {
  const d = requireRouting(s);
  const i = layer3(s);
  const at = d.contextOf(i);
  if (contexts(d).some((x) => x !== at && x.isis.has(tag) && x.isis.get(tag)!.nets.length)) throw new Error(`IS-IS process ${tag || '(null tag)'} runs in another VRF than ${i.name}`);
  at.isisProcess(tag);
  settings(s)[v] = tag;
}

function toVrf(s: Session, name: string): void {
  const d = requireL3(s);
  const v = d.vrfs.get(name);
  if (!v) throw new Error(`VRF ${name} does not exist or is not configured`);
  const { tag } = isis(s);
  if (v.isis.get(tag) === isis(s)) return;
  if (isis(s).nets.length) throw new Error('Remove the NET first: the VRF of a running process cannot change');
  for (const x of contexts(d)) if (x !== v) x.isis.delete(tag);
  s.currentIsis = v.isisProcess(tag);
}

const levelsArg = (text: string | undefined): IsisLevel[] => {
  const l = LEVEL[(text ?? 'level-2').toLowerCase()];
  if (!l) throw wrong(text);
  return l;
};

function summary(f: IsisFamily, s: Summary, on: boolean): void {
  const k = f.summaries.findIndex((x) => x.network === s.network && x.prefix === s.prefix);
  if (k >= 0) f.summaries.splice(k, 1);
  if (on) f.summaries.push(s);
}
const four = (net: string, mask: string, level?: string): Summary => {
  const prefix = parsePrefix(mask);
  return { network: networkAddress(ip(net), prefix), prefix, levels: levelsArg(level) };
};
const six = (text: string, level?: string): Summary => {
  const { address, prefix } = parseIpv6Prefix(text);
  return { network: ipv6Network(address, prefix), prefix, levels: levelsArg(level) };
};

function authentication(s: Session, level: 0 | IsisLevel, patch: { mode?: 'md5' | 'text'; keyChain?: string }): void {
  const next = Object.fromEntries(Object.entries({ ...isis(s).auth[level], ...patch }).filter(([, v]) => v !== undefined));
  if (Object.keys(next).length) isis(s).auth[level] = next;
  else delete isis(s).auth[level];
}
const authMode = (text: string | undefined): 'md5' | 'text' => {
  if (abbrev(text, 'md5')) return 'md5';
  if (abbrev(text, 'text')) return 'text';
  throw wrong(text);
};

const familyCommands = (modes: Mode[], of: (s: Session) => IsisFamily): Command[] => [
  { syntax: 'default-information originate', modes, help: 'Advertise a default route in level 2', run: (s) => void (of(s).defaultOriginate = true) },
  { syntax: 'no default-information originate', modes, help: 'Stop advertising it', run: (s) => void (of(s).defaultOriginate = false) },
  { syntax: 'distance <1-255>', modes, help: 'Administrative distance', run: (s, [n]) => void (of(s).distance = int(n, 1, 255)) },
  { syntax: 'no distance', modes, help: 'Back to 115', run: (s) => void (of(s).distance = ISIS_AD) },
  { syntax: 'no distance <1-255>', modes, help: 'Back to 115', run: (s) => void (of(s).distance = ISIS_AD) },
];

/** `x [level]`, with `no` forms that need no value. */
function levelled(name: string, value: string, help: string, key: 'metric' | 'priority', max: number): Command[] {
  const set = (s: Session, n: string | undefined, level?: string): string | void => {
    const v = int(n, key === 'metric' ? 1 : 0, max);
    perLevel(s, key, oneLevel(level), v);
    const p = requireL3(s).contextOf(iface(s)).isis.get(iface(s).isis?.ip ?? iface(s).isis?.ipv6 ?? '');
    if (key === 'metric' && v > 63 && p && p.style !== 'wide') return 'Warning: for metrics greater than 63, \'metric-style wide\'\n should be configured on level-1-2, or it will be capped at 63.';
  };
  return [
    { syntax: `${name} <${value}>`, modes: IF_MODES, help, run: (s, [n]) => set(s, n) },
    { syntax: `${name} <${value}> <level>`, modes: IF_MODES, help: `${help}, for one level`, choices: ['level-1', 'level-2'], run: (s, [n, l]) => set(s, n, l) },
    { syntax: `no ${name}`, modes: IF_MODES, help: 'Back to the default', run: (s) => perLevel(s, key, 0, undefined) },
    { syntax: `no ${name} <${value}>`, modes: IF_MODES, help: 'Back to the default', run: (s, [n]) => perLevel(s, key, /^level/i.test(n!) ? oneLevel(n) : 0, undefined) },
    { syntax: `no ${name} <${value}> <level>`, modes: IF_MODES, help: 'Back to the default, for one level', run: (s, [, l]) => perLevel(s, key, oneLevel(l), undefined) },
  ];
}

const bothForms = (syntax: string, modes: Mode[], help: string, run: (s: Session, tag?: string) => void): Command[] => [
  { syntax, modes, help, run: (s) => run(s) },
  { syntax: `${syntax} <tag>`, modes, help: `${help}, with a name`, run: (s, [t]) => run(s, t) },
];

export const ISIS_COMMANDS: Command[] = [
  ...bothForms('router isis', [...new Set([...ROUTERS, ...R])], 'IS-IS routing process', enter),
  ...bothForms('no router isis', ['config'], 'Remove IS-IS', remove),

  // ---- the process
  { syntax: 'vrf <name>', modes: R, help: 'Run the process in a VRF', run: (s, [n]) => toVrf(s, n!) },
  { syntax: 'net <net>', modes: R, help: 'Network entity title: area, system ID and 00, as 49.0001.1921.6800.1001.00', run: (s, [n]) => isis(s).setNet(n!) },
  { syntax: 'no net <net>', modes: R, help: 'Remove a NET', run: (s, [n]) => isis(s).removeNet(n!) },
  { syntax: 'is-type <type>', modes: R, help: 'The levels this router takes part in', choices: ['level-1', 'level-1-2', 'level-2-only'], run: (s, [t]) => {
    const type = (['level-1', 'level-1-2', 'level-2-only'] as const).find((x) => x === t!.toLowerCase());
    if (!type) throw wrong(t);
    isis(s).isType = type;
  } },
  { syntax: 'no is-type', modes: R, help: 'Both levels', run: (s) => void (isis(s).isType = 'level-1-2') },
  { syntax: 'metric-style <style>', modes: R, help: 'narrow (up to 63 a link), wide, or transition (both)', choices: ['narrow', 'wide', 'transition'], run: (s, [t]) => {
    const style = (['narrow', 'wide', 'transition'] as IsisStyle[]).find((x) => x.startsWith(t!.toLowerCase()));
    if (!style) throw wrong(t);
    isis(s).style = style;
  } },
  ...['no metric-style', 'no metric-style <style>'].map((syntax): Command => ({ syntax, modes: R, help: 'Narrow metrics', run: (s) => void (isis(s).style = 'narrow') })),
  { syntax: 'metric <1-16777214>', modes: R, help: 'Default metric of every interface', run: (s, [n]) => void (isis(s).metric = int(n, 1, 16_777_214)) },
  ...['no metric', 'no metric <1-16777214>'].map((syntax): Command => ({ syntax, modes: R, help: 'Metric 10', run: (s) => void (isis(s).metric = DEFAULT_METRIC) })),
  { syntax: 'maximum-paths <1-32>', modes: R, help: 'Equal-cost paths', run: (s, [n]) => void (isis(s).maximumPaths = int(n, 1, 32)) },
  { syntax: 'no maximum-paths', modes: R, help: 'Four paths', run: (s) => void (isis(s).maximumPaths = 4) },
  { syntax: 'set-overload-bit', modes: R, help: 'Ask the others not to send traffic through this router', run: (s) => void (isis(s).overload = true) },
  { syntax: 'no set-overload-bit', modes: R, help: 'Carry traffic again', run: (s) => void (isis(s).overload = false) },
  { syntax: 'log-adjacency-changes', modes: R, help: 'Log neighbors coming and going (on by default)', run: (s) => void (isis(s).logChanges = true) },
  { syntax: 'no log-adjacency-changes', modes: R, help: 'Do not log them', run: (s) => void (isis(s).logChanges = false) },
  ...([['area-password', 1], ['domain-password', 2]] as const).flatMap(([name, level]): Command[] => [
    { syntax: `${name} <password>`, modes: R, help: `Clear text password in level ${level} link state packets`, run: (s, [p]) => void (isis(s).passwords[level] = p) },
    ...[`no ${name}`, `no ${name} <password>`].map((syntax): Command => ({ syntax, modes: R, help: 'No password', run: (s) => void delete isis(s).passwords[level] })),
  ]),
  { syntax: 'authentication mode <mode>', modes: R, help: 'md5 or text, for both levels', choices: ['md5', 'text'], run: (s, [m]) => authentication(s, 0, { mode: authMode(m) }) },
  { syntax: 'authentication mode <mode> <level>', modes: R, help: 'For one level', run: (s, [m, l]) => authentication(s, oneLevel(l), { mode: authMode(m) }) },
  { syntax: 'no authentication mode <mode>', modes: R, help: 'No authentication mode', run: (s) => authentication(s, 0, { mode: undefined }) },
  { syntax: 'no authentication mode <mode> <level>', modes: R, help: 'For one level', run: (s, [, l]) => authentication(s, oneLevel(l), { mode: undefined }) },
  { syntax: 'authentication key-chain <chain>', modes: R, help: 'The keys, for both levels', run: (s, [c]) => authentication(s, 0, { keyChain: c }) },
  { syntax: 'authentication key-chain <chain> <level>', modes: R, help: 'The keys, for one level', run: (s, [c, l]) => authentication(s, oneLevel(l), { keyChain: c }) },
  { syntax: 'no authentication key-chain <chain>', modes: R, help: 'No keys', run: (s) => authentication(s, 0, { keyChain: undefined }) },
  { syntax: 'no authentication key-chain <chain> <level>', modes: R, help: 'No keys, for one level', run: (s, [, l]) => authentication(s, oneLevel(l), { keyChain: undefined }) },
  ...passiveCommands(R, (s) => isis(s).passive),
  ...redistributeCommands(R, 'isis', (s) => isis(s).ip),
  { syntax: 'redistribute isis ip level-2 into level-1', modes: R, help: 'Let level 2 routes into the area (route leaking)', run: (s) => void (isis(s).leak = {}) },
  { syntax: 'redistribute isis ip level-2 into level-1 distribute-list <acl>', modes: R, help: 'Those an access list permits', run: (s, [a]) => void (isis(s).leak = { list: a! }) },
  { syntax: 'redistribute isis ip level-2 into level-1 route-map <name>', modes: R, help: 'Those a route map permits', run: (s, [m]) => void (isis(s).leak = { map: m! }) },
  ...['', ' distribute-list <acl>', ' route-map <name>'].map((tail): Command => ({ syntax: `no redistribute isis ip level-2 into level-1${tail}`, modes: R, help: 'Level 1 gets a default route only', run: (s) => void (isis(s).leak = undefined) })),
  { syntax: 'summary-address <network> <mask>', modes: R, help: 'One prefix instead of its parts, in level 2', run: (s, [n, m]) => summary(isis(s).ip, four(n!, m!), true) },
  { syntax: 'summary-address <network> <mask> <level>', modes: R, help: 'In these levels', choices: Object.keys(LEVEL), run: (s, [n, m, l]) => summary(isis(s).ip, four(n!, m!, l), true) },
  ...['', ' <level>'].map((tail): Command => ({ syntax: `no summary-address <network> <mask>${tail}`, modes: R, help: 'Advertise the parts again', run: (s, [n, m]) => summary(isis(s).ip, four(n!, m!), false) })),
  ...familyCommands(R, (s) => isis(s).ip),

  // ---- IPv6
  ...['address-family ipv6', 'address-family ipv6 unicast'].map((syntax): Command => ({ syntax, modes: R, help: 'What concerns IPv6 only', run: (s) => void (s.mode = 'config-router-isis-af') })),
  ...['no address-family ipv6', 'no address-family ipv6 unicast'].map((syntax): Command => ({ syntax, modes: R, help: 'Back to the defaults for IPv6', run: (s) => {
    Object.assign(isis(s).ip6, { defaultOriginate: false, distance: ISIS_AD, summaries: [] });
    isis(s).ip6.redistribute.clear();
    isis(s).multiTopology = false;
  } })),
  { syntax: 'exit-address-family', modes: AF, help: 'Back to the process', run: (s) => void (s.mode = 'config-router-isis') },
  { syntax: 'multi-topology', modes: AF, help: 'Compute IPv6 paths apart from IPv4', run: (s) => {
    if (isis(s).style === 'narrow') throw new Error('Multi-topology needs metric-style wide or transition');
    isis(s).multiTopology = true;
  } },
  { syntax: 'no multi-topology', modes: AF, help: 'One topology for both', run: (s) => void (isis(s).multiTopology = false) },
  { syntax: 'summary-prefix <prefix>', modes: AF, help: 'One prefix instead of its parts, in level 2', run: (s, [x]) => summary(isis(s).ip6, six(x!), true) },
  { syntax: 'summary-prefix <prefix> <level>', modes: AF, help: 'In these levels', choices: Object.keys(LEVEL), run: (s, [x, l]) => summary(isis(s).ip6, six(x!, l), true) },
  ...['', ' <level>'].map((tail): Command => ({ syntax: `no summary-prefix <prefix>${tail}`, modes: AF, help: 'Advertise the parts again', run: (s, [x]) => summary(isis(s).ip6, six(x!), false) })),
  ...redistributeCommands(AF, 'isis', (s) => isis(s).ip6),
  ...familyCommands(AF, (s) => isis(s).ip6),

  // ---- interfaces
  ...bothForms('ip router isis', IF_MODES, 'IS-IS for IPv4 on this interface', (s, t) => join(s, 'ip', t)),
  ...bothForms('no ip router isis', IF_MODES, 'No IS-IS for IPv4 here', (s) => change(s, { ip: undefined })),
  ...bothForms('ipv6 router isis', IF_MODES, 'IS-IS for IPv6 on this interface', (s, t) => join(s, 'ipv6', t)),
  ...bothForms('no ipv6 router isis', IF_MODES, 'No IS-IS for IPv6 here', (s) => change(s, { ipv6: undefined })),
  { syntax: 'isis circuit-type <type>', modes: IF_MODES, help: 'Levels of the neighbors here', choices: ['level-1', 'level-1-2', 'level-2-only'], run: (s, [t]) => {
    const circuit = (['level-1', 'level-1-2', 'level-2-only'] as const).find((x) => x === t!.toLowerCase());
    if (!circuit) throw wrong(t);
    change(s, { circuit: circuit === 'level-1-2' ? undefined : circuit });
  } },
  ...['no isis circuit-type', 'no isis circuit-type <type>'].map((syntax): Command => ({ syntax, modes: IF_MODES, help: 'Both levels', run: (s) => change(s, { circuit: undefined }) })),
  ...levelled('isis metric', '1-16777214', 'Metric of the link (default 10)', 'metric', 16_777_214),
  ...levelled('isis priority', '0-127', 'Highest becomes the designated system of the LAN (default 64)', 'priority', 127),
  { syntax: 'isis hello-interval <seconds>', modes: IF_MODES, help: 'Time between hellos (default 10)', run: (s, [n]) => change(s, { hello: int(n, 1, 65_535) }) },
  ...['no isis hello-interval', 'no isis hello-interval <seconds>'].map((syntax): Command => ({ syntax, modes: IF_MODES, help: '10 seconds', run: (s) => change(s, { hello: undefined }) })),
  { syntax: 'isis hello-multiplier <n>', modes: IF_MODES, help: 'Hellos that may be missed (default 3)', run: (s, [n]) => change(s, { multiplier: int(n, 3, 1000) }) },
  ...['no isis hello-multiplier', 'no isis hello-multiplier <n>'].map((syntax): Command => ({ syntax, modes: IF_MODES, help: '3', run: (s) => change(s, { multiplier: undefined }) })),
  { syntax: 'isis network point-to-point', modes: IF_MODES, help: 'Two routers only on this link: no designated system', run: (s) => change(s, { pointToPoint: true }) },
  { syntax: 'no isis network point-to-point', modes: IF_MODES, help: 'A LAN again', run: (s) => change(s, { pointToPoint: undefined }) },
  { syntax: 'isis password <password>', modes: IF_MODES, help: 'Clear text password in hellos', run: (s, [p]) => change(s, { password: p }) },
  ...['no isis password', 'no isis password <password>'].map((syntax): Command => ({ syntax, modes: IF_MODES, help: 'No password', run: (s) => change(s, { password: undefined }) })),
  { syntax: 'isis authentication mode <mode>', modes: IF_MODES, help: 'md5 or text, in hellos', choices: ['md5', 'text'], run: (s, [m]) => change(s, { authMode: authMode(m) }) },
  ...['no isis authentication mode', 'no isis authentication mode <mode>'].map((syntax): Command => ({ syntax, modes: IF_MODES, help: 'No authentication mode', run: (s) => change(s, { authMode: undefined }) })),
  { syntax: 'isis authentication key-chain <chain>', modes: IF_MODES, help: 'The keys for hellos', run: (s, [c]) => change(s, { keyChain: c }) },
  ...['no isis authentication key-chain', 'no isis authentication key-chain <chain>'].map((syntax): Command => ({ syntax, modes: IF_MODES, help: 'No keys', run: (s) => change(s, { keyChain: undefined }) })),
  { syntax: 'no isis hello padding', modes: IF_MODES, help: 'Short hellos: an MTU mismatch goes unnoticed', run: (s) => change(s, { noPadding: true }) },
  { syntax: 'isis hello padding', modes: IF_MODES, help: 'Pad hellos to the MTU (default)', run: (s) => change(s, { noPadding: undefined }) },

  // ---- show and clear
  { syntax: 'show isis neighbors', modes: EXEC, help: 'IS-IS adjacencies', run: (s) => each(s, (p) => p.showNeighbors()) },
  { syntax: 'show isis neighbors detail', modes: EXEC, help: 'With areas and addresses', run: (s) => each(s, (p) => p.showNeighbors(true)) },
  { syntax: 'show isis database', modes: EXEC, help: 'Link state database', run: (s) => each(s, (p) => p.showDatabase()) },
  ...['detail', 'verbose'].map((w): Command => ({ syntax: `show isis database ${w}`, modes: EXEC, help: 'With what is in every link state packet', run: (s) => each(s, (p) => p.showDatabase(true)) })),
  ...([1, 2] as const).flatMap((l): Command[] => [
    { syntax: `show isis database level-${l}`, modes: EXEC, help: `Level ${l} only`, run: (s) => each(s, (p) => p.showDatabase(false, undefined, [l])) },
    { syntax: `show isis database level-${l} detail`, modes: EXEC, help: `Level ${l}, in full`, run: (s) => each(s, (p) => p.showDatabase(true, undefined, [l])) },
  ]),
  { syntax: 'show isis database <lsp-id>', modes: EXEC, help: 'One link state packet, as R1.00-00', run: (s, [id]) => each(s, (p) => p.showDatabase(true, id)) },
  { syntax: 'show isis topology', modes: EXEC, help: 'Shortest paths to every router', run: (s) => each(s, (p) => p.showTopology()) },
  { syntax: 'show isis ipv6 topology', modes: EXEC, help: 'Shortest paths for IPv6', run: (s) => each(s, (p) => p.showTopology(true)) },
  { syntax: 'show isis hostname', modes: EXEC, help: 'Names behind the system IDs', run: (s) => each(s, (p) => p.showHostnames()) },
  { syntax: 'show isis spf-log', modes: EXEC, help: 'Shortest path runs', run: (s) => each(s, (p) => p.showSpfLog()) },
  { syntax: 'show clns neighbors', modes: EXEC, help: 'Neighbors with their hardware addresses', run: (s) => each(s, (p) => p.showClns()) },
  { syntax: 'show clns protocol', modes: EXEC, help: 'IS-IS processes', run: (s) => each(s, (p) => p.showProtocol()) },
  { syntax: 'show clns interface', modes: EXEC, help: 'Interfaces and their IS-IS settings', run: (s) => showInterfaces(requireL3(s)) },
  { syntax: 'show clns interface <name...>', modes: EXEC, help: 'One interface', run: (s, [n]) => showInterfaces(requireL3(s), requireL3(s).iface(n!)) },
  { syntax: 'clear isis *', modes: ['privileged'], help: 'Start IS-IS again', run: (s) => all(s).forEach((p) => p.reset()) },
];

function showInterfaces(d: L3Device, only?: Interface): string {
  return d.interfaces.filter((i) => !only || i === only).flatMap((i) => {
    const p = d.contextOf(i).isis;
    const runs = [...p.values()].filter((x) => x.runs(i) || x.passive.has(i));
    return [`${i.name} is ${i.isUp ? 'up' : 'down'}, line protocol is ${i.isUp ? 'up' : 'down'}`, ...(runs.length ? runs.flatMap((x) => x.showInterface(i)) : ['  CLNS protocol processing disabled'])];
  }).join('\n');
}

export function isisConfig(d: L3Device): string[] {
  return [...[...d.isis.values()].flatMap((p) => p.config()), ...([...d.vrfs.values()] as Vrf[]).flatMap((v) => [...v.isis.values()].flatMap((p) => p.config(v.vrfName)))];
}

export function isisInterfaceConfig(i: Interface): string[] {
  const c = i.isis;
  if (!c) return [];
  const tag = (t: string) => (t ? ` ${t}` : '');
  const levels = (key: 'metric' | 'priority') => ([0, 1, 2] as const).flatMap((l) => (c[key]?.[l] === undefined ? [] : [` isis ${key} ${c[key]![l]}${l ? ` level-${l}` : ''}`]));
  return [
    ...(c.ip !== undefined ? [` ip router isis${tag(c.ip)}`] : []),
    ...(c.ipv6 !== undefined ? [` ipv6 router isis${tag(c.ipv6)}`] : []),
    ...(c.circuit ? [` isis circuit-type ${c.circuit}`] : []),
    ...(c.pointToPoint ? [' isis network point-to-point'] : []),
    ...levels('metric'), ...levels('priority'),
    ...(c.hello !== undefined ? [` isis hello-interval ${c.hello}`] : []),
    ...(c.multiplier !== undefined ? [` isis hello-multiplier ${c.multiplier}`] : []),
    ...(c.password !== undefined ? [` isis password ${c.password}`] : []),
    ...(c.authMode ? [` isis authentication mode ${c.authMode}`] : []),
    ...(c.keyChain !== undefined ? [` isis authentication key-chain ${c.keyChain}`] : []),
    ...(c.noPadding ? [' no isis hello padding'] : []),
  ];
}
