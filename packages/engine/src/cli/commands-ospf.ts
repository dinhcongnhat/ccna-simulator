import { ipToInt, isValidIp, networkAddress, parsePrefix, prefixToMask } from '../core/addressing';
import { parseIpv6Prefix } from '../core/ipv6';
import type { InterfaceOspfConfig } from '../devices/device';
import {
  OspfProcess,
  parseArea,
  showIpOspf,
  showOspfDatabase,
  showOspfInterface,
  showOspfInterfaceBrief,
  showOspfNeighbor,
  showVirtualLinks,
  type OspfArea,
} from '../routing/ospf';
import { ospfBorderRouters, ospfDatabaseDetail, ospfNeighborDetail } from './commands-extra';
import { distributeCommands, redistributeCommands } from './commands-routing';
import { knobs } from './kept';
import { EXEC, IF_MODES, INVALID, abbrev, iface, int, ip, requireL3, requireRouting, wrong, type Command, type Mode, type Session } from './common';

function proc(s: Session): OspfProcess {
  return s.currentOspf!;
}

export function area(text: string | undefined): number {
  if (!text || !(/^\d+$/.test(text) || isValidIp(text))) throw new Error(INVALID);
  return parseArea(text);
}

function setOspf(s: Session, patch: Partial<InterfaceOspfConfig>): void {
  const i = iface(s);
  i.ospf = { ...i.ospf, ...patch };
  for (const k of Object.keys(patch) as (keyof InterfaceOspfConfig)[]) if (patch[k] === undefined) delete i.ospf[k];
}

function processes(s: Session): OspfProcess[] {
  const d = requireL3(s);
  return [d, ...d.vrfs.values()].flatMap((r) => [...r.ospf.values()]).filter((p) => only === undefined || p.pid === only);
}

/** The database, only what one router says. */
function databaseOf(s: Session, router?: string): string {
  const now = s.device.network?.scheduler.now ?? 0;
  return processes(s).map((p) => showOspfDatabase(p, now, router ?? p.routerId)).join('\n');
}

/** `area <n> ...` changes on the process. */
const areaCommand = (syntax: string, help: string, run: (a: OspfArea, args: string[], s: Session, id: number) => void, negated?: (a: OspfArea, args: string[]) => void): Command[] => [
  { syntax: `area <area> ${syntax}`, modes: R, help, run: (s, [a, ...args]) => run(proc(s).area(area(a)), args, s, area(a)) },
  ...(negated ? [{ syntax: `no area <area> ${syntax}`, modes: R, help: `Undo: ${help}`, run: (s: Session, [a, ...args]: string[]) => negated(proc(s).area(area(a)), args) } as Command] : []),
];

function special(a: OspfArea, id: number, type: 'stub' | 'nssa', patch: Partial<OspfArea> = {}): void {
  if (id === 0) throw new Error('OSPF: Backbone can not be configured as stub area or NSSA');
  Object.assign(a, { type, noSummary: false, nssaDefault: false }, patch);
}
const plain = (a: OspfArea) => void Object.assign(a, { type: 'normal', noSummary: false, nssaDefault: false });

function range(a: OspfArea, [net, mask]: string[], advertise: boolean): void {
  const prefix = parsePrefix(mask!);
  const network = networkAddress(ip(net), prefix);
  a.ranges = [...a.ranges.filter((r) => r.network !== network || r.prefix !== prefix), { network, prefix, advertise }];
}

const R: Mode[] = ['config-router', 'config-rtr'];
const split = (t: string | undefined) => (t ?? '').trim().split(/\s+/).filter(Boolean);

function defaultInfo(s: Session, rest: string): void {
  const w = split(rest);
  const o: OspfProcess['defaultOptions'] = {};
  let always = false;
  for (let k = 0; k < w.length; ) {
    const word = w[k++]!;
    if (abbrev(word, 'always') && word.length > 1) always = true;
    else if (word.toLowerCase() === 'metric') o.metric = int(w[k++], 0, 16777214);
    else if (abbrev(word, 'metric-type') && word.length > 6) o.metricType = int(w[k++], 1, 2) as 1 | 2;
    else if (abbrev(word, 'route-map') && w[k]) o.routeMap = w[k++]!;
    else throw wrong(word);
  }
  Object.assign(proc(s), { defaultOriginate: true, defaultAlways: always, defaultOptions: o });
}

function summaryAddress(s: Session, network: string, prefix: number, rest: string | undefined, remove = false): void {
  const p = proc(s);
  p.summaryAddresses = p.summaryAddresses.filter((x) => x.network !== network || x.prefix !== prefix);
  if (remove) return;
  const w = split(rest);
  const hide = abbrev(w[0], 'not-advertise');
  if (w.length && !hide && !(abbrev(w[0], 'tag') && w[1])) throw wrong(w[0]!);
  p.summaryAddresses.push({ network, prefix, advertise: !hide, ...(!hide && w.length ? { tag: int(w[1], 0, 4294967295) } : {}) });
}
const net4 = (n: string | undefined, m: string | undefined): [string, number] => [networkAddress(ip(n), parsePrefix(ip(m))), parsePrefix(ip(m))];
const net6 = (t: string | undefined): [string, number] => {
  const { address, prefix } = parseIpv6Prefix(t!);
  return [networkAddress(address, prefix), prefix];
};

