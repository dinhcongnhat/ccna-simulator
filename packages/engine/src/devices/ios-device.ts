import { Automation } from '../services/automation';
import { onFresh } from '../core/fresh';
import { EmbeddedCaptures } from '../services/embedded-capture';
import { LoginGuard } from '../services/login-guard';
import { Privileges } from '../services/privileges';
import { Syslog } from '../services/syslog';
import { Debug, type DebugFlag } from '../services/debug';
import { BROADCAST_MAC, isValidIp } from '../core/addressing';
import { CDP_MAC, LLDP_MAC, type DiscoveryPdu, type DnsMessage, type DnsRecord, type Frame, type SnmpMessage, type TcpPacket, type UdpPacket } from '../core/frames';
import { IosDnsConfig, addressFromReverse, canonicalName } from '../services/dns';
import { AAA_TIMEOUT_MS, Aaa, type AaaContext, type AaaPatience, type AaaServer } from '../services/aaa';
import { ConfigArchive, type RevertTimer } from '../services/archive';
import { DISCOVERY_TIMERS, Discovery, advertisedAddress } from '../services/discovery';
import { Terminals } from '../services/terminals';
import { Management, type LoginResult, type Transport } from '../services/management';
import { NetconfServer, NETCONF_PORT } from '../services/netconf';
import { NtpClock } from '../services/ntp';
import { SnmpAgent } from '../services/snmp';
import { KeptConfig } from '../services/kept';
import { IosExtras } from '../services/system-extras';
import { buildMib } from '../services/snmp-mib';
import { duplexOf, peerUp, sampleLoad, rebuildInPlace, type Device, type Interface } from './device';
import { layoutOf, type PortPlan } from './ports';
import { CpuMeter } from '../services/cpu';
import { IpDevice, LIMITED_BROADCAST, type SourceService, type SynTiming } from './ip-device';

/** `ip http server`, `ip http secure-server` and `restconf`. */
export interface HttpConfig {
  server: boolean;
  secure: boolean;
  /** `ip http authentication local`: check the local user database (otherwise the enable password). */
  authLocal: boolean;
  restconf: boolean;
}

let trapRequestId = 7000;
onFresh(() => (trapRequestId = 7000));

const DEFAULT_ARP_TIMEOUT = 4 * 60 * 60;

/** The commands that say which interface a service of the device speaks from. */
const SOURCE_SETTINGS: Record<SourceService, string[]> = {
  radius: ['ip radius source-interface'],
  tacacs: ['ip tacacs source-interface'],
  tftp: ['ip tftp source-interface'],
  ftp: ['ip ftp source-interface'],
  ssh: ['ip ssh source-interface'],
  telnet: ['ip telnet source-interface'],
  http: ['ip http client source-interface'],
  dns: ['ip domain lookup source-interface'],
  trap: ['snmp-server trap-source', 'snmp-server source-interface traps'],
};

/** Load the startup-config (0x2102); 0x2142 sets bit 6 and boots ignoring it, for password recovery. */
export const DEFAULT_CONFIG_REGISTER = 0x2102;
export const IGNORE_STARTUP_BIT = 0x40;

export interface ScheduledReload {
  /** Virtual time the reload is due. */
  at: number;
  by: string;
  reason?: string;
}

/** What the console shows when a break stops the boot. */
export const ROMMON_BANNER = [
  'System Bootstrap, Version 15.0(1r)M15, RELEASE SOFTWARE (fc1)',
  'Technical Support: http://www.cisco.com/techsupport',
  'Copyright (c) 2011 by cisco Systems, Inc.',
  '',
  'monitor: command "boot" aborted due to user interrupt',
].join('\n');

/** Runs configuration text line by line from global configuration mode; returns error lines. Set by the CLI module. */
export type ConfigApplier = (device: IosDevice, text: string) => string[];

/** How an IOS name lookup went, for the "Translating..." line and the error that follows. */
export interface IosResolution {
  address?: string;
  /** The name servers asked, in order (255.255.255.255 when none is configured). Empty for static or cached names. */
  servers: string[];
  /** `no ip domain lookup`: only the host table was consulted. */
  lookupOff?: boolean;
}

/** A query an `ip dns server` router forwarded upstream, waiting for the answer to relay back. */
interface ForwardedQuery {
  client: string;
  port: number;
  id: number;
  via: string;
}

/**
 * What routers and switches share as IOS devices: CDP and LLDP, the clock and NTP, and device
 * access (local users, enable passwords, VTY lines and the SSH server).
 */
/** `service timestamps`: how the time in front of a message looks. */
export interface LogTimestamps {
  kind: 'uptime' | 'datetime';
  msec: boolean;
  localtime: boolean;
  showTimezone: boolean;
}
export const DEFAULT_TIMESTAMPS: Readonly<LogTimestamps> = { kind: 'datetime', msec: true, localtime: false, showTimezone: false };

/** "3 Gigabit Ethernet interfaces", and a line more for every faster kind. */
export function portInventory(d: Device): string[] {
  const kinds: [RegExp, string][] = [[/^Gig/, 'Gigabit Ethernet'], [/^Ten/, 'Ten Gigabit Ethernet'], [/^TwentyFive/, 'Twenty Five Gigabit Ethernet'], [/^Hundred/, 'Hundred Gigabit Ethernet']];
  return kinds.flatMap(([re, name]) => {
    const n = d.interfaces.filter((i) => i.kind === 'physical' && re.test(i.name)).length;
    return n ? [`${n} ${name} interfaces`] : [];
  });
}

/** Whether the physical layer is up: what "GigabitEthernet0/0 is up" says before the line protocol. */
function carrier(i: Interface): boolean {
  if (!i.adminUp || i.errDisabled) return false;
  if (i.kind === 'physical') return peerUp(i);
  if (i.kind === 'subinterface') return i.parent!.isUp;
  return i.kind === 'port-channel' || i.kind === 'svi' ? i.isUp : true;
}

