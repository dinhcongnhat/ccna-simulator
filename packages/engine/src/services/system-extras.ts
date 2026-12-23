/**
 * IOS settings that have no protocol behaviour of their own in the simulator but must be
 * accepted, stored, shown in `show` output and written to the running-config exactly as IOS
 * does: banners, syslog targets, login hardening, VTP identity, static MAC entries and SPAN.
 */

export type BannerKind = 'motd' | 'login' | 'exec';
export type SpanDirection = 'both' | 'rx' | 'tx';
export type VtpMode = 'server' | 'client' | 'transparent' | 'off';

export const SYSLOG_LEVELS = ['emergencies', 'alerts', 'critical', 'errors', 'warnings', 'notifications', 'informational', 'debugging'] as const;
export type SyslogLevel = (typeof SYSLOG_LEVELS)[number];

/** Syslog facilities by their number. */
export const FACILITIES = ['kern', 'user', 'mail', 'daemon', 'auth', 'syslog', 'lpr', 'news', 'uucp', 'sys9', 'sys10', 'sys11', 'sys12', 'sys13', 'sys14', 'cron', 'local0', 'local1', 'local2', 'local3', 'local4', 'local5', 'local6', 'local7'];

export interface StaticMacEntry {
  mac: string;
  vlan: number;
  /** Undefined: `drop`. */
  port?: string;
}

export interface SpanSession {
  sources: { name: string; direction: SpanDirection }[];
  destination?: string;
  /** `source vlan <list>`. */
  vlans?: { vlan: number; direction: SpanDirection }[];
  /** `filter vlan <list>`. */
  filter?: number[];
  /** RSPAN: `source remote vlan` and `destination remote vlan`. */
  sourceRemote?: number;
  remote?: number;
  /** `encapsulation replicate`, and `ingress`: the analyzer may send. */
  replicate?: boolean;
  ingress?: boolean;
}

export class IosExtras {
  readonly banners: Partial<Record<BannerKind, string>> = {};
  readonly logging = {
    /** `no logging on` leaves only the console. */
    enabled: true,
    hosts: [] as string[],
    trap: undefined as SyslogLevel | undefined,
    buffered: true,
    /** `logging buffered <size>`; undefined keeps the default buffer. */
    bufferedSize: undefined as number | undefined,
    bufferedLevel: undefined as SyslogLevel | undefined,
    /** `no logging console` turns console messages off. */
    console: true,
    consoleLevel: undefined as SyslogLevel | undefined,
    monitor: true,
    monitorLevel: undefined as SyslogLevel | undefined,
    /** `logging source-interface`: the address syslog packets leave from. */
    sourceInterface: undefined as string | undefined,
    /** `logging host <ip> transport udp port <n>`. */
    hostOptions: new Map<string, { protocol?: 'udp' | 'tcp'; port?: number; vrf?: string }>(),
    /** `logging facility`: 23 is local7, the default. */
    facility: undefined as number | undefined,
    /** `logging origin-id hostname|ip|string <text>`. */
    originId: undefined as string | undefined,
    userinfo: false,
  };
  /** `login on-success log` and `login on-failure log`. */
  readonly loginLog = { success: false, failure: false };
  /** `service sequence-numbers`. */
  sequenceNumbers = false;
  loginBlock?: { seconds: number; attempts: number; within: number };
  passwordMinLength?: number;
  readonly vtp: import('../switching/vtp').VtpSettings = { mode: 'server', domain: '', password: '', version: 1, revision: 0 };
  readonly staticMacs: StaticMacEntry[] = [];
  /** `arp <ip> <mac> arpa`: addresses that never have to be asked for. */
  readonly staticArps = new Map<string, string>();
  readonly span = new Map<number, SpanSession>();
  udld = false;
  udldAggressive = false;

  /** Global running-config lines, in the order IOS prints them. */
  globalConfig(): string[] {
    const out: string[] = [];
    if (this.passwordMinLength !== undefined) out.push(`security passwords min-length ${this.passwordMinLength}`);
    if (this.loginBlock) out.push(`login block-for ${this.loginBlock.seconds} attempts ${this.loginBlock.attempts} within ${this.loginBlock.within}`);
    if (!this.logging.enabled) out.push('no logging on');
    if (!this.logging.buffered) out.push('no logging buffered');
    else if (this.logging.bufferedSize !== undefined || this.logging.bufferedLevel) {
      out.push(`logging buffered${this.logging.bufferedSize !== undefined ? ` ${this.logging.bufferedSize}` : ''}${this.logging.bufferedLevel ? ` ${this.logging.bufferedLevel}` : ''}`);
    }
    if (!this.logging.console) out.push('no logging console');
    else if (this.logging.consoleLevel) out.push(`logging console ${this.logging.consoleLevel}`);
    if (!this.logging.monitor) out.push('no logging monitor');
    else if (this.logging.monitorLevel) out.push(`logging monitor ${this.logging.monitorLevel}`);
    if (this.loginLog.failure) out.push('login on-failure log');
    if (this.loginLog.success) out.push('login on-success log');
    return out;
  }

