import { sameSubnet } from '../core/addressing';
import type { HsrpGroupConfig, Interface } from '../devices/device';
import { HSRP_DEFAULT_PRIORITY, showStandby, showStandbyBrief } from '../routing/hsrp';
import { EXEC, INVALID, abbrev, iface, int, ip, requireL3, type Command, type Session, wrong } from './common';

/** HSRP: `standby` on router interfaces, sub-interfaces, SVIs and routed switch ports. */

const HSRP_MODES: Session['mode'][] = ['config-if', 'config-subif'];

function hsrpIface(s: Session): Interface {
  requireL3(s);
  const i = iface(s);
  if (i.kind === 'loopback') throw new Error(INVALID);
  return i;
}

/** What `track` names: an interface, or the number of a track object. */
const tracked = (i: Interface, word: string): string => (/^\d+$/.test(word) ? String(int(word, 1, 1000)) : i.device.iface(word).name);

/** Finds (or with `create`, adds) a group on the interface. */
function group(i: Interface, n: number, create: boolean): HsrpGroupConfig | undefined {
  const cfg = (i.hsrp ??= { version: 1, groups: [] });
  let g = cfg.groups.find((x) => x.group === n);
  if (!g && create) {
    g = { group: n, priority: HSRP_DEFAULT_PRIORITY, preempt: false, tracks: [] };
    cfg.groups.push(g);
    cfg.groups.sort((a, b) => a.group - b.group);
  }
  return g;
}

