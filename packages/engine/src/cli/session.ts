import { pkiCommands } from './commands-pki';
import { onFresh } from '../core/fresh';
import { requireIos } from './common';
import { NoSuchCommand, complaint, guarded } from '../core/input-error';
import { maskToPrefix, isValidIp, parsePrefix, networkAddress } from '../core/addressing';
import { isValidIpv6, normaliseIpv6 } from '../core/ipv6';
import type { Interface } from '../devices/device';
import type { Device } from '../devices/device';
import { NULL0, type IpDevice } from '../devices/ip-device';
import { Firewall } from '../devices/firewall';
import { FIREWALL_COMMANDS, firewallCommands } from './commands-firewall';
import { firewallLine } from './commands-firewall-ops';
import { adminLine } from './commands-firewall-admin';
import { L3Device } from '../devices/l3-device';
import { Router } from '../devices/router';
import { Switch, type RaGuardPolicy } from '../devices/switch';
import type { ClassMap, PolicyClass, PolicyMap } from '../services/qos';
import { L2_TRAFFIC_COMMANDS } from './commands-l2traffic';
import { QOS_COMMANDS } from './commands-qos';
import type { BgpProcess } from '../routing/bgp';
import type { BgpFamily } from '../core/frames';
import type { EigrpProcess } from '../routing/eigrp';
import type { OspfProcess } from '../routing/ospf';
import type { RouteMapEntry } from '../routing/policy';
import type { RipProcess } from '../routing/rip';
import type { Acl } from '../services/acl';
import type { ArpAcl } from '../switching/arp-inspection';
import type { DhcpPool } from '../services/dhcp';
import { IosDevice } from '../devices/ios-device';
import type { LineConfig } from '../services/management';
import type { AaaGroup, AaaServer } from '../services/aaa';
import { AAA_COMMANDS } from './commands-aaa';
import { SNMP_COMMANDS } from './commands-snmp';
import { MANAGEMENT_COMMANDS } from './commands-management';
import { HSRP_COMMANDS } from './commands-hsrp';
import { FHRP_COMMANDS } from './commands-fhrp';
import { FILE_COMMANDS, applyConfigLines } from './commands-files';
import { RELOAD_COMMANDS } from './commands-reload';
import { TCP_COMMANDS } from './commands-tcp';
import { ARCHIVE_COMMANDS } from './commands-archive';
import { SYSTEM_COMMANDS, type TerminalSettings } from './commands-system';
import { VOICE_COMMANDS } from './commands-voice';
import { DNS_COMMANDS, resolveHost, unknownWord } from './commands-dns';
import { telnet } from './commands-services';
import { Interaction, type Shell, type VtyPlace } from './remote';
import { SESSION_COMMANDS, leave, resume } from './commands-session';
import { completeLine, continuations, matchingKeywords, previousKeyword, type GrammarEntry, resolveKeyword } from './completion';

export type { Shell } from './remote';
import { CONFIG_MODES, EXEC, IF_MODES, L2_IF_MODES, INVALID, abbrev, iface, int, ip, parseVlanList, requireIp, requireRouter, requireSwitch, vlanId, type Command, type Mode, type Session, wrong } from './common';
import { IPV6_COMMANDS } from './commands-ipv6';
import { OSPF_COMMANDS } from './commands-ospf';
import { SERVICE_COMMANDS } from './commands-services';
import { SWITCHING_COMMANDS } from './commands-switching';
import { L2_SECURITY_COMMANDS } from './commands-l2security';
import { INVALID_INPUT, applyFilter, caret, diagnose, faultyArgument, helpRows, isCliError, wordsWithColumns } from './parser';
import { finished, runToEnd, type ShellJob } from './job';
import { NO_COMMANDS } from './commands-no';
import { PPP_COMMANDS } from './commands-ppp';
import { CAMPUS_COMMANDS } from './commands-campus';
import { SWITCH_SHOW_COMMANDS } from './commands-switch-show';
import { DOT1X_COMMANDS } from './commands-dot1x';
import { OPS_COMMANDS } from './commands-ops';
import { OBSERVE_COMMANDS } from './commands-observe';
import { DMVPN_COMMANDS } from './commands-dmvpn';
import { MANAGE_COMMANDS, mayRun, privilegeName } from './commands-manage';
import { TRACKING_COMMANDS } from './commands-tracking';
import { CONFIG_MORE_COMMANDS } from './commands-config-more';
import { SHOW_MORE_COMMANDS } from './commands-show-more';
import { EXEC_MORE_COMMANDS, writeOutput } from './commands-exec-more';
import { EXTRA_COMMANDS, routeEntry, showIpInterfaceFull } from './commands-extra';
import { ROUTING_COMMANDS } from './commands-routing';
import { Vrf } from '../devices/vrf';
import { MPLS_COMMANDS } from './commands-mpls';
import { POLICY_COMMANDS } from './commands-policy';
import { sectionOf } from './kept';
import { ISIS_COMMANDS } from './commands-isis';
import { STACK_COMMANDS } from './commands-stack';
import { configurePortLike } from '../devices/stack';
import { MULTICAST_COMMANDS } from './commands-multicast';
import { MULTICAST6_COMMANDS } from './commands-multicast6';
import { MSDP_COMMANDS } from './commands-msdp';
import { ZONE_COMMANDS } from './commands-zone';
import { TUNNEL_COMMANDS } from './commands-tunnel';
import { VRF_COMMANDS, commandContext, leaveVrf, on, processVrf, vrfForms } from './commands-vrf';
import { DHCP6_COMMANDS } from './commands-dhcp6';
import { ROUTING6_COMMANDS } from './commands-routing6';
import { LOGGING_COMMANDS } from './commands-logging';
import { iosPingJob, iosTraceJob, type IosPing } from './ping';
import {
  interfaceStatus,
  runningConfig,
  showArp,
  showInterfacesSwitchport,
  showIpIntBrief,
  showIpInterface,
  showIpRoute,
  showLogging,
  showMacTable,
  showTrunks,
  showVlanBrief,
} from './show';

const PROMPT_SUFFIX: Record<Mode, string> = {
  user: '>',
  privileged: '#',
  config: '(config)#',
  'config-username': '(config-username)#',
  'config-fw-ipsec-profile': '(config-ipsec-profile)#',
  'config-ikev1-policy': '(config-ikev1-policy)#',
  'config-dns-server-group': '(config-dns-server-group)#',
  'config-aaa-server-group': '(config-aaa-server-group)#',
  'config-aaa-server-host': '(config-aaa-server-host)#',
  'config-http-pmap-p': '(config-pmap-p)#',
  'config-dns-pmap-p': '(config-pmap-p)#',
  'config-http-pmap-c': '(config-pmap-c)#',
  'config-icmp-object-group': '(config-icmp-object-group)#',
  'config-protocol-object-group': '(config-protocol-object-group)#',
  'config-dns-pmap': '(config-pmap)#',
  'config-http-pmap': '(config-pmap)#',
  'config-regex-cmap': '(config-cmap)#',
  'config-http-cmap': '(config-cmap)#',
  'config-fw-cmap': '(config-cmap)#',
  'config-dhcp-guard': '(config-dhcp-guard)#',
  'config-access-map': '(config-access-map)#',
  'config-ext-macl': '(config-ext-macl)#',
  'config-mst': '(config-mst)#',
  'config-kron-occurrence': '(config-kron-occurrence)#',
  'config-kron-policy': '(config-kron-policy)#',
  'config-applet': '(config-applet)#',
  'config-cp': '(config-cp)#',
  'config-flow-top-talkers': '(config-flow-top-talkers)#',
  'config-flow-monitor': '(config-flow-monitor)#',
  'config-flow-exporter': '(config-flow-exporter)#',
  'config-flow-record': '(config-flow-record)#',
  'config-view': '(config-view)#',
  'config-track': '(config-track)#',
  'config-service-group': '(config-service-group)#',
  'config-network-group': '(config-network-group)#',
  'config-if': '(config-if)#',
  'config-if-range': '(config-if-range)#',
  'config-subif': '(config-subif)#',
  'config-vlan': '(config-vlan)#',
  'config-router': '(config-router)#',
  'config-router-rip': '(config-router)#',
  'config-router-eigrp': '(config-router)#',
  'config-router-bgp': '(config-router)#',
  'config-router-isis': '(config-router)#',
  'config-router-isis-af': '(config-router-af)#',
  'config-rtr': '(config-rtr)#',
  'config-rtr-eigrp': '(config-rtr)#',
  'config-rtr-rip': '(config-rtr)#',
  'config-router-af': '(config-router-af)#',
  'config-router-named': '(config-router)#',
  'config-router-eigrp-af': '(config-router-af)#',
  'config-router-af-if': '(config-router-af-interface)#',
  'config-router-af-topo': '(config-router-af-topology)#',
  'config-route-map': '(config-route-map)#',
  'config-keychain': '(config-keychain)#',
  'config-keychain-key': '(config-keychain-key)#',
  'config-telephony': '(config-telephony)#',
  'config-ephone-dn': '(config-ephone-dn)#',
  'config-ephone': '(config-ephone)#',
  'dhcp-config': '(dhcp-config)#',
  'config-dhcpv6': '(config-dhcpv6)#',
  'config-vrf': '(config-vrf)#',
  'config-vrf-af': '(config-vrf-af)#',
  'config-std-nacl': '(config-std-nacl)#',
  'config-ext-nacl': '(config-ext-nacl)#',
  'config-ipv6-acl': '(config-ipv6-acl)#',
  'config-arp-nacl': '(config-arp-nacl)#',
  'config-line': '(config-line)#',
  'config-radius-server': '(config-radius-server)#',
  'config-server-tacacs': '(config-server-tacacs)#',
  'config-sg-radius': '(config-sg-radius)#',
  'config-sg-tacacs+': '(config-sg-tacacs+)#',
  'config-ra-guard': '(config-ra-guard)#',
  'config-cmap': '(config-cmap)#',
  'config-pmap': '(config-pmap)#',
  'config-pmap-c': '(config-pmap-c)#',
  'config-cmap-inspect': '(config-cmap)#',
  'config-pmap-inspect': '(config-pmap)#',
  'config-pmap-c-inspect': '(config-pmap-c)#',
  'config-sec-zone': '(config-sec-zone)#',
  'config-sec-zone-pair': '(config-sec-zone-pair)#',
  'config-profile': '(config-profile)#',
  'config-archive': '(config-archive)#',
  'config-archive-log-cfg': '(config-archive-log-cfg)#',
  'config-network-object': '(config-network-object)#',
  'config-service-object': '(config-service-object)#',
  'config-network-object-group': '(config-network-object-group)#',
  'config-service-object-group': '(config-service-object-group)#',
  'config-url-filter': '(config-url-filter)#',
  'config-fw-pmap': '(config-pmap)#',
  'config-fw-pmap-c': '(config-pmap-c)#',
  'config-ipsec-proposal': '(config-ipsec-proposal)#',
  'config-tunnel-ipsec': '(config-tunnel-ipsec)#',
  'config-bba-group': '(config-bba-group)#',
  'config-ip-sla': '(config-ip-sla)#',
  'config-time-range': '(config-time-range)#',
  'config-webvpn': '(config-webvpn)#',
  'config-group-policy': '(config-group-policy)#',
  'config-tunnel-general': '(config-tunnel-general)#',
  'config-tunnel-webvpn': '(config-tunnel-webvpn)#',
  'config-isakmp': '(config-isakmp)#',
  'config-crypto-map': '(config-crypto-map)#',
  'ipsec-profile': '(ipsec-profile)#',
  'cfg-crypto-trans': '(cfg-crypto-trans)#',
  'config-ikev2-proposal': '(config-ikev2-proposal)#',
  'config-ikev2-policy': '(config-ikev2-policy)#',
  'config-ikev2-keyring': '(config-ikev2-keyring)#',
  'config-ikev2-keyring-peer': '(config-ikev2-keyring-peer)#',
  'config-ikev2-profile': '(config-ikev2-profile)#',
  'config-ca-trustpoint': '(config-ca-trustpoint)#',
  'config-ca-chain': '(config-cert-chain)#',
  'config-ca-server': '(config-ca-server)#',
  'config-ssl-policy': '(config-ssl-policy)#',
};