export abstract class IosDevice extends IpDevice {
  /** `no service dhcp`: neither server nor relay. */
  protected get dhcpOff(): boolean {
    return this.kept.get('', 'service dhcp') !== undefined;
  }

  /** DHCP relay is shared by router interfaces and routed switch SVIs.
   * Transit unicasts (including RELEASE) still follow the normal IP forwarding path. */
  protected override handleDhcp(iface: Interface, p: UdpPacket): boolean {
    const msg = p.dhcp;
    if (!this.forwarding || !iface.ip || !msg || p.dstPort !== 67 || this.dhcpOff) return false;
    if (msg.op === 'offer' || msg.op === 'ack' || msg.op === 'nak') {
      if (!msg.giaddr || !this.ownsIp(p.dst)) return false;
      const out = this.interfaces.find((i) => i.ip?.address === msg.giaddr && i.isUp);
      if (out) this.transmitL3(out, BROADCAST_MAC, {
        kind: 'udp', src: msg.giaddr, dst: LIMITED_BROADCAST, ttl: 255, srcPort: 67, dstPort: 68, dhcp: msg,
      });
      return true;
    }
    if (p.dst !== LIMITED_BROADCAST || !iface.helpers?.length) return false;
    if (msg.option82 && !msg.giaddr && !iface.dhcpRelayTrusted && !this.dhcpRelayTrustAll) return true;
    for (const helper of iface.helpers) {
      this.sendIp({
        kind: 'udp', src: iface.ip.address, dst: helper, ttl: 255, srcPort: 67, dstPort: 67,
        dhcp: { ...msg, giaddr: msg.giaddr ?? iface.ip.address },
      });
    }
    return true;
  }

  dhcpRelayTrustAll = false;

  /** Load from the frames this device really handled. */
  readonly cpu: CpuMeter = new CpuMeter(this, 20_000);
  readonly mgmt = new Management();
  /** Who is on the console and the VTY lines. */
  readonly terminals = new Terminals();
  readonly privileges = new Privileges();
  readonly loginGuard = new LoginGuard();
  readonly captures = new EmbeddedCaptures(() => this.now);
  /** Event manager applets and kron jobs. */
  readonly automation: Automation = new Automation({
    now: () => this.now,
    clock: () => this.ntp.time + this.ntp.zoneOffsetMs,
    hostname: () => this.hostname,
    log: (line) => void this.log.push(line),
    shell: () => IosDevice.openShell?.(this),
    reload: (reason) => (this.scheduledReload = { at: this.now, reason, by: 'EEM' } as typeof this.scheduledReload),
  });
  readonly aaa: Aaa;
  readonly snmp: SnmpAgent;
  readonly http: HttpConfig = { server: false, secure: false, authLocal: false, restconf: false };
  /** `netconf-yang`: the NETCONF server on TCP 830. */
  readonly netconf = new NetconfServer();
  readonly discovery: Discovery;
  readonly ntp: NtpClock;
  /** `ip domain lookup`, `ip name-server`, `ip host` and `ip dns server`. */
  readonly dns = new IosDnsConfig();
  /** Banners, syslog targets, login hardening, VTP, static MACs and SPAN sessions. */
  readonly extras = new IosExtras();
  /** Settings without an effect here, which the configuration still shows. */
  readonly kept = new KeptConfig();
  private readonly forwarded = new Map<number, ForwardedQuery>();
  private forwardId = 0x5000;
  /** CDP platform string, as `show cdp neighbors` shows it. */
  abstract readonly platform: string;
  /** The software version line in `show cdp neighbors detail`. */
  abstract readonly software: string;
  /** Files copied to flash, by name (the IOS image is listed separately). */
  readonly flash = new Map<string, string>();
  /** The saved configuration, once `copy running-config startup-config` or `write memory` ran. */
  startupConfig?: string;
  /** `ip ftp username` and `ip ftp password`: the FTP login `copy` uses when the URL has none. */
  readonly ftpLogin: { username?: string; password?: string } = {};
  /** `service timestamps log ...` and `service timestamps debug ...`: on by default, as IOS ships. */
  logTimestamps?: LogTimestamps = { ...DEFAULT_TIMESTAMPS };
  debugTimestamps?: LogTimestamps = { ...DEFAULT_TIMESTAMPS };
  /** Native VLAN mismatches already logged, so CDP does not repeat itself every round. */
  private readonly vlanWarnings = new Set<string>();
  /** Status and line protocol of each interface when last reported, for syslog messages and SNMP traps. */
  private readonly lastOper = new Map<Interface, { admin: boolean; link: boolean; protocol: boolean }>();
  /** The configuration register this boot used: 0x2102 loads startup-config, 0x2142 ignores it. */
  configRegister = DEFAULT_CONFIG_REGISTER;
  /** The value `config-register` (or ROMMON `confreg`) set for the next boot. */
  nextConfigRegister = DEFAULT_CONFIG_REGISTER;
  /** `boot system flash:<file>`: images to try, in order, before the first one in flash. */
  bootSystem: string[] = [];
  /** How many times the device has reloaded since it was built (0 = never). Sessions compare it to notice a reload. */
  bootCount = 0;
  /** Virtual time of the last boot, for the uptime in `show version`. */
  bootedAt = 0;
  /** Why the device last restarted, as `show version` reports it. */
  lastReloadReason = 'power-on';
  /** `reload in` / `reload at`: when the device will restart, who asked, and why. */
  /** What the console printed as a scheduled reload went off, shown before the boot. */
  shutdownNotice?: string;
  scheduledReload?: ScheduledReload;
  /** True while the device sits in ROMMON after a break during boot (routers only). */
  inRommon = false;
  /** Boot messages since the last reload, for the console to print. */
  bootText = '';
  /** The image the device booted. */
  bootImage?: string;
  /** A configuration command ran since the last save or boot, so `reload` offers to save. */
  configDirty = false;
  /** The startup-config was skipped at the last boot (empty NVRAM, or register 0x2142). */
  bootedBlank = false;
  /** `ip tcp synwait-time`: how long an outgoing connection waits for its SYN-ACK. */
  synWaitSeconds = 30;
  /** `archive`: configuration archives and the configuration change logger. */
  readonly archive = new ConfigArchive();
  /** `configure terminal revert timer` / `configure replace ... time`: a rollback waiting for `configure confirm`. */
  revert?: RevertTimer;

