import { packetFate } from '../core/packet-fate';
import { Dot1x } from '../switching/dot1x';
import { BROADCAST_MAC, type MacAddress } from '../core/addressing';
import { isIpPacket, isIpv6Packet, STP_MAC, type BpduPacket, type Frame, type IpPacket, type Packet, type UdpPacket } from '../core/frames';
import { toIp, toIpv6 } from '../ipv6/convert';
import { ArpInspection } from '../switching/arp-inspection';
import { sourceGuardAllows, type SourceBinding } from '../switching/source-guard';
import { Bundles, copyL2, sameL2, type ChannelView } from '../switching/etherchannel';
import { SpanningTree } from '../switching/stp';
import { IgmpSnooping } from '../switching/igmp-snooping';
import { flowTrace } from '../core/flow-trace';
import { groupMac, isGroupMac } from '../services/igmp';
import { StormControl } from '../switching/storm-control';
import { L2Filters } from '../switching/filters';
import { Span } from '../switching/span';
import { Vtp } from '../switching/vtp';
import { displayIfName, normaliseIfName, portSpeedMbps, shortName, type ErrDisableReason, type Interface } from './device';
import { parseLayout, portNames, setPortType, type PortPlan, type PortType } from './ports';
import { isStackPlan, memberPorts, Stack, stackLayouts, type SavedHalf, type StackMember } from './stack';
import { layoutOf } from './ports';
import { IosDevice } from './ios-device';
import { L3Device } from './l3-device';
import type { Ipv4Address } from '../core/addressing';

export interface MacTableEntry {
  vlan: number;
  mac: MacAddress;
  /** A physical port, or the port-channel a bundled member belongs to. */
  port: Interface;
  learnedAt: number;
}

export interface DhcpSnoopingBinding {
  mac: MacAddress;
  ip: Ipv4Address;
  vlan: number;
  port: Interface;
  leaseSeconds: number;
}

/** `ip dhcp snooping ...`: global state, the VLANs it runs on, and the binding table it builds. */
export interface DhcpSnooping {
  enabled: boolean;
  vlans: Set<number>;
  /** Insert option 82 into client requests (on by default). */
  option82: boolean;
  bindings: DhcpSnoopingBinding[];
}

/** `errdisable recovery cause ...` and `errdisable recovery interval ...`. */
export interface ErrRecovery {
  causes: Set<string>;
  /** Seconds before an err-disabled port is brought back (default 300). */
  interval: number;
}

/** Causes `errdisable recovery cause` accepts, in the order `show errdisable recovery` lists them. */
export const ERR_RECOVERY_CAUSES = ['arp-inspection', 'bpduguard', 'channel-misconfig', 'dhcp-rate-limit', 'link-flap', 'psecure-violation', 'security-violation', 'storm-control', 'udld'];

/** What a VLAN has beside its name. */
export interface VlanInfo {
  suspended?: boolean;
  shutdown?: boolean;
  remoteSpan?: boolean;
  /** `private-vlan primary|isolated|community`, and the secondaries of a primary one. */
  type?: 'primary' | 'isolated' | 'community';
  association?: number[];
  mtu?: number;
}

/** `ipv6 dhcp guard policy <name>`. */
export interface Dhcp6GuardPolicy {
  name: string;
  role: 'client' | 'server';
  dropped: number;
}

/** Who was seen behind a port (`show device-tracking database`). */
export interface TrackedHost {
  ip: string;
  mac: MacAddress;
  port: Interface;
  vlan: number;
  at: number;
  how: 'ARP' | 'ND' | 'DHCP';
}

/** `ipv6 nd raguard policy <name>`: ports with a host policy drop router advertisements. */
export interface RaGuardPolicy {
  name: string;
  role: 'host' | 'router';
  /** Router advertisements dropped by ports using this policy. */
  dropped: number;
}

/** MAC address table aging time, matching the Catalyst default of 300 seconds. */
export const MAC_AGING_MS = 300_000;
/** Moves within a second that count as flapping. A failover or a roaming client moves an address once. */
const MAC_FLAP_MOVES = 10;

/**
 * A Catalyst-style switch: VLAN-aware MAC learning, flooding and 802.1Q trunking, plus
 * SVIs (`interface vlan 10`) for management, and inter-VLAN routing once `ip routing` is on.
 * Runs per-VLAN spanning tree, bundles ports into EtherChannels (LACP, PAgP or static) and
 * enforces port security, DHCP snooping, Dynamic ARP Inspection and IP Source Guard.
 */
/** The long ones: 20000 for 1G, less for more. */
function longCost(_p: Interface, members: Interface[]): number {
  const mbps = members.reduce((n, i) => n + portSpeedMbps(i), 0) || 1000;
  return Math.max(1, Math.round(20_000_000 / mbps));
}

/** The short path costs of IEEE 802.1D: 4 for 1G, 3 for two or more of them together, 2 for 10G, 1 above. */
function stpCost(p: Interface, members: Interface[]): number {
  const mbps = members.length ? Math.max(...members.map((i) => (i.media === 'fiber' ? portSpeedMbps(i) : 1000))) : 1000;
  if (mbps > 10_000) return 1;
  if (mbps === 10_000) return members.length > 1 ? 1 : 2;
  return p.kind === 'port-channel' && members.length > 1 ? 3 : 4;
}

/** The untagged VLAN of an access port. */
function dataVlan(p: Interface): number {
  return p.authVlan ?? p.accessVlan;
}

export class Switch extends L3Device {
  readonly kind = 'switch' as const;
  readonly defaultHostname = 'Switch';
  /**
   * `delete flash:vlan.dat` ran: the VLAN database as it was then. The file comes back as soon as
   * the VLANs change, as IOS rewrites it; until then, the next reload starts with VLAN 1 only.
   */
  vlanDatDeleted?: string;
  readonly platform: string = 'cisco WS-C2960-24TT-L';
  readonly software: string = 'Cisco IOS Software, C2960 Software (C2960-LANBASEK9-M), Version 15.0(2)SE4, RELEASE SOFTWARE (fc1)';
  override get imageName(): string {
    return this.stack ? 'cat3k_caa-universalk9.SPA.03.07.05.E.152-3.E5.bin' : super.imageName;
  }