/** Sub-modes inside sub-modes: a command the inner one does not know is tried in its parent first. */
const PARENT_MODE: Partial<Record<Mode, Mode>> = {
  'config-http-pmap-p': 'config-http-pmap',
  'config-dns-pmap-p': 'config-dns-pmap',
  'config-http-pmap-c': 'config-http-pmap', 'config-pmap-c-inspect': 'config-pmap-inspect', 'config-ikev2-keyring-peer': 'config-ikev2-keyring', 'config-vrf-af': 'config-vrf', 'config-archive-log-cfg': 'config-archive', 'config-fw-pmap-c': 'config-fw-pmap', 'config-router-af': 'config-router-bgp' };

/** `prompt hostname priority state`: who this is, and which unit of a pair. */
function firewallPrompt(d: Firewall): string {
  const f = d.failover;
  const part = { hostname: d.hostname, domain: d.mgmt.domainName ?? '', priority: f.enabled ? (f.unit === 'primary' ? 'pri' : 'sec') : '', state: f.enabled ? (f.role === 'active' ? 'act' : f.role === 'standby' ? 'stby' : 'NEGO') : '', context: '' };
  return d.admin.prompt.length ? d.admin.prompt.map((w) => part[w as keyof typeof part]).filter(Boolean).join('/') : d.hostname;
}

let sessionCounter = 0;
onFresh(() => (sessionCounter = 0));

export interface CliOptions {
  /** A telnet or SSH session rather than the console: `exit` closes it and `enable` needs a password. */
  remote?: boolean;
  /** Privilege 15 users log straight into privileged EXEC. */
  privilege?: number;
  /** Skips the console login, for scripts that configure a device rather than a person at the console. */
  loggedIn?: boolean;
  /** The user logged in over a VTY line, for the configuration change logger. */
  user?: string;
  /** Typed by the simulator itself (boot, configure replace): not recorded by the change logger. */
  internal?: boolean;
  /** The VTY line and the address of a telnet or SSH session. */
  place?: VtyPlace;
}

/** A command line with its abbreviated keywords written out ("int g0/1" → "interface g0/1"). */
function expandCommand(syntax: string, words: string[], negated: boolean): string {
  const tokens = syntax.replace(/^no /, '').split(' ');
  const typed = negated ? words.slice(1) : words;
  const out = typed.map((w, i) => {
    const tok = tokens[i];
    return tok && !tok.startsWith('<') && i < tokens.length ? tok : w;
  });
  return `${negated ? 'no ' : ''}${out.join(' ')}`;
}

/**
 * One terminal attached to one router or switch. Parses IOS-style input with abbreviation
 * support and returns the text a real device would print.
 */
export class CliSession implements Shell, Session {
  mode: Mode = 'user';
  level?: number;
  view?: string;
  currentInterface?: Interface;
  currentRange?: Interface[];
  currentVlan?: number;
  currentOspf?: OspfProcess;
  currentIsis?: import('../routing/isis').IsisProcess;
  currentRip?: RipProcess;
  currentEigrp?: EigrpProcess;
  currentBgp?: BgpProcess;
  currentFamily?: BgpFamily;
  currentRouteMap?: RouteMapEntry;
  currentPool?: DhcpPool;
  currentAcl?: Acl;
  currentArpAcl?: ArpAcl;
  currentLine?: LineConfig;
  currentAaaServer?: AaaServer;
  currentAaaGroup?: AaaGroup;
  /** `spanning-tree mst configuration` being typed; it counts from `exit` on. */
  mstDraft?: import('../switching/stp').MstRegion;
  currentMacAcl?: import('../switching/filters').MacAcl;
  currentAccessMap?: import('../switching/filters').AccessMapEntry;
  currentRaGuard?: RaGuardPolicy;
  currentClassMap?: ClassMap;
  currentPolicyMap?: PolicyMap;
  currentPolicyClass?: PolicyClass;
  currentName?: string;
  readonly io = new Interaction();
  /** Commands typed in this session, for `show history` and the arrow keys. */
  get history(): string[] {
    return this.histories[this.historyGroup];
  }
  private readonly histories: Record<'exec' | 'config', string[]> = { exec: [], config: [] };
  /** EXEC and configuration mode remember their commands apart. */
  get historyGroup(): 'exec' | 'config' {
    return CONFIG_MODES.includes(this.mode) ? 'config' : 'exec';
  }
  /** `terminal length`, `terminal width`, `terminal monitor`, `terminal history size`. */
  readonly terminal: TerminalSettings = { length: 24, width: 80, monitor: false, historySize: 10 };
  readonly remote: boolean;
  readonly user: string;
  /** The VTY line of a telnet or SSH session, and the address it comes from. */
  readonly place?: VtyPlace;
  /** This session's number in `show archive log config`. */
  readonly sessionId = ++sessionCounter;
  private readonly internal: boolean;
  closed = false;
  /** Set by `reload`: the device restarts once the command's output is done. */
  reloadRequested?: string;
  /** The device's boot count this session last saw; a different one means the device reloaded under us. */
  private seenBoot: number;
  /** ROMMON's prompt counter (`rommon 1 >`). */
  private rommonLine = 1;

  constructor(
    readonly device: Device,
    options: CliOptions = {},
  ) {
    this.remote = options.remote ?? false;
    this.place = options.place;
    this.user = this.remote ? `${options.user ?? 'unknown'}@vty${options.place?.vty ?? 0}` : 'console@console';
    this.io.idleLimit = () => Number((device instanceof IosDevice && device.setting(this.remote ? 'line vty' : 'line con', 'session-timeout')) || 0) * 60_000;
    this.internal = options.internal ?? false;
    this.seenBoot = device instanceof IosDevice ? device.bootCount : 0;
    this.seenLog = this.logSeq;
    if (device instanceof IosDevice && device.inRommon && !this.remote) return;
    this.startAt(options.privilege ?? 1);
    if (device instanceof IosDevice) this.readLine(device);
    if (!this.remote && !options.loggedIn && device instanceof IosDevice && device.consoleLoginRequired) this.consoleLogin(device);
    else if (!this.remote && options.privilege === undefined && device instanceof IosDevice) this.startAt(device.mgmt.console.privilege ?? 1);
  }

  /** Level 1 starts in user EXEC, everything above it at `#`. */
  private startAt(level: number): void {
    this.mode = level > 1 ? 'privileged' : 'user';
    this.level = level > 1 && level < 15 ? level : level === 0 ? 0 : undefined;
  }

  /** `length`, `width` and `history size` of the line this terminal is on. */
  private readLine(d: IosDevice): void {
    const l = this.remote ? d.mgmt.vty : d.mgmt.console;
    if (l.length !== undefined) this.terminal.length = l.length;
    if (l.width !== undefined) this.terminal.width = l.width;
    if (l.historySize !== undefined) this.terminal.historySize = l.historySize;
  }

  /** Whether the privilege level, the view and the AAA servers let this session run a command. */
  private allowed(cmd: Command, command: string): boolean {
    const d = this.device;
    if (!(d instanceof IosDevice) || this.internal) return true;
    if (!mayRun(this, d, cmd, command)) return false;
    if (!d.aaa.newModel || (!d.aaa.commandAuthorization.size && !d.aaa.commandAccounting.size)) return true;
    const level = d.privileges.levelFor(privilegeName(this.mode), command, cmd.modes.includes('user') ? 1 : 15);
    const user = this.remote ? this.user.split('@')[0] : undefined;
    let ok: boolean | undefined = !this.remote && !d.aaa.authorizeConsole ? true : undefined;
    if (ok === undefined) {
      d.aaa.authorizeCommand(level, command, user, (x) => (ok = x));
      if (ok === undefined) d.network?.run();
    }
    if (ok) d.aaa.accountCommand(level, command, user);
    return ok ?? false;
  }

  /** True when the device reloaded since this session last looked. */
  private get rebooted(): boolean {
    return this.device instanceof IosDevice && this.device.bootCount !== this.seenBoot;
  }

  /**
   * The device came back from a reload: a telnet or SSH session is gone; the console prints the
   * boot messages and starts again at user EXEC (or the login prompt, or ROMMON).
   */
  private afterBoot(): string {
    const d = this.device as IosDevice;
    this.seenBoot = d.bootCount;
    this.seenLog = this.logSeq;
    this.backlog = [];
    this.resetContext();
    this.io.pending = undefined;
    this.io.remote = undefined;
    if (this.remote) {
      this.closed = true;
      return '';
    }
    this.rommonLine = 1;
    if (d.inRommon) return d.bootText;
    const out = [...(d.shutdownNotice ? [d.shutdownNotice.trimStart()] : []), d.bootText, ...d.log];
    d.shutdownNotice = undefined;
    const ready = (): string => {
      const done = '\nPress RETURN to get started!\n';
      if (!d.consoleLoginRequired) return done;
      this.consoleLogin(d);
      return `${done}\n\nUser Access Verification\n`;
    };
    if (d.bootedBlank) {
      out.push('', '         --- System Configuration Dialog ---', '');
      const dialog = (answer: string): string => {
        const a = answer.toLowerCase();
        if (a === 'no' || a === 'n') return ready();
        if (a === 'yes' || a === 'y') return `% Setup mode is not part of the simulator: configure ${d.hostname} from the CLI.\n${ready()}`;
        this.io.ask('Would you like to enter the initial configuration dialog? [yes/no]: ', dialog);
        return "% Please answer 'yes' or 'no'.";
      };
      this.io.ask('Would you like to enter the initial configuration dialog? [yes/no]: ', dialog);
    } else out.push(ready());
    return out.join('\n');
  }

  private resetContext(): void {
    this.mode = 'user';
    this.level = this.view = undefined;
    this.currentInterface = this.currentRange = this.currentVlan = this.currentOspf = this.currentPool = undefined;
    this.currentIsis = this.currentRip = this.currentEigrp = this.currentBgp = this.currentRouteMap = undefined;
    this.currentAcl = this.currentArpAcl = this.currentLine = this.currentAaaServer = this.currentAaaGroup = undefined;
    this.currentRaGuard = this.currentClassMap = this.currentPolicyMap = this.currentPolicyClass = this.currentName = undefined;
  }

  /** The number of the last message the device logged. */
  private get logSeq(): number {
    return this.device instanceof IosDevice ? this.device.syslog.seq : 0;
  }

  /** Log messages already shown on this terminal, and those that arrived between commands and wait for `drain`. */
  private seenLog: number;
  private backlog: string[] = [];

  /** Messages this terminal prints after a command that started when the log was at `from`. */
  private messages(from: number): string[] {
    const d = this.device;
    if (!(d instanceof IosDevice)) return [];
    const line = this.remote ? { monitor: this.terminal.monitor } : ('console' as const);
    if (from > this.seenLog) this.backlog.push(...d.syslog.since(this.seenLog, line, from));
    if (this.backlog.length > 200) this.backlog.splice(0, this.backlog.length - 200);
    const out = d.syslog.since(Math.max(from, this.seenLog), line);
    this.seenLog = d.syslog.seq;
    return out;
  }

