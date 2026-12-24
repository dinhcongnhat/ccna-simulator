import { sameSubnet } from '../core/addressing';
import type { GlbpGroupConfig, GlbpLoadBalancing, Interface, VrrpGroupConfig } from '../devices/device';
import { GLBP_DEFAULT_PRIORITY, GLBP_DEFAULT_WEIGHTING, showGlbp, showGlbpBrief } from '../routing/glbp';
import { VRRP_DEFAULT_PRIORITY, showVrrp, showVrrpBrief } from '../routing/vrrp';
import { EXEC, INVALID, abbrev, iface, int, ip, requireL3, wrong, type Command, type Session } from './common';

/** VRRP and GLBP: `vrrp` and `glbp` on router interfaces and sub-interfaces (HSRP is in commands-hsrp). */

const FHRP_MODES: Session['mode'][] = ['config-if', 'config-subif'];

function fhrpIface(s: Session): Interface {
  requireL3(s);
  const i = iface(s);
  if (i.kind === 'loopback') throw new Error(INVALID);
  return i;
}

/** A virtual IP must sit in the interface's subnet. */
function checkVip(i: Interface, vip: string, group: number): string {
  if (!i.ip || !sameSubnet(ip(vip), i.ip.address, i.ip.prefix)) throw new Error(`Address ${vip} in group ${group} not within a subnet on this interface`);
  return vip;
}

/** `authentication <string> | text <string> | md5 key-string [0] <key>`. */
function authOf(args: string[]): { md5: boolean; key: string } {
  const md5 = abbrev(args[0], 'md5');
  if (md5 && !abbrev(args[1], 'key-string')) throw args[1] === undefined ? new Error('Incomplete command.') : wrong(args[1]);
  let words = md5 ? args.slice(2) : abbrev(args[0], 'text') && args[1] !== undefined ? args.slice(1) : args;
  if (words.length > 1 && words[0] === '0') words = words.slice(1);
  if (!words[0]) throw new Error('Incomplete command.');
  if (words.length > 1) throw wrong(words[1]!);
  if (!md5 && words[0].length > 8) throw new Error('Authentication string is longer than 8 characters');
  return { md5, key: words[0] };
}

/** `track <object> [decrement <n>]`. */
function trackOf(had: { object: number; decrement: number }[] | undefined, args: string[], max: number): { object: number; decrement: number }[] {
  const object = int(args[0], 1, 1000);
  if (args[1] !== undefined && !abbrev(args[1], 'decrement')) throw wrong(args[1]);
  return [...(had ?? []).filter((t) => t.object !== object), { object, decrement: args[1] === undefined ? 10 : int(args[2], 1, max) }];
}

const without = (had: { object: number; decrement: number }[] | undefined, word: string | undefined) => (word === undefined ? undefined : had?.filter((t) => t.object !== Number(word)));

// ---------------------------------------------------------------- VRRP

function vrrpGroup(i: Interface, n: number): VrrpGroupConfig {
  const list = (i.vrrp ??= []);
  let g = list.find((x) => x.group === n);
  if (!g) {
    g = { group: n, priority: VRRP_DEFAULT_PRIORITY, preempt: true };
    list.push(g);
    list.sort((a, b) => a.group - b.group);
  }
  return g;
}

/** `vrrp <group> ip|priority|preempt|description ...`. */
function vrrp(s: Session, rest: string, remove: boolean): void {
  const i = fhrpIface(s);
  const [num, kw, ...args] = rest.split(/\s+/);
  const n = int(num, 1, 255);
  if (remove) {
    if (kw === undefined) return void (i.vrrp = i.vrrp?.filter((g) => g.group !== n));
    const g = i.vrrp?.find((x) => x.group === n);
    if (!g) return;
    if (abbrev(kw, 'ip')) g.vip = undefined;
    else if (abbrev(kw, 'priority')) g.priority = VRRP_DEFAULT_PRIORITY;
    else if (abbrev(kw, 'preempt')) g.preempt = false;
    else if (abbrev(kw, 'description')) g.description = undefined;
    else if (abbrev(kw, 'track')) g.tracks = without(g.tracks, args[0]);
    else if (abbrev(kw, 'authentication')) g.auth = undefined;
    else if (abbrev(kw, 'timers')) g.advertise = undefined;
    else throw new Error(INVALID);
    return;
  }
  if (abbrev(kw, 'ip')) {
    const vip = checkVip(i, args[0] ?? '', n);
    vrrpGroup(i, n).vip = vip;
  } else if (abbrev(kw, 'priority')) vrrpGroup(i, n).priority = int(args[0], 1, 254);
  else if (abbrev(kw, 'preempt')) vrrpGroup(i, n).preempt = true;
  else if (abbrev(kw, 'description') && args.length) vrrpGroup(i, n).description = args.join(' ');
  else if (abbrev(kw, 'track')) {
    const tracks = trackOf(i.vrrp?.find((g) => g.group === n)?.tracks, args, 254);
    vrrpGroup(i, n).tracks = tracks;
  } else if (abbrev(kw, 'authentication')) {
    const auth = authOf(args);
    vrrpGroup(i, n).auth = auth;
  } else if (abbrev(kw, 'timers') && abbrev(args[0], 'advertise')) vrrpGroup(i, n).advertise = int(args[1], 1, 255);
  else throw new Error(INVALID);
}

// ---------------------------------------------------------------- GLBP

const LOAD_BALANCING: GlbpLoadBalancing[] = ['round-robin', 'weighted', 'host-dependent'];