function maxMetric(s: Session, rest?: string): void {
  const w = split(rest);
  const m: NonNullable<OspfProcess['maxMetric']> = {};
  for (let k = 0; k < w.length; ) {
    const word = w[k++]!;
    if (abbrev(word, 'on-startup')) m.onStartup = abbrev(w[k], 'wait-for-bgp') ? (k++, 600) : int(w[k++], 5, 86400);
    else if (abbrev(word, 'include-stub')) m.includeStub = true;
    else if (abbrev(word, 'external-lsa')) m.external = true;
    else if (abbrev(word, 'summary-lsa')) m.summary = true;
    else throw wrong(word);
  }
  proc(s).maxMetric = m;
}

function distances(s: Session, rest: string): void {
  const w = split(rest);
  const d = { ...proc(s).distances };
  if (!w.length || w.length % 2) throw new Error('Incomplete command.');
  for (let k = 0; k < w.length; k += 2) {
    const name = abbrev(w[k], 'external') ? 'external' : w[k]!.length > 5 && abbrev(w[k], 'inter-area') ? 'inter' : w[k]!.length > 5 && abbrev(w[k], 'intra-area') ? 'intra' : undefined;
    if (!name) throw wrong(w[k]!);
    d[name] = int(w[k + 1], 1, 255);
  }
  proc(s).distances = d;
}

function neighbor(s: Session, address: string | undefined, rest?: string): void {
  const w = split(rest);
  const o: { cost?: number; priority?: number } = {};
  for (let k = 0; k < w.length; ) {
    const word = w[k++]!;
    if (abbrev(word, 'cost')) o.cost = int(w[k++], 1, 65535);
    else if (abbrev(word, 'priority')) o.priority = int(w[k++], 0, 255);
    else if (abbrev(word, 'poll-interval')) int(w[k++], 0, 4294967295);
    else throw wrong(word);
  }
  proc(s).statics.set(ip(address), o);
}

/** `show ip ospf 1 ...`: the same outputs for one process. */
let only: number | undefined;

/** Keys are 32 hexadecimal digits for MD5; the SPI (at least 256) names the key at both ends. */
export function ipsecKey(spi: string | undefined, key: string | undefined): { id: number; key: string } {
  if (!/^[\da-f]{32}$/i.test(key ?? '')) throw new Error('OSPFv3: Key must be 32 hex digits');
  return { id: int(spi, 256, 4294967295), key: key!.toLowerCase() };
}

function range6(a: OspfArea, [text]: string[], advertise: boolean): void {
  const { address, prefix } = parseIpv6Prefix(text!);
  const network = networkAddress(address, prefix);
  a.ranges = [...a.ranges.filter((r) => r.network !== network || r.prefix !== prefix), { network, prefix, advertise }];
}
function dropRange6(a: OspfArea, [text]: string[]): void {
  const { address, prefix } = parseIpv6Prefix(text!);
  a.ranges = a.ranges.filter((r) => r.network !== networkAddress(address, prefix) || r.prefix !== prefix);
}

