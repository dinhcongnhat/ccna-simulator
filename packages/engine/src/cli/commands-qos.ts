import { tunnelDetail } from './commands-tunnel';
import { interfaceDelay } from '../routing/eigrp';
import { mediaFault } from '../core/topology';
import { clearCounters, duplexOf, portSpeedMbps, type Interface } from '../devices/device';
import { age } from '../routing/policy';
import { PORT_TYPES, cageOf } from '../devices/ports';
import { IosDevice } from '../devices/ios-device';
import { L3Device } from '../devices/l3-device';
import { Router } from '../devices/router';
import { Switch } from '../devices/switch';
import { parseDscp } from '../services/dscp';
import { CLASS_DEFAULT, QOS_PROTOCOLS, interfacesWithPolicy, linkKbps, showClassMap, showPolicyMap, showPolicyMapInterface, type ClassMatch, type PoliceAction, type PolicyClass, type Rate } from '../services/qos';
import { KEPT_MARK } from './kept';
import { EXEC, IF_MODES, INVALID, L2_IF_MODES, abbrev, iface, int, requireIos, requireSwitch, type Command, type Session } from './common';

/**
 * QoS: the Modular QoS CLI (class maps, policy maps, `service-policy`) and the
 * Catalyst trust boundary on switches (`mls qos`, `mls qos trust`).
 */

/** Class and policy maps work on routers and on switches. */
function requireQos(s: Session): L3Device {
  if (!(s.device instanceof L3Device)) throw new Error(INVALID);
  return s.device;
}

export { linkKbps };

function matchLine(words: string[], s: Session): ClassMatch {
  const [kw, ...rest] = words;
  if (abbrev(kw, 'any') && !rest.length) return { kind: 'any' };
  if (abbrev(kw, 'dscp') && rest.length) return { kind: 'dscp', values: rest.map(parseDscp) };
  if (abbrev(kw, 'ip') && abbrev(rest[0], 'dscp') && rest.length > 1) return { kind: 'dscp', values: rest.slice(1).map(parseDscp) };
  if (abbrev(kw, 'ip') && abbrev(rest[0], 'precedence') && rest.length > 1) return { kind: 'precedence', values: rest.slice(1).map((v) => int(v, 0, 7)) };
  if (abbrev(kw, 'access-group') && rest.length === 1) return { kind: 'access-group', acl: rest[0]! };
  if (abbrev(kw, 'access-group') && abbrev(rest[0], 'name') && rest.length === 2) return { kind: 'access-group', acl: rest[1]! };
  if (abbrev(kw, 'protocol') && rest.length === 1) {
    const protocol = QOS_PROTOCOLS.find((p) => p === rest[0]!.toLowerCase());
    if (protocol) return { kind: 'protocol', protocol };
  }
  if (abbrev(kw, 'precedence') && rest.length) return { kind: 'precedence', values: rest.map((v) => int(v, 0, 7)) };
  if (abbrev(kw, 'not') && rest.length) return { kind: 'not', match: matchLine(rest, s) };
  if (abbrev(kw, 'vlan') && rest.length) return { kind: 'vlan', values: rest.map((v) => int(v, 1, 4094)) };
  if (abbrev(kw, 'class-map') && rest.length === 1) {
    if (!requireQos(s).qos.classMaps.has(rest[0]!)) throw new Error(`class-map ${rest[0]} not configured`);
    if (rest[0] === s.currentClassMap!.name) throw new Error('A class-map cannot match itself');
    return { kind: 'class-map', name: rest[0]! };
  }
  if (abbrev(kw, 'input-interface') && rest.length) return { kind: 'input-interface', name: requireQos(s).iface(rest.join('')).name };
  throw new Error(INVALID);
}

function sameMatch(a: ClassMatch, b: ClassMatch): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function policyClass(s: Session): PolicyClass {
  return s.currentPolicyClass!;
}

/** `priority 512`, `priority percent 10`, `bandwidth remaining percent 20`. */
function parseRate(words: string[], allowRemaining: boolean): Rate & { remaining?: boolean } {
  const remaining = allowRemaining && abbrev(words[0], 'remaining');
  const w = remaining ? words.slice(1) : words;
  if (abbrev(w[0], 'percent') && w.length === 2) return { percent: int(w[1], 1, 100), remaining: remaining || undefined };
  if (!remaining && w.length === 1) return { kbps: int(w[0], 8, 10_000_000) };
  throw new Error(INVALID);
}