  readonly snooping: DhcpSnooping = { enabled: false, vlans: new Set(), option82: true, bindings: [] };
  /** `ip source binding ...`: static entries for IP Source Guard. */
  readonly staticBindings: SourceBinding[] = [];
  readonly dai: ArpInspection;
  readonly errRecovery: ErrRecovery = { causes: new Set(), interval: 300 };
  readonly storm: StormControl;
  readonly raGuardPolicies = new Map<string, RaGuardPolicy>();
  /** When each port was err-disabled, for the recovery timer. */
  private readonly errDisabledAt = new Map<Interface, number>();
  /** Snooping drops already logged, so retransmits do not flood the console. */
  private readonly snoopWarnings = new Set<string>();
  readonly vlans = new Map<number, string>([[1, 'default']]);
  readonly vlanInfo = new Map<number, VlanInfo>();
  /** `mac address-table aging-time <s> [vlan <id>]`; 0 never forgets. */
  macAging = 300;
  readonly vlanAging = new Map<number, number>();
  /** `ip dhcp snooping verify mac-address`, on by default. */
  verifySnoopMac = true;
  /** DHCP messages passed and dropped by snooping. */
  readonly snoopStats = { forwarded: 0, dropped: 0, untrusted: 0 };
  /** `ip dhcp snooping database flash:<file>`. */
  snoopDatabase?: string;
  /** `no errdisable detect cause <cause>`. */
  readonly errUndetected = new Set<string>();
  /** `vlan dot1q tag native`. */
  tagNative = false;
  readonly linkStateGroups = new Set<number>();
  /** `define interface-range`. */
  readonly rangeNames = new Map<string, string>();
  /** `sdm prefer`: what runs, and what will after a reload. */
  readonly sdm = { now: 'default', next: 'default' };
  readonly dhcp6Guards = new Map<string, Dhcp6GuardPolicy>();
  /** `device-tracking` or `ip device tracking`, and who was seen. */
  deviceTracking = false;
  readonly tracked = new Map<string, TrackedHost>();
  readonly l2: L2Filters = new L2Filters((name) => this.acls.get(name), this.log);
  readonly vtp: Vtp = new Vtp({
    vlans: this.vlans,
    settings: this.extras.vtp,
    log: this.log,
    id: () => this.interfaces.find((i) => i.kind === 'svi' && i.ip)?.ip?.address ?? '0.0.0.0',
    now: () => this.now,
    trunks: () => this.logicalPorts().filter((p) => p.isUp && p.mode === 'trunk'),
    send: (port, frame) => this.carryOut(port, frame),
  });
  readonly spanner: Span = new Span({
    sessions: this.extras.span,
    findIface: (name) => this.findIface(name),
    members: (po) => this.members(po),
    send: (port, frame) => this.send(port, frame),
    flood: (vlan, frame) => {
      for (const p of this.logicalPorts()) if (p.isUp && p.mode === 'trunk' && this.carriesVlan(p, vlan) && this.stp.forwarding(p, vlan)) this.carryOut(p, vlan === p.nativeVlan ? frame : { ...frame, vlan });
    },
  });
  readonly dot1x: Dot1x = new Dot1x({
    ports: this.interfaces,
    aaa: this.aaa,
    log: this.log,
    now: () => this.now,
    vlanExists: (v) => [...this.vlans].find(([id, name]) => String(id) === String(v) || name === v)?.[0],
    acl: (name) => this.acls.get(name),
    send: (port, frame) => this.send(port, frame),
    errDisable: (port, reason) => this.errDisable(port, reason),
    flush: (port) => this.flushMacs((e) => e.port === port),
    address: () => this.interfaces.find((i) => i.ip)?.ip?.address ?? '0.0.0.0',
  });
  /** Which port of a `switchport backup` pair carries traffic, by the name of the first one. */
  private readonly flexActive = new Map<string, { backup: boolean; since: number }>();
  readonly macTable: MacTableEntry[] = [];
  private switchingSettled = false;
  private readonly flap = { since: 0, moves: 0, said: -Infinity };
  /** `mls qos`: with QoS on, ports that do not trust the marking reset the DSCP to 0. */
  mlsQos = false;
  /** `ip routing`: turns the switch into a Layer 3 switch that routes between its SVIs. */
  ipRouting = false;
  readonly stp: SpanningTree;
  readonly igmpSnooping: IgmpSnooping = new IgmpSnooping({
    now: () => this.now,
    vlans: () => this.vlans.keys(),
    address: (vlan) => {
      const svi = this.svi(vlan);
      return svi?.isUp ? svi.ip?.address : undefined;
    },
    query: (vlan, p) => this.switchFrame(vlan, { src: this.svi(vlan)!.mac, dst: groupMac(p.dst), payload: p }, undefined),
  });
  readonly mldSnooping: IgmpSnooping = new IgmpSnooping({
    now: () => this.now,
    vlans: () => this.vlans.keys(),
    address: (vlan) => {
      const svi = this.svi(vlan);
      return svi?.isUp && this.ipv6.enabled(svi) ? this.ipv6.linkLocal(svi) : undefined;
    },
    query: (vlan, p) => this.switchFrame(vlan, { src: this.svi(vlan)!.mac, dst: groupMac(p.dst), payload: toIpv6(p)! }, undefined),
  }, true);
  /** Set when this is a stack of switches rather than one. */
  readonly stack?: Stack;
  /** When the stack broke: the parts that lost touch, each running on as a switch of its own with the same settings and addresses. */
  readonly halves: Switch[] = [];
  /** We are such a part: the stack we broke away from. */
  whole?: Switch;
  readonly bundles: Bundles = new Bundles({
    interfaces: this.interfaces,
    system: () => this.bridgeMac,
    send: (port, frame) => this.sendOut(port, frame),
    matches: sameL2,
    debug: (line) => this.debug.event('etherchannel', line),
    changed: (po) => {
      this.reportLinks();
      // MACs learned on the members or the old bundle are no longer valid.
      this.flushMacs((e) => e.port === po || this.members(po).includes(e.port));
    },
  });

  /** Largest access switch the simulator models (48 ports). */
  static readonly MAX_PORTS = 48;

  /** Most ports with modules of any kind. */
  static readonly MAX_WITH_MODULES = 60;

  constructor(hostname: string, plan: PortPlan = 8) {
    super(hostname);
    if (isStackPlan(plan)) {
      const layouts = stackLayouts(plan);
      layouts.forEach((layout, place) => {
        for (const { name, type } of memberPorts(layout, place + 1)) {
          const port = this.addInterface(name, true);
          setPortType(port, type);
          port.place = place;
        }
      });
      this.platform = 'cisco WS-C3850-24T';
      this.software = 'Cisco IOS Software, IOS-XE Software, Catalyst L3 Switch Software (CAT3K_CAA-UNIVERSALK9-M), Version 03.07.05E, RELEASE SOFTWARE (fc1)';
      this.stack = this.buildStack(layouts);
    } else {
      // A reload rebuilds this same object.
      this.stack = undefined;
      for (const { name, type } of portNames(parseLayout('switch', plan), 1)) setPortType(this.addInterface(name, true), type);
    }
    this.configureInterface('Vlan1'); // every Catalyst ships with a (shut down) management SVI
    const sw = this;
    this.storm = new StormControl({
      now: () => this.now,
      log: this.log,
      errDisable: (port) => this.errDisable(port, 'storm-control'),
      trap: (port) => this.sendTrap('1.3.6.1.4.1.9.9.362.0.2', [{ oid: '1.3.6.1.2.1.2.2.1.2', type: 'STRING', value: port.name }]),
    });
    this.dai = new ArpInspection({
      now: () => this.now,
      log: this.log,
      bindings: () => this.snooping.bindings,
      errDisable: (port, reason) => this.errDisable(port, reason),
      vlanExists: (vlan) => this.vlans.has(vlan),
    });
    this.stp = new SpanningTree({
      get bridgeMac() {
        return sw.bridgeMac;
      },
      log: this.log,
      vlanIds: () => [...this.vlans.keys()],
      logicalPorts: () => (this.interfaces.some((i) => i.flexBackup) ? this.logicalPorts().filter((p) => !this.flexPair(p)) : this.logicalPorts()),
      carriesVlan: (p, v) => this.carriesVlan(p, v),
      sendBpdu: (port, bpdu, vlan) => this.egress(port, vlan, { src: port.mac, dst: STP_MAC, payload: bpdu }),
      defaultCost: (p, long) => (long ? longCost : stpCost)(p, p.kind === 'port-channel' ? this.bundledMembers(p) : [p]),
      portNumber: (p) => {
        const n = Number(/(\d+)$/.exec(p.name)?.[1] ?? 0);
        // Every port of a stack needs a number of its own: 64 to a member, the uplinks from 53.
        const [, member, module] = /(\d+)\/(\d+)\/\d+$/.exec(p.name) ?? [];
        if (member) return (Number(member) - 1) * 64 + (module === '1' ? 52 : 0) + n;
        return (p.kind === 'port-channel' ? (this.stack ? 640 : 64) : 0) + n;
      },
      flushMacs: (vlan, except) => this.flushMacs((e) => e.vlan === vlan && e.port !== except && !this.stp.portfast(e.port)),
    });
  }

  private buildStack(layouts: string[]): Stack {
    const stack = new Stack(layouts, {
      now: () => this.now,
      log: (line) => void this.log.push(line),
      ports: () => this.ports,
      spare: (name, type) => {
        const port = this.addInterface(name, true);
        this.interfaces.pop();
        setPortType(port, type);
        port.offline = true;
        return port;
      },
      add: (name, type, place) => {
        const port = this.addInterface(name, true);
        setPortType(port, type);
        port.place = place;
        return port;
      },
      drop: (ports) => {
        const gone = new Set(ports);
        for (const p of ports) if (p.link) this.topology?.disconnect(p.link);
        this.flushMacs((e) => gone.has(e.port));
        for (const p of ports) this.interfaces.splice(this.interfaces.indexOf(p), 1);
      },
      sort: () => {
        const rank = (i: Interface) => (i.kind === 'physical' ? i.place! : Infinity);
        const order = [...this.interfaces].sort((a, b) => (rank(a) === rank(b) ? 0 : rank(a) - rank(b)));
        this.interfaces.splice(0, order.length, ...order);
      },
      cable: (place, port, up) => {
        const { whole } = this;
        if (!whole) return false;
        whole.stack!.plug(whole.stack!.members[place]!, port, up);
        return true;
      },
      away: (m) => this.halfAt(m.place) !== undefined,
      halfOf: (m) => {
        const half = this.halfAt(m.place);
        return half && half.stack!.active?.place === m.place ? half.asSaved() : undefined;
      },
      meet: (met) => this.meet(met),
      changed: (ports) => {
        if (!ports.length) return;
        const gone = new Set(ports);
        this.flushMacs((e) => gone.has(e.port));
        this.reportLinks();
      },
    });
    stack.boot();
    return stack;
  }