  /** Output that arrived without a command: log messages, a reload on a timer, or a telnet session that ended. */
  drain(): string {
    if (this.rebooted) return this.afterBoot();
    const late = this.messages(this.logSeq);
    const logged = [...this.backlog, ...late];
    this.backlog = [];
    const said = this.said.splice(0);
    return [this.io.drain(), ...said, ...logged, this.idledOut()].filter(Boolean).join('\n');
  }

  /** Messages from other lines, waiting for this terminal. */
  private readonly said: string[] = [];
  tell(text: string): void {
    if (this.io.remote) this.io.remote.shell.tell?.(text);
    else this.said.push(text);
  }

  /** The device ends this session (`clear line`, `exec-timeout`), or its terminal is gone. */
  hangUp(text?: string): void {
    this.io.hangUp();
    if (text) this.said.push(text);
    this.closed = true;
  }

  hosts(): string[] {
    return this.io.connections.map((c) => c.host);
  }

  get composing(): boolean {
    return this.io.remote ? Boolean(this.io.remote.shell.composing) : Boolean(this.io.pending?.compose);
  }

  /** Ctrl+Shift+6, then x: leaves the session in front open and comes back here. */
  suspend(): boolean {
    return this.io.suspend();
  }

  /** Somebody is at the console: `show users` and `exec-timeout` go by the last line typed. */
  private atConsole(): void {
    const d = this.device;
    if (this.remote || this.internal || !(d instanceof IosDevice)) return;
    const now = d.network?.scheduler.now ?? 0;
    d.terminals.console = { since: d.terminals.console?.since ?? now, lastInput: now, tell: (text) => this.tell(text), hangUp: () => void (this.kicked = true) };
  }

  private kicked = false;
  /** `exec-timeout` on the console. The factory's ten minutes are not enforced: nobody left this terminal, it may just be behind another window. */
  private idledOut(): string {
    const d = this.device;
    if (this.remote || !(d instanceof IosDevice) || this.io.active) return '';
    const [m, sec] = d.mgmt.console.execTimeout ?? [0, 0];
    const limit = (m * 60 + sec) * 1000;
    const quiet = (d.network?.scheduler.now ?? 0) - (d.terminals.console?.lastInput ?? Infinity);
    if (!this.kicked && !(limit && quiet >= limit)) return '';
    this.kicked = false;
    if (this.mode === 'user' && this.level === undefined && !d.consoleLoginRequired) return '';
    this.resetContext();
    this.io.hangUp();
    d.terminals.console = undefined;
    return this.logOut() || `\n${d.hostname} con0 is now available\n\n\nPress RETURN to get started.\n`;
  }

  /**
   * Ctrl+Break on the console. Within a minute of a router booting it stops the boot in ROMMON,
   * the first step of password recovery. At any other time IOS ignores it.
   */
  sendBreak(): string {
    const d = this.device;
    if (this.remote || !(d instanceof Router) || d.inRommon) return '';
    if ((d.network?.scheduler.now ?? 0) - d.bootedAt > BREAK_WINDOW_MS) return '';
    d.reload('power-on', { rommon: true });
    return this.afterBoot();
  }

  /** ROMMON, the router's boot monitor: enough of it for password recovery. */
  private rommon(line: string): string {
    const d = this.device as Router;
    const words = line.trim().split(/\s+/).filter(Boolean);
    if (!words.length) return '';
    this.rommonLine++;
    const [cmd = '', arg] = words;
    switch (cmd.toLowerCase()) {
      case 'confreg': {
        if (!arg) return `Configuration Summary\n(Virtual Configuration Register: ${IosDevice.register(d.nextConfigRegister)})`;
        const value = /^0x[0-9a-f]{1,4}$/i.test(arg) ? parseInt(arg, 16) : NaN;
        if (Number.isNaN(value)) return `monitor: bad configuration register value "${arg}"`;
        d.nextConfigRegister = value;
        return '\nYou must reset or power cycle for new config to take effect';
      }
      case 'reset':
      case 'boot':
      case 'i':
        d.inRommon = false;
        d.reload('power-on');
        d.network?.converge();
        return this.afterBoot();
      case 'dir':
        return [`         File size           Checksum   File name`, `   33591768 bytes (0x2008f58)   0x5c4a   ${d.imageName}`, ...[...d.flash].map(([n, data]) => `${String(data.length).padStart(11)} bytes                0x0000   ${n}`)].join('\n');
      case 'help':
      case '?':
        return ['boot               boot up an external process', 'confreg            configuration register utility', 'dir                list files in file system', 'help               monitor builtin command help', 'reset              system reset'].join('\n');
      default:
        return `monitor: command "${cmd}" not found`;
    }
  }

  /** Asks for console credentials; the session gets a prompt only once they check out. */
  private consoleLogin(d: IosDevice): void {
    this.mode = 'user';
    const steps = d.loginPrompts('console', 'console');
    const finish = (user: string | undefined, pw: string): string => {
      const r = d.login('console', 'console', user, pw);
      if (!r.ok) {
        this.consoleLogin(d);
        return r.reason;
      }
      this.startAt(r.privilege);
      return '';
    };
    const askPassword = (user: string | undefined) => this.io.ask('Password: ', (pw) => finish(user, pw), true);
    if (steps[0] === 'username') {
      this.io.ask('Username: ', (user) => {
        askPassword(user);
        return '';
      });
    } else askPassword(undefined);
  }

  /** `exit` or `logout` on the console: back to the login prompt if one is configured. */
  logOut(): string | void {
    const d = this.device;
    this.mode = 'user';
    this.level = this.view = undefined;
    if (d instanceof IosDevice) d.terminals.console = undefined;
    if (!(d instanceof IosDevice) || !d.consoleLoginRequired) return;
    if (d.aaa.newModel) d.aaa.account('stop', undefined);
    this.consoleLogin(d);
    return `\n${d.hostname} con0 is now available\n\n\nUser Access Verification\n`;
  }

  get prompt(): string {
    if (this.io.prompt === undefined && this.device instanceof IosDevice && this.device.inRommon && !this.remote) return `rommon ${this.rommonLine} > `;
    return this.io.prompt ?? `${this.device instanceof Firewall ? firewallPrompt(this.device) : this.device.hostname}${PROMPT_SUFFIX[this.mode]}`;
  }

  get masked(): boolean {
    return this.io.masked;
  }

  get pageLength(): number {
    return this.io.pageLength ?? this.terminal.length;
  }

  get instantHelp(): boolean {
    return this.io.instantHelp;
  }

  spawn(device: IosDevice, privilege: number, user?: string, place?: VtyPlace): Shell {
    return new CliSession(device, { remote: true, privilege, user, place });
  }

  execute(line: string): string {
    this.ranDirect = false;
    // The device reloaded while this session was idle (a timer, or a reload from another session).
    if (this.rebooted) return this.afterBoot();
    if (this.device instanceof IosDevice && this.device.inRommon && !this.remote && !this.io.active) return this.rommon(line);
    const out = this.run(line);
    const reason = this.reloadRequested;
    if (reason === undefined || !(this.device instanceof IosDevice)) return out;
    this.reloadRequested = undefined;
    const by = this.remote ? `vty${this.place?.vty ?? 0}` : 'console';
    this.device.reload(reason);
    this.device.network?.converge();
    const notice = `%SYS-5-RELOAD: Reload requested by ${by}. Reload Reason: ${reason}.`;
    return [out, notice, this.afterBoot()].filter(Boolean).join('\n');
  }

  /** `admin on vty0 (10.0.0.5)`, as log messages name whoever is here. */
  private get who(): string {
    if (!this.remote) return 'console';
    const name = this.user.split('@')[0]!;
    const line = `vty${this.place?.vty ?? 0}${this.place ? ` (${this.place.from})` : ''}`;
    return name === 'unknown' && this.place ? line : `${name} on ${line}`;
  }

  onJob?: (job: ShellJob) => void;

  /** Runs a line for a live terminal: ping and traceroute come back as jobs that print as replies arrive. */
  start(line: string): ShellJob {
    let job: ShellJob | undefined;
    this.onJob = (j) => (job = j);
    try {
      const out = this.execute(line);
      return job ?? finished(out);
    } finally {
      this.onJob = undefined;
    }
  }

