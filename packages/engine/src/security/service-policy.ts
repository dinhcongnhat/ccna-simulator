import type { IpPacket, TcpData } from '../core/frames';
import type { Interface } from '../devices/device';
import { formatPortMatch, portMatches, type PortMatch } from '../services/acl';
import type { PolicyStore } from './policy';

/**
 * The modular policy framework: class maps pick traffic, policy maps say what happens to it, and
 * `service-policy` puts a policy map on an interface or on all of them. The class inspection_default
 * of global_policy is kept by the engine itself; everything else is here.
 */

export type ClassMatch =
  | { k: 'any' }
  | { k: 'default' }
  | { k: 'acl'; name: string }
  | { k: 'port'; protocol: 'tcp' | 'udp'; port: PortMatch }
  | { k: 'dscp'; words: string[]; values: number[] }
  | { k: 'tunnel-group'; name: string };

export interface TrafficClass {
  name: string;
  match?: ClassMatch;
  description?: string;
}

export interface Police {
  /** Bits per second, and the bucket in bytes. */
  rate: number;
  burst: number;
  tokens: number;
  at: number;
  conformed: number;
  exceeded: number;
}

export interface ClassActions {
  inspect: Set<string>;
  /** `inspect http <map>`. */
  httpMap?: string;
  conns?: number;
  embryonic?: number;
  perClient?: number;
  /** `set connection timeout idle|half-closed|embryonic`, in milliseconds. */
  idle?: number;
  halfClosed?: number;
  halfOpen?: number;
  decrementTtl?: boolean;
  /** `set connection advanced-options tcp-state-bypass`. */
  stateBypass?: boolean;
  /** `priority`: first in the queue. */
  priority?: boolean;
  policeIn?: Police;
  policeOut?: Police;
  packets: number;
  drops: number;
}

export const newActions = (): ClassActions => ({ inspect: new Set(), packets: 0, drops: 0 });

export interface PolicyMap {
  name: string;
  description?: string;
  classes: Map<string, ClassActions>;
}

export const HTTP_FIELDS = ['uri', 'args', 'method', 'host', 'user-agent', 'content-type', 'body'] as const;
export type HttpField = (typeof HTTP_FIELDS)[number];
export interface HttpMatch {
  not?: boolean;
  field: HttpField;
  by: { regex: string } | { regexClass: string } | { word: string };
}
export interface HttpClass {
  name: string;
  any: boolean;
  matches: HttpMatch[];
}
export interface HttpRule {
  /** A class map, or one match written in the policy map itself. */
  what: string | HttpMatch;
  action?: 'drop-connection' | 'reset' | 'log';
  log?: boolean;
  hits: number;
}
export interface HttpMap {
  name: string;
  rules: HttpRule[];
}

const HEAD: Partial<Record<HttpField, RegExp>> = { host: /^Host: (.*)$/im, 'user-agent': /^User-Agent: (.*)$/im, 'content-type': /^Content-Type: (.*)$/im };

function fieldOf(text: string, field: HttpField): string {
  const [method = '', target = ''] = text.split('\r\n')[0]!.split(' ');
  if (field === 'method') return method;
  if (field === 'uri') return target.split('?')[0]!;
  if (field === 'args') return target.split('?')[1] ?? '';
  if (field === 'body') return text.split('\r\n\r\n')[1] ?? '';
  return HEAD[field]!.exec(text.split('\r\n\r\n')[0]!)?.[1] ?? '';
}

export const httpMatchText = (m: HttpMatch): string => {
  const what = m.field === 'body' ? 'request body' : m.field === 'uri' || m.field === 'args' || m.field === 'method' ? `request ${m.field}` : `request header ${m.field}`;
  return `match ${m.not ? 'not ' : ''}${what} ${'word' in m.by ? m.by.word : 'regex' in m.by ? `regex ${m.by.regex}` : `regex class ${m.by.regexClass}`}`;
};

export class ServicePolicies {
  readonly classes = new Map<string, TrafficClass>();
  readonly maps = new Map<string, PolicyMap>();
  /** `service-policy <map> interface <nameif>`. */
  readonly on = new Map<string, string>();
  readonly regexes = new Map<string, string>();
  readonly regexClasses = new Map<string, string[]>();
  readonly httpClasses = new Map<string, HttpClass>();
  readonly httpMaps = new Map<string, HttpMap>();
  /** `policy-map type inspect dns <name>`: the longest answer it takes. */
  readonly dnsMaps = new Map<string, number | undefined>([['preset_dns_map', 512]]);

  constructor(private readonly policy: PolicyStore, private readonly now: () => number) {}

  private takes(name: string, p: IpPacket, group?: string): boolean {
    if (name === 'class-default') return true;
    const m = this.classes.get(name)?.match;
    if (!m) return false;
    switch (m.k) {
      case 'any':
        return true;
      case 'acl': {
        const acl = this.policy.acls.get(m.name);
        return acl !== undefined && this.policy.check(acl, p)?.action === 'permit';
      }
      case 'port':
        return p.kind === m.protocol && portMatches(m.port, p.dstPort);
      case 'dscp':
        return m.values.includes(p.dscp ?? 0);
      case 'tunnel-group':
        return group === m.name;
      case 'default':
        return p.kind === 'icmp' || p.kind === 'tcp' || p.kind === 'udp';
    }
  }