  constructor(hostname: string) {
    super(hostname);
    this.aaa = new Aaa({
      users: this.mgmt.users,
      enablePassword: () => this.mgmt.enableRequired,
      sendRadius: (server, port, radius, group) =>
        this.originate(server.address!, (src) => ({ kind: 'udp', src: this.sourceOn(group && this.setting(`aaa group server radius ${group}`, 'ip radius source-interface'), server.address!) ?? this.sourceFor('radius', server.address!) ?? src, dst: server.address!, ttl: 255, srcPort: port === server.acctPort ? 21646 : 21645, dstPort: port, radius })),
      sendTacacs: (server, tacacs) => this.originate(server.address!, (src) => ({ kind: 'tcp', src: this.sourceFor('tacacs', server.address!) ?? src, dst: server.address!, ttl: 255, srcPort: 30049, dstPort: 49, flags: 'psh', tacacs })),
      schedule: (ms, label, run) => this.schedule(ms, label, run),
      cancel: (e) => this.cancel(e),
      now: () => this.now,
      patience: (server, group) => this.aaaPatience(server, group),
      debug: (flag, line) => this.debug.event(flag, line),
      log: (line) => void this.log.push(line),
    });
    this.snmp = new SnmpAgent({ mib: () => buildMib(this), aclPermits: (acl, src) => this.standardAclPermits(acl, src) });
    this.discovery = new Discovery({
      ports: () => this.interfaces.filter((i) => i.kind === 'physical'),
      advertise: (port, kind) => this.advertise(port, kind),
      send: (port, pdu) => this.send(port, { src: port.mac, dst: pdu.kind === 'cdp' ? CDP_MAC : LLDP_MAC, payload: pdu }),
      now: () => this.now,
      timers: (kind) => ({ interval: Number(this.setting('', `${kind} timer`) ?? DISCOVERY_TIMERS[kind].interval), holdtime: Number(this.setting('', `${kind} holdtime`) ?? DISCOVERY_TIMERS[kind].holdtime) }),
    });
    this.ntp = new NtpClock({
      now: () => this.now,
      log: this.log,
      permits: (acl, src) => this.standardAclPermits(acl, src),
      request: (server, msg, source) => this.originate(server, (src) => ({ kind: 'udp', src: (source && this.findIface(source)?.ip?.address) || src, dst: server, ttl: 255, srcPort: 123, dstPort: 123, ntp: msg })),
      schedule: (ms, label, run) => this.schedule(ms, label, run),
    });
    // Stamp syslog messages as they are logged, so the time is the time of the event.
    this.syslog = new Syslog({ now: () => this.now, config: () => this.extras.logging, stamp: (line, seq, debug) => this.stamp(line, seq, debug), buffer: this.log });
    this.log.push = (...lines: string[]) => {
      this.syslog.log(...lines);
      for (const l of lines) this.automation.logged(l);
      return this.log.length;
    };
  }

  /** The argument of a setting kept as text: 600 for `arp timeout 600`. `section` is '' for global configuration. */
  setting(section: string, key: string): string | undefined {
    const line = this.kept.get(section, key);
    return line === undefined || line.startsWith('no ') ? undefined : line.slice(key.length).trim();
  }

  protected override get noProxyArp(): boolean {
    return this.kept.get('', 'ip arp proxy disable') === 'ip arp proxy disable';
  }

  /** The address of an interface named in a command, in the family of `dst`, while the interface is up. */
  private sourceOn(name: string | undefined, dst: string): string | undefined {
    const i = name ? this.findIface(name) : undefined;
    if (!i?.isUp) return undefined;
    return dst.includes(':') ? this.ipv6.globals(i)[0]?.address : i.ip?.address;
  }

  /** `ip tftp source-interface Loopback0` and the like. */
  protected override sourceFor(service: SourceService, dst: string): string | undefined {
    return this.sourceOn(SOURCE_SETTINGS[service].map((key) => this.setting('', key)).find((name) => name !== undefined), dst);
  }

  /** `ip domain timeout` and `ip domain retry`. */
  protected override get dnsPatience(): { retries: number; waitMs: number } {
    const usual = super.dnsPatience;
    return { retries: Number(this.setting('', 'ip domain retry') ?? usual.retries), waitMs: Number(this.setting('', 'ip domain timeout') ?? usual.waitMs / 1000) * 1000 };
  }

  /** How long a RADIUS or TACACS+ server gets: its own setting, the global one, or 5 seconds and 3 more tries (RADIUS). */
  private aaaPatience(server: AaaServer, group: string | undefined): AaaPatience {
    if (this.kind === 'firewall') {
      const { timeout = 10, retry = 10 } = server.waits ?? {};
      return { timeoutMs: Math.min(timeout, retry) * 1000, retransmits: server.protocol === 'radius' ? Math.max(0, Math.ceil(timeout / retry) - 1) : 0, deadMs: 0 };
    }
    const word = server.protocol === 'radius' ? 'radius' : 'tacacs';
    const read = (key: string) => (server.legacy ? undefined : this.setting(`${word} server ${server.name}`, key)) ?? this.setting('', `${word}-server ${key}`);
    const dead = (group && this.setting(`aaa group server radius ${group}`, 'deadtime')) ?? this.setting('', 'radius-server deadtime');
    return {
      timeoutMs: Number(read('timeout') ?? AAA_TIMEOUT_MS / 1000) * 1000,
      retransmits: server.protocol === 'radius' ? Number(read('retransmit') ?? 3) : 0,
      deadMs: server.protocol === 'radius' ? Number(dead ?? 0) * 60_000 : 0,
    };
  }