  private run(line: string): string {
    this.atConsole();
    if (this.io.active) {
      const from = this.logSeq;
      const remote = this.io.remote !== undefined;
      // An answer that makes no sense ends the command that asked.
      const out = guarded(() => this.io.execute(line));
      this.device.network?.converge();
      // Inside a telnet or SSH session, the far device prints its own messages.
      return remote ? out : [out, ...this.messages(from)].filter(Boolean).join('\n');
    }
    if (this.device instanceof Firewall) line = adminLine(this.device, firewallLine(this.device, line));
    if (this.device instanceof IosDevice && !(this.device instanceof Firewall) && !this.internal) {
      const word = /^\s*(\S+)/.exec(line)?.[1];
      const alias = word ? this.device.privileges.alias(privilegeName(this.mode), word) : undefined;
      if (alias && !line.trimEnd().endsWith('?')) line = line.replace(word!, alias);
    }
    const input = line.trim();
    // Enter on an empty line goes back to the session that was suspended last.
    if (!input) return this.io.connections.length && EXEC.includes(this.mode) ? resume(this, this.io.connections.at(-1)!) : '';
    if (!input.endsWith('?')) {
      this.history.push(input);
      if (this.history.length > 256) this.history.shift();
    }
    if (input.endsWith('?')) return this.help(line.trimStart().slice(0, line.trimStart().lastIndexOf('?')));

    // `show ... | include X`: the filter works on the command's output.
    const pipe = /^(?:do\s+)?(?:sh|more)\S*\s/i.test(input) ? input.indexOf(' |') : -1;
    if (pipe > 0) {
      const seen = this.history.length;
      const out = this.run(line.slice(0, line.indexOf(' |')));
      // Up-arrow history keeps the line as typed.
      this.history.length = Math.max(0, seen);
      if (isCliError(out)) return out;
      // `| redirect <url>`, `| tee <url>` and `| append <url>` put the output in a file.
      const [verb, ...to] = input.slice(pipe + 2).trim().split(/\s+/);
      const into = verb && this.device instanceof IosDevice ? (['redirect', 'tee', 'append'] as const).find((w) => w.startsWith(verb.toLowerCase()) && verb.length > 1) : undefined;
      if (into && to.length === 1) return guarded(() => [into === 'tee' ? out : '', writeOutput(this, to[0]!, out, into === 'append')].filter(Boolean).join('\n'));
      const kept = applyFilter(out, input.slice(pipe + 2));
      return kept ?? (input.slice(pipe + 2).trim().split(/\s+/).filter(Boolean).length < 2 ? '% Incomplete command.' : this.markAt(line, line.indexOf(' |') + 2));
    }

    const words = input.split(/\s+/);
    // "do show ip route" from any config mode runs the EXEC command without leaving config.
    if (words[0]?.toLowerCase() === 'do' && CONFIG_MODES.includes(this.mode) && words.length > 1) {
      // Columns stay those of the whole line, for the error marker.
      return this.asExec(words.slice(1).join(' '), line.length - line.trimStart().length + (/^\s*\S+\s+/.exec(line)?.[0].trimStart().length ?? 0));
    }

    const negated = words[0]?.toLowerCase() === 'no';
    const typedIn = this.mode;
    let match = this.match(negated ? words.slice(1) : words, negated);
    for (let parent = PARENT_MODE[this.mode]; !match && parent; parent = PARENT_MODE[parent]) {
      const saved = this.mode;
      this.mode = parent;
      match = this.match(negated ? words.slice(1) : words, negated);
      // In a VRF the neighbors themselves are made inside the address family.
      if (!match || (saved === 'config-router-af' && processVrf(this))) this.mode = saved;
    }
    if (!match && this.mode !== 'config' && CONFIG_MODES.includes(this.mode)) {
      // Like IOS, a global configuration command typed in a sub-mode drops back to global config.
      const saved = this.mode;
      this.mode = 'config';
      match = this.match(negated ? words.slice(1) : words, negated);
      if (!match) this.mode = saved;
    }
    if (!match && this.mode === 'user' && this.device instanceof IosDevice && (this.device.privileges.rules.length || this.view !== undefined)) {
      // `privilege exec level 1 ...` hands a privileged command to everybody.
      this.mode = 'privileged';
      const lent = this.match(negated ? words.slice(1) : words, negated);
      this.mode = 'user';
      this.level ??= 1;
      if (lent && lent !== 'ambiguous' && mayRun(this, this.device, lent.cmd, expandCommand(lent.cmd.syntax, words, negated).toLowerCase())) match = lent;
    }
    if (!match && this.execInConfig) {
      // A firewall takes EXEC commands (show, ping, write) in configuration mode as they are, without `do`; so does a console set to.
      const saved = this.mode;
      this.mode = 'privileged';
      const exec = this.match(negated ? words.slice(1) : words, negated);
      this.mode = saved;
      if (exec === 'ambiguous' || (exec && (this.device instanceof Firewall || IN_CONFIG.test(exec.cmd.syntax)))) {
        const out = this.asExec(line.trim(), 0);
        this.ranDirect = !(this.device instanceof Firewall) && !this.io.remote;
        return out;
      }
    }
    if (match === 'ambiguous') return `% Ambiguous command:  "${input}"`;
    // A firewall does not take a mistyped word for a host name.
    const preferred = this.device instanceof IosDevice ? this.device.setting(this.remote ? 'line vty' : 'line con', 'transport preferred') : undefined;
    if (!match && !(this.device instanceof Firewall) && preferred !== 'none' && EXEC.includes(this.mode) && words.length === 1 && !this.startsCommand(words[0]!)) {
      const out = preferred === 'ssh' ? this.run(`ssh -l ${this.remote ? this.user.split('@')[0] : this.device.hostname} ${words[0]}`) : unknownWord(this, words[0]!, telnet);
      this.device.network?.converge();
      return out;
    }
    if (!match) return this.refuse(line);
    const full = expandCommand(match.cmd.syntax, words, negated).toLowerCase();
    if (!this.allowed(match.cmd, full)) {
      this.mode = typedIn;
      return this.device instanceof IosDevice && this.device.aaa.commandAuthorization.size && this.remote ? 'Command authorization failed.\n' : this.markAt(line, line.length - line.trimStart().length);
    }
    const from = this.logSeq;
    if (this.device instanceof IosDevice && !this.internal && !this.device.automation.typed(full)) return this.messages(from).join('\n');
    const outputs: string[] = [];
    // In `interface range` mode an interface command runs once per port; anything else runs once.
    const targets = this.mode === 'config-if-range' && match.cmd.modes.includes('config-if-range') && this.currentRange ? this.currentRange : [this.currentInterface];
    // The change logger records the command the parser understood: keywords and interface names in full.
    const selectsInterface = match.cmd.syntax === 'interface <name...>';
    const record = CONFIG_MODES.includes(this.mode) && this.device instanceof IosDevice ? this.device : undefined;
    const log = (line: string) => {
      if (record && !this.internal) IosDevice.onConfigCommand?.(record, this, line, CONFIG_DEPTH[typedIn] ?? 1);
    };
    if (record) {
      record.configDirty = true;
      if (!selectsInterface) log(expandCommand(match.cmd.syntax, words, negated));
    }
    for (const target of targets) {
      this.currentInterface = target;
      try {
        if (LAYER3.test(match.cmd.syntax) && this.currentInterface && IF_MODES.includes(this.mode) && layer2(this.device, this.currentInterface)) throw new Error(INVALID);
        outputs.push(this.runHere(match.cmd, match.args) ?? '');
      } catch (err) {
        const message = (err as Error).message;
        const syntax = match.cmd.syntax;
        const lead = line.length - line.trimStart().length;
        const at = blamed(err as Error, line);
        if (at !== undefined) outputs.push(this.markAt(line, at, typedIn));
        else if (message === INVALID || message.startsWith('Invalid IPv4 address')) outputs.push(this.markAt(line, lead + faultyArgument(syntax, line.trimStart(), negated), typedIn));
        else outputs.push(complaint(err));
      }
      if (this.mode !== 'config-if-range') break;
    }
    if (record && selectsInterface) log(`interface ${this.currentInterface?.name ?? match.args[0]}`);
    const out = [...new Set(outputs)].filter(Boolean).join('\n');
    if (this.mstDraft && this.mode !== 'config-mst') {
      if (this.device instanceof Switch) this.device.stp.region = this.mstDraft;
      this.mstDraft = undefined;
    }
    // Let routing protocols react, then show the console messages this device logged meanwhile.
    this.device.network?.converge();
    if (record && !this.internal && CONFIG_MODES.includes(typedIn) && !CONFIG_MODES.includes(this.mode)) {
      record.log.push(`%SYS-5-CONFIG_I: Configured from console by ${this.who}`);
    }
    return [out, ...this.messages(from)].filter(Boolean).join('\n');
  }

  private get execInConfig(): boolean {
    return (this.device instanceof Firewall || this.io.direct) && CONFIG_MODES.includes(this.mode);
  }

  /** The last line was an EXEC command that IOS itself takes here only after `do`. */
  private ranDirect = false;

  /** Runs an EXEC command without leaving configuration mode. */
  private asExec(line: string, columns: number): string {
    const saved = this.mode;
    this.promptMode = saved;
    this.mode = 'privileged';
    try {
      this.doColumns = columns;
      this.inExec = true;
      return this.execute(line);
    } finally {
      this.mode = saved;
      this.doColumns = 0;
      this.inExec = false;
    }
  }

  /**
   * Where a line this prompt refused would have been taken: `exec` (type `end`, or put `do` in front),
   * `enable`, `config`, or a configuration sub-mode. The device itself says only "Invalid input".
   */
  elsewhere(line: string): 'do' | 'exec' | 'enable' | 'no-do' | 'config' | 'config-if' | 'config-line' | 'config-router' | undefined {
    if (this.io.active) return (this.io.remote as Shell | undefined)?.elsewhere?.(line);
    if (this.ranDirect) return 'do';
    const words = line.trim().split(/\s+/).filter(Boolean);
    if (!words.length || this.device instanceof Firewall) return undefined;
    const negated = words[0]!.toLowerCase() === 'no';
    const saved = this.mode;
    const takes = (mode: Mode, w = negated ? words.slice(1) : words) => {
      this.mode = mode;
      try {
        const m = this.match(w, negated);
        // `show` on its own, or a line a switch has and a router lacks, is no better there.
        return m !== undefined && m !== 'ambiguous' && this.offers(m.cmd);
      } finally {
        this.mode = saved;
      }
    };
    const configuring = CONFIG_MODES.includes(saved);
    if (takes(saved)) return undefined;
    if (!configuring && words[0]!.toLowerCase() === 'do' && words.length > 1) return takes('privileged', words.slice(1)) ? 'no-do' : undefined;
    if (saved !== 'privileged' && takes('privileged')) return configuring ? 'exec' : 'enable';
    return (['config', 'config-if', 'config-line', 'config-router'] as const).find((m) => m !== saved && takes(m));
  }

  /** Runs a command; one about an interface or a routing process in a VRF runs on the router that the VRF is. */
  private runHere(cmd: Command, args: string[]): string | void {
    const vrf = commandContext(this, cmd);
    if (!vrf) return cmd.run(this, args);
    try {
      return on(this, vrf, (s) => cmd.run(s, args));
    } catch (err) {
      // Something only the box itself has, such as DHCP snooping on a switch.
      if (err instanceof NoSuchCommand) return cmd.run(this, args);
      throw err;
    }
  }

  /** Length of a `do ` in front of the line being run. */
  private doColumns = 0;
  /** An EXEC command runs from configuration mode. */
  private inExec = false;

  /** The `^` under column `at` of the typed line, then the error. */
  private markAt(line: string, at: number, typedIn = this.mode): string {
    void line;
    const mode = this.inExec ? this.promptMode : typedIn;
    return caret(`${this.device.hostname}${PROMPT_SUFFIX[mode]}`.length, at + this.doColumns);
  }

  /** The mode whose prompt is on screen while a `do` command runs. */
  private promptMode: Mode = 'user';

  /** Says why no command took this line: ambiguous, incomplete, or invalid from a certain word on. */
  private refuse(line: string): string {
    const lead = line.length - line.trimStart().length;
    const text = line.trim();
    const modes: Mode[] = [this.mode];
    for (let parent = PARENT_MODE[this.mode]; parent; parent = PARENT_MODE[parent]) modes.push(parent);
    if (this.mode !== 'config' && CONFIG_MODES.includes(this.mode)) modes.push('config');
    if (this.execInConfig) modes.push('privileged');
    // The mode that understands the most of the line explains it best.
    let best: { at: number; text: string } | undefined;
    for (const mode of modes) {
      const f = diagnose(this.grammar(mode), text);
      const at = f.kind === 'invalid' ? f.at : text.length;
      if (best && at <= best.at) continue;
      best = { at, text: f.kind === 'incomplete' ? '% Incomplete command.' : f.kind === 'ambiguous' ? `% Ambiguous command:  "${text}"` : this.markAt(line, lead + f.at) };
    }
    const only = EXEC.includes(this.mode) && !/\s/.test(text) ? resolveKeyword(text, ['show', 'clear', 'debug', 'undebug']) : undefined;
    if (best?.text === '% Incomplete command.' && only && only !== 'ambiguous') return `% Type "${only} ?" for a list of subcommands`;
    return best?.text ?? INVALID_INPUT;
  }

  /** True when some command in this mode starts with this word ("sh" for show). */
  private startsCommand(word: string): boolean {
    const w = word.toLowerCase();
    return this.commands.some((c) => c.modes.includes(this.mode) && !c.syntax.startsWith('<') && c.syntax.split(' ')[0]!.startsWith(w));
  }