  /** Running-config lines that IOS prints after the interfaces (syslog hosts, banners, SPAN). */
  trailingConfig(): string[] {
    const out: string[] = [];
    if (this.logging.trap) out.push(`logging trap ${this.logging.trap}`);
    if (this.logging.sourceInterface) out.push(`logging source-interface ${this.logging.sourceInterface}`);
    if (this.logging.facility !== undefined && this.logging.facility !== 23) out.push(`logging facility ${FACILITIES[this.logging.facility]}`);
    if (this.logging.originId) out.push(`logging origin-id ${this.logging.originId}`);
    if (this.logging.userinfo) out.push('logging userinfo');
    for (const h of this.logging.hosts) {
      const o = this.logging.hostOptions.get(h);
      out.push(`logging host ${h}${o?.vrf ? ` vrf ${o.vrf}` : ''}${o?.protocol ? ` transport ${o.protocol}${o.port !== undefined ? ` port ${o.port}` : ''}` : ''}`);
    }
    for (const [ip, mac] of this.staticArps) out.push(`arp ${ip} ${mac} ARPA`);
    for (const m of this.staticMacs) out.push(`mac address-table static ${m.mac} vlan ${m.vlan} ${m.port === undefined ? 'drop' : `interface ${m.port}`}`);
    for (const [id, s] of [...this.span].sort(([a], [b]) => a - b)) {
      for (const src of s.sources) out.push(`monitor session ${id} source interface ${src.name}${src.direction === 'both' ? '' : ` ${src.direction}`}`);
      for (const dir of ['both', 'rx', 'tx'] as const) {
        const v = (s.vlans ?? []).filter((x) => x.direction === dir).map((x) => x.vlan);
        if (v.length) out.push(`monitor session ${id} source vlan ${v.join(',')}${dir === 'both' ? '' : ` ${dir}`}`);
      }
      if (s.sourceRemote !== undefined) out.push(`monitor session ${id} source remote vlan ${s.sourceRemote}`);
      if (s.filter) out.push(`monitor session ${id} filter vlan ${s.filter.join(',')}`);
      if (s.destination) out.push(`monitor session ${id} destination interface ${s.destination}${s.replicate ? ' encapsulation replicate' : ''}${s.ingress ? ' ingress' : ''}`);
      if (s.remote !== undefined) out.push(`monitor session ${id} destination remote vlan ${s.remote}`);
    }
    for (const kind of ['exec', 'login', 'motd'] as const) {
      const text = this.banners[kind];
      if (text !== undefined) out.push(`banner ${kind} ^C${text}^C`);
    }
    return out;
  }
}

/** `logging trap 4` and `logging trap warnings` both name level 4. */
export function syslogLevel(word: string | undefined): SyslogLevel {
  if (word === undefined) throw new Error("Invalid input detected at '^' marker.");
  if (/^\d$/.test(word)) {
    const n = Number(word);
    if (n > 7) throw new Error("Invalid input detected at '^' marker.");
    return SYSLOG_LEVELS[n]!;
  }
  const hit = SYSLOG_LEVELS.filter((l) => l.startsWith(word.toLowerCase()));
  if (hit.length !== 1) throw new Error("Invalid input detected at '^' marker.");
  return hit[0]!;
}

/**
 * Parses the text after `banner motd`. The first character (or `^C`) is the delimiter; the
 * banner ends at its next occurrence. Returns undefined when the delimiter has not closed yet.
 */
export function parseBanner(text: string): { delimiter: string; body?: string; rest: string } {
  const t = text.trimStart();
  const delimiter = t.startsWith('^C') ? '^C' : t.charAt(0);
  if (!delimiter) throw new Error("Invalid input detected at '^' marker.");
  const after = t.slice(delimiter.length);
  const end = after.indexOf(delimiter);
  if (end === -1) return { delimiter, rest: after };
  return { delimiter, body: after.slice(0, end), rest: '' };
}
