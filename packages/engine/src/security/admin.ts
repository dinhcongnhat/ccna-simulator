import { ipToInt, networkAddress, prefixToMask, type Ipv4Address } from '../core/addressing';
import type { Interface } from '../devices/device';
import type { Aaa, AaaMethod } from '../services/aaa';
import type { DhcpServer } from '../services/dhcp';

/** How a firewall is run: names, the DHCP server and relay per interface, who logs in how, and which messages are kept. */

export interface ConsoleRule {
  /** Server groups, then LOCAL. */
  groups: string[];
  local: boolean;
}

export const CONSOLES = ['ssh', 'telnet', 'serial', 'http', 'enable'] as const;
export type ConsoleKind = (typeof CONSOLES)[number];
export const PROMPT_WORDS = ['hostname', 'domain', 'priority', 'state', 'context'] as const;

/** `aaa-server` names its servers after the group and the address, so one box may be in two groups. */
export const serverName = (group: string, ip: string): string => `${group}:${ip}`;

export class FirewallAdmin {
  /** `name <ip> <name>`, used where a line takes an address. */
  readonly names = new Map<string, Ipv4Address>();
  namesOn = false;
  /** `prompt hostname priority state`. */
  prompt: string[] = [];
  /** `management-access <nameif>`: the one address that answers from inside a tunnel. */
  managementAccess?: string;
  /** `dhcpd address`, `dhcpd enable` and the rest. */
  readonly dhcpd = {
    ranges: new Map<string, { from: Ipv4Address; to: Ipv4Address }>(),
    enabled: new Set<string>(),
    dns: [] as Ipv4Address[],
    domain: undefined as string | undefined,
    lease: undefined as number | undefined,
    options: new Map<number, string>(),
  };
  readonly relay = { servers: [] as { ip: Ipv4Address; nameif: string }[], enabled: new Set<string>() };
  /** Which interface each syslog, SNMP and AAA host was given with. */
  readonly behind = new Map<string, string>();
  readonly console: Partial<Record<ConsoleKind, ConsoleRule>> = {};
  /** `aaa authorization exec LOCAL auto-enable`. */
  autoEnable?: ConsoleRule;
  accounting?: string;
  commandAuth?: ConsoleRule;
  /** `logging message <id> level <level>` and `no logging message <id>`. */
  readonly messages = new Map<number, number | 'off'>();
  /** `logging list <name> ...`: messages by level or number. */
  readonly lists = new Map<string, { level?: number; from?: number; to?: number }[]>();
  /** `sysopt noproxyarp <nameif>`. */
  readonly noProxyArp = new Set<string>();
  /** `failover link <name> <interface>`. */
  stateLink?: { name: string; iface: string };

  /** The severity a message is logged at; undefined drops it. */
  severity(line: string, usual: number): number | undefined {
    const id = Number(/^%FW-\d-(\d{6}):/.exec(line)?.[1]);
    const rule = this.messages.get(id);
    return rule === 'off' ? undefined : (rule ?? usual);
  }

  /** The DHCP pools behind `dhcpd`, one for each interface that is served. */
  serve(server: DhcpServer, interfaceNamed: (n: string) => Interface | undefined): void {
    for (const [name, p] of server.pools) if (p.nameif && !this.dhcpd.enabled.has(p.nameif)) server.pools.delete(name);
    for (const n of this.dhcpd.enabled) {
      const [ip, range] = [interfaceNamed(n)?.ip, this.dhcpd.ranges.get(n)];
      if (!ip || !range) {
        server.pools.delete(`dhcpd-${n}`);
        continue;
      }
      const o = this.dhcpd.options;
      const plain = Object.fromEntries([...o].filter(([k]) => k !== 3 && k !== 150));
      const address = (k: number) => o.get(k)?.replace(/^ip /, '').split(' ')[0];
      server.pools.set(`dhcpd-${n}`, {
        name: `dhcpd-${n}`, nameif: n, network: networkAddress(ip.address, ip.prefix), prefix: ip.prefix, range: [range.from, range.to],
        defaultRouter: address(3) ?? ip.address, dns: this.dhcpd.dns[0], moreDns: this.dhcpd.dns.slice(1), domain: this.dhcpd.domain,
        option150: address(150), leaseDays: (this.dhcpd.lease ?? 3600) / 86_400, ...(Object.keys(plain).length ? { options: plain } : {}),
      });
    }
  }