/** OSPFv2: `router ospf`, interface settings, and the show and clear commands. */
export const OSPF_COMMANDS: Command[] = [
  { syntax: 'router ospf <pid>', modes: ['config', 'config-router', 'config-router-rip', 'config-router-eigrp', 'config-router-bgp', 'config-router-isis', 'config-route-map'], help: 'Start an OSPF routing process', run: (s, [pid]) => {
    s.currentOspf = requireRouting(s).ospfProcess(int(pid, 1, 65535));
    s.mode = 'config-router';
  } },
  { syntax: 'no router ospf <pid>', modes: ['config'], help: 'Remove an OSPF process', run: (s, [pid]) => {
    const r = requireL3(s);
    const p = r.ospf.get(int(pid, 1, 65535));
    p?.reset();
    r.ospf.delete(int(pid, 1, 65535));
  } },
  { syntax: 'router-id <ip>', modes: R, help: 'Set the OSPF router ID', run: (s, [rid]) => proc(s).setRouterId(ip(rid)) },
  { syntax: 'no router-id', modes: R, help: 'Choose the router ID automatically', run: (s) => proc(s).setRouterId(undefined) },
  { syntax: 'network <ip> <wildcard> area <area>', modes: ['config-router'], help: 'Enable OSPF on interfaces matching the address and wildcard', run: (s, [addr, wc, a]) => {
    const p = proc(s);
    const st = { address: ip(addr), wildcard: ip(wc), area: area(a) };
    const old = p.networks.find((n) => n.address === st.address && n.wildcard === st.wildcard);
    if (!old) p.networks.push(st);
    else if (old.area !== st.area) {
      // The same statement with another area moves the network: the last command wins.
      const bits = 32 - Math.log2(ipToInt(st.wildcard) + 1);
      s.device.log.push(`%OSPF-6-AREACHG: ${st.address}${Number.isInteger(bits) ? `/${bits}` : ` ${st.wildcard}`} changed from area ${old.area} to area ${st.area}`);
      old.area = st.area;
    }
  } },
  { syntax: 'no network <ip> <wildcard> area <area>', modes: ['config-router'], help: 'Remove a network statement', run: (s, [addr, wc]) => {
    const p = proc(s);
    const k = p.networks.findIndex((n) => n.address === addr && n.wildcard === wc);
    if (k >= 0) p.networks.splice(k, 1);
  } },
  { syntax: 'passive-interface <name...>', modes: R, help: 'Advertise the network but send no hellos (or "default")', run: (s, [name]) => {
    const p = proc(s);
    if (abbrev(name, 'default')) {
      p.passiveDefault = true;
      p.active.clear();
      return;
    }
    const n = s.device.iface(name!).name.toLowerCase();
    if (p.passiveDefault) p.active.delete(n);
    else p.passive.add(n);
  } },
  { syntax: 'no passive-interface <name...>', modes: R, help: 'Send hellos on the interface again', run: (s, [name]) => {
    const p = proc(s);
    if (abbrev(name, 'default')) {
      p.passiveDefault = false;
      p.passive.clear();
      return;
    }
    const n = s.device.iface(name!).name.toLowerCase();
    if (p.passiveDefault) p.active.add(n);
    else p.passive.delete(n);
  } },
  { syntax: 'default-information originate', modes: R, help: 'Advertise our default route into OSPF', run: (s) => defaultInfo(s, '') },
  { syntax: 'default-information originate <options...>', modes: R, help: 'always | metric <n> | metric-type 1|2 | route-map <name>', choices: ['always', 'metric', 'metric-type', 'route-map'], run: (s, [rest]) => defaultInfo(s, rest!) },
  { syntax: 'default-metric <value>', modes: R, help: 'Metric of redistributed routes', run: (s, [m]) => void (proc(s).defaultMetric = int(m, 1, 16777214)) },
  { syntax: 'no default-metric', modes: R, help: 'Metric 20, or 1 for BGP routes', run: (s) => void (proc(s).defaultMetric = undefined) },
  ...redistributeCommands(R, 'ospf', proc),
  { syntax: 'no default-information originate', modes: R, help: 'Stop advertising the default route', run: (s) => void Object.assign(proc(s), { defaultOriginate: false, defaultAlways: false, defaultOptions: {} }) },
  { syntax: 'no default-information originate <options...>', modes: R, help: 'Stop advertising the default route', run: (s) => void Object.assign(proc(s), { defaultOriginate: false, defaultAlways: false, defaultOptions: {} }) },
  { syntax: 'auto-cost reference-bandwidth <mbps>', modes: R, help: 'Bandwidth that gets cost 1, in Mbps', run: (s, [mbps]) => {
    proc(s).referenceBandwidth = int(mbps, 1, 4294967);
    return '% OSPF: Reference bandwidth is changed.\n        Please ensure reference bandwidth is consistent across all routers.';
  } },
  { syntax: 'no auto-cost reference-bandwidth', modes: R, help: 'Back to 100 Mbps', run: (s) => void (proc(s).referenceBandwidth = 100) },

  { syntax: 'maximum-paths <1-32>', modes: R, help: 'Forward packets over multiple paths', run: (s, [n]) => void (proc(s).maximumPaths = int(n, 1, 32)) },
  { syntax: 'no maximum-paths', modes: R, help: 'Four paths', run: (s) => void (proc(s).maximumPaths = 4) },

  // Areas
  ...areaCommand('stub', 'Stub area: no external routes, a default route instead', (a, _, _s, id) => special(a, id, 'stub'), plain),
  ...areaCommand('stub no-summary', 'Totally stubby area: only a default route comes in', (a, _, _s, id) => special(a, id, 'stub', { noSummary: true }), (a) => void (a.noSummary = false)),
  ...areaCommand('nssa', 'Not-so-stubby area: external routes may start here', (a, _, _s, id) => special(a, id, 'nssa'), plain),
  ...areaCommand('nssa no-summary', 'Totally NSSA: only a default route comes in', (a, _, _s, id) => special(a, id, 'nssa', { noSummary: true }), (a) => void (a.noSummary = false)),
  ...areaCommand('nssa default-information-originate', 'NSSA with a default route from the border router', (a, _, _s, id) => special(a, id, 'nssa', { nssaDefault: true }), (a) => void (a.nssaDefault = false)),
  ...areaCommand('default-cost <0-16777215>', 'Metric of the default route sent into a stub area', (a, [c]) => void (a.defaultCost = int(c, 0, 16777215)), (a) => void (a.defaultCost = undefined)),
  { syntax: 'no area <area> default-cost', modes: R, help: 'Metric 1', run: (s, [a]) => void (proc(s).area(area(a)).defaultCost = undefined) },
  ...areaCommand('range <prefix>', 'IPv6: summarize routes between areas', (a, args) => range6(a, args, true), (a, args) => dropRange6(a, args)),
  ...areaCommand('range <prefix> not-advertise', 'IPv6: hide these networks from other areas', (a, args) => range6(a, args, false), (a, args) => range6(a, args, true)),
  ...areaCommand('virtual-link <router-id>', 'Reach the backbone across this area', (a, [rid], _s, id) => {
    if (id === 0 || a.type !== 'normal') throw new Error('OSPF: Virtual link transit area must be neither the backbone nor a stub area');
    if (!a.virtualLinks.includes(ip(rid))) a.virtualLinks.push(ip(rid));
  }, (a, [rid]) => void (a.virtualLinks = a.virtualLinks.filter((x) => x !== rid))),
  ...areaCommand('authentication ipsec spi <spi> md5 <key>', 'IPv6: authenticate the area with IPsec', (a, [spi, key]) => void (a.ipsec = ipsecKey(spi, key)), (a) => void (a.ipsec = undefined)),
  { syntax: 'distance <1-255>', modes: R, help: 'Administrative distance', run: (s, [n]) => void (proc(s).distance = int(n, 1, 255)) },
  { syntax: 'no distance', modes: R, help: 'Back to 110', run: (s) => void (proc(s).distance = 110) },
  ...areaCommand('range <ip> <mask>', 'Summarize routes between areas', (a, args) => range(a, args, true), (a, [net, mask]) => void (a.ranges = a.ranges.filter((r) => r.network !== net || r.prefix !== parsePrefix(mask!)))),
  ...areaCommand('range <ip> <mask> not-advertise', 'Hide these networks from other areas', (a, args) => range(a, args, false), (a, args) => range(a, args, true)),
  ...areaCommand('authentication', 'Simple password authentication in the area', (a) => void (a.auth = 'simple'), (a) => void (a.auth = undefined)),
  ...areaCommand('authentication message-digest', 'Message digest authentication in the area', (a) => void (a.auth = 'message-digest'), (a) => void (a.auth = undefined)),

  ...areaCommand('nssa no-redistribution', 'NSSA that hears nothing this border router redistributes', (a, _, _s, id) => special(a, id, 'nssa', { noRedistribution: true }), (a) => void (a.noRedistribution = false)),
  ...areaCommand('filter-list prefix <name> <direction>', 'Filter the networks that pass between areas', (a, [n, d]) => void (abbrev(d, 'in') ? (a.filterIn = n) : abbrev(d, 'out') ? (a.filterOut = n) : (() => { throw wrong(d!); })()), (a, [, d]) => void (abbrev(d, 'in') ? (a.filterIn = undefined) : (a.filterOut = undefined))),
  { syntax: 'summary-address <ip> <mask>', modes: ['config-router'], help: 'Summarize redistributed routes', run: (s, [n, m]) => summaryAddress(s, ...net4(n, m), '') },
  { syntax: 'summary-address <ip> <mask> <options...>', modes: ['config-router'], help: 'not-advertise | tag <n>', choices: ['not-advertise', 'tag'], run: (s, [n, m, rest]) => summaryAddress(s, ...net4(n, m), rest) },
  { syntax: 'no summary-address <ip> <mask>', modes: ['config-router'], help: 'Advertise the parts again', run: (s, [n, m]) => summaryAddress(s, ...net4(n, m), '', true) },
  { syntax: 'summary-prefix <prefix>', modes: ['config-rtr'], help: 'Summarize redistributed routes', run: (s, [n]) => summaryAddress(s, ...net6(n), '') },
  { syntax: 'summary-prefix <prefix> <options...>', modes: ['config-rtr'], help: 'not-advertise | tag <n>', choices: ['not-advertise', 'tag'], run: (s, [n, rest]) => summaryAddress(s, ...net6(n), rest) },
  { syntax: 'no summary-prefix <prefix>', modes: ['config-rtr'], help: 'Advertise the parts again', run: (s, [n]) => summaryAddress(s, ...net6(n), '', true) },
  ...distributeCommands(R, (s) => proc(s).filters),
  { syntax: 'distance ospf <options...>', modes: R, help: 'external | inter-area | intra-area, each with its distance', choices: ['external', 'inter-area', 'intra-area'], run: (s, [rest]) => distances(s, rest!) },
  { syntax: 'no distance ospf', modes: R, help: 'One distance for every kind of route', run: (s) => void (proc(s).distances = {}) },
  { syntax: 'max-metric router-lsa', modes: R, help: 'Be the last way through for other routers', run: (s) => maxMetric(s) },
  { syntax: 'max-metric router-lsa <options...>', modes: R, help: 'on-startup <seconds> | include-stub | external-lsa | summary-lsa', choices: ['on-startup', 'include-stub', 'external-lsa', 'summary-lsa'], run: (s, [rest]) => maxMetric(s, rest) },
  { syntax: 'no max-metric router-lsa', modes: R, help: 'Normal costs', run: (s) => void (proc(s).maxMetric = undefined) },
  { syntax: 'neighbor <ip>', modes: ['config-router'], help: 'A neighbor on a network without broadcast', run: (s, [n]) => neighbor(s, n) },
  { syntax: 'neighbor <ip> <options...>', modes: ['config-router'], help: 'cost | poll-interval | priority', choices: ['cost', 'poll-interval', 'priority'], run: (s, [n, rest]) => neighbor(s, n, rest) },
  { syntax: 'no neighbor <ip>', modes: ['config-router'], help: 'Remove the neighbor', run: (s, [n]) => void proc(s).statics.delete(ip(n)) },
  { syntax: 'shutdown', modes: R, help: 'Stop this process; the configuration stays', run: (s) => {
    proc(s).reset();
    proc(s).shutdown = true;
  } },
  { syntax: 'no shutdown', modes: R, help: 'Start this process', run: (s) => void (proc(s).shutdown = false) },
  { syntax: 'prefix-suppression', modes: R, help: 'Do not announce the networks of links between routers', run: (s) => void (proc(s).prefixSuppression = true) },
  { syntax: 'no prefix-suppression', modes: R, help: 'Announce every network', run: (s) => void (proc(s).prefixSuppression = false) },
  { syntax: 'log-adjacency-changes', modes: R, help: 'Log neighbors coming and going (on by default)', run: (s) => void (proc(s).logChanges = true) },
  { syntax: 'log-adjacency-changes detail', modes: R, help: 'Log every change of state', run: (s) => void (proc(s).logChanges = 'detail') },
  { syntax: 'no log-adjacency-changes', modes: R, help: 'Do not log them', run: (s) => void (proc(s).logChanges = false) },
  ...knobs([
    { syntax: 'timers throttle spf <1-600000> <1-600000> <1-600000>', modes: R, help: 'Delay between route calculations, in ms' },
    { syntax: 'timers throttle lsa <0-600000> <1-600000> <1-600000>', modes: R, help: 'Delay between LSAs, in ms' },
    { syntax: 'timers lsa arrival <0-600000>', modes: R, help: 'Shortest time between two copies of an LSA, in ms' },
    { syntax: 'timers pacing flood <5-100>', modes: R, help: 'Time between flooded packets, in ms' },
    { syntax: 'max-lsa <1-4294967294>', modes: R, help: 'Most LSAs taken from others' },
    { syntax: 'nsf', modes: R, help: 'Keep forwarding while the process restarts' },
    { syntax: 'nsf <cisco|ietf>', modes: R, help: 'Keep forwarding while the process restarts', key: 1 },
    { syntax: 'nsr', modes: R, help: 'Hand the process to a standby supervisor' },
    { syntax: 'ispf', modes: R, help: 'Recalculate only the changed part of the tree' },
    { syntax: 'ttl-security all-interfaces', modes: R, help: 'Only believe packets sent with TTL 255' },
    { syntax: 'compatible rfc1583', modes: R, help: 'Choose external paths as RFC 1583 says', on: true },
    { syntax: 'traffic-share min across-interfaces', modes: R, help: 'Use only the cheapest of the paths' },
    { syntax: 'fast-reroute per-prefix enable prefix-priority <low|high>', modes: R, help: 'Keep a loop-free backup path' },
    { syntax: 'mpls ldp sync', modes: R, help: 'Wait for LDP before using a link' },
    { syntax: 'mpls ldp autoconfig', modes: R, help: 'Run LDP wherever OSPF runs' },
    { syntax: 'capability vrf-lite', modes: R, help: 'Skip the provider edge checks in a VRF' },
    { syntax: 'snmp-server context <name>', modes: R, help: 'SNMP context' },
    { syntax: 'ip ospf demand-circuit', modes: IF_MODES, help: 'Stay quiet once the neighbors agree' },
    { syntax: 'ip ospf flood-reduction', modes: IF_MODES, help: 'Do not repeat LSAs that did not change' },
    { syntax: 'ip ospf ttl-security hops <1-254>', modes: IF_MODES, help: 'How far a neighbor may be' },
    { syntax: 'ip ospf resync-timeout <1-65535>', modes: IF_MODES, help: 'Time to resynchronise after a restart' },
  ]),

  // Interface settings
  { syntax: 'ip ospf mtu-ignore', modes: IF_MODES, help: 'Exchange databases even when the MTUs differ', run: (s) => setOspf(s, { mtuIgnore: true }) },
  { syntax: 'no ip ospf mtu-ignore', modes: IF_MODES, help: 'The MTUs must agree', run: (s) => setOspf(s, { mtuIgnore: undefined }) },
  { syntax: 'ip ospf retransmit-interval <1-65535>', modes: IF_MODES, help: 'Seconds between retransmissions', run: (s, [n]) => setOspf(s, { retransmit: int(n, 1, 65535) }) },
  { syntax: 'no ip ospf retransmit-interval', modes: IF_MODES, help: 'Five seconds', run: (s) => setOspf(s, { retransmit: undefined }) },
  { syntax: 'ip ospf transmit-delay <1-65535>', modes: IF_MODES, help: 'Seconds added to the age of LSAs sent here', run: (s, [n]) => setOspf(s, { transmitDelay: int(n, 1, 65535) }) },
  { syntax: 'no ip ospf transmit-delay', modes: IF_MODES, help: 'One second', run: (s) => setOspf(s, { transmitDelay: undefined }) },
  { syntax: 'ip ospf database-filter all out', modes: IF_MODES, help: 'Send no LSAs out of this interface', run: (s) => setOspf(s, { databaseFilter: true }) },
  { syntax: 'no ip ospf database-filter all out', modes: IF_MODES, help: 'Flood here again', run: (s) => setOspf(s, { databaseFilter: undefined }) },
  { syntax: 'ip ospf prefix-suppression', modes: IF_MODES, help: 'Do not announce the network of this link', run: (s) => setOspf(s, { prefixSuppression: true }) },
  { syntax: 'ip ospf prefix-suppression disable', modes: IF_MODES, help: 'Announce it whatever the process says', run: (s) => setOspf(s, { prefixSuppression: false }) },
  { syntax: 'no ip ospf prefix-suppression', modes: IF_MODES, help: 'As the process says', run: (s) => setOspf(s, { prefixSuppression: undefined }) },
  { syntax: 'ip ospf authentication', modes: IF_MODES, help: 'Simple password authentication', run: (s) => setOspf(s, { auth: 'simple' }) },
  { syntax: 'ip ospf authentication <type>', modes: IF_MODES, help: 'message-digest | null', choices: ['message-digest', 'null'], run: (s, [t]) => {
    if (abbrev(t, 'message-digest')) setOspf(s, { auth: 'message-digest', keyChain: undefined });
    else if (abbrev(t, 'null')) setOspf(s, { auth: 'null' });
    else throw new Error(INVALID);
  } },
  { syntax: 'no ip ospf authentication', modes: IF_MODES, help: 'As the area says', run: (s) => setOspf(s, { auth: undefined, keyChain: undefined }) },
  { syntax: 'ip ospf authentication key-chain <name>', modes: IF_MODES, help: 'Keys from a key chain', run: (s, [n]) => setOspf(s, { keyChain: n, auth: undefined }) },
  { syntax: 'no ip ospf authentication key-chain', modes: IF_MODES, help: 'As the area says', run: (s) => setOspf(s, { keyChain: undefined }) },
  { syntax: 'ip ospf authentication-key <key>', modes: IF_MODES, help: 'Authentication password (key), up to 8 characters', run: (s, [k]) => {
    setOspf(s, { authKey: k!.slice(0, 8) });
    if (k!.length > 8) return '% OSPF: Warning: The password/key will be truncated to 8 characters';
  } },
  { syntax: 'no ip ospf authentication-key', modes: IF_MODES, help: 'Remove the password', run: (s) => setOspf(s, { authKey: undefined }) },
  { syntax: 'ip ospf message-digest-key <1-255> md5 <key>', modes: IF_MODES, help: 'Message digest authentication key', run: (s, [n, key]) => {
    const id = int(n, 1, 255);
    setOspf(s, { mdKeys: [...(iface(s).ospf?.mdKeys ?? []).filter((k) => k.id !== id), { id, key: key!.slice(0, 16) }] });
  } },
  { syntax: 'no ip ospf message-digest-key <1-255>', modes: IF_MODES, help: 'Remove a key', run: (s, [n]) => {
    const left = (iface(s).ospf?.mdKeys ?? []).filter((k) => k.id !== int(n, 1, 255));
    setOspf(s, { mdKeys: left.length ? left : undefined });
  } },
  { syntax: 'ip ospf <pid> area <area>', modes: IF_MODES, help: 'Enable OSPF on this interface', run: (s, [pid, a]) => {
    const n = int(pid, 1, 65535);
    requireL3(s).ospfProcess(n);
    setOspf(s, { process: { pid: n, area: area(a) } });
  } },
  { syntax: 'no ip ospf <pid> area <area>', modes: IF_MODES, help: 'Disable OSPF on this interface', run: (s) => setOspf(s, { process: undefined }) },
  { syntax: 'ip ospf cost <cost>', modes: IF_MODES, help: 'Interface cost', run: (s, [c]) => setOspf(s, { cost: int(c, 1, 65535) }) },
  { syntax: 'no ip ospf cost', modes: IF_MODES, help: 'Cost from bandwidth', run: (s) => setOspf(s, { cost: undefined }) },
  { syntax: 'ip ospf priority <0-255>', modes: IF_MODES, help: 'DR election priority (0 = never DR)', run: (s, [p]) => setOspf(s, { priority: int(p, 0, 255) }) },
  { syntax: 'no ip ospf priority', modes: IF_MODES, help: 'Priority 1', run: (s) => setOspf(s, { priority: undefined }) },
  { syntax: 'ip ospf hello-interval <seconds>', modes: IF_MODES, help: 'Seconds between hellos', run: (s, [n]) => setOspf(s, { helloInterval: int(n, 1, 65535) }) },
  { syntax: 'no ip ospf hello-interval', modes: IF_MODES, help: 'Hello every 10 seconds', run: (s) => setOspf(s, { helloInterval: undefined }) },
  { syntax: 'ip ospf dead-interval <seconds>', modes: IF_MODES, help: 'Seconds before a silent neighbor is declared down', run: (s, [n]) => setOspf(s, { deadInterval: int(n, 1, 65535), helloMultiplier: undefined }) },
  { syntax: 'ip ospf dead-interval minimal hello-multiplier <3-20>', modes: IF_MODES, help: 'Dead after one second: this many hellos in it', run: (s, [n]) => setOspf(s, { helloMultiplier: int(n, 3, 20), deadInterval: undefined }) },
  { syntax: 'no ip ospf dead-interval', modes: IF_MODES, help: 'Four hello intervals', run: (s) => setOspf(s, { deadInterval: undefined, helloMultiplier: undefined }) },
  { syntax: 'ip ospf network <type>', modes: IF_MODES, help: 'broadcast | non-broadcast | point-to-multipoint | point-to-point', choices: ['broadcast', 'non-broadcast', 'point-to-multipoint', 'point-to-point'], run: (s, [t]) => {
    const type = (['broadcast', 'non-broadcast', 'point-to-multipoint', 'point-to-point'] as const).find((x) => x === t!.toLowerCase() || (abbrev(t, x) && (!x.startsWith('point') || t!.length > 9)));
    if (!type) throw new Error(INVALID);
    setOspf(s, { network: type });
  } },
  { syntax: 'no ip ospf network', modes: IF_MODES, help: 'Network type from the interface', run: (s) => setOspf(s, { network: undefined }) },
  { syntax: 'bandwidth <kbps>', modes: IF_MODES, help: 'Bandwidth in kbps (used for the OSPF cost)', run: (s, [k]) => void (iface(s).bandwidth = int(k, 1, 10_000_000)) },
  { syntax: 'no bandwidth', modes: IF_MODES, help: 'Bandwidth from the port speed', run: (s) => void (iface(s).bandwidth = undefined) },

  // Show and clear
  { syntax: 'show ip ospf <seq>', modes: EXEC, help: 'One process', run: (s, [n]) => {
    const p = processes(s).find((x) => x.pid === int(n, 1, 65535));
    return p ? showIpOspf(p) : `%OSPF: Router process ${n} is not running, please configure a router-id`;
  } },
  { syntax: 'show ip ospf <seq> <rest...>', modes: EXEC, help: 'Any of these outputs for one process', run: (s, [n, rest]) => {
    only = int(n, 1, 65535);
    try {
      return s.execute(`show ip ospf ${rest}`);
    } finally {
      only = undefined;
    }
  } },
  { syntax: 'show ip ospf neighbor <which...>', modes: EXEC, help: 'A neighbor by its router ID, or the neighbors of an interface', run: (s, [which]) => {
    const w = split(which);
    const detail = w.length > 1 && abbrev(w.at(-1), 'detail') && w.pop() !== undefined;
    const text = w.join(' ');
    if (isValidIp(text)) return ospfNeighborDetail(requireL3(s), (n) => n.routerId === text);
    const i = s.device.iface(text);
    return detail ? ospfNeighborDetail(requireL3(s), (_, x) => x === i) : showOspfNeighbor(processes(s)).split('\n').filter((l, k) => k < 2 || l.trimEnd().endsWith(` ${i.name}`)).join('\n');
  } },
  { syntax: 'show ip ospf database <type> <id...>', modes: EXEC, help: 'One link state ID, or self-originate, or adv-router <id>', choices: ['self-originate', 'adv-router'], run: (s, [type, id]) => {
    const kind = (['router', 'network', 'summary', 'asbr-summary', 'external', 'nssa-external'] as const).find((x) => abbrev(type, x));
    const w = split(id);
    if (!kind) {
      if (abbrev(type, 'adv-router') && isValidIp(w[0] ?? '')) return databaseOf(s, w[0]!);
      throw wrong(type!);
    }
    const by = abbrev(w[0], 'adv-router') ? w[1] : undefined;
    if (!by && !abbrev(w[0], 'self-originate') && !isValidIp(w[0] ?? '')) throw wrong(w[0] ?? '');
    return ospfDatabaseDetail(requireL3(s), kind === 'nssa-external' ? 'nssa' : kind, (l, p) => (by ? l.advRouter === by : isValidIp(w[0]!) ? l.id === w[0] : l.advRouter === p.routerId));
  } },
  { syntax: 'show ip ospf database self-originate', modes: EXEC, help: 'What this router says itself', run: (s) => databaseOf(s) },
  { syntax: 'show ip ospf database database-summary', modes: EXEC, help: 'How many LSAs of each type', run: (s) => processes(s).map((p) => {
    const kinds = { router: 'Router', network: 'Network', summary: 'Summary Net', 'asbr-summary': 'Summary ASBR', nssa: 'Type-7 Ext' } as const;
    const all = [...p.lsdb.values()];
    return ['', `            OSPF Router with ID (${p.routerId ?? '0.0.0.0'}) (Process ID ${p.pid})`, ...p.areas.flatMap((a) => ['', `Area ${a} database summary`, '  LSA Type      Count    Delete   Maxage', ...Object.entries(kinds).map(([k, name]) => `  ${name.padEnd(14)}${String(all.filter((l) => l.lsType === k && l.area === a).length).padEnd(9)}0        0`), `  Subtotal      ${all.filter((l) => l.area === a).length}`]), '', 'Process database summary', `  Type-5 Ext    ${all.filter((l) => l.lsType === 'external').length}`, `  Total         ${all.length}`].join('\n');
  }).join('\n') },
  { syntax: 'show ip ospf summary-address', modes: EXEC, help: 'Summaries of redistributed routes', run: (s) => processes(s).flatMap((p) => ['', `OSPF Process ${p.pid}, Summary-address`, '', ...p.summaryAddresses.map((x) => `${x.network}/${prefixToMask(x.prefix)} Metric ${p.lsdb.size ? ([...p.lsdb.values()].find((l) => l.lsType === 'external' && l.id === x.network && l.advRouter === p.routerId) as { metric?: number } | undefined)?.metric ?? 16777215 : 16777215}, Type 2, Tag ${x.tag ?? 0}`)]).join('\n') },
  { syntax: 'show ip ospf rib', modes: EXEC, help: 'Routes OSPF calculated', run: (s) => processes(s).flatMap((p) => ['', `            OSPF Router with ID (${p.routerId ?? '0.0.0.0'}) (Process ID ${p.pid})`, '', '                Base Topology (MTID 0)', '', 'OSPF local RIB', 'Codes: * - Best, > - Installed in global RIB', '', ...p.routes.filter((r) => !r.discard).map((r) => `*>  ${r.network}/${r.prefix}, ${r.external ? `Ext${r.metricType}` : r.interArea ? 'Inter' : 'Intra'}, cost ${r.metric}\n      via ${r.nextHop}, ${r.iface?.name}`)]).join('\n') },
  { syntax: 'show ip ospf statistics', modes: EXEC, help: 'How often routes were calculated', run: (s) => processes(s).map((p) => ['', `            OSPF Router with ID (${p.routerId ?? '0.0.0.0'}) (Process ID ${p.pid})`, '', ...p.areas.map((a) => `  Area ${a}: SPF algorithm executed ${p.spfRuns.get(a) ?? 0} times`)].join('\n')).join('\n') },
  { syntax: 'show ip ospf', modes: EXEC, help: 'OSPF process summary', run: (s) => processes(s).map(showIpOspf).join('\n\n') },
  { syntax: 'show ip ospf neighbor', modes: EXEC, help: 'OSPF neighbors and adjacency state', run: (s) => showOspfNeighbor(processes(s)) },
  { syntax: 'show ip ospf border-routers', modes: EXEC, help: 'Border and boundary router information', run: (s) => ospfBorderRouters(requireL3(s)) },
  { syntax: 'show ip ospf interface', modes: EXEC, help: 'OSPF settings per interface', run: (s) =>
    processes(s).flatMap((p) => [...p.ifaces.keys()].map((i) => showOspfInterface(p, i))).join('\n') },
  { syntax: 'show ip ospf interface <name...>', modes: EXEC, help: 'brief | <interface>', choices: ['brief'], run: (s, [name]) => {
    if (abbrev(name, 'brief')) return showOspfInterfaceBrief(processes(s));
    const i = s.device.iface(name!);
    const p = processes(s).find((x) => x.ifaces.has(i)) ?? processes(s)[0];
    if (!p) return '';
    return showOspfInterface(p, i);
  } },
  { syntax: 'show ip ospf virtual-links', modes: EXEC, help: 'Virtual links and their state', run: (s) => processes(s).map(showVirtualLinks).join('\n') },
  { syntax: 'show ip ospf database', modes: EXEC, help: 'Link-state database', run: (s) => {
    const now = s.device.network?.scheduler.now ?? 0;
    return processes(s).map((p) => showOspfDatabase(p, now)).join('\n');
  } },
  { syntax: 'clear ip ospf <1-65535> process', modes: ['privileged'], help: 'Restart one process', run: (s, [n]) => {
    processes(s).find((p) => p.pid === int(n, 1, 65535))?.reset();
    return `Reset OSPF process ${n}? [no]: yes`;
  } },
  { syntax: 'clear ip ospf process', modes: ['privileged'], help: 'Restart OSPF (new router ID, new DR election)', run: (s) => {
    for (const p of processes(s)) p.reset();
    return 'Reset ALL OSPF processes? [no]: yes';
  } },
];