  /** Switches were cabled into this stack or taken out of it: see {@link Stack.become}. */
  restack(next: { from?: number; layout: string }[], cables: boolean[], boots = true): void {
    if (!this.stack) throw new Error(`${this.hostname} has no stack ports`);
    for (const h of [...this.halves]) this.putAway(h);
    this.stack.become(next, cables, boots);
  }

  // ---------------------------------------------------------------- a stack in two parts

  /** A part started again on its own `reload`: its ports are new objects. */
  private rejoin(half: Switch): void {
    this.bind(half);
    this.ports.forEach((base, k) => {
      if (half.stack!.members[base.place!]!.on) base.lent = half.ports[k];
    });
  }

  /** The part that lost touch a member runs in. */
  halfAt(place: number): Switch | undefined {
    return this.halves.find((h) => h.stack!.members[place]!.on);
  }

  /** The switch a member is part of now: this one, or a part that lost touch. */
  unitOf(place: number): Switch {
    return this.halfAt(place) ?? this;
  }

  private asSaved(): SavedHalf {
    return { running: IosDevice.configText?.(this), startup: this.startupConfig, vlans: [...this.vlans] };
  }

  /** Lets every group of members out of reach run as a switch of its own, and puts away those that are gone. */
  private syncHalves(): void {
    if (!this.stack || this.whole || (!this.halves.length && this.stack.fullRing)) return;
    const islands = this.stack.islands();
    const taken = new Map<Switch, StackMember[]>();
    const before = islands.map((is) => is.map((m) => this.halfAt(m.place)).find(Boolean));
    for (const h of [...this.halves]) {
      const free = islands.filter((is) => ![...taken.values()].includes(is));
      const mine = free.find((is) => is.some((m) => m.place === h.stack!.active?.place)) ?? free.find((is) => is.some((m) => h.stack!.members[m.place]!.on));
      if (mine) taken.set(h, mine);
      else this.putAway(h);
    }
    for (const [h, is] of taken) {
      const places = new Set(is.map((m) => m.place));
      for (const m of this.stack.members) if (!places.has(m.place)) this.takeBack(h, m.place);
      h.stack!.follow(this.stack, places);
      this.lend(h);
    }
    islands.forEach((is, k) => {
      if (![...taken.values()].includes(is)) this.topology!.quiet(() => this.breakAway(is, before[k]));
    });
  }

  private breakAway(members: StackMember[], from: Switch = this): void {
    const saved = members.map((m) => m.own).find(Boolean);
    // One that was running knows everything; one that booted alone has what was saved.
    const kept = members.some((m) => m.kept) || from !== this;
    const config = saved ? (saved.running ?? saved.startup ?? '') : kept ? (IosDevice.configText?.(from) ?? '') : (this.startupConfig ?? '');
    const half = new Switch(this.hostname, layoutOf(this.ports));
    this.halves.push(half);
    half.attach(this.topology!);
    this.bind(half);
    half.ports.forEach((p, k) => {
      const base = this.ports[k]!;
      Object.assign(p, { mac: base.mac, media: base.media, cage: base.cage, transceiver: base.transceiver });
    });
    half.startupConfig = saved ? saved.startup : from.startupConfig;
    half.ntp.offset = this.ntp.offset;
    half.ntp.userSet = this.ntp.userSet;
    half.mgmt.rsaModulus = this.mgmt.rsaModulus;
    for (const [file, data] of this.flash) half.flash.set(file, data);
    half.vlans.clear();
    for (const [id, name] of saved?.vlans ?? from.vlans) half.vlans.set(id, name);
    if (!saved) for (const [id, v] of from.vlanInfo) half.vlanInfo.set(id, { ...v });
    half.stack!.breakAway(this.stack!, members, members.find((m) => m.place === this.lastStandby)?.place);
    IosDevice.applyConfig?.(half, config);
    half.configDirty = false;
    // The same stack, so the same addresses on its virtual interfaces too.
    for (const i of half.interfaces) if (i.kind !== 'physical') i.mac = from.findIface(i.name)?.mac ?? i.mac;
    for (const m of members) m.own = undefined;
    half.log.length = 0;
    const active = half.stack!.active!.number;
    half.log.push(`%STACKMGR-6-ACTIVE_ELECTED: ${active} stack-mgr: Switch ${active} has been elected ACTIVE.`, ...this.stack!.members.filter((m) => !members.includes(m)).map((m) => `%STACKMGR-4-SWITCH_REMOVED: ${active} stack-mgr: Switch ${m.number} has been removed from the stack.`));
    this.lend(half);
  }

  /** What a part shares with the machine it is in. A reload puts these back. */
  private bind(half: Switch): void {
    half.whole = this;
    Object.defineProperty(half, 'powered', { get: () => this.powered, set: () => {}, configurable: true });
  }

  /** The cables in the ports of its members lead to the part from now on. */
  private lend(half: Switch): void {
    this.ports.forEach((base, k) => {
      if (!half.stack!.members[base.place!]!.on) return;
      const p = half.ports[k]!;
      if (base.lent === p) return;
      base.lent = p;
      Switch.moveCable(base, p);
    });
  }

  private takeBack(half: Switch, place: number): void {
    this.ports.forEach((base, k) => {
      if (base.place !== place || base.lent !== half.ports[k]) return;
      base.lent = undefined;
      Switch.moveCable(half.ports[k]!, base);
    });
  }

  private static moveCable(from: Interface, to: Interface): void {
    const { link } = from;
    if (!link) return;
    if (link.a === from) link.a = to;
    else link.b = to;
    to.link = link;
    from.link = undefined;
  }

  private putAway(half: Switch): void {
    for (const m of this.stack!.members) {
      if (half.stack!.members[m.place]!.on) m.own = { startup: half.startupConfig, vlans: [...half.vlans] };
      this.takeBack(half, m.place);
    }
    this.halves.splice(this.halves.indexOf(half), 1);
    half.topology = undefined;
  }

  /** The member that was standby last, before the roles were worked out again. */
  private lastStandby?: number;

  /** Two active switches on one stack: the lower priority loses, and its members start again to join the other. */
  private meet(met: StackMember[]): boolean {
    const stack = this.stack!;
    const half = this.halfAt(met[0]!.place)!;
    const [ours, theirs] = [stack.active, half.stack!.active];
    const win = ours !== undefined && ours !== met[0] && (!theirs || ours.priority > theirs.priority || (ours.priority === theirs.priority && stack.macOf(ours) < stack.macOf(stack.members[theirs.place]!)));
    const say = (n: number | undefined) => `%STACKMGR-1-RELOAD_REQUEST: ${n ?? 1} stack-mgr: Received reload request for all switches, reason stack merge`;
    for (const m of half.stack!.members) if (m.on) Object.assign(stack.members[m.place]!, { priority: m.priority, next: m.next });
    if (win) {
      const members = stack.members.filter((m) => half.stack!.members[m.place]!.on);
      this.log.push(say(ours.number));
      this.putAway(half);
      for (const m of members) {
        m.own = undefined;
        stack.startBoot(m);
      }
      return false;
    }
    // Theirs is the configuration that counts: this machine becomes that switch.
    const { running, startup, vlans } = half.asSaved();
    const places = new Set(half.stack!.members.filter((m) => m.on).map((m) => m.place));
    const log = [...half.log];
    this.putAway(half);
    this.vlans.clear();
    for (const [id, name] of vlans) this.vlans.set(id, name);
    this.startupConfig = running;
    this.topology!.quiet(() => this.reload('stack merge'));
    this.startupConfig = startup;
    const now = this.stack!;
    for (const m of now.members) {
      m.own = undefined;
      if (!places.has(m.place) && m.on && m.fed) now.startBoot(m);
    }
    now.boot(now.members[theirs!.place]);
    this.log.push(...log, ...(ours ? [say(theirs!.number)] : []));
    return true;
  }

  get forwarding(): boolean {
    return this.ipRouting;
  }

  /** Without `ip routing` the switch is a host: its routing protocols say nothing. */
  protected override get routingSuspended(): boolean {
    return !this.ipRouting;
  }

  /** The switch's base MAC, used in its bridge ID. */
  get bridgeMac(): MacAddress {
    return this.stack?.mac ?? this.interfaces[0]!.mac;
  }