  /** Puts the `aaa ... console` rules where logins look for them. */
  apply(aaa: Aaa, vty: { authList?: string }, con: { authList?: string }): void {
    const methods = (r: ConsoleRule): AaaMethod[] => [...r.groups.map((group) => ({ kind: 'group' as const, group })), ...(r.local ? [{ kind: 'local' as const }] : [])];
    const c = this.console;
    const any = Object.keys(c).length > 0 || this.commandAuth || this.autoEnable;
    if (any) aaa.newModel = true;
    const list = (name: string, r: ConsoleRule | undefined) => (r ? (aaa.login.set(name, methods(r)), name) : (aaa.login.delete(name), undefined));
    const remote = list('_vty', c.ssh ?? c.telnet);
    if (remote || vty.authList === '_vty') vty.authList = remote;
    const serial = list('_serial', c.serial);
    if (serial || con.authList === '_serial') con.authList = serial;
    if (c.enable) aaa.enableMethods = [...methods(c.enable), { kind: 'enable' }];
    if (this.autoEnable) aaa.authorization.set('default', methods(this.autoEnable));
    if (this.accounting) aaa.accounting.set('default', { mode: 'start-stop', methods: [{ kind: 'group', group: this.accounting }] });
    if (this.commandAuth) for (const level of [1, 15]) aaa.commandAuthorization.set(`${level} default`, methods(this.commandAuth));
  }

  config(): string[][] {
    const rule = (r: ConsoleRule) => [...r.groups, ...(r.local ? ['LOCAL'] : [])].join(' ');
    const d = this.dhcpd;
    return [
      [...(this.namesOn || this.names.size ? ['names'] : []), ...[...this.names].map(([n, a]) => `name ${a} ${n}`)],
      [
        ...CONSOLES.filter((k) => this.console[k]).map((k) => `aaa authentication ${k} console ${rule(this.console[k]!)}`),
        ...(this.autoEnable ? [`aaa authorization exec ${this.autoEnable.local ? 'LOCAL' : 'authentication-server'} auto-enable`] : []),
        ...(this.commandAuth ? [`aaa authorization command ${rule(this.commandAuth)}`] : []),
        ...(this.accounting ? [`aaa accounting ssh console ${this.accounting}`] : []),
      ],
      [...(this.managementAccess ? [`management-access ${this.managementAccess}`] : []), ...[...this.noProxyArp].map((n) => `sysopt noproxyarp ${n}`), ...(this.prompt.length ? [`prompt ${this.prompt.join(' ')}`] : [])],
      [
        ...(d.dns.length ? [`dhcpd dns ${d.dns.join(' ')}`] : []),
        ...(d.lease !== undefined ? [`dhcpd lease ${d.lease}`] : []),
        ...(d.domain ? [`dhcpd domain ${d.domain}`] : []),
        ...[...d.options].map(([k, v]) => `dhcpd option ${k} ${v}`),
        ...[...d.ranges].map(([n, r]) => `dhcpd address ${r.from}-${r.to} ${n}`),
        ...[...d.enabled].map((n) => `dhcpd enable ${n}`),
      ],
      [...this.relay.servers.map((r) => `dhcprelay server ${r.ip} ${r.nameif}`), ...[...this.relay.enabled].map((n) => `dhcprelay enable ${n}`)],
      [
        ...[...this.lists].flatMap(([n, l]) => l.map((x) => `logging list ${n} ${x.from === undefined ? `level ${x.level}` : `message ${x.from}${x.to !== x.from ? `-${x.to}` : ''}`}`)),
        ...[...this.messages].map(([id, l]) => (l === 'off' ? `no logging message ${id}` : `logging message ${id} level ${l}`)),
      ],
      this.stateLink ? [`failover link ${this.stateLink.name} ${this.stateLink.iface}`] : [],
    ];
  }

  /** An interface lost its name. */
  forget(nameif: string): void {
    this.dhcpd.ranges.delete(nameif);
    this.dhcpd.enabled.delete(nameif);
    this.relay.enabled.delete(nameif);
    this.relay.servers = this.relay.servers.filter((x) => x.nameif !== nameif);
    this.noProxyArp.delete(nameif);
    if (this.managementAccess === nameif) this.managementAccess = undefined;
  }
}

/** Whether both ends of a `dhcpd address` range are in the network of the interface, the right way round. */
export function rangeProblem(from: Ipv4Address, to: Ipv4Address, i: Interface): string | undefined {
  if (!i.ip) return `Interface ${i.nameif} has no address yet`;
  const net = networkAddress(i.ip.address, i.ip.prefix);
  if (networkAddress(from, i.ip.prefix) !== net || networkAddress(to, i.ip.prefix) !== net) return `Address range subnet is not the same as interface subnet (${net} ${prefixToMask(i.ip.prefix)})`;
  if (ipToInt(from) > ipToInt(to)) return `${from} is after ${to}`;
  if (ipToInt(from) <= ipToInt(i.ip.address) && ipToInt(i.ip.address) <= ipToInt(to)) return `The range holds the address of the interface itself (${i.ip.address})`;
  return undefined;
}