/** `police [cir] <bps> [conform-action transmit] [exceed-action drop|transmit|set-dscp-transmit <dscp>]`. */
function parsePolice(words: string[]): NonNullable<PolicyClass['police']> {
  let w = words[0] !== undefined && /^(c|cir|rate)$/i.test(words[0]) ? words.slice(1) : words;
  const percent = abbrev(w[0], 'percent') ? int(w[1], 1, 100) : undefined;
  // `police rate <n> bps` says the unit.
  if (percent === undefined && abbrev(words[0], 'rate') && abbrev(w[1], 'bps')) w = [w[0]!, ...w.slice(2)];
  const cir = percent === undefined ? int(w[0], 8000, 10_000_000_000) : 0;
  let exceed: PoliceAction = 'drop';
  let conform: PoliceAction | undefined;
  let bc: number | undefined;
  const action = (k: number): [PoliceAction, number] => {
    const a = w[k];
    if (abbrev(a, 'drop')) return ['drop', k];
    if (abbrev(a, 'transmit')) return ['transmit', k];
    if (abbrev(a, 'set-dscp-transmit')) return [{ dscp: parseDscp(w[k + 1]) }, k + 1];
    if (abbrev(a, 'set-prec-transmit')) return [{ dscp: int(w[k + 1], 0, 7) << 3 }, k + 1];
    throw new Error(INVALID);
  };
  for (let k = percent === undefined ? 1 : 2; k < w.length; k++) {
    // The burst sizes: `police <bps> <bc> [<be>]`, or named `bc <bytes>` and `be <bytes>`.
    if (/^\d+$/.test(w[k]!)) bc ??= int(w[k], 1000, 512_000_000);
    else if (w[k]!.toLowerCase() === 'bc' || abbrev(w[k], 'burst')) bc = int(w[++k], 1000, 512_000_000);
    else if (w[k]!.toLowerCase() === 'be') int(w[++k], 1000, 512_000_000);
    else if (abbrev(w[k], 'conform-action')) [conform, k] = action(k + 1);
    else if (abbrev(w[k], 'exceed-action')) {
      [exceed, k] = action(k + 1);
    } else throw new Error(INVALID);
  }
  return { cir, exceed, ...(percent !== undefined ? { percent } : {}), ...(bc !== undefined ? { bc } : {}), ...(conform !== undefined && conform !== 'transmit' ? { conform } : {}) };
}

/** `service-policy input|output <name>`: the policy must exist and fit the interface. */
function attach(s: Session, dir: string, name: string): void {
  const r = requireQos(s);
  const i = iface(s);
  const d = abbrev(dir, 'input') ? 'input' : abbrev(dir, 'output') ? 'output' : undefined;
  if (!d) throw new Error(INVALID);
  if (r instanceof Switch && i.kind === 'port-channel') throw new Error('Service policies go on the member ports, not on the port-channel');
  const pm = r.qos.policyMaps.get(name);
  if (!pm) throw new Error(`policy map ${name} not configured`);
  const err = r.qos.admission(pm, i, d, linkKbps(i));
  if (err) throw new Error(err);
  (i.servicePolicy ??= {})[d] = name;
}

function detach(s: Session, dir: string): void {
  const i = iface(s);
  if (!i.servicePolicy) return;
  if (abbrev(dir, 'input')) i.servicePolicy.input = undefined;
  else if (abbrev(dir, 'output')) i.servicePolicy.output = undefined;
  else throw new Error(INVALID);
}

/** Queuing in a class also has to fit every interface the policy (or a parent of it) is already attached to. */
function recheck(r: L3Device, policy: string): void {
  for (const name of [policy, ...r.qos.parentsOf(policy)]) {
    const pm = r.qos.policyMaps.get(name)!;
    for (const i of r.interfaces) {
      for (const d of ['input', 'output'] as const) {
        if (i.servicePolicy?.[d] !== name) continue;
        const err = r.qos.admission(pm, i, d, linkKbps(i));
        if (err) throw new Error(err);
      }
    }
  }
}

/** `speed 10|100|1000|auto` on a router port: the rate it really sends at, which is what congests. */
function setSpeed(s: Session, value: string): string | void {
  requireIos(s);
  const i = iface(s);
  if (i.kind !== 'physical') throw new Error(INVALID);
  if (i.media === 'fiber') return 'Speed is fixed by the module in this port';
  // Gigabit and auto speeds negotiate duplex themselves; a fixed one does not survive them.
  if (abbrev(value, 'auto')) return void Object.assign(i, { speed: undefined, duplex: i.duplex === 'half' ? undefined : i.duplex });
  const mbps = int(value, 10, 1000);
  if (![10, 100, 1000].includes(mbps)) throw new Error(INVALID);
  i.speed = mbps;
  if (mbps === 1000 && i.duplex === 'half') i.duplex = undefined;
}