  private match(words: string[], negated: boolean): { cmd: Command; args: string[] } | 'ambiguous' | undefined {
    const candidates = commandsOfMode(this.commands, this.mode, negated);
    let hits: { cmd: Command; args: string[] }[] = [];
    for (const cmd of candidates) {
      const tokens = tokensOf(cmd);
      const greedy = tokens[tokens.length - 1]!.endsWith('...>');
      if (greedy ? words.length < tokens.length : tokens.length !== words.length) continue;
      const args: string[] = [];
      const ok = tokens.every((tok, i) => {
        const w = words[i] ?? '';
        if (tok.endsWith('...>')) return args.push(words.slice(i).join(' ')), true;
        // A sequence number is a number: "line con 0" in an ACL sub-mode is a global command, not entry "line".
        if (tok === '<seq>') return /^\d+$/.test(w) && (args.push(w), true);
        // An address: anything else on the line is another command.
        if (tok === '<network-address>') return /^\d+\.\d+\./.test(w) && (args.push(w), true);
        // `<1-255>` in the middle of a line: a word there belongs to another command.
        if (i < tokens.length - 1 && /^<\d+-\d+>$/.test(tok) && !/^\d+$/.test(w)) return false;
        if (tok.startsWith('<')) return args.push(w), true;
        return tok.toLowerCase().startsWith(w.toLowerCase());
      });
      if (ok) hits.push({ cmd, args });
    }
    // A keyword typed in full is that keyword: "ip address" cut short is not an abbreviated "ipv6 address".
    hits = hits.filter((h) => {
      const tokens = tokensOf(h.cmd);
      return tokens.every((t, i) => {
        const w = words[i]?.toLowerCase();
        if (!w || t.startsWith('<') || t === w) return true;
        return !candidates.some((c) => {
          const other = tokensOf(c);
          return other[i] === w && other.slice(0, i).every((o, k) => o === tokens[k]);
        });
      });
    });
    // A command that starts with a free argument (ACL lines: "10 permit ...") only matches as a last resort.
    const keyworded = hits.filter((h) => !h.cmd.syntax.replace(/^no /, '').startsWith('<'));
    if (hits.length > 1 && keyworded.length) hits = keyworded;
    // One letter stands for a command only when no other command starts with it.
    if (words.length === 1 && words[0]!.length === 1 && hits.some((h) => !h.cmd.syntax.startsWith('<') && h.cmd.syntax !== words[0]) && new Set(candidates.map((c) => c.syntax.split(' ')[0]!).filter((w) => w.startsWith(words[0]!.toLowerCase()))).size > 1) return 'ambiguous';
    if (hits.length > 1) {
      // Prefer the command that matched more keywords ("mac-address sticky" over "mac-address <mac>"),
      // then the one whose keywords were typed in full ("ip" over "ipv6", "show vlan" over "show version").
      const tokens = (h: { cmd: Command }) => tokensOf(h.cmd);
      const literals = (h: { cmd: Command }) => tokens(h).filter((t) => !t.startsWith('<')).length;
      const exact = (h: { cmd: Command }) => tokens(h).filter((t, i) => !t.startsWith('<') && t === words[i]?.toLowerCase()).length;
      for (const score of [literals, exact]) {
        const top = Math.max(...hits.map(score));
        hits = hits.filter((h) => score(h) === top);
        if (hits.length === 1) return hits[0];
      }
      return 'ambiguous';
    }
    return hits[0];
  }

  /**
   * IOS `?`. Straight after a word ("sh?") it lists the keywords that word can start; after a
   * space ("show ip ?") it lists the commands the line can still become, with `<cr>` when the
   * words typed already make a whole command. Abbreviations work as they do on Enter.
   */
  private help(typed: string): string {
    const grammar = this.grammar(this.mode);
    if (typed && !/\s$/.test(typed)) {
      const keywords = matchingKeywords(grammar, typed);
      return keywords.length ? keywords.join('  ') : '% Unrecognized command';
    }
    const words = typed.trim().split(/\s+/).filter(Boolean);
    if (/^(?:do\s+)?(?:sh|more)\S*\s.*\|$/i.test(typed.trim())) {
      return ['begin     Begin with the line that matches', 'count     Count number of lines which match regexp', 'exclude   Exclude lines that match', 'include   Include lines that match', 'section   Filter a section of output'].map((l) => `  ${l}`).join('\n');
    }
    const { rows, ambiguous } = helpRows(grammar, words);
    if (ambiguous) return `% Ambiguous command:  "${typed.trim()}"`;
    if (!rows.length) return '% Unrecognized command';
    const width = Math.max(...rows.map(([k]) => k.length), 12) + 2;
    const lines = rows.map(([k, h]) => `  ${k.padEnd(width)}${h}`.trimEnd());
    const intro: Partial<Record<Mode, string>> = { user: 'Exec commands:', privileged: 'Exec commands:', config: 'Configure commands:', 'config-if': 'Interface configuration commands:', 'config-router': 'Router configuration commands:', 'config-line': 'Line configuration commands:' };
    return [...(words.length ? [] : intro[this.mode] ? [intro[this.mode]!] : []), ...lines].join('\n');
  }

  /**
   * IOS Tab: completes the last word when it can only be one keyword, and adds a space. In a
   * configuration sub-mode, global configuration commands complete too (they run there as well).
   * After `interface`, a type abbreviation expands to its full name ("int g" -> "int GigabitEthernet").
   */
  complete(line: string): string | undefined {
    if (this.io.active) return this.io.remote ? this.io.complete(line) : undefined;
    const modes: Mode[] = this.mode !== 'config' && CONFIG_MODES.includes(this.mode) ? [this.mode, 'config'] : [this.mode];
    for (const mode of modes) {
      const grammar = this.grammar(mode);
      const done = completeLine(grammar, line) ?? this.completeInterface(grammar, line);
      if (done !== undefined) return done;
    }
    return line;
  }

  private completeInterface(grammar: GrammarEntry[], line: string): string | undefined {
    const m = /^(.*\s)([a-z-]+)$/i.exec(line);
    if (!m || !['interface', 'interfaces', 'range'].includes(previousKeyword(grammar, line) ?? '')) return undefined;
    const [, head = '', partial = ''] = m;
    const types = new Set(this.device.interfaces.map((i) => /^[A-Za-z-]+/.exec(i.name)![0]));
    if (this.device instanceof L3Device) types.add('Loopback');
    if (this.device instanceof Router && !(this.device instanceof Firewall)) types.add('Tunnel');
    if (this.device instanceof Router && !(this.device instanceof Firewall)) for (const t of ['Dialer', 'Virtual-Template']) types.add(t);
    if (this.device instanceof Switch) for (const t of ['Vlan', 'Port-channel']) types.add(t);
    const hits = [...types].filter((t) => t.toLowerCase().startsWith(partial.toLowerCase()));
    return hits.length === 1 ? `${head}${hits[0]}` : undefined;
  }

  private offers(c: Command): boolean {
    return FIREWALL_COMMANDS.includes(c) || supports(c, this.device instanceof Switch);
  }

  /** A firewall has commands of its own, and lacks some a router has. */
  private get commands(): Command[] {
    return this.device instanceof Firewall ? (onFirewalls ??= firewallCommands(COMMANDS.filter((c) => !SWITCH_COMMANDS.has(c)))) : COMMANDS;
  }

  /** The commands this device accepts in `mode`; configuration modes also take `do <EXEC command>`. */
  private grammar(mode: Mode): GrammarEntry[] {
    const own = this.commands.filter((c) => c.modes.includes(mode) && this.offers(c)).flatMap(withChoices);
    if (!CONFIG_MODES.includes(mode)) return own;
    const exec = this.commands.filter((c) => c.modes.includes('privileged') && this.offers(c) && !c.syntax.startsWith('no ')).flatMap(withChoices);
    if (this.device instanceof Firewall || this.io.direct) {
      const typed = new Set(own.map((c) => c.syntax));
      own.push(...exec.filter((c) => (this.device instanceof Firewall ? /^(show|ping|write|copy|clear|debug|packet-tracer|capture)\b/ : IN_CONFIG).test(c.syntax) && !typed.has(c.syntax)));
    }
    return [...own, ...exec.map((c) => ({ syntax: `do ${c.syntax}`, help: c.help }))];
  }
}

let onFirewalls: Command[] | undefined;

/** Every line typed is held against all commands of a mode: their words and their modes are worked out once. */
const splitSyntax = new WeakMap<Command, string[]>();
const modeLists = new WeakMap<Command[], Map<string, Command[]>>();

/** The words of a command, without a leading `no`. */
function tokensOf(cmd: Command): string[] {
  let tokens = splitSyntax.get(cmd);
  if (!tokens) splitSyntax.set(cmd, (tokens = cmd.syntax.replace(/^no /, '').split(' ')));
  return tokens;
}

function commandsOfMode(all: Command[], mode: Mode, negated: boolean): Command[] {
  let lists = modeLists.get(all);
  if (!lists) modeLists.set(all, (lists = new Map()));
  const key = `${negated ? 'no ' : ''}${mode}`;
  let list = lists.get(key);
  if (!list) lists.set(key, (list = all.filter((c) => c.modes.includes(mode) && c.syntax.startsWith('no ') === negated)));
  return list;
}

/** What a console set to it takes in configuration mode without `do`: commands that look or save, none that leave. */
const IN_CONFIG = /^(no )?(show|ping|traceroute|write|copy|clear|debug|undebug|dir|more|verify|terminal)\b/;

/** Interface commands that mean nothing on a switchport: they need an SVI or `no switchport`. */
const LAYER3 = /^(no )?(ip (nat|policy|verify unicast|proxy-arp|local-proxy-arp|ospf|summary-address|hello-interval|hold-time|authentication|rip|helper-address|dhcp relay|address dhcp)|ipv6 (address|enable|ospf|nd (?!raguard))|standby|vrrp|glbp)/;
const layer2 = (d: Device, i: Interface): boolean => d instanceof Switch && !i.routed && (i.kind === 'physical' || i.kind === 'port-channel');

const SWITCH_ONLY = /^(show |clear |debug |undebug )?(ip igmp snooping|ipv6 mld snooping|ip arp inspection|arp access-list|ip verify source|ip source binding|ip dhcp snooping|errdisable|storm-control|ipv6 nd raguard|device-role|mls qos|switchport|port-security|vlan|vtp|mac address-table|interfaces (<\S+ )?(status|trunk|switchport)|spanning-tree|pagp|monitor|power inline|ip default-gateway|authentication (?:port-control|host-mode|order|priority|violation|open|periodic|timer|event|sessions|mac-move|critical|control-direction)|mab|dot1x|private-vlan|mac-address-table|interfaces <type> <number> (status|trunk)|interfaces .*pruning|env all|system mtu|controllers ethernet-controller|ip redirects|mac access-list|mac access-group|vlan access-map|link state|sdm|udld|device-tracking|ip device tracking|define interface-range|l2protocol-tunnel|remote-span|ipv6 dhcp guard|access-map|auto qos)/;
const ROUTER_ONLY = /^(show |clear |debug |undebug )?(zone|zone-pair|zone-member|parameter-map|policy-firewall|ip inspect|mpls|ip bgp vpnv4 all|bgp vpnv6|tunnel|keepalive|crypto (?:isakmp|ipsec|map|ikev2|session|sa)|(?:class-map|policy-map|service-policy) type|encapsulation|ephone|telephony-service|ppp|pppoe|pppoe-client|bba-group|dialer|dialer-group|peer default|ip unnumbered|ip address negotiated|ip local pool|aaa authentication ppp)/;
const ROUTER_MODES: Mode[] = ['config-cmap-inspect', 'config-pmap-inspect', 'config-pmap-c-inspect', 'config-sec-zone', 'config-sec-zone-pair', 'config-profile', 'config-subif', 'config-ephone', 'config-ephone-dn', 'config-telephony', 'config-bba-group', 'config-isakmp', 'config-crypto-map', 'ipsec-profile', 'cfg-crypto-trans', 'config-ikev2-proposal', 'config-ikev2-keyring', 'config-ikev2-keyring-peer', 'config-ikev2-profile'];
/** Whether help and completion offer a command on a switch or on a router. */
function supports(c: Command, isSwitch: boolean): boolean {
  const syntax = c.syntax.replace(/^no /, '');
  if (SWITCH_ONLY.test(syntax)) return isSwitch;
  if (ROUTER_ONLY.test(syntax) || c.modes.every((m) => ROUTER_MODES.includes(m))) return !isSwitch;
  return true;
}

/** Every IOS command there is, for the reference in docs/COMMANDS.md. */
export function commandReference(): { syntax: string; modes: Mode[]; help: string; choices?: string[]; router: boolean; switch: boolean; firewall: boolean }[] {
  const kept = new Set(firewallCommands(COMMANDS).map((c) => c.syntax));
  return [
    ...COMMANDS.map((c) => ({ syntax: c.syntax, modes: c.modes, help: c.help, choices: c.choices, router: supports(c, false), switch: supports(c, true), firewall: kept.has(c.syntax) && supports(c, false) })),
    ...FIREWALL_COMMANDS.map((c) => ({ syntax: c.syntax, modes: c.modes, help: c.help, choices: c.choices, router: false, switch: false, firewall: true })),
  ];
}

