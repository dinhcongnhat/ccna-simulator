import { ipToInt, type Ipv4Address, type MacAddress } from '../core/addressing';
import type { VrrpMessage } from '../core/frames';
import { shortName, type Interface, type VrrpGroupConfig } from '../devices/device';

export type VrrpState = 'Init' | 'Backup' | 'Master';

export const VRRP_DEFAULT_PRIORITY = 100;
/** The priority of the router that owns the virtual IP as a real interface address. */
export const VRRP_OWNER_PRIORITY = 255;

/** One VRRP group on one interface, as this router sees it. */
export interface VrrpGroupStatus {
  iface: Interface;
  config: VrrpGroupConfig;
  state: VrrpState;
  /** The master's address and priority, from its last advertisement (or this router). */
  master?: { ip: Ipv4Address; priority: number };
  changes: number;
  lastChange: number;
  /** Advertisements heard this round, by sender. */
  heard: Map<Ipv4Address, VrrpMessage>;
  /** The neighbor whose advertisements were last refused, so the log says it once. */
  refused?: string;
}

export interface VrrpHooks {
  interfaces: Interface[];
  log: string[];
  now(): number;
  send(iface: Interface, msg: VrrpMessage, srcMac: MacAddress): void;
  debug?(line: string): void;
  /** Whether a track object is up. */
  trackUp?(object: number): boolean;
}

const sameAuth = (a: { md5: boolean; key: string } | undefined, b: { md5: boolean; key: string } | undefined): boolean => a?.key === b?.key && a?.md5 === b?.md5;

/** VRRP uses 0000.5e00.01XX, with the group number (1-255) in the last byte. */
export function vrrpVirtualMac(group: number): MacAddress {
  return `0000.5e00.01${group.toString(16).padStart(2, '0')}`;
}

/**
 * VRRPv2 for one router. Unlike HSRP only the master speaks: it advertises every interval from the
 * virtual MAC, and backups listen. A backup that hears no master in a round takes over; a master
 * that hears a better master steps down; a backup with preemption (the default) takes over from a
 * worse master. The router whose interface address is the virtual IP is the owner: priority 255,
 * always master while it is up.
 */
export class Vrrp {
  private readonly status = new Map<string, VrrpGroupStatus>();

  constructor(private readonly hooks: VrrpHooks) {}

  groups(): VrrpGroupStatus[] {
    const live = new Set<string>();
    const out: VrrpGroupStatus[] = [];
    for (const iface of this.hooks.interfaces) {
      for (const config of iface.vrrp ?? []) {
        const key = `${iface.name}|${config.group}`;
        live.add(key);
        let st = this.status.get(key);
        if (!st || st.iface !== iface) {
          st = { iface, config, state: 'Init', changes: 0, lastChange: this.hooks.now(), heard: new Map() };
          this.status.set(key, st);
        }
        st.config = config;
        out.push(st);
      }
    }
    for (const key of [...this.status.keys()]) if (!live.has(key)) this.status.delete(key);
    return out;
  }

  /** True when this router's interface address is the virtual IP. */
  isOwner(st: VrrpGroupStatus): boolean {
    return st.config.vip !== undefined && st.iface.ip?.address === st.config.vip;
  }

  tracked(object: number): boolean {
    return this.hooks.trackUp?.(object) ?? true;
  }

  priority(st: VrrpGroupStatus): number {
    if (this.isOwner(st)) return VRRP_OWNER_PRIORITY;
    const lost = (st.config.tracks ?? []).reduce((sum, t) => sum + (this.hooks.trackUp?.(t.object) === false ? t.decrement : 0), 0);
    return Math.max(1, st.config.priority - lost);
  }

  tick(): void {
    for (const st of this.groups()) {
      st.heard.clear();
      if (st.state !== 'Master' || !st.iface.isUp || !st.iface.ip || !st.config.vip) continue;
      this.hooks.send(st.iface, { group: st.config.group, priority: this.priority(st), vip: st.config.vip, interval: st.config.advertise ?? 1, ...(st.config.auth ? { auth: st.config.auth } : {}) }, vrrpVirtualMac(st.config.group));
    }
  }

  receive(iface: Interface, msg: VrrpMessage, src: Ipv4Address): void {
    const st = this.groups().find((g) => g.iface === iface && g.config.group === msg.group);
    if (!st) return;
    const auth = sameAuth(st.config.auth, msg.auth);
    if (!auth || msg.interval !== (st.config.advertise ?? 1)) {
      const why = `${src}|${auth}`;
      if (st.refused !== why && !auth) this.hooks.log.push(`%VRRP-4-BADAUTHTYPE: Bad authentication from ${src}, group ${msg.group}, type ${msg.auth ? (msg.auth.md5 ? 254 : 1) : 0}`);
      if (st.refused !== why) this.hooks.debug?.(`VRRP: Grp ${msg.group} Advertisement from ${src} has ${auth ? `an incorrect advertisement interval ${msg.interval}` : 'failed authentication'}, ignored`);
      st.refused = why;
      return;
    }
    st.refused = undefined;
    st.heard.set(src, msg);
  }