function setDuplex(s: Session, value: string): string | void {
  requireIos(s);
  const i = iface(s);
  if (i.kind !== 'physical') throw new Error(INVALID);
  if (abbrev(value, 'auto')) return void (i.duplex = undefined);
  const mode = abbrev(value, 'full') ? 'full' : abbrev(value, 'half') ? 'half' : undefined;
  if (!mode) throw new Error(INVALID);
  if (mode === 'half' && portSpeedMbps(i) >= 1000) return 'Duplex will not be set until speed is set to non-auto value';
  i.duplex = mode;
}

/** "SFP+ DAC". */
export const dacName = (i: Interface): string => `${PORT_TYPES[cageOf(i) ?? 'sfp'].label.split(' ')[0]} DAC`;

export function hardwareName(i: Interface): string {
  const cage = cageOf(i);
  return cage && cage !== 'sfp' ? `${PORT_TYPES[cage].mbps / 1000}G Ethernet` : 'iGbE';
}

/** Interfaces that are not a socket: no module, speed or duplex to report. */
const VIRTUAL: Partial<Record<Interface['kind'], string>> = {
  loopback: 'Loopback', svi: 'Ethernet SVI', 'port-channel': 'EtherChannel', dialer: 'Unknown', tunnel: 'Tunnel', 'virtual-template': 'Virtual Template interface', 'virtual-access': 'Virtual Access interface',
};
/** These have no MAC address of their own. */
const NO_MAC = new Set<Interface['kind']>(['loopback', 'dialer', 'virtual-template', 'virtual-access', 'tunnel']);

/** These send keepalives of their own, so `no keepalive` means something on them. */
const KEEPALIVE = new Set<Interface['kind']>(['physical', 'port-channel', 'svi']);

function keepaliveOf(i: Interface): string {
  const line = i.device instanceof IosDevice ? i.device.kept.get(`interface ${i.name}`, 'keepalive') : undefined;
  return line?.startsWith('no ') ? '  Keepalive not set' : `  Keepalive set (${/\d+/.exec(line ?? '')?.[0] ?? 10} sec)`;
}

function encapsulationOf(i: Interface): string {
  if (i.kind === 'loopback') return 'LOOPBACK, loopback not set';
  if (i.kind === 'tunnel') return 'TUNNEL, loopback not set';
  if (NO_MAC.has(i.kind)) return `PPP, LCP ${i.isUp ? 'Open' : 'Closed'}, loopback not set`;
  return i.encapVlan !== undefined ? `802.1Q Virtual LAN, Vlan ID  ${i.encapVlan}.` : 'ARPA, loopback not set';
}