  /** What is done to a new flow. The policy of an interface comes before the global one. */
  select(ingress: Interface, egress: Interface, p: IpPacket, group?: string): { name: string; act: ClassActions; global: boolean }[] {
    const bound = [this.on.get(ingress.nameif ?? ''), this.on.get(egress.nameif ?? '')].filter((x) => x !== undefined);
    return [...new Set([...bound, 'global_policy'])].flatMap((map) => {
      // A flow meets the first class of each policy map that takes it.
      const hit = [...(this.maps.get(map)?.classes ?? [])].find(([c]) => this.takes(c, p, group));
      return hit ? [{ name: `${map} ${hit[0]}`, act: hit[1], global: map === 'global_policy' }] : [];
    });
  }

  /** Whether a packet fits the rate; one that does not is dropped. */
  within(b: Police | undefined, bytes: number): boolean {
    if (!b) return true;
    const now = this.now();
    b.tokens = Math.min(b.burst, b.tokens + ((now - b.at) / 1000) * (b.rate / 8));
    b.at = now;
    if (b.tokens < bytes) {
      b.exceeded++;
      return false;
    }
    b.tokens -= bytes;
    b.conformed++;
    return true;
  }

  private says(m: HttpMatch, text: string): boolean {
    const value = fieldOf(text, m.field);
    const test = (name: string) => {
      const pattern = this.regexes.get(name);
      return pattern !== undefined && new RegExp(pattern).test(value);
    };
    const hit = 'word' in m.by ? value.toLowerCase() === m.by.word.toLowerCase() : 'regex' in m.by ? test(m.by.regex) : (this.regexClasses.get(m.by.regexClass) ?? []).some(test);
    return hit !== (m.not ?? false);
  }

  /** The first rule of an HTTP map that takes a request. */
  http(map: string, d: TcpData): HttpRule | undefined {
    const r = this.httpMaps.get(map)?.rules.find((x) => {
      if (typeof x.what !== 'string') return this.says(x.what, d.text);
      const c = this.httpClasses.get(x.what);
      return c !== undefined && c.matches.length > 0 && (c.any ? c.matches.some((m) => this.says(m, d.text)) : c.matches.every((m) => this.says(m, d.text)));
    });
    if (r) r.hits++;
    return r;
  }

  config(clock: (ms: number) => string): { before: string[]; maps: string[]; bind: string[] } {
    const before: string[] = [...this.regexes].map(([n, p]) => `regex ${n} "${p}"`);
    for (const [n, list] of this.regexClasses) before.push(`class-map type regex match-any ${n}`, ...list.map((r) => ` match regex ${r}`));
    for (const c of this.httpClasses.values()) before.push(`class-map type inspect http match-${c.any ? 'any' : 'all'} ${c.name}`, ...c.matches.map((m) => ` ${httpMatchText(m)}`));
    for (const c of this.classes.values()) before.push(`class-map ${c.name}`, ...(c.description ? [` description ${c.description}`] : []), ...(c.match ? [` ${matchText(c.match)}`] : []));
    for (const [n, max] of this.dnsMaps) if (n !== 'preset_dns_map' || max !== 512) before.push(`policy-map type inspect dns ${n}`, ' parameters', ...(max ? [`  message-length maximum ${max}`] : []));
    for (const m of this.httpMaps.values()) before.push(`policy-map type inspect http ${m.name}`, ...m.rules.flatMap((r) => [typeof r.what === 'string' ? ` class ${r.what}` : ` ${httpMatchText(r.what)}`, ...(r.action ? [`  ${r.action}${r.log && r.action !== 'log' ? ' log' : ''}`] : [])]));
    const maps = [...this.maps.values()].filter((m) => m.name !== 'global_policy').flatMap((m) => [`policy-map ${m.name}`, ...(m.description ? [` description ${m.description}`] : []), ...this.classConfig(m, clock)]);
    return { before, maps, bind: [...this.on].map(([n, m]) => `service-policy ${m} interface ${n}`) };
  }

  classConfig(m: PolicyMap | undefined, clock: (ms: number) => string): string[] {
    return [...(m?.classes ?? [])].flatMap(([name, a]) => {
      const police = (p: Police | undefined, dir: string) => (p ? [`  police ${dir} ${p.rate} ${p.burst}`] : []);
      return [
        ` class ${name}`,
        ...[...a.inspect].sort().map((i) => `  inspect ${i}`),
        ...(a.httpMap ? [`  inspect http ${a.httpMap}`] : []),
        ...(a.conns ? [`  set connection conn-max ${a.conns}`] : []),
        ...(a.embryonic ? [`  set connection embryonic-conn-max ${a.embryonic}`] : []),
        ...(a.perClient ? [`  set connection per-client-max ${a.perClient}`] : []),
        ...(a.decrementTtl ? ['  set connection decrement-ttl'] : []),
        ...(a.idle ? [`  set connection timeout idle ${clock(a.idle)}`] : []),
        ...(a.halfClosed ? [`  set connection timeout half-closed ${clock(a.halfClosed)}`] : []),
        ...(a.halfOpen ? [`  set connection timeout embryonic ${clock(a.halfOpen)}`] : []),
        ...(a.stateBypass ? ['  set connection advanced-options tcp-state-bypass'] : []),
        ...(a.priority ? ['  priority'] : []),
        ...police(a.policeIn, 'input'),
        ...police(a.policeOut, 'output'),
      ];
    });
  }
}

export function matchText(m: ClassMatch): string {
  switch (m.k) {
    case 'any':
      return 'match any';
    case 'default':
      return 'match default-inspection-traffic';
    case 'acl':
      return `match access-list ${m.name}`;
    case 'port':
      return `match port ${m.protocol}${formatPortMatch(m.port)}`;
    case 'dscp':
      return `match dscp ${m.words.join(' ')}`;
    case 'tunnel-group':
      return `match tunnel-group ${m.name}`;
  }
}