/** `standby [group] <keyword> ...`: the group number is optional and defaults to 0. */
function standby(s: Session, rest: string, remove: boolean): string | void {
  const i = hsrpIface(s);
  const w = rest.split(/\s+/);
  if (abbrev(w[0], 'version')) {
    if (remove) return void (i.hsrp && (i.hsrp.version = 1));
    const v = int(w[1], 1, 2) as 1 | 2;
    const cfg = (i.hsrp ??= { version: 1, groups: [] });
    if (v === 1 && cfg.groups.some((g) => g.group > 255)) throw new Error('Group numbers above 255 need HSRP version 2');
    cfg.version = v;
    return;
  }
  const max = i.hsrp?.version === 2 ? 4095 : 255;
  let n = 0;
  if (/^\d+$/.test(w[0] ?? '')) n = int(w.shift(), 0, max);
  const [kw, ...args] = w;
  if (remove && kw === undefined) {
    if (i.hsrp) i.hsrp.groups = i.hsrp.groups.filter((g) => g.group !== n);
    return;
  }
  if (remove) {
    const g = group(i, n, false);
    if (!g) return;
    if (abbrev(kw, 'ip')) g.vip = undefined;
    else if (abbrev(kw, 'priority')) g.priority = HSRP_DEFAULT_PRIORITY;
    else if (abbrev(kw, 'preempt')) [g.preempt, g.preemptDelay, g.preemptReload] = [args.length ? g.preempt : false, undefined, undefined];
    else if (abbrev(kw, 'authentication')) g.auth = undefined;
    else if (abbrev(kw, 'timers')) g.timers = undefined;
    else if (abbrev(kw, 'name')) g.name = undefined;
    else if (abbrev(kw, 'track')) g.tracks = args[0] ? g.tracks.filter((t) => t.iface !== tracked(i, args[0]!)) : [];
    else throw new Error(INVALID);
    // A group whose last setting is gone is gone itself.
    if (g.vip === undefined && g.priority === HSRP_DEFAULT_PRIORITY && !g.preempt && !g.tracks.length && !g.auth && !g.timers && !g.name) i.hsrp!.groups = i.hsrp!.groups.filter((x) => x !== g);
    return;
  }
  if (abbrev(kw, 'ip')) {
    const g = group(i, n, true)!;
    if (!args[0]) return; // learn the virtual IP from the active router
    const vip = ip(args[0]);
    if (!i.ip || !sameSubnet(vip, i.ip.address, i.ip.prefix)) {
      if (!i.hsrp!.groups.some((x) => x !== g)) i.hsrp!.groups = i.hsrp!.groups.filter((x) => x !== g);
      throw new Error(`Address ${vip} in group ${n} not within a subnet on this interface`);
    }
    if (vip === i.ip.address) throw new Error(`address cannot equal interface IP address`);
    g.vip = vip;
    return;
  }
  if (abbrev(kw, 'priority')) return void (group(i, n, true)!.priority = int(args[0], 0, 255));
  if (abbrev(kw, 'preempt')) {
    let delay: number | undefined;
    let reload: number | undefined;
    if (args.length) {
      if (!abbrev(args[0], 'delay')) throw wrong(args[0]!);
      const rest = args.slice(1);
      if (!rest.length) throw new Error('Incomplete command.');
      while (rest.length) {
        const word = /^\d+$/.test(rest[0]!) ? 'minimum' : rest.shift()!;
        if (abbrev(word, 'minimum')) delay = int(rest.shift(), 0, 3600);
        else if (abbrev(word, 'reload')) reload = int(rest.shift(), 0, 3600);
        else throw wrong(word);
      }
    }
    const g = group(i, n, true)!;
    g.preempt = true;
    if (delay !== undefined) g.preemptDelay = delay || undefined;
    if (reload !== undefined) g.preemptReload = reload || undefined;
    return;
  }
  if (abbrev(kw, 'authentication')) {
    const md5 = abbrev(args[0], 'md5');
    if (md5 && !abbrev(args[1], 'key-string')) throw args[1] === undefined ? new Error('Incomplete command.') : wrong(args[1]);
    const words = (md5 ? args.slice(2) : abbrev(args[0], 'text') && args[1] !== undefined ? args.slice(1) : args).filter((x, k, all) => !(all.length > 1 && k === 0 && (x === '0' || x === '7')));
    if (!words[0]) throw new Error('Incomplete command.');
    if (words.length > 1) throw wrong(words[1]!);
    if (!md5 && words[0].length > 8) throw new Error(INVALID);
    group(i, n, true)!.auth = { md5, key: words[0] };
    return;
  }
  if (abbrev(kw, 'timers')) {
    const w = [...args];
    const time = (min: number, max: number) => (w[0] !== undefined && 'msec'.startsWith(w[0].toLowerCase()) && w[0].length > 1 ? (w.shift(), int(w.shift(), min < 50 ? 15 : 50, 3000)) : int(w.shift(), min, max) * 1000);
    const hello = time(1, 254);
    const hold = time(2, 255);
    if (w.length) throw wrong(w[0]!);
    if (hold <= hello) throw new Error('Hold time must be greater than hello time');
    group(i, n, true)!.timers = { hello, hold };
    return;
  }
  if (abbrev(kw, 'name')) {
    if (!args[0]) throw new Error('Incomplete command.');
    return void (group(i, n, true)!.name = args[0]);
  }
  if (abbrev(kw, 'track')) {
    const target = tracked(i, args[0] ?? '');
    const value = abbrev(args[1], 'decrement') ? args[2] : args[1];
    const decrement = value === undefined ? 10 : int(value, 1, 255);
    const g = group(i, n, true)!;
    g.tracks = [...g.tracks.filter((t) => t.iface !== target), { iface: target, decrement }];
    return;
  }
  if (kw === undefined) throw new Error('Incomplete command.');
  throw wrong(kw);
}

export const HSRP_COMMANDS: Command[] = [
  { syntax: 'standby <args...>', modes: HSRP_MODES, help: '[group] ip <vip> | priority <n> | preempt [delay minimum <s> reload <s>] | timers [msec] <hello> [msec] <hold> | authentication [md5 key-string] <key> | name <name> | track <if> [decrement n] | version 1|2', run: (s, [rest]) => standby(s, rest!, false) },
  { syntax: 'no standby <args...>', modes: HSRP_MODES, help: 'Remove an HSRP group or setting', run: (s, [rest]) => standby(s, rest!, true) },
  ...['show standby', 'show standby all'].map((syntax): Command => ({ syntax, modes: EXEC, help: 'HSRP groups in detail', run: (s) => {
    const r = requireL3(s);
    return showStandby(r.hsrp, r.network?.scheduler.now ?? 0);
  } })),
  { syntax: 'show standby brief', modes: EXEC, help: 'One line per HSRP group', run: (s) => showStandbyBrief(requireL3(s).hsrp) },
];