/** `show interfaces <name>`: state, load, and the output queue as the traffic generator left it. */
export function showInterfaceDetail(i: Interface): string {
  const state = !i.adminUp ? 'administratively down' : i.isUp ? 'up' : 'down';
  const bw = linkKbps(i);
  const mbps = portSpeedMbps(i);
  const q = i.queueStats;
  const policy = i.servicePolicy?.output;
  const load = i.counters.load;
  const inBps = load?.inBps ?? 0;
  const outBps = q?.outputRate || (load?.outBps ?? 0);
  const share = (bps: number) => Math.max(1, Math.min(255, Math.round((255 * bps) / (bw * 1000))));
  const pps = (bits: number, size: number) => Math.round(bits / 8 / size);
  const avg = q && q.packets ? q.bytes / q.packets : 1500;
  const now = i.device.network?.scheduler.now ?? 0;
  const since = (at: number | undefined) => (at === undefined ? 'never' : age(now - at));
  return [
    `${i.name} is ${state}, line protocol is ${i.isUp ? 'up' : 'down'}`,
    `  Hardware is ${VIRTUAL[i.kind] ?? hardwareName(i)}${NO_MAC.has(i.kind) ? '' : `, address is ${i.mac} (bia ${i.mac})`}`,
    ...(i.description ? [`  Description: ${i.description}`] : []),
    ...(i.ip ? [`  Internet address is ${i.ip.address}/${i.ip.prefix}`] : []),
    `  MTU ${i.mtu ?? (i.kind === 'tunnel' ? 17_916 : 1500)} bytes, BW ${bw} Kbit/sec, DLY ${interfaceDelay(i)} usec,`,
    `     reliability 255/255, txload ${share(outBps)}/255, rxload ${share(inBps)}/255`,
    `  Encapsulation ${encapsulationOf(i)}`,
    ...(KEEPALIVE.has(i.kind) ? [keepaliveOf(i)] : []),
    ...(i.kind === 'tunnel' ? tunnelDetail(i) : []),
    ...(VIRTUAL[i.kind] || i.kind === 'subinterface' ? [] : [`  ${duplexOf(i) === 'full' ? 'Full' : 'Half'} Duplex, ${mbps > 1000 ? `${mbps / 1000}Gb/s` : `${mbps}Mbps`}, ${i.speed ? 'link type is force-up' : 'link type is auto'}, media type is ${i.media==='fiber'?i.link?.cable==='sfp-dac'?dacName(i):i.transceiver?.type??`${PORT_TYPES[cageOf(i)!].label.split(' ')[0]} empty`:'RJ45'}`]),
    ...(i.link && mediaFault(i.link) ? ['  '+mediaFault(i.link)] : []),
    ...(NO_MAC.has(i.kind) || i.kind === 'subinterface' ? [] : [`  ARP type: ARPA, ARP Timeout ${i.device instanceof IosDevice ? age(i.device.arpTimeout(i) * 1000) : '04:00:00'}`]),
    ...(i.kind === 'subinterface' ? [] : [`  Last input ${since(i.counters.lastIn)}, output ${since(i.counters.lastOut)}, output hang never`]),
    `  Last clearing of "show interface" counters ${since(i.counters.clearedAt)}`,
    `  Input queue: 0/75/0/0 (size/max/drops/flushes); Total output drops: ${q?.drops ?? 0}`,
    `  Queueing strategy: ${policy ? 'Class-based queueing' : 'fifo'}`,
    `  Output queue: ${q?.depth ?? 0}/${policy ? (q?.max ?? 1000) : 40} (size/max)`,
    `  30 second input rate ${inBps} bits/sec, ${load?.inPps ?? 0} packets/sec`,
    `  30 second output rate ${outBps} bits/sec, ${q?.outputRate ? pps(q.outputRate, avg) : (load?.outPps ?? 0)} packets/sec`,
    `     ${i.counters.in} packets input, ${i.counters.inBytes} bytes, 0 no buffer`,
    `     Received ${i.counters.inGroup} broadcasts (0 IP multicasts)`,
    '     0 runts, 0 giants, 0 throttles',
    `     ${i.counters.lost} input errors, ${i.counters.lost} CRC, 0 frame, 0 overrun, 0 ignored`,
    `     ${i.counters.out + (q?.packets ?? 0)} packets output, ${i.counters.outBytes + (q?.bytes ?? 0)} bytes, 0 underruns`,
    `     ${i.counters.lateCollisions ?? 0} output errors, ${i.counters.collisions ?? 0} collisions, 0 interface resets`,
    `     0 babbles, ${i.counters.lateCollisions ?? 0} late collision, 0 deferred`,
  ].join('\n');
}

/** Runs a change to the current class, undoing it if the policy no longer fits where it is attached. */
function changeClass(s: Session, change: (c: PolicyClass) => void): void {
  const r = requireQos(s);
  const c = policyClass(s);
  const before = { ...c };
  change(c);
  try {
    recheck(r, s.currentPolicyMap!.name);
  } catch (err) {
    Object.keys(c).forEach((k) => delete (c as unknown as Record<string, unknown>)[k]);
    Object.assign(c, before);
    throw err;
  }
}

function setWred(s: Session, dscpBased: boolean): void {
  const c = policyClass(s);
  if (c.priority) throw new Error('random-detect is not allowed in a priority class');
  c.randomDetect = { dscpBased, thresholds: c.randomDetect?.dscpBased === dscpBased ? c.randomDetect.thresholds : {} };
}

function wredThreshold(s: Session, dscpBased: boolean, value: string, min: string, max: string, denom?: string): void {
  const c = policyClass(s);
  if (!c.randomDetect) setWred(s, dscpBased);
  if (c.randomDetect!.dscpBased !== dscpBased) throw new Error(`Enable ${dscpBased ? 'random-detect dscp-based' : 'random-detect'} first`);
  const key = dscpBased ? parseDscp(value) : int(value, 0, 7);
  const lo = int(min, 1, 4096);
  const hi = int(max, 1, 4096);
  if (hi <= lo) throw new Error('Maximum threshold must be greater than the minimum threshold');
  c.randomDetect!.thresholds[key] = { min: lo, max: hi, denom: denom === undefined ? 10 : int(denom, 1, 65535) };
}

function shape(s: Session, to: Pick<PolicyClass, 'shape' | 'shapePercent' | 'shapePeak'>): void {
  changeClass(s, (c) => {
    for (const k of ['shape', 'shapePercent', 'shapePeak'] as const) delete c[k];
    Object.assign(c, to);
  });
}

/** `service-policy <child>` in a class: the child must exist and must not loop back to this policy. */
function setChild(s: Session, name: string): void {
  const r = requireQos(s);
  const child = r.qos.policyMaps.get(name);
  if (!child) throw new Error(`policy map ${name} not configured`);
  const parent = s.currentPolicyMap!;
  if (r.qos.withChildren(child).some((p) => p.name === parent.name)) throw new Error(`Policy map ${name} cannot be a child of itself`);
  if (r.qos.withChildren(child).some((p) => p.classes.some((c) => c.child))) throw new Error('Only two levels of hierarchy are supported');
  changeClass(s, (c) => (c.child = name));
}