  /** Adds `count` ports (Gi0/9, Gi0/10, ...): up to {@link Switch.MAX_PORTS} of copper, more with SFP or QSFP modules. */
  addPorts(count: number, type: PortType = 'ge'): Interface[] {
    if (this.stack) throw new Error('A stack grows by a whole switch, not by a module');
    return this.addModule(count, type, 1, type === 'ge' ? Switch.MAX_PORTS : Switch.MAX_WITH_MODULES, true);
  }

  /** Physical switchports, without SVIs. */
  get ports(): Interface[] {
    return this.interfaces.filter((i) => i.kind === 'physical');
  }

  get portChannels(): Interface[] {
    return this.bundles.channels;
  }

  /** What frames are switched between: unbundled physical ports and port-channels with a bundled member. Routed ports are not among them. */
  logicalPorts(): Interface[] {
    return [...this.ports.filter((p) => !p.bundled && !p.routed && !this.suspended(p) && !this.spanner.isDestination(p)), ...this.portChannels.filter((po) => !po.routed && this.bundledMembers(po).length > 0)];
  }

  /** `no switchport` turns a port into a router interface; `switchport` turns it back. */
  setRouted(port: Interface, routed: boolean): void {
    if (port.kind !== 'physical' && port.kind !== 'port-channel') throw new Error('Command rejected: not a switchport');
    for (const p of [port, ...(port.kind === 'port-channel' ? this.members(port) : [])]) {
      if (!!p.routed === routed) continue;
      p.routed = routed || undefined;
      if (!routed) Object.assign(p, { ip: undefined, hsrp: undefined, vrrp: undefined, glbp: undefined, accessGroup: undefined, ospf: undefined, ipv6: undefined });
      this.flushMacs((e) => e.port === p);
    }
  }

  private suspended(p: Interface): boolean {
    return this.bundles.suspended(p);
  }

  members(po: Interface): Interface[] {
    return this.bundles.members(po);
  }

  bundledMembers(po: Interface): Interface[] {
    return this.bundles.working(po);
  }

  portChannel(id: number): Interface | undefined {
    return this.bundles.find(id);
  }

  /** The port a frame from `port` belongs to: its port-channel while bundled, otherwise itself. */
  logicalOf(port: Interface): Interface {
    return this.bundles.logicalOf(port);
  }

  svi(vlan: number): Interface | undefined {
    return this.interfaces.find((i) => i.kind === 'svi' && i.vlan === vlan);
  }

  /** Also finds the ports provisioned for a stack member that is not there. */
  override findIface(name: string): Interface | undefined {
    return super.findIface(name) ?? this.stack?.provisionedPort(name);
  }

  override configureInterface(name: string): Interface {
    const existing = this.findIface(name);
    if (existing) return existing;
    const canonical = normaliseIfName(name);
    const po = /^port-channel(\d+)$/.exec(canonical);
    if (po) return this.createPortChannel(Number(po[1]));
    if (/^loopback\d+$/.test(canonical)) return this.addInterface(displayIfName(canonical), true, 'loopback', (i) => i.adminUp);
    const m = /^vlan(\d+)$/.exec(canonical);
    if (!m) throw new Error(`Invalid interface ${name}`);
    const vlan = Number(m[1]);
    if (vlan < 1 || vlan > 4094) throw new Error('Invalid VLAN');
    // SVI autostate: up only while the VLAN exists and some port carrying it is up. New SVIs start shut down.
    const iface = this.addInterface(`Vlan${vlan}`, false, 'svi', (i) => i.adminUp && ((i.alwaysUp === true && this.vlans.has(i.vlan!)) || this.vlanActive(i.vlan!)));
    iface.vlan = vlan;
    return iface;
  }

  private createPortChannel(id: number): Interface {
    if (id < 1 || id > 48) throw new Error('Invalid port-channel number');
    return this.addInterface(`Port-channel${id}`, true, 'port-channel', (i) => i.adminUp && this.bundledMembers(i).length > 0);
  }

  /**
   * `channel-group <id> mode <mode>`. Creates the port-channel from the member's settings, or
   * copies the existing port-channel's settings onto the member, like IOS does.
   */
  joinChannel(port: Interface, id: number, mode: NonNullable<Interface['channelGroup']>['mode']): string | undefined {
    this.bundles.check(port, id, mode);
    const existing = this.portChannel(id);
    port.channelGroup = { id, mode };
    port.bundled = false;
    if (existing) {
      copyL2(existing, port);
      return undefined;
    }
    const po = this.createPortChannel(id);
    copyL2(port, po);
    return `Creating a port-channel interface Port-channel ${id}`;
  }

  leaveChannel(port: Interface): void {
    this.bundles.leave(port);
  }

  /** Switchport settings typed on a port-channel apply to its members too. */
  syncChannel(port: Interface): void {
    if (port.kind !== 'port-channel') return;
    for (const m of this.members(port)) copyL2(port, m);
  }

  channels(): ChannelView[] {
    return this.bundles.views();
  }

  private vlanActive(vlan: number): boolean {
    return this.vlans.has(vlan) && this.logicalPorts().some((p) => p.isUp && this.carriesVlan(p, vlan));
  }

  // ---------------------------------------------------------------- frames in

  receive(on: Interface, frame: Frame): void {
    if (this.spanner.isDestination(on)) return;
    if (this.extras.span.size) this.spanner.copy(on, 'rx', frame, on.routed ? undefined : (frame.vlan ?? (on.mode === 'trunk' ? on.nativeVlan : dataVlan(on))));
    if (this.receiveDiscovery(on, frame)) return;
    const p = frame.payload;
    if (p.kind === 'vtp') return this.vtp.receive(this.logicalOf(on), p);
    if (p.kind === 'lacp' || p.kind === 'pagp') {
      return this.bundles.hear(on, p);
    }
    if (this.suspended(on)) return packetFate.drop(this, on, p, 'the port is suspended from its EtherChannel (the two ends do not match)');
    if (on.portSecurity?.enabled && !this.portSecurityAllows(on, frame)) return packetFate.drop(this, on, p, () => `port security refuses the MAC address ${frame.src}`);
    if (p.kind === 'bpdu') return this.receiveBpdu(on, p);
    if (p.kind === 'eapol') return this.dot1x.receive(on, frame, p);
    if (on.auth && this.dot1x.controls(on) && !this.dot1x.admits(on, frame)) return packetFate.drop(this, on, p, '802.1X has not authorized the port');
    if (!this.storm.admit(on, frame)) return packetFate.drop(this, on, p, 'storm control dropped it');

    const ingress = this.logicalOf(on);
    // A routed port takes untagged frames for itself; nothing is switched through it.
    if (ingress.routed) return frame.vlan === undefined ? this.receiveL3(ingress, frame) : undefined;
    if (ingress.qinq) frame = frame.vlan === undefined ? frame : { ...frame, vlan: undefined, innerVlan: frame.vlan };
    const vlan = this.ingressVlan(ingress, frame);
    if (vlan === undefined) return packetFate.drop(this, ingress, p, () => this.refusedVlan(ingress, frame), { vlan: frame.vlan });
    if (this.vlanInfo.get(vlan)?.remoteSpan) return void this.relayRspan(vlan, ingress, frame);
    if (!this.passes(ingress, vlan)) return packetFate.drop(this, ingress, p, () => `spanning tree blocks the port in VLAN ${vlan}`, { vlan }); // a discarding port neither learns nor forwards
    if (p.kind === 'icmpv6' && p.type === 'ra' && this.raGuardDrops(on)) return;
    if (p.kind === 'udp' && this.dhcp6GuardDrops(on, p as never)) return packetFate.drop(this, on, p, 'DHCPv6 guard refuses a server on this port', { vlan });
    if (!this.l2.portPermits(ingress.macAccessGroup ?? on.macAccessGroup, frame)) return packetFate.drop(this, on, p, 'the MAC ACL of the port refuses it', { vlan });
    if (this.extras.staticMacs.some((m) => m.port === undefined && m.vlan === vlan && (m.mac === frame.src || m.mac === frame.dst))) return;
    // A port ACL filters what comes in, whether it is switched or routed.
    if (!this.portAcl(ingress, 'in', p)) return packetFate.drop(this, ingress, p, () => (isIpv4(p) ? this.aclDrop(ingress, 'in', p) : 'the IPv6 port ACL refuses it'), { vlan });

    if (p.kind === 'arp' && this.dai.enabled(vlan) && !(ingress.arpInspection?.trust ?? on.arpInspection?.trust) && !this.dai.inspect(on, vlan, frame, p)) return packetFate.drop(this, on, p, () => `dynamic ARP inspection refuses the ARP of ${p.senderIp}: no DHCP snooping binding or ARP ACL for it on this untrusted port`, { vlan });
    if (isIpv4(p) && !sourceGuardAllows(this, ingress, vlan, frame, p)) return packetFate.drop(this, on, p, () => `IP source guard refuses the address ${p.src} on this port`, { vlan });

    if (this.deviceTracking || this.kept.get(`interface ${ingress.name}`, 'device-tracking')) this.see(ingress, vlan, frame);

    let out: Frame | undefined = this.trustBoundary(on, ingress, frame);
    if (p.kind === 'udp' && p.dhcp && this.snoopingOn(vlan)) {
      out = this.snoop(on, ingress, vlan, frame, p);
      this.snoopStats[out ? 'forwarded' : 'dropped']++;
      if (!out) packetFate.drop(this, on, p, () => `DHCP snooping refuses the ${p.dhcp!.op} on this untrusted port`, { vlan });
    }
    if (!out) return;
    if (on.servicePolicy?.input && isIpv4(out.payload)) {
      const q = this.switchedQos(on, 'input', out.payload);
      if (!q) return;
      if (q !== out.payload) out = { ...out, payload: q };
    }
    this.learn(vlan, frame.src, ingress);
    this.switchFrame(vlan, out, ingress);
  }