  /** `arp timeout <seconds>`: four hours by default, and 0 keeps entries for good. */
  arpTimeout(iface: Interface): number {
    return Number(this.setting(`interface ${iface.name}`, 'arp timeout') ?? DEFAULT_ARP_TIMEOUT);
  }

  protected override arpLifetime(iface: Interface): number {
    return this.arpTimeout(iface) * 1000 || Infinity;
  }

  protected override pkiLog(line: string): void {
    this.log.push(line);
  }

  /** The device's messages: the buffer (`log`), the terminals and the syslog servers. */
  readonly syslog: Syslog;
  /** `debug ...`. */
  readonly debug = new Debug({ print: (line) => this.syslog.debug(line), now: () => this.now, owns: (ip) => this.ownsIp(ip) });

  /** Frames are only looked at while a debug or a capture wants them. */
  watchFrames(): void {
    this.watchFrame = this.debug.on || this.captures.active ? (dir, i, frame) => {
      if (this.debug.on) this.debug.frame(dir, i, frame);
      this.captures.watch(dir, i.name, frame);
    } : undefined;
  }

  /** Turns a debug on or off; frames are only looked at while one is on. */
  setDebug(flags: DebugFlag[], on: boolean): void {
    for (const f of flags) {
      if (on) this.debug.flags.add(f);
      else this.debug.flags.delete(f);
    }
    this.watchFrames();
  }

  private stamp(line: string, seq: number, debug: boolean): string {
    const text = this.timestamp(line, debug ? this.debugTimestamps : this.logTimestamps);
    return this.extras.sequenceNumbers ? `${String(seq).padStart(6, '0')}: ${text}` : text;
  }

