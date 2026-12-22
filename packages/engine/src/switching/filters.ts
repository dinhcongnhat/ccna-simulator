import type { MacAddress } from '../core/addressing';
import { isIpv6Packet, type Frame, type IpPacket } from '../core/frames';
import { evaluateAcl, type Acl } from '../services/acl';

/** MAC access lists and VLAN access maps. */

export interface MacMatch {
  mac?: MacAddress;
  /** Bits that do not have to agree. */
  wildcard?: MacAddress;
}

export interface MacAclEntry {
  seq: number;
  action: 'permit' | 'deny';
  src: MacMatch;
  dst: MacMatch;
  type?: number;
  matches: number;
}

export interface MacAcl {
  name: string;
  entries: MacAclEntry[];
}

export interface AccessMapEntry {
  seq: number;
  action: 'forward' | 'drop';
  log?: boolean;
  ip: string[];
  mac: string[];
}

const ETHERTYPES: Record<string, number> = { arp: 0x0806, bpdu: 0x010b, ipv6: 0x86dd, vtp: 0x2003, cdp: 0x2000, lldp: 0x88cc, 'pppoe-discovery': 0x8863, 'pppoe-session': 0x8864, isis: 0x00fe };
export const MAC_ACL_TYPES: Record<string, number> = { aarp: 0x80f3, amber: 0x6008, appletalk: 0x809b, 'dec-spanning': 0x8038, 'decnet-iv': 0x6003, 'etype-6000': 0x6000, lat: 0x6004, 'mop-console': 0x6002, 'mop-dump': 0x6001, 'vines-ip': 0x0bad, 'xns-idp': 0x0600 };

const typeOf = (f: Frame): number => (isIpv6Packet(f.payload) ? 0x86dd : ETHERTYPES[f.payload.kind] ?? 0x0800);
const isIp = (f: Frame): boolean => typeOf(f) === 0x0800;

const bits = (mac: string) => parseInt(mac.replace(/\./g, ''), 16);

function hit(m: MacMatch, mac: MacAddress): boolean {
  if (m.mac === undefined) return true;
  if (!m.wildcard) return m.mac === mac;
  const [a, b, w] = [BigInt(bits(m.mac)), BigInt(bits(mac)), BigInt(bits(m.wildcard))];
  return (a | w) === (b | w);
}

export function macAclPermits(acl: MacAcl, f: Frame): boolean {
  for (const e of acl.entries) {
    if (!hit(e.src, f.src) || !hit(e.dst, f.dst) || (e.type !== undefined && e.type !== typeOf(f))) continue;
    e.matches++;
    return e.action === 'permit';
  }
  return false;
}

export class L2Filters {
  readonly macAcls = new Map<string, MacAcl>();
  readonly maps = new Map<string, AccessMapEntry[]>();
  /** `vlan filter <map> vlan-list <list>`, by VLAN. */
  readonly filters = new Map<number, string>();
  readonly drops = new Map<number, number>();

  constructor(private readonly acl: (name: string) => Acl | undefined, private readonly log: string[]) {}

  /** `mac access-group <name> in`: MAC lists look at everything but IPv4. */
  portPermits(name: string | undefined, f: Frame): boolean {
    const acl = name === undefined ? undefined : this.macAcls.get(name);
    return !acl || isIp(f) || macAclPermits(acl, f);
  }

  /** What the access map of a VLAN says about a frame, bridged or routed into it. */
  vlanPermits(vlan: number, f: Frame): boolean {
    const name = this.filters.get(vlan);
    const map = name === undefined ? undefined : this.maps.get(name);
    if (!map?.length) return true;
    const ip = isIp(f);
    for (const e of map) {
      const any = !e.ip.length && !e.mac.length;
      const match = any || (ip ? e.ip.some((n) => {
        const acl = this.acl(n);
        return acl && evaluateAcl(acl, f.payload as IpPacket) === 'permit';
      }) : e.mac.some((n) => {
        const acl = this.macAcls.get(n);
        return acl && macAclPermits(acl, f);
      }));
      if (match) return e.action === 'forward' || this.drop(vlan, f, e.log);
    }
    // Kinds of traffic the map names somewhere are dropped when nothing matched; the others pass.
    return !map.some((e) => (ip ? e.ip.length : e.mac.length)) || this.drop(vlan, f);
  }

  private drop(vlan: number, f: Frame, log?: boolean): false {
    this.drops.set(vlan, (this.drops.get(vlan) ?? 0) + 1);
    if (log && isIp(f)) {
      const p = f.payload as IpPacket;
      this.log.push(`%SW_VACL-6-ACCESSLOGP: vlan ${vlan} (port 0) denied ${p.kind} ${p.src} -> ${p.dst}, 1 packet`);
    }
    return false;
  }

  config(list: (v: Iterable<number>) => string): string[] {
    const out: string[] = [];
    for (const a of this.macAcls.values()) out.push(`mac access-list extended ${a.name}`, ...a.entries.map((e) => ` ${macEntryText(e)}`), '!');
    for (const [name, entries] of this.maps) for (const e of entries) out.push(`vlan access-map ${name} ${e.seq}`, ...(e.ip.length ? [` match ip address ${e.ip.join(' ')}`] : []), ...e.mac.map((m) => ` match mac address ${m}`), ` action ${e.action}${e.log ? ' log' : ''}`, '!');
    const byMap = new Map<string, number[]>();
    for (const [v, n] of [...this.filters].sort(([a], [b]) => a - b)) byMap.set(n, [...(byMap.get(n) ?? []), v]);
    for (const [n, v] of byMap) out.push(`vlan filter ${n} vlan-list ${list(v)}`);
    return out;
  }
}

const side = (m: MacMatch) => (m.mac === undefined ? 'any' : m.wildcard ? `${m.mac} ${m.wildcard}` : `host ${m.mac}`);

export function macEntryText(e: MacAclEntry): string {
  const type = e.type === undefined ? '' : ` ${Object.keys(MAC_ACL_TYPES).find((k) => MAC_ACL_TYPES[k] === e.type) ?? `0x${e.type.toString(16).toUpperCase()} 0x0`}`;
  return `${e.action} ${side(e.src)} ${side(e.dst)}${type}`;
}