  // ---------------------------------------------------------------- QoS trust

  /**
   * With `mls qos` on, a port re-marks IPv4 traffic to DSCP 0 unless it trusts the marking. A
   * port trusting CoS derives the DSCP from the 802.1Q priority bits, which only trunks carry, so
   * on an access port that is 0 as well. (The simulator assumes CoS on a trunk matches the DSCP.)
   */
  private trustBoundary(on: Interface, ingress: Interface, frame: Frame): Frame {
    const p = frame.payload;
    // A policy that classifies what comes in takes the place of the trust setting.
    if (!this.mlsQos || !isIpv4(p) || !p.dscp || on.servicePolicy?.input) return frame;
    const trust = ingress.qosTrust ?? on.qosTrust;
    if (trust === 'dscp' || (trust === 'cos' && ingress.mode === 'trunk')) return frame;
    return { ...frame, payload: { ...p, dscp: 0 } };
  }

  // ---------------------------------------------------------------- RA guard

  /** The RA guard policy on a port (`attach-policy` with no name uses the host-role `default` policy). */
  raGuardPolicy(port: Interface): RaGuardPolicy | undefined {
    const name = port.raGuard;
    if (name === undefined) return undefined;
    let policy = this.raGuardPolicies.get(name);
    if (!policy && name === 'default') {
      policy = { name, role: 'host', dropped: 0 };
      this.raGuardPolicies.set(name, policy);
    }
    return policy;
  }

  /** RA guard: a router advertisement arriving on a port whose policy says a host is attached is dropped. */
  private raGuardDrops(port: Interface): boolean {
    const policy = this.raGuardPolicy(port);
    if (policy?.role !== 'host') return false;
    policy.dropped++;
    return true;
  }

  // ---------------------------------------------------------------- DHCP snooping

  snoopingOn(vlan: number): boolean {
    return this.snooping.enabled && this.snooping.vlans.has(vlan);
  }

  /** Snooping leases and static bindings, as `show ip source binding` lists them. */
  sourceBindings(): SourceBinding[] {
    return [...this.snooping.bindings.map((b) => ({ ...b, type: 'dhcp-snooping' as const })), ...this.staticBindings];
  }

  /** Reads the bindings `ip dhcp snooping database` saved. */
  loadSnooping(): void {
    for (const line of (this.flash.get(this.snoopDatabase ?? '') ?? '').split('\n')) {
      const [ip, mac, vlan, port, seconds] = line.split(' ');
      const on = port && this.findIface(port);
      if (!on || !mac || this.snooping.bindings.some((b) => b.mac === mac && b.vlan === Number(vlan))) continue;
      this.snooping.bindings.push({ ip: ip!, mac, vlan: Number(vlan), port: on, leaseSeconds: Number(seconds) });
    }
  }

  private saveSnooping(): void {
    if (this.snoopDatabase) this.flash.set(this.snoopDatabase, this.snooping.bindings.map((b) => `${b.ip} ${b.mac} ${b.vlan} ${b.port.name} ${b.leaseSeconds}`).join('\n'));
  }

  /** Trusted ports pass everything; untrusted ports pass client messages only, and get option 82 added. */
  private snoop(on: Interface, ingress: Interface, vlan: number, frame: Frame, p: UdpPacket): Frame | undefined {
    const msg = p.dhcp!;
    const trusted = Boolean(ingress.dhcpSnooping?.trust ?? on.dhcpSnooping?.trust);
    const fromServer = msg.op === 'offer' || msg.op === 'ack' || msg.op === 'nak';
    const drop = (why: string) => {
      if (why === 'UNTRUSTED_PORT') this.snoopStats.untrusted++;
      const key = `${on.name}|${why}|${frame.src}`;
      if (!this.snoopWarnings.has(key)) {
        this.snoopWarnings.add(key);
        this.log.push(`%DHCP_SNOOPING-5-DHCP_SNOOPING_${why}: DHCP_SNOOPING drop message on untrusted port, message type: DHCP${msg.op.toUpperCase()}, MAC sa: ${frame.src}`);
      }
      return undefined;
    };
    const bindings = this.snooping.bindings;
    const forget = (mac: MacAddress) => {
      for (let k = bindings.length - 1; k >= 0; k--) if (bindings[k]!.mac === mac && bindings[k]!.vlan === vlan) bindings.splice(k, 1);
    };
    if (fromServer) {
      if (!trusted) return drop('UNTRUSTED_PORT');
      if (msg.op === 'nak') forget(msg.chaddr);
      const client = this.macLookup(vlan, msg.chaddr)?.port;
      if (msg.op === 'ack' && msg.yiaddr && client) {
        forget(msg.chaddr);
        bindings.push({ mac: msg.chaddr, ip: msg.yiaddr, vlan, port: client, leaseSeconds: Math.min(0xffffffff, Math.round((msg.leaseDays ?? 1) * 86_400)) });
        this.saveSnooping();
      }
      return frame;
    }
    if (trusted) return frame;
    // An untrusted client must use its own MAC as the DHCP hardware address.
    if (this.verifySnoopMac && msg.chaddr !== frame.src) return drop('MATCH_MAC_FAIL');
    if (msg.op === 'release') forget(msg.chaddr);
    if (!this.snooping.option82 || msg.option82) return frame;
    return { ...frame, payload: { ...p, dhcp: { ...msg, option82: { circuitId: `${vlan}-${shortName(on.name)}`, remoteId: this.bridgeMac } } } };
  }

  private receiveBpdu(on: Interface, bpdu: BpduPacket): void {
    if (this.stp.bpduGuard(on)) {
      this.log.push(`%SPANTREE-2-BLOCK_BPDUGUARD: Received BPDU on port ${on.name} with BPDU Guard enabled. Disabling port.`);
      return this.errDisable(on, 'bpduguard');
    }
    this.stp.receive(this.logicalOf(on), bpdu);
  }

  /** Port security: learn secure addresses up to the maximum, and act on a violation. */
  private portSecurityAllows(port: Interface, frame: Frame): boolean {
    const ps = port.portSecurity!;
    if (port.mode !== 'access') return true;
    const vlan = frame.vlan !== undefined && frame.vlan === port.voiceVlan ? frame.vlan : dataVlan(port);
    this.ageSecure(ps);
    ps.lastSource = { mac: frame.src, vlan };
    const known = ps.addresses.find((a) => a.mac === frame.src);
    if (known) {
      known.heard = this.now;
      return true;
    }
    const limit = vlan === port.voiceVlan && vlan !== dataVlan(port) ? ps.vlanMax?.voice : ps.vlanMax?.access;
    if (ps.addresses.length < ps.maximum && (limit === undefined || ps.addresses.filter((a) => a.vlan === vlan).length < limit)) {
      ps.addresses.push({ mac: frame.src, vlan, type: ps.sticky ? 'sticky' : 'dynamic', since: this.now, heard: this.now });
      return true;
    }
    if (ps.violation === 'protect') return false;
    ps.violations++;
    if (ps.violation === 'restrict') {
      this.log.push(`%PORT_SECURITY-2-PSECURE_VIOLATION: Security violation occurred, caused by MAC address ${frame.src} on port ${port.name}.`);
      return false;
    }
    if (ps.violation === 'shutdown vlan') {
      (ps.shutVlans ??= new Set()).add(vlan);
      this.log.push(`%PM-4-ERR_DISABLE_VLAN: psecure-violation error detected on ${shortName(port.name)}, vlan ${vlan}. Putting the vlan in err-disable state.`);
    } else this.errDisable(port, 'psecure-violation');
    this.log.push(`%PORT_SECURITY-2-PSECURE_VIOLATION: Security violation occurred, caused by MAC address ${frame.src} on port ${port.name}.`);
    return false;
  }