  settle(): boolean {
    let changed = false;
    for (const st of this.groups()) {
      const next = this.elect(st);
      if (next === st.state) continue;
      this.hooks.log.push(`%VRRP-6-STATECHANGE: ${shortName(st.iface.name)} Grp ${st.config.group} state ${st.state} -> ${next}`);
      this.hooks.debug?.(`VRRP: Grp ${st.config.group} Event - ${next === 'Master' ? 'Master down timer expired' : next === 'Backup' ? 'Advert higher or equal priority' : 'shutdown'}`);
      st.state = next;
      st.changes++;
      st.lastChange = this.hooks.now();
      changed = true;
    }
    return changed;
  }

  private elect(st: VrrpGroupStatus): VrrpState {
    const ip = st.iface.ip;
    if (!st.iface.isUp || !ip || !st.config.vip) {
      st.master = undefined;
      return 'Init';
    }
    const mine = { ip: ip.address, priority: this.priority(st) };
    const better = (a: { ip: string; priority: number }, b: { ip: string; priority: number }) =>
      a.priority > b.priority || (a.priority === b.priority && ipToInt(a.ip) > ipToInt(b.ip));
    const masters = [...st.heard].map(([from, m]) => ({ ip: from, priority: m.priority })).sort((a, b) => (better(a, b) ? -1 : 1));
    const best = masters[0];
    // The owner goes straight to master; anyone else listens for a round first.
    if (st.state === 'Init' && !this.isOwner(st)) {
      st.master = best;
      return 'Backup';
    }
    let next: VrrpState;
    if (!best) next = 'Master';
    else if (st.state === 'Master') next = better(best, mine) ? 'Backup' : 'Master';
    else next = (st.config.preempt || this.isOwner(st)) && better(mine, best) ? 'Master' : 'Backup';
    st.master = next === 'Master' ? mine : best;
    return next;
  }

  /** The virtual MAC to answer ARP with, when we are master for `vip` on this interface. */
  activeMacFor(iface: Interface, vip: Ipv4Address): MacAddress | undefined {
    const st = this.groups().find((g) => g.iface === iface && g.state === 'Master' && g.config.vip === vip);
    return st && vrrpVirtualMac(st.config.group);
  }

  ownsMac(iface: Interface, mac: MacAddress): boolean {
    return this.groups().some((g) => g.iface === iface && g.state === 'Master' && vrrpVirtualMac(g.config.group) === mac);
  }

  ownsVip(ip: Ipv4Address): boolean {
    return this.groups().some((g) => g.state === 'Master' && g.iface.isUp && g.config.vip === ip);
  }
}

// ---------------------------------------------------------------- show vrrp

export function showVrrpBrief(v: Vrrp): string {
  const rows = v.groups().map((st) => {
    const own = v.isOwner(st) ? 'Y' : ' ';
    const pre = st.config.preempt ? 'Y' : ' ';
    const prio = v.priority(st);
    // Master down interval: 3 x advertisement + skew, in milliseconds.
    const time = (st.config.advertise ?? 1) * 3000 + Math.round(((256 - prio) * 1000) / 256);
    return `${shortName(st.iface.name).padEnd(19)}${String(st.config.group).padEnd(4)}${String(prio).padEnd(4)}${String(time).padEnd(6)}${own.padEnd(4)}${pre}  ${st.state.padEnd(8)}${(st.master?.ip ?? 'unknown').padEnd(16)}${st.config.vip ?? 'unknown'}`;
  });
  return ['Interface          Grp Pri Time  Own Pre State   Master addr     Group addr', ...rows].join('\n');
}

export function showVrrp(v: Vrrp): string {
  const out: string[] = [];
  for (const st of v.groups()) {
    const prio = v.priority(st);
    const local = st.master?.ip === st.iface.ip?.address;
    const every = `${(st.config.advertise ?? 1).toFixed(3)} sec`;
    const down = ((st.config.advertise ?? 1) * 3 + (256 - prio) / 256).toFixed(3);
    out.push(
      `${st.iface.name} - Group ${st.config.group}${st.config.description ? `\n  ${st.config.description}` : ''}`,
      `  State is ${st.state}`,
      `  Virtual IP address is ${st.config.vip ?? 'unknown'}`,
      `  Virtual MAC address is ${vrrpVirtualMac(st.config.group)}`,
      `  Advertisement interval is ${every}`,
      `  Preemption ${st.config.preempt ? 'enabled' : 'disabled'}`,
      `  Priority is ${prio}${v.isOwner(st) ? ' (IP address owner)' : prio !== st.config.priority ? ` (cfgd ${st.config.priority})` : ''}`,
      ...(st.config.tracks ?? []).map((t) => `    Track object ${t.object} state ${v.tracked(t.object) ? 'Up' : 'Down'} decrement ${t.decrement}`),
      ...(st.config.auth ? [st.config.auth.md5 ? '  Authentication MD5, key-string' : `  Authentication text, string "${st.config.auth.key}"`] : []),
      `  Master Router is ${st.master ? `${st.master.ip}${local ? ' (local)' : ''}, priority is ${st.master.priority}` : 'unknown'}`,
      `  Master Advertisement interval is ${every}`,
      `  Master Down interval is ${down} sec`,
    );
  }
  return out.join('\n');
}