/** How deep a mode is, for the indentation of `show archive log config`. */
const CONFIG_DEPTH: Partial<Record<Mode, number>> = { config: 0, 'config-pmap-c': 2, 'config-pmap-c-inspect': 2, 'config-fw-pmap-c': 2, 'config-http-pmap-c': 2, 'config-http-pmap-p': 2, 'config-dns-pmap-p': 2, 'config-archive-log-cfg': 2 };

/** How long after a boot starts a break still drops a router into ROMMON. */
const BREAK_WINDOW_MS = 60_000;

/** Replays configuration text from global configuration mode, as a boot does with the startup-config. */
IosDevice.openShell = (d) => new CliSession(d, { remote: true, privilege: 15, internal: true });

IosDevice.configText = (d) => runningConfig(d);

IosDevice.applyConfig = (d, text) => {
  const shell = new CliSession(d, { remote: true, privilege: 15, internal: true });
  // Warnings such as "% Login disabled on line" are not printed at boot; parse errors are.
  return applyConfigLines(shell, bootConfig(text)).filter((l, i, all) => !/^ *(?:%|\^)/.test(l) || /^% (Invalid|Incomplete|Ambiguous)/.test(l) || /^% (Invalid|Incomplete|Ambiguous)/.test(all[i + 1] ?? ''));
};

/**
 * At boot, an interface the saved configuration does not shut is enabled: `shutdown` is the
 * factory default only for interfaces that never appear. (A copy into running-config does not do this.)
 */
export function bootConfig(text: string): string {
  const out: string[] = [];
  let inInterface = false;
  let shut = false;
  const close = () => {
    if (inInterface && !shut) out.push(' no shutdown');
    inInterface = false;
  };
  for (const line of text.split('\n')) {
    if (!line.startsWith(' ')) {
      close();
      if (/^interface /.test(line)) {
        inInterface = true;
        shut = false;
      }
    } else if (inInterface && line.trim() === 'shutdown') shut = true;
    out.push(line);
  }
  close();
  return out.join('\n');
}

/** A command, plus one grammar line per keyword its last argument takes ("switchport mode access"). */
function withChoices(c: Command): GrammarEntry[] {
  const head = c.syntax.slice(0, c.syntax.lastIndexOf(' '));
  return [c, ...(c.choices ?? []).map((k) => ({ syntax: `${head} ${k}`, help: c.help }))];
}

function setAdmin(s: Session, up: boolean): void {
  const i = iface(s);
  const d = s.device instanceof IosDevice ? s.device : undefined;
  d?.reportLinks();
  i.adminUp = up;
  // `shutdown` clears an err-disabled state, so `no shutdown` afterwards brings the port back.
  if (!up) i.errDisabled = undefined;
  if (!up) i.portSecurity?.shutVlans?.clear();
  d?.reportLinks();
}

/** Switchport settings typed on a port-channel are copied to its members, as IOS does. */
function synced(s: Session): void {
  requireSwitch(s).syncChannel(iface(s));
}

/** `default interface`: routers ship with their ports shut, switches with them on. */
function defaultPorts(s: Session, ports: Interface[]): string {
  if (ports.some((p) => p.kind !== 'physical')) throw new Error('Only physical ports have default settings');
  for (const p of ports) {
    if (s.device instanceof Switch && p.channelGroup) s.device.leaveChannel(p);
    configurePortLike(p);
    if (s.device instanceof IosDevice) s.device.kept.clear(`interface ${p.name}`);
    p.adminUp = s.device instanceof Switch;
  }
  s.device.network?.converge();
  return ports.map((p) => `Interface ${p.name} set to default configuration`).join('\n');
}

/** `interface range g0/1 - 2, g0/5`: every port in the list. */
function parseRange(d: Device, list: string): Interface[] {
  const out: Interface[] = [];
  for (const part of list.split(',')) {
    const m = /^(.*?)(\d+)\s*-\s*(\d+)$/.exec(part.trim());
    if (!m) {
      out.push(d.iface(part.trim()));
      continue;
    }
    const [, base = '', from = '', to = ''] = m;
    for (let n = Number(from); n <= Number(to); n++) out.push(d.iface(`${base}${n}`));
  }
  if (!out.length) throw new Error(INVALID_RANGE);
  return out;
}

/** Column of the word an error is about: the one it names, or the interface that does not exist. */
function blamed(err: Error, line: string): number | undefined {
  if (err instanceof NoSuchCommand) {
    const typed = wordsWithColumns(line);
    return (typed.find(({ word }) => !['no', 'do', 'ip', 'show', 'clear', 'debug'].some((k) => abbrev(word, k) && (word.length > 1 || k === 'no'))) ?? typed.at(-1))?.at;
  }
  const name = (err as { word?: string }).word ?? /^(?:\S+ has no interface|Invalid interface) (.+)$/.exec(err.message)?.[1];
  if (!name) return undefined;
  const words = wordsWithColumns(line);
  const same = (test: (w: string) => boolean) => words.filter((w) => test(w.word.toLowerCase())).at(-1)?.at;
  const n = name.toLowerCase();
  const exact = same((w) => w === n);
  if (exact !== undefined || (err as { word?: string }).word) return exact;
  return same((w) => n.endsWith(w)) ?? words.at(-1)?.at;
}

const INVALID_RANGE = `Invalid input detected at '^' marker.`;

/** Parses the tail of `ip route <net> <mask> ...`: next hop, exit interface, or both, then an optional AD. */
function parseRouteTarget(d: IpDevice, network: string, mask: string, rest: string) {
  const prefix = parsePrefix(mask);
  ip(network);
  if (networkAddress(network, prefix) !== network) throw new Error('Inconsistent address and mask');
  const words = rest.split(/\s+/);
  let track: number | undefined;
  const at = words.findIndex((w) => w.length > 1 && 'track'.startsWith(w.toLowerCase()));
  if (at > 0) {
    track = int(words[at + 1], 1, 1000);
    words.splice(at, 2);
  }
  let name: string | undefined;
  let tag: number | undefined;
  let permanent = false;
  for (let k = words.length - 1; k > 0; k--) {
    const w = words[k]!.toLowerCase();
    if (w === 'permanent') permanent = Boolean(words.splice(k, 1));
    else if (w === 'tag' && words[k + 1]) tag = int(words.splice(k, 2)[1], 1, 4294967295);
    else if (w === 'name' && words[k + 1]) name = words.splice(k, 2)[1];
  }
  const global = d instanceof Vrf && words.length > 1 && words.at(-1)!.toLowerCase() === 'global' ? (words.pop(), true) : false;
  let exitInterface: string | undefined;
  let nextHop: string | undefined;
  let ad = 1;
  for (const w of words) {
    if (isValidIp(w)) nextHop = w;
    else if (/^\d+$/.test(w)) ad = Number(w);
    else exitInterface = /^nu\w*0$/i.test(w) && 'null0'.startsWith(w.toLowerCase().replace(/0$/, '')) ? NULL0 : (global ? (d as Vrf).box : d).iface(w).name;
  }
  if (!nextHop && !exitInterface) throw wrong();
  if (ad < 1 || ad > 255) throw wrong(String(ad));
  return { network, prefix, nextHop, exitInterface, ad, ...(track !== undefined ? { track } : {}), ...(name !== undefined ? { name } : {}), ...(tag !== undefined ? { tag } : {}), ...(permanent ? { permanent } : {}), ...(global ? { global } : {}) };
}

/** Commands of a switch that a firewall never has. */
const SWITCH_COMMANDS = new Set<Command>([...CAMPUS_COMMANDS, ...DOT1X_COMMANDS, ...SWITCH_SHOW_COMMANDS]);