  /** `switchport port-security aging`: forgets addresses that are due. */
  ageSecure(ps: NonNullable<Interface['portSecurity']>): void {
    const { minutes, inactivity, statics } = ps.aging ?? {};
    if (!minutes) return;
    ps.addresses = ps.addresses.filter((a) => a.type === 'sticky' || (a.type === 'static' && !statics) || this.now - ((inactivity ? a.heard : a.since) ?? this.now) < minutes * 60_000);
  }

  /** Copies in a remote SPAN VLAN travel on over trunks, and to the sessions that take them; nobody learns from them. */
  private relayRspan(vlan: number, ingress: Interface, frame: Frame): void {
    for (const p of this.logicalPorts()) if (p !== ingress && p.isUp && p.mode === 'trunk' && this.carriesVlan(p, vlan) && this.passes(p, vlan)) this.egress(p, vlan, frame);
  }

  /** DHCPv6 guard: only a port with a server behind it may offer addresses. */
  private dhcp6GuardDrops(port: Interface, p: { dhcp6?: { type: string } }): boolean {
    const policy = port.dhcp6Guard === undefined ? undefined : this.dhcp6Guards.get(port.dhcp6Guard);
    if (policy?.role !== 'client' || !p.dhcp6 || (p.dhcp6.type !== 'advertise' && p.dhcp6.type !== 'reply')) return false;
    policy.dropped++;
    return true;
  }

  private see(port: Interface, vlan: number, f: Frame): void {
    const p = f.payload;
    if (port.mode === 'trunk') return;
    if (p.kind === 'arp' && p.senderIp && p.senderIp !== '0.0.0.0') this.tracked.set(p.senderIp, { ip: p.senderIp, mac: f.src, port, vlan, at: this.now, how: 'ARP' });
    if (p.kind === 'icmpv6' && (p.type === 'ns' || p.type === 'na') && p.src !== '::') this.tracked.set(p.src, { ip: p.src, mac: f.src, port, vlan, at: this.now, how: 'ND' });
  }

  // ---------------------------------------------------------------- which ports pass a VLAN

  /** The other port of a `switchport backup` pair, when this port is in one. */
  private flexPair(port: Interface): { first: Interface; second: Interface } | undefined {
    if (port.flexBackup) {
      const second = this.findIface(port.flexBackup.name);
      return second && { first: port, second };
    }
    const first = this.interfaces.find((p) => p.flexBackup?.name === port.name);
    return first && { first, second: port };
  }

  /** Spanning tree, or the active port of a backup pair, which spanning tree leaves alone. */
  passes(port: Interface, vlan: number): boolean {
    if (port.portSecurity?.shutVlans?.has(vlan)) return false;
    const pair = this.flexPair(port);
    if (!pair) return this.stp.forwarding(port, vlan);
    return (this.flexActive.get(pair.first.name)?.backup ?? false) === (port === pair.second);
  }

  /** Which of a pair is active, for `show interfaces switchport backup`. */
  flexState(first: Interface): 'first' | 'second' {
    return this.flexActive.get(first.name)?.backup ? 'second' : 'first';
  }

  private settleFlex(): boolean {
    let changed = false;
    for (const first of [...this.ports, ...this.portChannels]) {
      const b = first.flexBackup;
      const second = b && this.findIface(b.name);
      if (!b || !second) continue;
      const st = this.flexActive.get(first.name) ?? { backup: false, since: this.now };
      this.flexActive.set(first.name, st);
      const active = st.backup ? second : first;
      const other = st.backup ? first : second;
      if (first.isUp && !st.backup) st.since = this.now;
      if (!first.isUp) st.since = this.now;
      const back = st.backup && b.preempt && first.isUp && this.now - st.since >= (b.delay ?? 35) * 1000;
      if ((active.isUp || !other.isUp) && !back) continue;
      st.backup = !st.backup;
      st.since = this.now;
      changed = true;
      this.flushMacs((e) => e.port === active);
      this.log.push(`%BACKUP_INTERFACE-5-PREEMPT: Preempting interface ${shortName(active.name)} in backup pair (${shortName(first.name)}, ${shortName(second.name)}), preemption mode is ${b.preempt ? 'forced' : 'off'}`);
    }
    return changed;
  }

  /** Link-state tracking: when every upstream link of a group is down, its downstream ports go down with it. */
  private settleLinkState(): boolean {
    let changed = false;
    const all = [...this.ports, ...this.portChannels];
    for (const p of all) {
      const g = p.linkState;
      const up = !g || g.side === 'upstream' || !this.linkStateGroups.has(g.group) || all.some((u) => u.linkState?.group === g.group && u.linkState.side === 'upstream' && u.isUp);
      if (up === (p.errDisabled !== 'link-state')) continue;
      if (up) p.errDisabled = undefined;
      if (up) p.portSecurity?.shutVlans?.clear();
      else if (!p.errDisabled) p.errDisabled = 'link-state';
      else continue;
      changed = true;
      this.reportLinks();
      this.flushMacs((e) => e.port === p);
    }
    return changed;
  }

  /** DTP: a dynamic port becomes a trunk when the far end wants one, or agrees to one. */
  private settleDtp(): boolean {
    let changed = false;
    for (const p of this.ports) {
      if (!p.dtp || p.routed) continue;
      const far = p.isUp && p.link ? (p.link.a === p ? p.link.b : p.link.a) : undefined;
      const peer = far?.device instanceof Switch && !far.routed && !far.nonegotiate ? far : undefined;
      const theirs = peer && (peer.dtp ?? (peer.mode === 'trunk' ? 'trunk' : undefined));
      const domains = peer ? [this.extras.vtp.domain, (peer.device as Switch).extras.vtp.domain] : ['', ''];
      const trunk = theirs !== undefined && !(theirs === 'auto' && p.dtp === 'auto') && (!domains[0] || !domains[1] || domains[0] === domains[1]);
      const mode = trunk ? 'trunk' : 'access';
      if (p.mode === mode) continue;
      p.mode = mode;
      this.flushMacs((e) => e.port === p);
      if (trunk) this.log.push(`%DTP-5-TRUNKPORTON: Port ${shortName(p.name)} has become dot1q trunk`);
      changed = true;
    }
    return changed;
  }

  // ---------------------------------------------------------------- private VLANs

  /** The VLAN whose address table a VLAN shares: its primary. */
  private family(vlan: number): number {
    for (const [id, v] of this.vlanInfo) if (v.type === 'primary' && v.association?.includes(vlan)) return id;
    return vlan;
  }

  /** Whether a frame in a VLAN may leave by a port: private VLAN ports see less than they carry. */
  private delivers(port: Interface, vlan: number): boolean {
    if (!this.carriesVlan(port, vlan) || (port.auth && !this.dot1x.authorized(port))) return false;
    const pv = port.privateVlan;
    return pv?.mode !== 'host' || vlan !== pv.host?.[1] || this.vlanInfo.get(vlan)?.type === 'community';
  }

  /** Two protected ports do not talk to each other. */
  private reaches(from: Interface | undefined, to: Interface, vlan: number): boolean {
    return to !== from && to.isUp && !(from?.isolated && to.isolated) && this.delivers(to, vlan) && this.passes(to, vlan);
  }

  /** Shuts a port down after a violation. `shutdown` followed by `no shutdown` recovers it. */
  errDisable(port: Interface, reason: ErrDisableReason): void {
    if (port.errDisabled || this.errUndetected.has(reason)) return;
    port.errDisabled = reason;
    this.errDisabledAt.set(port, this.now);
    const short = shortName(port.name);
    this.log.push(`%PM-4-ERR_DISABLE: ${reason} error detected on ${short}, putting ${short} in err-disable state`);
    this.reportLinks();
    this.clearDynamicSecure(port);
    this.flushMacs((e) => e.port === port);
  }

  private clearDynamicSecure(port: Interface): void {
    const ps = port.portSecurity;
    if (ps) ps.addresses = ps.addresses.filter((a) => a.type !== 'dynamic');
  }