function showMlsQosInterface(s: Session, name?: string): string {
  const sw = requireSwitch(s);
  const ports = name ? [sw.iface(name)] : sw.ports;
  return ports
    .map((p) => {
      const trust = p.qosTrust ? `trust ${p.qosTrust}` : 'not trusted';
      return [p.name, `trust state: ${trust}`, `trust mode: ${trust}`, 'trust enabled flag: ena', 'COS override: dis', 'default COS: 0', 'DSCP Mutation Map: Default DSCP Mutation Map', 'Trust device: none', 'qos mode: port-based', ''].join('\n');
    })
    .join('\n');
}

const PMAP_C: Session['mode'][] = ['config-pmap-c'];

export const QOS_COMMANDS: Command[] = [
  // Class maps
  { syntax: 'class-map <name>', modes: ['config'], help: 'Create a class map (match-all)', run: (s, [name]) => classMap(s, name!, undefined) },
  { syntax: 'class-map match-all <name>', modes: ['config'], help: 'Every match line must match', run: (s, [name]) => classMap(s, name!, true) },
  { syntax: 'class-map match-any <name>', modes: ['config'], help: 'Any match line may match', run: (s, [name]) => classMap(s, name!, false) },
  { syntax: 'no class-map <args...>', modes: ['config'], help: 'Delete a class map', run: (s, [args]) => {
    const r = requireQos(s);
    const name = args!.split(/\s+/).at(-1)!;
    const users = r.qos.usedBy(name);
    if (users.length) throw new Error(`Class-map ${name} is being used by policy-map ${users[0]}`);
    r.qos.classMaps.delete(name);
  } },
  { syntax: 'match <args...>', modes: ['config-cmap'], help: 'dscp <values> | precedence <0-7> | access-group [name] <acl> | protocol <name> | vlan <id> | input-interface <name> | class-map <name> | not <match> | any', run: (s, [args]) => {
    const m = matchLine(args!.split(/\s+/), s);
    const cm = s.currentClassMap!;
    if (!cm.matches.some((x) => sameMatch(x, m))) cm.matches.push(m);
  } },
  { syntax: 'description <text...>', modes: ['config-cmap'], help: 'What this class is for', run: (s, [t]) => void (s.currentClassMap!.description = t) },
  { syntax: 'no description', modes: ['config-cmap'], help: 'Remove the description', run: (s) => void delete s.currentClassMap!.description },
  { syntax: 'no match <args...>', modes: ['config-cmap'], help: 'Remove a match line', run: (s, [args]) => {
    const m = matchLine(args!.split(/\s+/), s);
    const cm = s.currentClassMap!;
    cm.matches = cm.matches.filter((x) => !sameMatch(x, m));
  } },

  // Policy maps
  { syntax: 'policy-map <name>', modes: ['config'], help: 'Create or edit a policy map', run: (s, [name]) => {
    const r = requireQos(s);
    let pm = r.qos.policyMaps.get(name!);
    if (!pm) {
      pm = { name: name!, classes: [] };
      r.qos.policyMaps.set(name!, pm);
    }
    s.currentPolicyMap = pm;
    s.mode = 'config-pmap';
  } },
  { syntax: 'no policy-map <name>', modes: ['config'], help: 'Delete a policy map', run: (s, [name]) => {
    const r = requireQos(s);
    const parents = r.qos.parentsOf(name!);
    if (parents.length) throw new Error(`Policy map ${name} is in use as a child of policy-map ${parents[0]}`);
    if (r.interfaces.some((i) => i.servicePolicy?.input === name || i.servicePolicy?.output === name)) throw new Error(`Policy map ${name} is in use; remove the service-policy first`);
    r.qos.policyMaps.delete(name!);
  } },
  { syntax: 'class <name>', modes: ['config-pmap', 'config-pmap-c'], help: 'Actions for a class map (or class-default)', run: (s, [name]) => {
    const r = requireQos(s);
    const pm = s.currentPolicyMap!;
    if (name !== CLASS_DEFAULT && !r.qos.classMaps.has(name!)) throw new Error(`class-map ${name} not configured`);
    let c = pm.classes.find((x) => x.name === name);
    if (!c) {
      c = { name: name! };
      // class-default always stays last.
      const at = pm.classes.findIndex((x) => x.name === CLASS_DEFAULT);
      if (at >= 0 && name !== CLASS_DEFAULT) pm.classes.splice(at, 0, c);
      else pm.classes.push(c);
    }
    s.currentPolicyClass = c;
    s.mode = 'config-pmap-c';
  } },
  { syntax: 'no class <name>', modes: ['config-pmap', 'config-pmap-c'], help: 'Remove a class from the policy', run: (s, [name]) => {
    const pm = s.currentPolicyMap!;
    pm.classes = pm.classes.filter((c) => c.name !== name);
    s.mode = 'config-pmap';
  } },
  { syntax: 'set dscp <value>', modes: PMAP_C, help: 'Mark the class: ef | af11-af43 | cs1-cs7 | default | 0-63', run: (s, [v]) => void (policyClass(s).setDscp = parseDscp(v)) },
  { syntax: 'set ip dscp <value>', modes: PMAP_C, help: 'Mark the class with a DSCP', run: (s, [v]) => void (policyClass(s).setDscp = parseDscp(v)) },
  { syntax: 'set ip precedence <value>', modes: PMAP_C, help: 'Mark the class with an IP precedence (0-7)', run: (s, [v]) => void (policyClass(s).setDscp = int(v, 0, 7) << 3) },
  { syntax: 'set precedence <value>', modes: PMAP_C, help: 'Mark the class with an IP precedence (0-7)', run: (s, [v]) => void (policyClass(s).setDscp = int(v, 0, 7) << 3) },
  { syntax: 'no set <args...>', modes: PMAP_C, help: 'Stop marking', run: (s) => void (policyClass(s).setDscp = undefined) },
  { syntax: 'priority <args...>', modes: PMAP_C, help: '<kbps> | percent <n>: low-latency queue (LLQ)', run: (s, [args]) => {
    const rate = parseRate(args!.split(/\s+/), false);
    if (policyClass(s).bandwidth) throw new Error('Cannot configure priority and bandwidth in the same class');
    changeClass(s, (c) => (c.priority = rate));
  } },
  { syntax: 'priority', modes: PMAP_C, help: 'Low-latency queue without a limit', run: (s) => {
    if (policyClass(s).bandwidth) throw new Error('Cannot configure priority and bandwidth in the same class');
    changeClass(s, (c) => (c.priority = {}));
  } },
  { syntax: 'priority level <1-2>', modes: PMAP_C, help: 'Two low-latency queues: level 1 goes first', run: (s, [l]) => {
    if (policyClass(s).bandwidth) throw new Error('Cannot configure priority and bandwidth in the same class');
    const level = int(l, 1, 2) as 1 | 2;
    changeClass(s, (c) => (c.priority = { level }));
  } },
  { syntax: 'priority level <1-2> <args...>', modes: PMAP_C, help: '<kbps> | percent <n>', run: (s, [l, args]) => {
    const level = int(l, 1, 2) as 1 | 2;
    const rate = parseRate(args!.split(/\s+/), false);
    if (policyClass(s).bandwidth) throw new Error('Cannot configure priority and bandwidth in the same class');
    changeClass(s, (c) => (c.priority = { ...rate, level }));
  } },
  { syntax: 'drop', modes: PMAP_C, help: 'Drop every packet of the class', run: (s) => void (policyClass(s).drop = true) },
  { syntax: 'no drop', modes: PMAP_C, help: 'Let the class through', run: (s) => void delete policyClass(s).drop },
  { syntax: 'no priority', modes: PMAP_C, help: 'Remove the priority queue', run: (s) => void (policyClass(s).priority = undefined) },
  { syntax: 'bandwidth <args...>', modes: PMAP_C, help: '<kbps> | percent <n> | remaining percent <n>: guaranteed share (CBWFQ)', run: (s, [args]) => {
    const rate = parseRate(args!.split(/\s+/), true);
    if (policyClass(s).priority) throw new Error('Cannot configure priority and bandwidth in the same class');
    changeClass(s, (c) => (c.bandwidth = rate));
  } },
  { syntax: 'no bandwidth', modes: PMAP_C, help: 'Remove the bandwidth guarantee', run: (s) => void (policyClass(s).bandwidth = undefined) },
  { syntax: 'police <args...>', modes: PMAP_C, help: '[cir] <bps> [conform-action transmit] [exceed-action drop | transmit | set-dscp-transmit <dscp>]', run: (s, [args]) => void (policyClass(s).police = parsePolice(args!.split(/\s+/))) },
  { syntax: 'no police <args...>', modes: PMAP_C, help: 'Remove the policer', run: (s) => void (policyClass(s).police = undefined) },
  { syntax: 'no police', modes: PMAP_C, help: 'Remove the policer', run: (s) => void (policyClass(s).police = undefined) },
  { syntax: 'shape average <bps>', modes: PMAP_C, help: 'Shape the class to an average rate', run: (s, [bps]) => shape(s, { shape: int(bps, 8000, 10_000_000_000) }) },
  { syntax: 'shape average percent <1-100>', modes: PMAP_C, help: 'Shape to a share of the link', run: (s, [n]) => shape(s, { shapePercent: int(n, 1, 100) }) },
  { syntax: 'shape peak <bps>', modes: PMAP_C, help: 'Shape to twice this rate, using the excess burst every interval', run: (s, [bps]) => shape(s, { shape: int(bps, 8000, 10_000_000_000), shapePeak: true }) },
  { syntax: 'shape peak percent <1-100>', modes: PMAP_C, help: 'The same as a share of the link', run: (s, [n]) => shape(s, { shapePercent: int(n, 1, 100), shapePeak: true }) },
  { syntax: 'no shape', modes: PMAP_C, help: 'Remove shaping', run: (s) => shape(s, {}) },
  { syntax: 'no shape peak <args...>', modes: PMAP_C, help: 'Remove shaping', run: (s) => shape(s, {}) },
  { syntax: 'no shape average <args...>', modes: PMAP_C, help: 'Remove shaping', run: (s) => shape(s, {}) },
  { syntax: 'queue-limit <packets>', modes: PMAP_C, help: 'Class queue depth in packets before tail drop (default 64)', run: (s, [n]) => void (policyClass(s).queueLimit = int(n, 1, 8192)) },
  { syntax: 'queue-limit <packets> packets', modes: PMAP_C, help: 'Class queue depth in packets', run: (s, [n]) => void (policyClass(s).queueLimit = int(n, 1, 8192)) },
  { syntax: 'no queue-limit <args...>', modes: PMAP_C, help: 'Back to 64 packets', run: (s) => void (policyClass(s).queueLimit = undefined) },
  { syntax: 'no queue-limit', modes: PMAP_C, help: 'Back to 64 packets', run: (s) => void (policyClass(s).queueLimit = undefined) },
  { syntax: 'random-detect', modes: PMAP_C, help: 'WRED by IP precedence', run: (s) => setWred(s, false) },
  { syntax: 'random-detect ecn', modes: PMAP_C, help: `Mark instead of drop ${KEPT_MARK}`, run: (s) => {
    if (!policyClass(s).randomDetect) setWred(s, false);
    policyClass(s).randomDetect!.ecn = true;
  } },
  { syntax: 'no random-detect ecn', modes: PMAP_C, help: 'Drop, do not mark', run: (s) => void delete policyClass(s).randomDetect?.ecn },
  { syntax: 'random-detect precedence-based', modes: PMAP_C, help: 'WRED by IP precedence', run: (s) => setWred(s, false) },
  { syntax: 'random-detect dscp-based', modes: PMAP_C, help: 'WRED by DSCP (AFx3 drops before AFx1)', run: (s) => setWred(s, true) },
  { syntax: 'random-detect dscp <value> <min> <max>', modes: PMAP_C, help: 'Thresholds in packets for one DSCP', run: (s, [v, min, max]) => wredThreshold(s, true, v!, min!, max!) },
  { syntax: 'random-detect dscp <value> <min> <max> <denominator>', modes: PMAP_C, help: 'Thresholds and mark probability denominator', run: (s, [v, min, max, d]) => wredThreshold(s, true, v!, min!, max!, d) },
  { syntax: 'random-detect precedence <value> <min> <max>', modes: PMAP_C, help: 'Thresholds in packets for one precedence', run: (s, [v, min, max]) => wredThreshold(s, false, v!, min!, max!) },
  { syntax: 'random-detect precedence <value> <min> <max> <denominator>', modes: PMAP_C, help: 'Thresholds and mark probability denominator', run: (s, [v, min, max, d]) => wredThreshold(s, false, v!, min!, max!, d) },
  { syntax: 'no random-detect', modes: PMAP_C, help: 'Back to tail drop', run: (s) => void (policyClass(s).randomDetect = undefined) },
  { syntax: 'service-policy <name>', modes: PMAP_C, help: 'Child policy: queue inside this class (hierarchical QoS under a shaper)', run: (s, [name]) => setChild(s, name!) },
  { syntax: 'no service-policy <name>', modes: PMAP_C, help: 'Remove the child policy', run: (s) => void (policyClass(s).child = undefined) },
  { syntax: 'fair-queue', modes: PMAP_C, help: 'Flow-based fair queuing', run: (s) => void (policyClass(s).fairQueue = true) },
  { syntax: 'no fair-queue', modes: PMAP_C, help: 'Remove fair queuing', run: (s) => void (policyClass(s).fairQueue = undefined) },

  // Applying a policy
  { syntax: 'service-policy <direction> <name>', modes: IF_MODES, help: 'input | output <policy-map>', run: (s, [dir, name]) => attach(s, dir!, name!) },
  { syntax: 'no service-policy <direction> <name>', modes: IF_MODES, help: 'Remove a service policy', run: (s, [dir]) => detach(s, dir!) },

  // Link speed
  { syntax: 'speed <value>', modes: IF_MODES, help: '10 | 100 | 1000 | auto: port speed in Mbps', choices: ['10', '100', '1000', 'auto'], run: (s, [v]) => setSpeed(s, v!) },
  { syntax: 'no speed', modes: IF_MODES, help: 'Back to auto', run: (s) => setSpeed(s, 'auto') },
  { syntax: 'duplex <mode>', modes: IF_MODES, help: 'auto | full | half', choices: ['auto', 'full', 'half'], run: (s, [m]) => setDuplex(s, m!) },
  { syntax: 'no duplex', modes: IF_MODES, help: 'Back to auto', run: (s) => setDuplex(s, 'auto') },
  { syntax: 'show interfaces <name>', modes: EXEC, help: 'Interface state, load and output queue', run: (s, [name]) => showInterfaceDetail(requireIos(s).iface(name!)) },
  { syntax: 'show interfaces <type> <number>', modes: EXEC, help: 'Interface state, load and output queue', run: (s, [t, n]) => showInterfaceDetail(requireIos(s).iface(t! + n!)) },
  { syntax: 'clear counters', modes: ['privileged'], help: 'Reset interface and QoS counters', run: (s) => {
    const d = requireIos(s);
    if (d instanceof L3Device) d.qos.clearCounters();
    for (const i of d.interfaces) clearCounters(i);
    return '';
  } },

  // Show
  { syntax: 'show class-map', modes: EXEC, help: 'Class maps and their match lines', run: (s) => showClassMap(requireQos(s).qos) },
  { syntax: 'show policy-map', modes: EXEC, help: 'Policy maps and their actions', run: (s) => showPolicyMap(requireQos(s).qos) },
  { syntax: 'show policy-map <name>', modes: EXEC, help: 'One policy map', run: (s, [name]) => showPolicyMap(requireQos(s).qos, name) },
  { syntax: 'show policy-map interface', modes: EXEC, help: 'Service policies with per-class counters', run: (s) => {
    const r = requireQos(s);
    return showPolicyMapInterface(r.qos, interfacesWithPolicy(r.interfaces), linkKbps);
  } },
  { syntax: 'show policy-map interface <name...>', modes: EXEC, help: 'One interface: per-class counters', run: (s, [name]) => {
    const r = requireQos(s);
    return showPolicyMapInterface(r.qos, [r.iface(name!)], linkKbps);
  } },

  // Catalyst trust boundary
  { syntax: 'mls qos', modes: ['config'], help: 'Enable QoS (untrusted ports then reset DSCP to 0)', run: (s) => void (requireSwitch(s).mlsQos = true) },
  { syntax: 'no mls qos', modes: ['config'], help: 'Disable QoS (every marking passes through)', run: (s) => void (requireSwitch(s).mlsQos = false) },
  { syntax: 'mls qos trust <what>', modes: L2_IF_MODES, help: 'dscp | cos: keep the marking that arrives on this port', choices: ['dscp', 'cos'], run: (s, [what]) => {
    requireSwitch(s);
    const t = (['dscp', 'cos'] as const).find((x) => abbrev(what, x));
    if (!t) throw new Error(INVALID);
    iface(s).qosTrust = t;
  } },
  { syntax: 'no mls qos trust', modes: L2_IF_MODES, help: 'Stop trusting markings on this port', run: (s) => void (iface(s).qosTrust = undefined) },
  { syntax: 'show mls qos', modes: EXEC, help: 'Whether QoS is enabled', run: (s) => `QoS is ${requireSwitch(s).mlsQos ? 'enabled' : 'disabled'}\nQoS ip packet dscp rewrite is enabled` },
  { syntax: 'show mls qos interface', modes: EXEC, help: 'Trust state of every port', run: (s) => showMlsQosInterface(s) },
  { syntax: 'show mls qos interface <name...>', modes: EXEC, help: 'Trust state of one port', run: (s, [name]) => showMlsQosInterface(s, name) },
];

function classMap(s: Session, name: string, matchAll: boolean | undefined): void {
  const r = requireQos(s);
  if (name.toLowerCase() === CLASS_DEFAULT) throw new Error('class-default is predefined and cannot be changed');
  let cm = r.qos.classMaps.get(name);
  if (!cm) {
    cm = { name, matchAll: matchAll ?? true, matches: [] };
    r.qos.classMaps.set(name, cm);
  } else if (matchAll !== undefined) cm.matchAll = matchAll;
  s.currentClassMap = cm;
  s.mode = 'config-cmap';
}