  private timestamp(line: string, ts: LogTimestamps | undefined): string {
    if (!ts) return line;
    const pad = (n: number, w = 2) => String(n).padStart(w, '0');
    if (ts.kind === 'uptime') {
      const s = Math.floor(this.now / 1000);
      return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}: ${line}`;
    }
    const zone = ts.localtime ? this.ntp.timezone : { name: 'UTC', hours: 0, minutes: 0 };
    const t = new Date(this.ntp.time + (zone.hours * 60 + Math.sign(zone.hours || 1) * zone.minutes) * 60_000);
    const month = t.toUTCString().slice(8, 11);
    const flag = this.ntp.synchronized || this.ntp.userSet ? '' : '*';
    const ms = ts.msec ? `.${pad(t.getUTCMilliseconds(), 3)}` : '';
    const tz = ts.showTimezone ? ` ${zone.name}` : '';
    return `${flag}${month} ${String(t.getUTCDate()).padStart(2)} ${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}:${pad(t.getUTCSeconds())}${ms}${tz}: ${line}`;
  }

  /** CDP capability letters: R router, B source-route bridge, S switch, I IGMP. */
  protected abstract cdpCapabilities(): string[];
  /** LLDP capability letters: R router, B bridge. */
  protected abstract lldpCapabilities(): string[];
  /** The native (or access) VLAN a port reports in CDP. Routers report none. */
  protected nativeVlanOf(_port: Interface): number | undefined {
    return undefined;
  }

  /** CDP adds the domain name to the device ID once one is configured. */
  get deviceId(): string {
    return this.mgmt.domainName ? `${this.hostname}.${this.mgmt.domainName}` : this.hostname;
  }

  private advertise(port: Interface, kind: 'cdp' | 'lldp'): DiscoveryPdu {
    return {
      kind,
      deviceId: kind === 'cdp' ? this.deviceId : this.hostname,
      portId: port.name,
      platform: this.platform,
      capabilities: kind === 'cdp' ? this.cdpCapabilities() : this.lldpCapabilities(),
      address: advertisedAddress(port, this.interfaces),
      voiceVlan: kind === 'cdp' ? port.voiceVlan : undefined,
      nativeVlan: kind === 'cdp' ? this.nativeVlanOf(port) : undefined,
      duplex: kind === 'cdp' ? duplexOf(port) : undefined,
      holdtime: this.discovery.timers(kind).holdtime,
      version: this.software,
      chassisId: this.interfaces[0]!.mac,
    };
  }

  protected override get synTiming(): SynTiming {
    return { rto: 2_000, giveUpMs: this.synWaitSeconds * 1000 };
  }

  /** With somebody on every VTY line, a further telnet or SSH connection is refused. */
  protected override acceptsConnection(p: TcpPacket): boolean {
    if ((p.dstPort === 22 || p.dstPort === 23) && this.terminals.free(this.mgmt.vtyLast) === undefined) return false;
    return super.acceptsConnection(p);
  }

  protected override get listeningPorts(): readonly number[] {
    return [...this.mgmt.listeningPorts(), ...(this.http.server || this.pki?.serving ? [80] : []), ...(this.http.secure ? [443] : []), ...(this.netconf.enabled ? [NETCONF_PORT] : [])];
  }

  /** A standard ACL check on a source address, for `snmp-server community ... <acl>`. Routers override. */
  /** Whether an ACL lets an address in; one that does not exist lets nobody in. */
  lets(acl: string, src: string): boolean {
    return this.standardAclPermits(acl, src) ?? false;
  }

  protected standardAclPermits(_acl: string, _src: string): boolean | undefined {
    return undefined;
  }

  // ---------------------------------------------------------------- DNS

  /**
   * Resolves a name the way IOS does for ping, traceroute, telnet and a mistyped command: the host
   * table (static `ip host` entries and the cache) first, then, unless `no ip domain lookup`, a DNS
   * query to each name server in turn. A name without a dot gets the `ip domain name` appended.
   */
  resolveHost(name: string): IosResolution {
    if (isValidIp(name)) return { address: name, servers: [] };
    const fqdn = !name.includes('.') && this.mgmt.domainName ? `${name}.${this.mgmt.domainName}` : name;
    const known = this.dns.host(name) ?? this.dns.host(fqdn);
    if (known) return { address: known.addresses[0], servers: [] };
    if (!this.dns.lookup) return { servers: [], lookupOff: true };
    const servers = this.dns.nameServers.length ? [...this.dns.nameServers] : [LIMITED_BROADCAST];
    const asked: string[] = [];
    for (const server of servers) {
      asked.push(server);
      const r = this.dnsQuery(server, canonicalName(fqdn), 'A');
      if (r.status !== 'answer') continue;
      const a = r.reply.answers?.find((x) => x.type === 'A');
      if (a) {
        this.dns.hosts.set(canonicalName(fqdn), { name: canonicalName(fqdn), addresses: [a.data], perm: false });
        return { address: a.data, servers: asked };
      }
      // A definite "no such name" ends the search; only silence moves on to the next server.
      break;
    }
    return { servers: asked };
  }

  /** `ip dns server`: answers from the host table, and forwards the rest to our own name servers. */
  private serveDns(p: UdpPacket, q: DnsMessage): void {
    if (!this.dns.server || p.dst === LIMITED_BROADCAST) return;
    const reply = (fields: Partial<DnsMessage>) =>
      this.sendIp({ kind: 'udp', src: p.dst, dst: p.src, ttl: 255, srcPort: 53, dstPort: p.srcPort, dns: { id: q.id, response: true, name: q.name, qtype: q.qtype, rd: q.rd, ra: true, rcode: 'NOERROR', ...fields } });
    const name = canonicalName(q.name);
    const entry = this.dns.host(name);
    const reverse = addressFromReverse(name);
    if (q.qtype === 'A' && entry) {
      return reply({ aa: entry.perm, answers: entry.addresses.map((data): DnsRecord => ({ name, type: 'A', ttl: entry.perm ? 10 : 3600, data })) });
    }
    const owner = reverse && [...this.dns.hosts.values()].find((e) => e.perm && e.addresses.includes(reverse));
    if (q.qtype === 'PTR' && owner) return reply({ aa: true, answers: [{ name, type: 'PTR', ttl: 10, data: canonicalName(owner.name) }] });
    const upstream = this.dns.nameServers[0];
    if (!upstream || q.rd === false) return reply({ rcode: entry ? 'NOERROR' : 'NXDOMAIN' });
    const id = this.forwardId++ & 0xffff;
    this.forwarded.set(id, { client: p.src, port: p.srcPort, id: q.id, via: p.dst });
    this.originate(upstream, (src) => ({ kind: 'udp', src, dst: upstream, ttl: 255, srcPort: 53, dstPort: 53, dns: { ...q, id } }));
  }

  protected override receiveDnsReply(p: UdpPacket): void {
    const pending = this.forwarded.get(p.dns!.id);
    if (!pending) return super.receiveDnsReply(p);
    this.forwarded.delete(p.dns!.id);
    for (const a of p.dns!.answers ?? []) {
      if (a.type === 'A' && !this.dns.host(a.name)?.perm) this.dns.hosts.set(a.name, { name: a.name, addresses: [a.data], perm: false });
    }
    this.sendIp({ kind: 'udp', src: pending.via, dst: pending.client, ttl: 255, srcPort: 53, dstPort: pending.port, dns: { ...p.dns!, id: pending.id, aa: false, ra: true } });
  }

  protected override handleUdp(p: UdpPacket): void {
    if (p.dns && !p.dns.response && p.dstPort === 53) return this.serveDns(p, p.dns);
    if (p.radius) return this.aaa.receiveRadius(p.src, p.radius);
    if (p.snmp && p.dstPort === 161) {
      const reply = this.snmp.handle(p.snmp, p.src);
      if (reply) this.sendIp({ kind: 'udp', src: p.dst, dst: p.src, ttl: 255, srcPort: 161, dstPort: p.srcPort, snmp: reply });
      return;
    }
    if (!p.ntp || p.dstPort !== 123) return;
    const reply = this.ntp.receive(p.src, p.ntp);
    if (reply) this.sendIp({ kind: 'udp', src: p.dst, dst: p.src, ttl: 255, srcPort: 123, dstPort: p.srcPort, ntp: reply });
  }

  protected override handleTcpData(p: TcpPacket): void {
    if (p.tacacs) this.aaa.receiveTacacs(p.src, p.tacacs);
  }

  // ---------------------------------------------------------------- logins and AAA

  /** True when a console session must log in before it gets a prompt. */
  get consoleLoginRequired(): boolean {
    if (this.aaa.newModel) {
      const methods = this.aaa.loginMethods(this.mgmt.console.authList, 'console');
      return methods !== undefined && methods[0]?.kind !== 'none';
    }
    const c = this.mgmt.console;
    return c.login === 'local' || (c.login === 'line' && c.password !== undefined);
  }

  /** What a login asks for, in order. */
  loginPrompts(line: 'console' | 'vty', protocol: Transport | 'console'): ('username' | 'password')[] {
    if (protocol === 'ssh') return ['password'];
    if (this.aaa.newModel) {
      const methods = this.aaa.loginMethods(line === 'vty' ? this.mgmt.vty.authList : this.mgmt.console.authList, line) ?? [];
      return methods.length === 1 && (methods[0]!.kind === 'line' || methods[0]!.kind === 'enable') ? ['password'] : ['username', 'password'];
    }
    if (line === 'console' || protocol === 'console') return this.mgmt.console.login === 'local' ? ['username', 'password'] : ['password'];
    return this.mgmt.prompts(protocol);
  }

  /**
   * Checks a login on the console or a VTY line. Without `aaa new-model` that is the line password
   * or the local users; with it, the line's method list, which may ask RADIUS or TACACS+ servers
   * across the network (the topology runs until they answer or time out).
   */
  login(line: 'console' | 'vty', protocol: Transport | 'console', username: string | undefined, password: string | undefined, source = '0.0.0.0'): LoginResult {
    const guard = this.loginGuard;
    const lockable = username !== undefined && this.mgmt.users.has(username) && this.aaa.newModel;
    const failed = protocol === 'ssh' ? '% Authentication failed.' : '% Authentication failed';
    const result: LoginResult = lockable && guard.locked.has(username) ? { ok: false, reason: failed } : this.checkLogin(line, protocol, username, password);
    if (result.ok) guard.succeeded(username);
    else {
      const f = { user: username ?? '', source, port: protocol === 'ssh' ? 22 : protocol === 'telnet' ? 23 : 0, at: this.ntp.time, when: this.now };
      this.log.push(...guard.failed(f, lockable, this.extras.loginBlock, (at) => this.ntp.format(at)));
    }
    return result;
  }

  protected checkLogin(line: 'console' | 'vty', protocol: Transport | 'console', username: string | undefined, password: string | undefined): LoginResult {
    if (!this.aaa.newModel) return line === 'vty' ? this.mgmt.authenticate(protocol as Transport, username, password) : this.mgmt.authenticateConsole(username, password);
    const cfg = line === 'vty' ? this.mgmt.vty : this.mgmt.console;
    const failed = protocol === 'ssh' ? '% Authentication failed.' : '% Authentication failed';
    const methods = this.aaa.loginMethods(cfg.authList, line);
    if (!methods) return { ok: false, reason: failed };
    const ctx: AaaContext = { username, password, linePassword: cfg.password };
    let result: LoginResult | undefined;
    this.aaa.authenticate(methods, ctx, (o) => {
      if (o.status !== 'pass') {
        result = { ok: false, reason: failed };
        return;
      }
      // The console is only authorized with `aaa authorization console`.
      const skip = line === 'console' && !this.aaa.authorizeConsole;
      const list = skip ? undefined : this.aaa.authorization.get(cfg.authorList ?? 'default');
      this.aaa.authorize(list, ctx, (privilege) => {
        result = privilege === undefined ? { ok: false, reason: '% Authorization failed.' } : { ok: true, privilege };
        if (result.ok) this.aaa.account('start', username);
      });
    });
    if (!result) this.network?.run();
    return result ?? { ok: false, reason: failed };
  }

  /** `test aaa group <group> <user> <password> legacy`: asks the servers directly. */
  testAaa(group: string, username: string, password: string): 'pass' | 'fail' | 'error' {
    let outcome: 'pass' | 'fail' | 'error' | undefined;
    this.aaa.authenticate([{ kind: 'group', group }], { username, password }, (o) => (outcome = o.status));
    if (!outcome) this.network?.run();
    return outcome ?? 'error';
  }

  // ---------------------------------------------------------------- SNMP traps

  /** Sends a trap (sysUpTime, the trap OID, then `varbinds`) to every trap host. */
  protected sendTrap(trapOid: string, extra: SnmpMessage['varbinds']): void {
    if (!this.snmp.trapsEnabled) return;
    const varbinds: SnmpMessage['varbinds'] = [
      { oid: '1.3.6.1.2.1.1.3.0', type: 'Timeticks', value: Math.floor(this.now / 10) },
      { oid: '1.3.6.1.6.3.1.1.4.1.0', type: 'OID', value: trapOid },
      ...extra,
    ];
    for (const h of this.snmp.hosts) {
      const security = h.version === '3' ? { user: h.name, ...(this.snmp.userKeys(h.name) ?? { level: 'noAuthNoPriv' as const }) } : { community: h.name };
      const snmp: SnmpMessage = { version: h.version, pdu: 'trap', requestId: ++trapRequestId, varbinds, ...security };
      if (this.originate(h.address, (src) => ({ kind: 'udp', src: this.sourceFor('trap', h.address) ?? src, dst: h.address, ttl: 255, srcPort: 161, dstPort: 162, snmp }))) this.snmp.stats.traps++;
    }
  }

  /** Sends a linkUp or linkDown trap to every trap host. */
  private sendLinkTrap(i: Interface, up: boolean): void {
    const index = this.interfaces.indexOf(i) + 1;
    this.sendTrap(up ? '1.3.6.1.6.3.1.1.5.4' : '1.3.6.1.6.3.1.1.5.3', [
      { oid: `1.3.6.1.2.1.2.2.1.1.${index}`, type: 'INTEGER', value: index },
      { oid: `1.3.6.1.2.1.2.2.1.2.${index}`, type: 'STRING', value: i.name },
      { oid: `1.3.6.1.2.1.2.2.1.7.${index}`, type: 'INTEGER', value: i.adminUp ? 1 : 2 },
      { oid: `1.3.6.1.2.1.2.2.1.8.${index}`, type: 'INTEGER', value: up ? 1 : 2 },
    ]);
  }

  /**
   * Reports every interface whose state changed since the last look, whatever the cause: a cable
   * pulled, the far end shut down or powered off, `shutdown` here, an err-disable.
   */
  reportLinks(): void {
    for (const i of this.interfaces) {
      if (i.kind === 'radio') continue;
      const was = this.lastOper.get(i);
      const now = { admin: i.adminUp, link: carrier(i), protocol: i.isUp };
      if (was && was.admin === now.admin && was.link === now.link && was.protocol === now.protocol) continue;
      this.lastOper.set(i, now);
      if (!was) continue;
      const proto = `%LINEPROTO-5-UPDOWN: Line protocol on Interface ${i.name}, changed state to ${now.protocol ? 'up' : 'down'}`;
      if (!now.admin && was.admin) this.log.push(`%LINK-5-CHANGED: Interface ${i.name}, changed state to administratively down`);
      else if (now.link && !was.link) this.log.push(`%LINK-3-UPDOWN: Interface ${i.name}, changed state to up`);
      else if (now.admin && !was.admin) this.log.push(`%LINK-3-UPDOWN: Interface ${i.name}, changed state to down`);
      if (was.protocol !== now.protocol) this.log.push(proto);
      if (now.admin && was.admin && was.link && !now.link) this.log.push(`%LINK-3-UPDOWN: Interface ${i.name}, changed state to down`);
      if (was.protocol !== now.protocol && this.snmp.trapsEnabled && this.snmp.hosts.length) this.sendLinkTrap(i, i.isUp);
    }
    for (const i of this.lastOper.keys()) if (!this.interfaces.includes(i)) this.lastOper.delete(i);
  }

  /** Messages waiting for the syslog servers leave once there is a route. */
  private sendSyslog(): boolean {
    if (!this.syslog.queue.length) return false;
    const { sourceInterface: name, hostOptions: options, originId } = this.extras.logging;
    const source = name ? this.findIface(name) : undefined;
    return this.syslog.flush((host, priority, m) =>
      // Over TCP the session needs a listener, which no server here has: those messages are lost.
      options.get(host)?.protocol === 'tcp' ||
      this.originate(host, (via) => {
        const src = source?.isUp && source.ip ? source.ip.address : via;
        const id = !originId ? '' : originId === 'hostname' ? `${this.hostname}: ` : originId === 'ip' ? `${src}: ` : originId.startsWith('string ') ? `${originId.slice(7)}: ` : '';
        return { kind: 'udp', src, dst: host, ttl: 255, srcPort: 51514, dstPort: options.get(host)?.port ?? 514, syslog: { priority, severity: m.severity, hostname: this.hostname, text: id + m.text } };
      }),
    ) > 0;
  }

  /** Consumes a CDP or LLDP frame. Returns false for anything else. */
  protected receiveDiscovery(on: Interface, frame: Frame): boolean {
    const p = frame.payload;
    if (p.kind !== 'cdp' && p.kind !== 'lldp') return false;
    this.discovery.receive(on, p);
    if (p.kind === 'cdp' && this.discovery.cdpEnabled && on.cdp !== false && p.duplex) {
      const key = `duplex|${on.name}|${p.deviceId}`;
      const mine = duplexOf(on);
      if (p.duplex === mine) this.vlanWarnings.delete(key);
      else if (!this.vlanWarnings.has(key)) {
        this.vlanWarnings.add(key);
        this.log.push(`%CDP-4-DUPLEX_MISMATCH: duplex mismatch discovered on ${on.name} (${mine === 'full' ? 'not half' : 'not full'} duplex), with ${p.deviceId} ${p.portId} (${p.duplex} duplex).`);
      }
    }
    const mine = this.nativeVlanOf(on);
    const key = `${on.name}|${p.deviceId}`;
    if (p.kind === 'cdp' && this.discovery.cdpEnabled && on.cdp !== false && mine !== undefined && p.nativeVlan !== undefined && on.mode === 'trunk') {
      if (p.nativeVlan === mine) this.vlanWarnings.delete(key);
      else if (!this.vlanWarnings.has(key)) {
        this.vlanWarnings.add(key);
        this.log.push(`%CDP-4-NATIVE_VLAN_MISMATCH: Native VLAN mismatch discovered on ${on.name} (${mine}), with ${p.deviceId} ${p.portId} (${p.nativeVlan}).`);
      }
    }
    return true;
  }

  /** Start of a round: advertise on every port and ask the NTP servers for the time. */
  protected tickServices(): void {
    this.discovery.tick();
    this.ntp.tick();
  }

  protected settleServices(): boolean {
    this.discovery.settle();
    this.reportLinks();
    const sent = this.sendSyslog();
    return this.ntp.settle() || sent;
  }

  // ---------------------------------------------------------------- reload and boot

  /** Set by the CLI module: replays configuration text through the real command parser. */
  static applyConfig?: ConfigApplier;
  static configText?: (d: IosDevice) => string;
  /** Set by the CLI module: a privileged configuration shell that is not a person (boot, configure replace). */
  static openShell?: (d: IosDevice) => { execute(line: string): string };
  /** Set by the CLI module: periodic archives and rollback timers. Returns true when something happened. */
  static onTimers?: (d: IosDevice) => boolean;
  /** Set by the CLI module: the configuration change logger and the idle revert timer. */
  static onConfigCommand?: (d: IosDevice, session: { sessionId: number; user: string }, command: string, depth: number) => void;
  /** Set by the CLI module: `archive write-memory` after the configuration is saved. */
  static onSave?: (d: IosDevice) => void;
  /** The hostname a factory-fresh device boots with ("Router", "Switch"). */
  abstract readonly defaultHostname: string;

  /** State that lives outside the startup-config and so survives a reload (a switch's vlan.dat). Returns a restore function. */
  protected preserveAcrossReload(): () => void {
    return () => {};
  }

  /** A due `reload in` or `reload at` fires once the virtual clock reaches it. */
  override runTimers(): boolean {
    for (const i of this.interfaces) if (i.kind === 'physical' || i.kind === 'dialer' || i.kind === 'virtual-access') sampleLoad(i.counters, this.now);
    this.cpu.sample(this.now);
    const acted = this.automation.due();
    // `exec-timeout`: ten minutes on a VTY line unless set, five on a firewall; 0 0 is never.
    const [m, s] = this.mgmt.vty.execTimeout ?? [this.kind === 'firewall' ? 5 : 10, 0];
    this.terminals.expire(this.now, (m * 60 + s) * 1000);
    const fired = (IosDevice.onTimers?.(this) ?? false) || acted;
    const due = this.scheduledReload;
    if (!due || this.now < due.at) return fired;
    const reason = due.reason ?? 'Reload Command';
    this.reload(reason);
    this.shutdownNotice = `\n\n***\n*** --- SHUTDOWN NOW ---\n***\n\n%SYS-5-RELOAD: Reload requested by ${due.by}. Reload Reason: ${reason}.`;
    return true;
  }

  /**
   * Restarts the device: running state goes back to factory defaults, as if power-cycled, and the
   * startup-config is replayed through the CLI unless the configuration register says to ignore it.
   * NVRAM (startup-config, the register), flash, RSA keys, the hardware calendar and the cables survive.
   * With `rommon`, a break interrupted the boot: the device stops in ROMMON with every port down.
   */
  reload(reason = 'Reload Command', { rommon = false } = {}): void {
    const oldName = this.hostname;
    this.network?.scheduler.cancelWhere((e) => e.label.startsWith(`${oldName}: `));
    const startup = this.startupConfig;
    const flash = [...this.flash];
    const register = this.nextConfigRegister;
    const rsa = this.mgmt.rsaModulus;
    const clock = { offset: this.ntp.offset, userSet: this.ntp.userSet };
    const bootCount = this.bootCount;
    const ports = this.interfaces.filter((i) => i.kind === 'physical');
    const restore = this.preserveAcrossReload();
    this.interfaces.length = 0;
    // The constructor wraps log.push again; drop the old wrapper so messages are stamped once.
    delete (this.log as { push?: unknown }).push;
    this.log.length = 0;
    const Ctor = this.constructor as new (hostname: string, ports: PortPlan) => IosDevice;
    const name = this.defaultHostname;
    const layout = layoutOf(ports);
    rebuildInPlace(this, () => new Ctor(name, layout));
    this.hostname = name;
    // Matched by position: the members of a stack may be numbered differently now.
    const fresh = this.interfaces.filter((i) => i.kind === 'physical');
    for (const [k, old] of ports.entries()) {
      const i = fresh[k];
      if (!i) continue;
      i.mac = old.mac;
      i.media = old.media;
      i.cage = old.cage;
      i.transceiver = old.transceiver;
      const link = old.link;
      if (!link) continue;
      if (link.a === old) link.a = i;
      else link.b = i;
      i.link = link;
      old.link = undefined;
    }
    for (const [file, data] of flash) this.flash.set(file, data);
    this.startupConfig = startup;
    this.configRegister = this.nextConfigRegister = register;
    this.mgmt.rsaModulus = rsa;
    this.ntp.offset = clock.offset;
    this.ntp.userSet = clock.userSet;
    this.bootCount = bootCount + 1;
    this.bootedAt = this.now;
    this.lastReloadReason = reason;
    restore();
    if (rommon) {
      // ROMMON has no hostname; keep the old one so the device is still recognisable on the canvas.
      this.hostname = oldName;
      this.inRommon = true;
      for (const i of this.interfaces) i.adminUp = false;
      this.bootText = ROMMON_BANNER;
      return;
    }
    const lines: string[] = [];
    this.bootImage = this.chooseImage(startup, lines);
    const skip = (this.configRegister & IGNORE_STARTUP_BIT) !== 0;
    this.bootedBlank = skip || startup === undefined;
    // The configuration goes in as a whole: the network answers once, not after every line.
    const boot = () => (!this.bootedBlank && startup !== undefined ? (IosDevice.applyConfig?.(this, startup) ?? []) : []);
    const errors = this.network ? this.network.hold(boot) : boot();
    this.configDirty = false;
    this.bootText = [...this.bootBanner(lines), ...errors].join('\n');
    // Interfaces come up from "down" after a boot, so their first state is news.
    this.log.push('%SYS-5-RESTART: System restarted --', this.software);
  }

  /** The image to boot: the first `boot system` file (from NVRAM) that exists, else the first image in flash. */
  private chooseImage(startup: string | undefined, out: string[]): string {
    const wanted = [...(startup ?? '').matchAll(/^boot system (?:flash:?\s*)?(\S+)\s*$/gm)].map((m) => m[1]!.replace(/^flash:\/?/, ''));
    const images = [this.imageName, ...[...this.flash.keys()].filter((f) => f.endsWith('.bin'))];
    for (const file of wanted) {
      if (images.includes(file)) return file;
      out.push(`loadprog: error - Invalid image for platform`, `boot: cannot load "flash:${file}"`, '');
    }
    return this.imageName;
  }

  /** The IOS image every device ships with. */
  get imageName(): string {
    return this.kind === 'switch' ? 'c2960-lanbasek9-mz.150-2.SE4.bin' : 'c2900-universalk9-mz.SPA.157-3.M3.bin';
  }

  /** The part number on the chassis: CISCO2911/K9. */
  get partNumber(): string {
    return this.platform.replace(/^cisco\s+/i, '');
  }

  /** The serial number on the chassis, always the same for the same device. */
  get serialNumber(): string {
    return `FTX${this.id.replace(/\D/g, '').padStart(4, '0')}A1B2`;
  }

  /** 15.7(3)M3. */
  get softwareVersion(): string {
    return /Version ([^,]+)/.exec(this.software)?.[1] ?? '';
  }

  private bootBanner(loadErrors: string[]): string[] {
    return [
      'System Bootstrap, Version 15.0(1r)M15, RELEASE SOFTWARE (fc1)',
      'Technical Support: http://www.cisco.com/techsupport',
      'Copyright (c) 2011 by cisco Systems, Inc.',
      '',
      ...loadErrors,
      `Readonly ROMMON initialized`,
      `program load complete, entry point: 0x80803000, size: 0x1b340`,
      `Loading flash:${this.bootImage}...`,
      '',
      this.software,
      'Copyright (c) 1986-2016 by Cisco Systems, Inc.',
      '',
      `${this.platform} processor with ${this.kind === 'switch' ? '65536K' : '491520K/32768K'} bytes of memory.`,
      ...portInventory(this),
      '255K bytes of non-volatile configuration memory.',
      '',
      ...(this.bootedBlank && (this.configRegister & IGNORE_STARTUP_BIT) === 0 ? ['', 'Configuration register is not set to ignore NVRAM, but NVRAM is empty.'] : []),
    ];
  }

  /** The configuration register as IOS prints it: 0x2102. */
  static register(value: number): string {
    return `0x${value.toString(16).toUpperCase().padStart(4, '0')}`;
  }
}