  /** Forwards a frame within a VLAN. `ingress` is undefined when the frame comes from our own SVI. */
  private switchFrame(vlan: number, frame: Frame, ingress: Interface | undefined): void {
    if (!this.l2.vlanPermits(vlan, frame)) return packetFate.drop(this, ingress, frame.payload, () => `the VLAN access map of VLAN ${vlan} refuses it`, { vlan });
    const primary = this.family(vlan);
    const own = this.svi(primary);
    const svi = primary === vlan || own?.privateMapping?.includes(vlan) ? own : undefined;
    if (ingress && svi?.isUp) {
      // Ours: the SVI's own address, and a virtual one (HSRP, VRRP, GLBP) while we answer for it.
      const ours = frame.dst === svi.mac || this.acceptsMac(frame.dst, svi);
      if (ours || isMulticast(frame.dst)) {
        const { vlan: _tag, ...untagged } = frame;
        this.receiveL3(svi, untagged);
      }
      if (ours) return;
    }

    const steered = isGroupMac(frame.dst) && isIpPacket(frame.payload) ? this.igmpSnooping.steer(vlan, ingress, frame.payload) : frame.dst.startsWith('3333.') && this.mldSnooping.enabled && isIpv6Packet(frame.payload) ? this.mldSnooping.steer(vlan, ingress, toIp(frame.payload)) : undefined;
    if (steered) {
      for (const port of steered) if (this.reaches(ingress, port, vlan)) this.egress(port, vlan, frame);
      return;
    }
    const known = frame.dst === BROADCAST_MAC ? undefined : this.macLookup(vlan, frame.dst);
    if (known) {
      if (this.reaches(ingress, known.port, vlan)) this.egress(known.port, vlan, frame);
      else if (known.port !== ingress) packetFate.drop(this, known.port, frame.payload, () => this.whyNotOut(known.port, vlan) ?? 'the ports are protected from each other', { vlan });
      return;
    }
    for (const port of this.logicalPorts()) {
      if (frame.dst !== BROADCAST_MAC && port.blockUnknown?.[isMulticast(frame.dst) ? 'multicast' : 'unicast']) continue;
      if (this.reaches(ingress, port, vlan)) this.egress(port, vlan, frame);
    }
  }

  protected override transmitL3(iface: Interface, dstMac: MacAddress, payload: Packet, srcMac: MacAddress = iface.mac): void {
    if (iface.kind !== 'svi' && iface.kind !== 'port-channel') return super.transmitL3(iface, dstMac, payload, srcMac);
    this.countSent(dstMac, payload);
    if (iface.kind === 'port-channel') return this.bundles.carry(iface, { src: srcMac, dst: dstMac, payload });
    this.switchFrame(iface.vlan!, { src: srcMac, dst: dstMac, payload }, undefined);
  }

  /** MAC table lookup (`lookup` on the base class is the routing table lookup). */
  macLookup(vlan: number, mac: MacAddress): MacTableEntry | undefined {
    const fixed = this.extras.staticMacs.find((m) => m.vlan === vlan && m.mac === mac && m.port !== undefined);
    const port = fixed && this.findIface(fixed.port!);
    if (port) return { vlan, mac, port: this.logicalOf(port), learnedAt: this.now };
    const primary = this.vlanInfo.size ? this.family(vlan) : vlan;
    return this.macTable.find((e) => e.mac === mac && (e.vlan === vlan || (this.vlanInfo.size > 0 && this.family(e.vlan) === primary)) && this.fresh(e));
  }

  private fresh(e: MacTableEntry): boolean {
    const seconds = this.vlanAging.get(e.vlan) ?? this.macAging;
    return seconds === 0 || this.now - e.learnedAt < seconds * 1000;
  }

  /** `no mac address-table learning vlan <n>`. */
  readonly noLearning = new Set<number>();

  private learn(vlan: number, mac: MacAddress, port: Interface): void {
    if (this.noLearning.has(vlan)) return;
    const existing = this.macTable.find((e) => e.vlan === vlan && e.mac === mac);
    if (existing) {
      if (existing.port !== port) this.moved(existing, port);
      existing.port = port;
      existing.learnedAt = this.now;
    } else {
      this.macTable.push({ vlan, mac, port, learnedAt: this.now });
    }
  }

  /** An address that keeps changing ports is the sign of a loop. Said once every 15 seconds. */
  private moved(entry: MacTableEntry, to: Interface): void {
    const f = this.flap;
    if (this.now - f.since > 1000) Object.assign(f, { since: this.now, moves: 0 });
    if (++f.moves < MAC_FLAP_MOVES || this.now - f.said < 15_000) return;
    f.said = this.now;
    this.log.push(`%SW_MATM-4-MACFLAP_NOTIF: Host ${entry.mac} in vlan ${entry.vlan} is flapping between port ${shortName(entry.port.name)} and port ${shortName(to.name)}`);
  }

  flushMacs(match: (e: MacTableEntry) => boolean): void {
    for (let k = this.macTable.length - 1; k >= 0; k--) if (match(this.macTable[k]!)) this.macTable.splice(k, 1);
  }

  private ingressVlan(port: Interface, frame: Frame): number | undefined {
    const pv = port.privateVlan;
    if (pv?.mode) {
      const own = pv.mode === 'host' ? pv.host?.[1] : pv.mapping?.primary;
      return frame.vlan === undefined && own !== undefined && this.carriesVlan(port, own) ? own : undefined;
    }
    if (this.tagNative && port.mode === 'trunk' && frame.vlan === undefined) return undefined;
    if (port.mode === 'access') return frame.vlan === undefined ? dataVlan(port) : frame.vlan === port.voiceVlan && this.vlans.has(frame.vlan) ? frame.vlan : undefined;
    const vlan = frame.vlan ?? port.nativeVlan;
    return this.carriesVlan(port, vlan) ? vlan : undefined;
  }

  private refusedVlan(port: Interface, frame: Frame): string {
    const vlan = frame.vlan ?? (port.mode === 'access' ? dataVlan(port) : port.nativeVlan);
    if (port.mode === 'access' && frame.vlan !== undefined) return `the frame is tagged with VLAN ${frame.vlan}, but the port is an access port of VLAN ${dataVlan(port)}`;
    return this.whyNotOut(port, vlan) ?? `the port does not take VLAN ${vlan}`;
  }

  /** Why frames of a VLAN do not leave by a port, or nothing when they do. */
  whyNotOut(port: Interface, vlan: number): string | undefined {
    const logical = this.logicalOf(port);
    if (!port.adminUp || !logical.adminUp) return 'the port is shut down';
    if (port.errDisabled ?? logical.errDisabled) return `the port is err-disabled (${port.errDisabled ?? logical.errDisabled})`;
    if (!port.isUp || !logical.isUp) return 'the port is down';
    if (this.suspended(port)) return 'the port is suspended from its EtherChannel (the two ends do not match)';
    if (logical.routed) return 'the port is a routed port (no switchport)';
    if (!this.vlans.has(vlan)) return `VLAN ${vlan} does not exist on ${this.hostname}`;
    if (logical.mode === 'trunk' && logical.allowedVlans !== 'all' && !logical.allowedVlans.has(vlan)) return `the trunk does not allow VLAN ${vlan}`;
    if (logical.mode === 'access' && !this.carriesVlan(logical, vlan)) return `the port is an access port of VLAN ${dataVlan(logical)}, not of VLAN ${vlan}`;
    if (!this.delivers(logical, vlan)) return logical.auth ? '802.1X has not authorized the port' : `the port does not carry VLAN ${vlan}`;
    if (!this.passes(logical, vlan)) return `spanning tree blocks the port in VLAN ${vlan}`;
    return undefined;
  }

  carriesVlan(port: Interface, vlan: number): boolean {
    const info = this.vlanInfo.get(vlan);
    if (!this.vlans.has(vlan) || info?.suspended || info?.shutdown) return false;
    const pv = port.privateVlan;
    if (pv?.mode === 'host') return pv.host !== undefined && pv.host.includes(vlan) && this.associated(...pv.host);
    if (pv?.mode === 'promiscuous') return pv.mapping !== undefined && (vlan === pv.mapping.primary || (pv.mapping.secondaries.includes(vlan) && this.associated(pv.mapping.primary, vlan)));
    if (port.mode === 'access') return dataVlan(port) === vlan || port.voiceVlan === vlan;
    return port.allowedVlans === 'all' || port.allowedVlans.has(vlan);
  }