function glbpGroup(i: Interface, n: number): GlbpGroupConfig {
  const list = (i.glbp ??= []);
  let g = list.find((x) => x.group === n);
  if (!g) {
    g = { group: n, priority: GLBP_DEFAULT_PRIORITY, preempt: false, weighting: GLBP_DEFAULT_WEIGHTING, loadBalancing: 'round-robin' };
    list.push(g);
    list.sort((a, b) => a.group - b.group);
  }
  return g;
}

/** `glbp <group> ip [vip] | priority | preempt | weighting | load-balancing ...`. */
function glbp(s: Session, rest: string, remove: boolean): void {
  const i = fhrpIface(s);
  const [num, kw, ...args] = rest.split(/\s+/);
  const n = int(num, 0, 1023);
  if (remove) {
    if (kw === undefined) return void (i.glbp = i.glbp?.filter((g) => g.group !== n));
    const g = i.glbp?.find((x) => x.group === n);
    if (!g) return;
    if (abbrev(kw, 'ip')) g.vip = undefined;
    else if (abbrev(kw, 'priority')) g.priority = GLBP_DEFAULT_PRIORITY;
    else if (abbrev(kw, 'preempt')) g.preempt = false;
    else if (abbrev(kw, 'weighting') && abbrev(args[0], 'track')) g.tracks = without(g.tracks, args[1]);
    else if (abbrev(kw, 'weighting')) [g.weighting, g.lower, g.upper] = [GLBP_DEFAULT_WEIGHTING, undefined, undefined];
    else if (abbrev(kw, 'authentication')) g.auth = undefined;
    else if (abbrev(kw, 'timers')) g.timers = undefined;
    else if (abbrev(kw, 'load-balancing')) g.loadBalancing = 'round-robin';
    else throw new Error(INVALID);
    if (g.vip === undefined && g.priority === GLBP_DEFAULT_PRIORITY && !g.preempt && g.weighting === GLBP_DEFAULT_WEIGHTING && g.loadBalancing === 'round-robin' && !g.auth && !g.timers && !g.tracks?.length) i.glbp = i.glbp!.filter((x) => x !== g);
    return;
  }
  if (abbrev(kw, 'ip')) {
    // With no address the router learns the virtual IP from the AVG, as HSRP does.
    const vip = args[0] ? checkVip(i, args[0], n) : undefined;
    const g = glbpGroup(i, n);
    if (vip) g.vip = vip;
  } else if (abbrev(kw, 'priority')) glbpGroup(i, n).priority = int(args[0], 1, 255);
  else if (abbrev(kw, 'preempt')) glbpGroup(i, n).preempt = true;
  else if (abbrev(kw, 'weighting') && abbrev(args[0], 'track')) {
    const tracks = trackOf(i.glbp?.find((g) => g.group === n)?.tracks, args.slice(1), 254);
    glbpGroup(i, n).tracks = tracks;
  } else if (abbrev(kw, 'weighting')) {
    const weighting = int(args[0], 1, 254);
    let [lower, upper]: (number | undefined)[] = [];
    for (let k = 1; k < args.length; k += 2) {
      if (abbrev(args[k], 'lower')) lower = int(args[k + 1], 1, weighting);
      else if (abbrev(args[k], 'upper')) upper = int(args[k + 1], lower ?? 1, weighting);
      else throw wrong(args[k]!);
    }
    Object.assign(glbpGroup(i, n), { weighting, lower, upper });
  } else if (abbrev(kw, 'authentication')) {
    const auth = authOf(args);
    glbpGroup(i, n).auth = auth;
  } else if (abbrev(kw, 'timers')) {
    const [hello, hold] = [int(args[0], 1, 60), int(args[1], 1, 180)];
    if (hold <= hello) throw new Error('Hold time must be greater than hello time');
    glbpGroup(i, n).timers = { hello, hold };
  }
  else if (abbrev(kw, 'load-balancing')) {
    const mode = LOAD_BALANCING.find((m) => abbrev(args[0], m));
    if (!mode) throw new Error(INVALID);
    glbpGroup(i, n).loadBalancing = mode;
  } else throw new Error(INVALID);
}

export const FHRP_COMMANDS: Command[] = [
  { syntax: 'vrrp <args...>', modes: FHRP_MODES, help: '<group> ip <vip> | priority <n> | preempt | track <object> decrement <n> | authentication [md5 key-string] <key> | timers advertise <s> | description <text>', run: (s, [rest]) => vrrp(s, rest!, false) },
  { syntax: 'no vrrp <args...>', modes: FHRP_MODES, help: 'Remove a VRRP group or setting', run: (s, [rest]) => vrrp(s, rest!, true) },
  { syntax: 'show vrrp', modes: EXEC, help: 'VRRP groups in detail', run: (s) => showVrrp(requireL3(s).vrrp) },
  { syntax: 'show vrrp brief', modes: EXEC, help: 'One line per VRRP group', run: (s) => showVrrpBrief(requireL3(s).vrrp) },
  { syntax: 'glbp <args...>', modes: FHRP_MODES, help: '<group> ip [vip] | priority <n> | preempt | weighting <n> [lower <n> upper <n>] | weighting track <object> decrement <n> | authentication [md5 key-string] <key> | timers <hello> <hold> | load-balancing <mode>', run: (s, [rest]) => glbp(s, rest!, false) },
  { syntax: 'no glbp <args...>', modes: FHRP_MODES, help: 'Remove a GLBP group or setting', run: (s, [rest]) => glbp(s, rest!, true) },
  { syntax: 'show glbp', modes: EXEC, help: 'GLBP groups and forwarders in detail', run: (s) => {
    const r = requireL3(s);
    return showGlbp(r.glbp, r.network?.scheduler.now ?? 0);
  } },
  { syntax: 'show glbp brief', modes: EXEC, help: 'GLBP gateways and forwarders, one line each', run: (s) => showGlbpBrief(requireL3(s).glbp) },
];