export const COMMANDS: Command[] = [
  // Mode navigation
  { syntax: 'enable', modes: EXEC, help: 'Turn on privileged commands', run: (s) => {
    if (s.mode === 'privileged' && (s.level ?? 15) >= 15 && s.view === undefined) return;
    const d = s.device instanceof IosDevice ? s.device : undefined;
    const enter = (): string => {
      s.mode = 'privileged';
      s.level = s.view = undefined;
      if (d?.extras.logging.userinfo) d.log.push(`%SYS-5-PRIV_AUTH_PASS: Privilege level set to 15 by ${s.remote ? s.user.split('@')[0] : 'unknown'} on ${s.remote ? 'vty0' : 'console'}`);
      return '';
    };
    const methods = d?.aaa.newModel ? d.aaa.enableMethods : undefined;
    if (d && methods) {
      if (methods[0]!.kind === 'none') return enter();
      s.io.ask('Password: ', (pw) => {
        // TACACS+ and RADIUS check the password of the user; the enable method the secret of this box.
        let ok: boolean | undefined;
        d.aaa.authenticate(methods, { username: s.remote ? s.user.split('@')[0] : '$enab15$', password: pw }, (o) => (ok = o.status === 'pass'));
        if (ok === undefined) d.network?.run();
        return ok ? enter() : '% Access denied';
      }, true);
      return;
    }
    const needed = d?.mgmt.enableRequired;
    if (needed === undefined) {
      // Over telnet or SSH, IOS refuses enable until an enable password exists.
      if (s.remote) throw new Error('No password set');
      enter();
      return;
    }
    s.io.ask('Password: ', (pw) => (pw === needed ? enter() : '% Bad secrets'), true);
  } },
  { syntax: 'disable', modes: ['privileged'], help: 'Turn off privileged commands', run: (s) => {
    s.mode = 'user';
    s.level = s.view = undefined;
  } },
  { syntax: 'configure terminal', modes: ['privileged'], help: 'Enter configuration mode', run: (s) => {
    s.mode = 'config';
    return 'Enter configuration commands, one per line.  End with CNTL/Z.';
  } },
  { syntax: 'exit', modes: [...EXEC, ...CONFIG_MODES], help: 'Exit from the current mode', run: (s) => {
    if (s.mode === 'config-pmap-c') s.mode = 'config-pmap';
    else if (s.mode === 'config-fw-pmap-c' || s.mode === 'config-http-pmap-c' || s.mode === 'config-http-pmap-p' || s.mode === 'config-dns-pmap-p') {
      s.mode = PARENT_MODE[s.mode]!;
      s.currentName = s.currentName?.split('\n')[0];
    }
    else if (s.mode === 'config-archive-log-cfg') s.mode = 'config-archive';
    else if (s.mode === 'config-vrf-af') s.mode = 'config-vrf';
    else if (s.mode === 'config-pmap-c-inspect') {
      s.mode = 'config-pmap-inspect';
      s.currentName = s.currentName?.split('\n')[0];
    }
    else if (s.mode === 'config-ikev2-keyring-peer') {
      s.mode = 'config-ikev2-keyring';
      s.currentName = s.currentName?.split('\n')[0];
    }
    else if (s.mode === 'config-router-af') {
      leaveVrf(s);
      s.mode = 'config-router-bgp';
    }
    else if (s.mode === 'config-keychain-key') {
      s.mode = 'config-keychain';
      s.currentName = s.currentName?.split('|')[0];
    }
    else if (s.mode === 'config-router-isis-af') s.mode = 'config-router-isis';
    else if (s.mode === 'config-router-eigrp-af') s.mode = 'config-router-named';
    else if (s.mode === 'config-router-af-if' || s.mode === 'config-router-af-topo') s.mode = 'config-router-eigrp-af';
    else if (s.mode !== 'config' && CONFIG_MODES.includes(s.mode)) s.mode = 'config';
    else if (s.mode === 'config') s.mode = 'privileged';
    else return leave(s, () => (s.remote ? void (s.closed = true) : s.logOut()));
  } },
  { syntax: 'logout', modes: EXEC, help: 'Exit from the EXEC', run: (s) => leave(s, () => (s.remote ? void (s.closed = true) : s.logOut())) },
  { syntax: 'end', modes: CONFIG_MODES, help: 'Exit to privileged EXEC mode', run: (s) => void (s.mode = 'privileged') },
  { syntax: 'hostname <name>', modes: ['config'], help: 'Set system name', run: (s, [name]) => {
    const net = s.device.network;
    const clash = net?.find(name!);
    if (clash && clash !== s.device) throw new Error(`Hostname ${name} is already used by another device in this topology`);
    s.device.hostname = name ?? s.device.hostname;
  } },

  { syntax: 'no hostname', modes: ['config'], help: 'Back to the default name', run: (s) => {
    if (s.device instanceof IosDevice) s.device.hostname = s.device.defaultHostname;
  } },
  { syntax: 'no interface <name...>', modes: CONFIG_MODES, help: 'Delete a virtual interface (loopback, sub-interface, VLAN, port-channel)', run: (s, [name]) => {
    const i = s.device.findIface(name!);
    if (!i) throw new Error(`Invalid interface ${name}`);
    if (i.kind === 'physical') throw new Error(`Physical interface ${i.name} cannot be deleted`);
    if (i.kind === 'virtual-access') throw new Error(`${i.name} belongs to a dial-up user; end the session instead (clear pppoe all)`);
    if (i.kind === 'port-channel') {
      if (s.device instanceof Switch) for (const m of s.device.members(i)) s.device.leaveChannel(m);
      if (s.device instanceof Router) for (const m of s.device.bundles.members(i)) s.device.leaveChannel(m);
    }
    s.device.interfaces.splice(s.device.interfaces.indexOf(i), 1);
    if (s.currentInterface === i) s.currentInterface = undefined;
  } },

  // Connectivity tests
  { syntax: 'ping', modes: EXEC, help: 'Send echo messages', run: (s) => extendedPing(s) },
  { syntax: 'ping <host>', modes: EXEC, help: 'Send echo messages', run: (s, [dst]) => iosPing(s, dst!, {}) },
  { syntax: 'ping ip <host>', modes: EXEC, help: 'IP echo', run: (s, [dst]) => iosPing(s, dst!, {}) },
  { syntax: 'ping ipv6 <host>', modes: EXEC, help: 'IPv6 echo', run: (s, [dst]) => iosPing(s, dst!, {}, true) },
  { syntax: 'ping <host> <options...>', modes: EXEC, help: 'Echo options', choices: ['repeat', 'size', 'source', 'timeout', 'df-bit'], run: (s, [dst, rest]) => iosPing(s, dst!, pingOptions(s, rest!.split(/\s+/), dst!.includes(':'))) },
  { syntax: 'ping ipv6 <host> <options...>', modes: EXEC, help: 'IPv6 echo options', choices: ['repeat', 'size', 'source', 'timeout'], run: (s, [dst, rest]) => iosPing(s, dst!, pingOptions(s, rest!.split(/\s+/), true), true) },
  { syntax: 'traceroute <host>', modes: EXEC, help: 'Trace route to destination', run: (s, [dst]) => iosTrace(s, dst!, {}) },
  { syntax: 'traceroute <host> <options...>', modes: EXEC, help: '[source <address|interface>] [probe <n>] [timeout <s>] [ttl <min> <max>] [numeric]', choices: ['source', 'numeric', 'probe', 'timeout', 'ttl'], run: (s, [dst, rest]) => {
    const w = rest!.split(/\s+/);
    const o: Parameters<typeof iosTrace>[2] = {};
    for (let k = 0; k < w.length; k++) {
      if (abbrev(w[k], 'timeout')) o.timeoutMs = int(w[++k], 1, 3600) * 1000;
      else if (abbrev(w[k], 'source')) o.source = sourceAddress(s, /^[a-z-]+$/i.test(w[k + 1] ?? '') && /^\d/.test(w[k + 2] ?? '') ? `${w[(k += 2) - 1]}${w[k]}` : w[++k]);
      else if (abbrev(w[k], 'probe')) o.probes = int(w[++k], 1, 10);
      else if (abbrev(w[k], 'numeric')) continue;
      else if (abbrev(w[k], 'ttl')) {
        o.firstTtl = Math.max(1, int(w[++k], 0, 255));
        o.maxHops = int(w[++k], 1, 255);
      } else throw new Error(INVALID_RANGE);
    }
    return iosTrace(s, dst!, o);
  } },

  // Global routing config
  { syntax: 'ip route <network> <mask> <via...>', modes: ['config'], help: 'Static route: next hop and/or exit interface [distance]', run: (s, [net, mask, rest]) => {
    // On a switch IOS accepts static routes but ignores them until `ip routing` is on.
    const d = requireIp(s);
    d.addStaticRoute(parseRouteTarget(d, net!, mask!, rest!));
  } },
  { syntax: 'no ip route <network> <mask> <via...>', modes: ['config'], help: 'Remove a static route', run: (s, [net, mask, rest]) => {
    const d = requireIp(s);
    d.removeStaticRoute(parseRouteTarget(d, net!, mask!, rest!));
  } },
  // A router routes from the factory.
  { syntax: 'ip routing', modes: ['config'], help: 'Enable IP routing', run: (s) => void (s.device instanceof Switch ? (s.device.ipRouting = true) : requireRouter(s)) },
  { syntax: 'no ip routing', modes: ['config'], help: 'Disable IP routing', run: (s) => void (requireSwitch(s).ipRouting = false) },
  { syntax: 'ip default-gateway <ip>', modes: ['config'], help: 'Default gateway when not routing', run: (s, [gw]) => void (requireSwitch(s).defaultGateway = ip(gw)) },
  { syntax: 'no ip default-gateway', modes: ['config'], help: 'Remove the default gateway', run: (s) => void (requireSwitch(s).defaultGateway = undefined) },

  // VLANs
  { syntax: 'vlan <id>', modes: ['config', 'config-vlan'], help: 'Create or modify a VLAN', run: (s, [id]) => {
    const sw = requireSwitch(s);
    // `vlan 10,20,30-32` creates them all.
    const list = [...parseVlanList(id!)];
    const no = sw.vtp.refusal();
    if (no) return no;
    for (const n of list) if (!sw.vlans.has(n)) sw.vlans.set(n, `VLAN${String(n).padStart(4, '0')}`);
    s.currentVlan = list.at(-1);
    s.mode = 'config-vlan';
  } },
  { syntax: 'no vlan <id>', modes: ['config'], help: 'Delete a VLAN', run: (s, [id]) => {
    const list = parseVlanList(id!);
    if (list.has(1)) throw new Error('Default VLAN 1 may not be deleted.');
    const no = requireSwitch(s).vtp.refusal();
    if (no) return no;
    for (const n of list) requireSwitch(s).vlans.delete(n);
  } },
  { syntax: 'name <name>', modes: ['config-vlan'], help: 'Name the VLAN', run: (s, [name]) => {
    if (s.currentVlan !== undefined && name) requireSwitch(s).vlans.set(s.currentVlan, name);
  } },

  // Interfaces
  { syntax: 'interface <name...>', modes: CONFIG_MODES, help: 'Select an interface to configure', run: (s, [name]) => {
    const i = s.device.configureInterface(name ?? '');
    s.currentInterface = i;
    s.currentRange = undefined;
    s.mode = i.kind === 'subinterface' ? 'config-subif' : 'config-if';
  } },
  { syntax: 'interface range <list...>', modes: CONFIG_MODES, help: 'Configure several interfaces at once (g0/1 - 4)', run: (s, [list]) => {
    const range = parseRange(s.device, list!);
    s.currentRange = range;
    s.currentInterface = range[0];
    s.mode = 'config-if-range';
  } },
  { syntax: 'default interface <name...>', modes: CONFIG_MODES, help: 'Give a port its factory settings back', run: (s, [name]) => defaultPorts(s, [s.device.iface(name!)]) },
  { syntax: 'default interface range <list...>', modes: CONFIG_MODES, help: 'Give several ports their factory settings back', run: (s, [list]) => defaultPorts(s, parseRange(s.device, list!)) },
  { syntax: 'shutdown', modes: IF_MODES, help: 'Shut down the interface', run: (s) => setAdmin(s, false) },
  { syntax: 'no shutdown', modes: IF_MODES, help: 'Enable the interface', run: (s) => setAdmin(s, true) },
  { syntax: 'description <text...>', modes: IF_MODES, help: 'Interface description', run: (s, [text]) => void (iface(s).description = text) },
  { syntax: 'no description', modes: IF_MODES, help: 'Remove the description', run: (s) => void (iface(s).description = undefined) },
  { syntax: 'ip address <ip> <mask>', modes: IF_MODES, help: 'Set the IPv4 address and mask', run: (s, [addr, mask]) => {
    const d = requireIp(s);
    const i = iface(s);
    if (layer2(s.device, i)) throw new Error(`Invalid input detected at '^' marker. (use an SVI: interface vlan <id>)`);
    if (i.kind === 'subinterface' && i.encapVlan === undefined) {
      throw new Error('Configuring IP routing on a LAN subinterface is only allowed if that subinterface is already configured as part of an IEEE 802.10, IEEE 802.1Q, or ISL vLAN.');
    }
    d.setIp(i, ip(addr), parsePrefix(mask!));
  } },
  { syntax: 'no ip address', modes: IF_MODES, help: 'Remove the IPv4 address', run: (s) => {
    const i = iface(s);
    if (i.dhcpClient && s.device instanceof L3Device) s.device.disableDhcpClient(i);
    i.ip = undefined;
    i.secondary = undefined;
  } },
  { syntax: 'encapsulation dot1q <vlan>', modes: ['config-subif'], help: 'IEEE 802.1Q VLAN tag for this sub-interface', run: (s, [v]) => {
    Object.assign(iface(s), { encapVlan: vlanId(v), encapNative: false });
  } },
  { syntax: 'encapsulation dot1q <vlan> native', modes: ['config-subif'], help: 'Untagged (native) VLAN for this sub-interface', run: (s, [v]) => {
    Object.assign(iface(s), { encapVlan: vlanId(v), encapNative: true });
  } },
  { syntax: 'switchport mode <mode>', modes: L2_IF_MODES, help: 'access | trunk | dynamic | private-vlan | dot1q-tunnel', choices: ['access', 'trunk', 'dynamic', 'private-vlan', 'dot1q-tunnel'], run: (s, [mode]) => {
    requireSwitch(s);
    const m = mode?.toLowerCase();
    if (m !== undefined && 'access'.startsWith(m)) iface(s).mode = 'access';
    else if (m !== undefined && 'trunk'.startsWith(m)) iface(s).mode = 'trunk';
    else throw wrong(mode);
    const i = iface(s);
    i.dtp = i.qinq = undefined;
    if (i.privateVlan) delete i.privateVlan.mode;
    synced(s);
  } },
  { syntax: 'switchport access vlan <id>', modes: L2_IF_MODES, help: 'Set the access VLAN', run: (s, [id]) => {
    const sw = requireSwitch(s);
    const n = vlanId(id);
    iface(s).accessVlan = n;
    synced(s);
    if (!sw.vlans.has(n) && !sw.vtp.refusal()) {
      sw.vlans.set(n, `VLAN${String(n).padStart(4, '0')}`);
      return `% Access VLAN does not exist. Creating vlan ${n}`;
    }
  } },
  { syntax: 'switchport trunk native vlan <id>', modes: L2_IF_MODES, help: 'Set the native VLAN', run: (s, [id]) => {
    requireSwitch(s);
    iface(s).nativeVlan = vlanId(id);
    synced(s);
  } },
  { syntax: 'switchport trunk allowed vlan <list>', modes: L2_IF_MODES, help: 'Set allowed VLANs (e.g. 10,20-30 | all | none)', run: (s, [list]) => {
    requireSwitch(s);
    const l = list!.toLowerCase();
    iface(s).allowedVlans = l === 'all' ? 'all' : l === 'none' ? new Set() : parseVlanList(list!);
    synced(s);
  } },
  { syntax: 'switchport trunk allowed vlan add <list>', modes: L2_IF_MODES, help: 'Add VLANs to the allowed list', run: (s, [list]) => {
    requireSwitch(s);
    const i = iface(s);
    if (i.allowedVlans !== 'all') i.allowedVlans = new Set([...i.allowedVlans, ...parseVlanList(list!)]);
    synced(s);
  } },
  { syntax: 'switchport trunk allowed vlan remove <list>', modes: L2_IF_MODES, help: 'Remove VLANs from the allowed list', run: (s, [list]) => {
    requireSwitch(s);
    const i = iface(s);
    const current = i.allowedVlans === 'all' ? new Set(Array.from({ length: 4094 }, (_, k) => k + 1)) : i.allowedVlans;
    for (const v of parseVlanList(list!)) current.delete(v);
    i.allowedVlans = current;
    synced(s);
  } },

  // Show commands
  { syntax: 'show running-config', modes: ['privileged'], help: 'Current operating configuration', run: (s) => runningConfig(requireIp(s)) },
  { syntax: 'show ip interface <name...>', modes: EXEC, help: 'brief | <interface>: IP settings, ACLs and NAT', choices: ['brief'], run: (s, [name]) => {
    if (name && 'brief'.startsWith(name.toLowerCase())) return showIpIntBrief(s.device);
    return showIpInterfaceFull(s.device.iface(name!));
  } },
  { syntax: 'show ip route <network-address> <mask>', modes: EXEC, help: 'One network of the table', run: (s, [net, mask]) => routeEntry(requireIp(s), ip(net), maskToPrefix(mask!)) },
  { syntax: 'show ip route <network-address> <mask> longer-prefixes', modes: EXEC, help: 'Routes inside a network', run: (s, [net, mask]) => {
    const prefix = maskToPrefix(mask!);
    return showIpRoute(requireIp(s), undefined, (r) => r.prefix >= prefix && networkAddress(r.network, prefix) === networkAddress(ip(net), prefix));
  } },
  { syntax: 'show ip route <filter>', modes: EXEC, help: 'connected | static | rip | eigrp | ospf | isis | bgp | <address>', choices: ['connected', 'static', 'rip', 'eigrp', 'ospf', 'isis', 'bgp'], run: (s, [f]) => {
    if (isValidIp(f!)) return routeEntry(requireIp(s), f!);
    const codes: Record<string, string[]> = { connected: ['C', 'L'], static: ['S'], rip: ['R'], eigrp: ['D'], ospf: ['O'], isis: ['I'], bgp: ['B'] };
    const key = Object.keys(codes).find((k) => k.startsWith(f!.toLowerCase()));
    if (!key) throw new Error(`Invalid input detected at '^' marker.`);
    return showIpRoute(requireIp(s), codes[key]);
  } },
  ...EXTRA_COMMANDS,
  ...CONFIG_MORE_COMMANDS,
  ...SHOW_MORE_COMMANDS,
  ...EXEC_MORE_COMMANDS,
  { syntax: 'show ip route', modes: EXEC, help: 'IP routing table', run: (s) => showIpRoute(requireIp(s)) },
  { syntax: 'show ip arp', modes: EXEC, help: 'ARP table', run: (s) => showArp(requireIp(s)) },
  { syntax: 'show arp', modes: EXEC, help: 'ARP table', run: (s) => showArp(requireIp(s)) },
  { syntax: 'show vlan brief', modes: EXEC, help: 'VLAN summary', run: (s) => showVlanBrief(requireSwitch(s)) },
  { syntax: 'show mac address-table', modes: EXEC, help: 'MAC address table', run: (s) => showMacTable(requireSwitch(s)) },
  { syntax: 'show interfaces trunk', modes: EXEC, help: 'Trunk ports', run: (s) => showTrunks(requireSwitch(s)) },
  { syntax: 'show interfaces <name> switchport', modes: EXEC, help: 'Switchport settings for one port', run: (s, [name]) => {
    const sw = requireSwitch(s);
    return showInterfacesSwitchport(sw, sw.iface(name!));
  } },
  { syntax: 'show logging', modes: EXEC, help: 'Show the contents of logging buffers', run: (s) => showLogging(s.device) },
  ...LOGGING_COMMANDS,
  ...OSPF_COMMANDS,
  ...ROUTING_COMMANDS,
  ...POLICY_COMMANDS,
  ...VRF_COMMANDS, ...MPLS_COMMANDS, ...TUNNEL_COMMANDS, ...ZONE_COMMANDS, ...MULTICAST_COMMANDS, ...MSDP_COMMANDS, ...MULTICAST6_COMMANDS, ...ISIS_COMMANDS, ...STACK_COMMANDS, ...DHCP6_COMMANDS, ...ROUTING6_COMMANDS,
  ...NO_COMMANDS,
  ...PPP_COMMANDS,
  ...TRACKING_COMMANDS,
  ...MANAGE_COMMANDS,
  ...DMVPN_COMMANDS,
  ...OBSERVE_COMMANDS,
  ...OPS_COMMANDS,
  ...CAMPUS_COMMANDS,
  ...DOT1X_COMMANDS,
  ...SWITCH_SHOW_COMMANDS,
  ...SERVICE_COMMANDS,
  ...SWITCHING_COMMANDS,
  ...IPV6_COMMANDS,
  ...MANAGEMENT_COMMANDS,
  ...HSRP_COMMANDS,
  ...FHRP_COMMANDS,
  ...FILE_COMMANDS,
  ...RELOAD_COMMANDS,
  ...L2_SECURITY_COMMANDS,
  ...L2_TRAFFIC_COMMANDS,
  ...QOS_COMMANDS,
  ...AAA_COMMANDS,
  ...SNMP_COMMANDS,
  ...DNS_COMMANDS,
  ...VOICE_COMMANDS,
  ...TCP_COMMANDS,
  ...ARCHIVE_COMMANDS,
  ...SYSTEM_COMMANDS,
  ...SESSION_COMMANDS,
  ...pkiCommands('pki', (s) => requireIos(s).pki, () => undefined),
];
COMMANDS.push(...vrfForms(COMMANDS));