  private associated(primary: number, secondary: number): boolean {
    return this.vlanInfo.get(primary)?.type === 'primary' && this.vlanInfo.get(primary)!.association?.includes(secondary) === true;
  }

  /** The ACLs of a switch port: they see every packet of their version of IP, whatever its destination. */
  private portAcl(port: Interface, dir: 'in' | 'out', p: Packet): boolean {
    if (isIpv4(p)) return !port.accessGroup?.[dir] || this.permits(port, dir, p);
    return !isIpv6Packet(p) || this.permits6(port, dir, p);
  }

  /** Sends a frame out of a logical port: tagged on a trunk outside the native VLAN, hashed across a bundle. */
  private egress(port: Interface, vlan: number, frame: Frame): void {
    if (!this.portAcl(port, 'out', frame.payload)) return;
    const tagged = port.mode === 'trunk' ? vlan !== port.nativeVlan || this.tagNative : vlan === port.voiceVlan && !port.privateVlan?.mode;
    const { vlan: _drop, ...untagged } = frame;
    let out: Frame = tagged ? { ...untagged, vlan } : untagged;
    if (port.qinq && frame.innerVlan !== undefined) out = { ...untagged, vlan: frame.innerVlan, innerVlan: undefined };
    if (this.extras.span.size) this.outVlan = vlan;
    this.carryOut(port, out);
    this.outVlan = undefined;
  }

  /** The VLAN of the frame on its way out, for SPAN. */
  private outVlan?: number;

  private carryOut(port: Interface, out: Frame): void {
    if (port.kind !== 'port-channel') return this.sendOut(port, out);
    this.bundles.carry(port, out);
  }

  /** Puts a frame on the wire, past the service policy of the port. */
  private sendOut(port: Interface, frame: Frame): void {
    if (this.extras.span.size) this.spanner.copy(port, 'tx', frame, this.outVlan);
    if (!port.servicePolicy?.output || !isIpv4(frame.payload)) return this.send(port, frame);
    const p = this.switchedQos(port, 'output', frame.payload);
    if (p) this.send(port, p === frame.payload ? frame : { ...frame, payload: p });
  }

  private switchedQos(port: Interface, dir: 'input' | 'output', p: IpPacket): IpPacket | undefined {
    if (p.flow !== undefined) flowTrace.hop(port, dir, p);
    return this.qos.apply(port, dir, p);
  }

  // ---------------------------------------------------------------- control plane rounds

  protected cdpCapabilities(): string[] {
    return this.ipRouting ? ['R', 'S', 'I'] : ['S', 'I'];
  }

  protected lldpCapabilities(): string[] {
    return this.ipRouting ? ['B', 'R'] : ['B'];
  }

  protected override nativeVlanOf(port: Interface): number {
    return port.mode === 'trunk' ? port.nativeVlan : dataVlan(port);
  }

  override get switchingReady(): boolean {
    return this.switchingSettled && this.halves.every((h) => h.switchingReady);
  }

  override tick(): void {
    this.syncHalves();
    if (this.stack?.standby) this.lastStandby = this.stack.standby.place;
    super.tick();
    this.tickOwnSwitching();
    // Not while spanning tree is still working: the question to the RADIUS server would go round an open loop.
    this.dot1x.tick();
    for (const h of this.halves) h.tick();
  }

  override tickSwitching(): void {
    this.tickOwnSwitching();
    for (const h of this.halves) h.tickSwitching();
  }

  private tickOwnSwitching(): void {
    this.bundles.tick();
    this.vtp.tick();
    this.stp.tick();
    this.igmpSnooping.tick();
    this.mldSnooping.tick();
  }

  override settle(): boolean {
    let changed = super.settle();
    changed = this.settleOwnSwitching() || changed;
    for (const h of this.halves) changed = h.settle() || changed;
    for (const p of this.ports) if (!p.isUp) this.clearDynamicSecure(p);
    return this.recoverErrDisabled() || changed;
  }

  override settleSwitching(): boolean {
    let changed = this.settleOwnSwitching();
    for (const h of this.halves) changed = h.settleSwitching() || changed;
    return changed;
  }

  private settleOwnSwitching(): boolean {
    for (const v of [...this.vlanInfo.keys()]) if (!this.vlans.has(v)) this.vlanInfo.delete(v);
    const linked = [this.settleDtp(), this.bundles.settle(), this.settleFlex(), this.settleLinkState(), this.vtp.settle(), this.dot1x.settle()].some(Boolean);
    const changed = this.stp.settle() || linked;
    this.switchingSettled = !changed;
    return changed;
  }

  /** The VLAN database as vlan.dat holds it: one "id name" line per VLAN. */
  vlanDatabase(): string {
    return [...this.vlans].map(([id, name]) => `${id} ${name}`).join('\n');
  }

  /** True while flash holds vlan.dat. */
  get hasVlanDat(): boolean {
    return this.vlanDatDeleted === undefined || this.vlanDatDeleted !== this.vlanDatabase();
  }

  /** VLANs live in vlan.dat in flash, not in the startup-config, so they survive `erase startup-config` and a reload. */
  protected override preserveAcrossReload(): () => void {
    const keep = this.hasVlanDat ? [...this.vlans] : undefined;
    const info = [...this.vlanInfo];
    const sdm = this.sdm.next;
    const { revision } = this.extras.vtp;
    const members = this.stack?.save();
    const fed = this.stack?.members.map((m) => m.fed);
    // The parts that lost touch run on: they get their cables back afterwards.
    const { whole } = this;
    const halves = [...this.halves];
    const active = this.stack?.active?.place;
    for (const h of halves) for (const m of h.stack!.members) this.takeBack(h, m.place);
    return () => {
      this.sdm.now = sdm;
      if (halves.length) {
        for (const h of halves) {
          this.halves.push(h);
          this.bind(h);
        }
      }
      if (members && this.stack) {
        for (const m of this.stack.members) m.fed = fed![m.place]!;
        this.stack.restore(members, true);
        if (halves.length || whole) this.stack.boot(this.stack.members[active ?? 0]);
        for (const h of halves) this.lend(h);
        for (const m of this.stack.members) if (this.halfAt(m.place)) m.own = undefined;
        whole?.rejoin(this);
      }
      if (!keep) return;
      for (const [id, name] of keep) this.vlans.set(id, name);
      for (const [id, v] of info) this.vlanInfo.set(id, v);
      this.extras.vtp.revision = revision;
    };
  }

  /** errdisable recovery: a port whose timer ran out comes back on the next convergence. */
  override runTimers(): boolean {
    const joined = this.stack?.runTimers() ?? false;
    let apart = false;
    for (const h of this.halves) apart = h.runTimers() || apart;
    const auth = this.dot1x.runTimers() || apart;
    return super.runTimers() || joined || auth || this.recoveryTimers().some((t) => t.secondsLeft <= 0);
  }

  /** Seconds until each err-disabled port with recovery enabled comes back, for `show errdisable recovery`. */
  recoveryTimers(): { port: Interface; reason: ErrDisableReason; secondsLeft: number }[] {
    return this.ports
      .filter((p) => p.errDisabled && this.errRecovery.causes.has(p.errDisabled))
      .map((p) => {
        const elapsed = (this.now - (this.errDisabledAt.get(p) ?? this.now)) / 1000;
        return { port: p, reason: p.errDisabled!, secondsLeft: Math.max(0, Math.ceil(this.errRecovery.interval - elapsed)) };
      });
  }

  /**
   * `errdisable recovery`: brings a port back once its timer runs out. The virtual clock only
   * moves while traffic is in flight, so in practice this fires after long-running activity.
   */
  private recoverErrDisabled(): boolean {
    let changed = false;
    for (const { port, reason, secondsLeft } of this.recoveryTimers()) {
      if (secondsLeft > 0) continue;
      port.errDisabled = undefined;
      port.portSecurity?.shutVlans?.clear();
      this.errDisabledAt.delete(port);
      this.log.push(`%PM-4-ERR_RECOVER: Attempting to recover from ${reason} err-disable state on ${shortName(port.name)}`);
      changed = true;
    }
    return changed;
  }
}

/** Broadcast counts: the lowest bit of the first octet marks every group address. */
function isMulticast(mac: MacAddress): boolean {
  return (parseInt(mac.slice(0, 2), 16) & 1) === 1;
}

function isIpv4(p: Packet): p is IpPacket {
  return p.kind === 'icmp' || p.kind === 'tcp' || p.kind === 'udp' || p.kind === 'ospf';
}