/** An IPv6 address, an IPv4 address, or a host name to resolve first. */
function target(s: Session, dst: string): { address: string; banner: string } | { error: string } {
  if (dst.includes(':')) {
    if (!isValidIpv6(dst)) throw new Error(INVALID_RANGE);
    return { address: normaliseIpv6(dst), banner: '' };
  }
  if (/^[\d.]+$/.test(dst)) return { address: ip(dst), banner: '' };
  return resolveHost(s, dst);
}

/** `repeat 10 size 1500 source lo0 timeout 1 df-bit`, in any order. */
function pingOptions(s: Session, w: string[], v6 = false): IosPing {
  const o: IosPing = {};
  for (let k = 0; k < w.length; k++) {
    if (abbrev(w[k], 'repeat')) o.count = int(w[++k], 1, 2_147_483_647);
    else if (abbrev(w[k], 'size')) o.size = int(w[++k], 36, 18024);
    else if (abbrev(w[k], 'timeout')) o.timeoutMs = int(w[++k], 0, 3600) * 1000;
    else if (abbrev(w[k], 'df-bit')) o.df = true;
    else if (abbrev(w[k], 'source')) o.source = sourceAddress(s, /^[a-z-]+$/i.test(w[k + 1] ?? '') && /^\d/.test(w[k + 2] ?? '') ? `${w[(k += 2) - 1]}${w[k]}` : w[++k], v6);
    else throw new Error(INVALID_RANGE);
  }
  return o;
}

/** A source given as one of our addresses or as an interface name. */
function sourceAddress(s: Session, word: string | undefined, v6 = false): string {
  if (!word) throw new Error('Incomplete command.');
  const d = requireIp(s);
  if (v6) {
    const own = d.interfaces.filter((i) => i.isUp).flatMap((i) => d.ipv6.globals(i).map((a) => ({ i, address: a.address })));
    const wanted = word.includes(':') ? normaliseIpv6(word) : undefined;
    const from = wanted ? own.find((a) => a.address === wanted) : own.find((a) => a.i === d.findIface(word));
    if (!from) throw new Error(wanted ? 'Invalid source address- IPv6 address not on any of our up interfaces' : 'Invalid source interface - Interface must be up with an IPv6 address');
    return from.address;
  }
  if (isValidIp(word)) {
    if (!d.ownsIp(word)) throw new Error('Invalid source address- IP address not on any of our up interfaces');
    return word;
  }
  const i = d.findIface(word);
  if (!i) throw new Error(INVALID_RANGE);
  if (!i.ip || !i.isUp) throw new Error('Invalid source interface - Interface must be up with an IP address');
  return i.ip.address;
}

/** Prints as it goes on a terminal; all at once for a script. */
function launch(s: Session, job: ShellJob): string {
  if (s.onJob) {
    s.onJob(job);
    return '';
  }
  return runToEnd(job).replace(/\n$/, '');
}

function iosPing(s: Session, dst: string, o: IosPing, v6 = false): string {
  if (v6 && !dst.includes(':')) throw new Error(INVALID_RANGE);
  const t = target(s, dst);
  if ('error' in t) return t.error;
  const bytes = (o.size ?? 100) - 28;
  return launch(s, iosPingJob(requireIp(s), t.address, o.count ?? 5, { ...o, bytes }, t.banner));
}

function iosTrace(s: Session, dst: string, o: { maxHops?: number; firstTtl?: number; probes?: number; source?: string; timeoutMs?: number }): string {
  const t = target(s, dst);
  if ('error' in t) return t.error;
  return launch(s, iosTraceJob(requireIp(s), t.address, o, t.banner));
}

/** `ping` on its own: IOS asks for everything, offering a default in brackets. */
function extendedPing(s: Session): void {
  const o: IosPing = {};
  let dst = '';
  const run = () => iosPing(s, dst, o);
  const ask = (prompt: string, take: (a: string) => string | void, next: () => string) => {
    s.io.ask(prompt, (a) => {
      try {
        return take(a) ?? next();
      } catch (err) {
        return `% ${(err as Error).message}`;
      }
    });
    return '';
  };
  const num = (a: string, fallback: number, min: number, max: number) => (a === '' ? fallback : int(a, min, max));
  const yes = (a: string) => a !== '' && 'yes'.startsWith(a.toLowerCase());
  const sweep = () => ask('Sweep range of sizes [n]: ', () => {}, run);
  const df = () => ask('Set DF bit in IP header? [no]: ', (a) => void (o.df = yes(a) || undefined), sweep);
  const source = () => ask('Source address or interface: ', (a) => void (a && (o.source = sourceAddress(s, a))), df);
  const extended = () => {
    let more = false;
    return ask('Extended commands [n]: ', (a) => void (more = yes(a)), () => (more ? source() : sweep()));
  };
  const timeout = () => ask('Timeout in seconds [2]: ', (a) => void (o.timeoutMs = num(a, 2, 0, 3600) * 1000), extended);
  const size = () => ask('Datagram size [100]: ', (a) => void (o.size = num(a, 100, 36, 18024)), timeout);
  const repeat = () => ask('Repeat count [5]: ', (a) => void (o.count = num(a, 5, 1, 2_147_483_647)), size);
  const address = () => ask('Target IP address: ', (a) => {
    if (!a) return '% No destination address given';
    dst = a;
  }, repeat);
  ask('Protocol [ip]: ', (a) => (a === '' || abbrev(a, 'ip') ? undefined : '% Unknown protocol'), address);
}
