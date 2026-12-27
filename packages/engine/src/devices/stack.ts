/**
 * StackWise: up to eight switches joined by stack cables into a ring that act as one. One member is
 * active and runs the control plane, a standby mirrors it, and each member keeps its number and
 * priority to itself. A member that goes away takes its ports with it; what was configured on them
 * waits, provisioned, for a switch with that number.
 */
import type { MacAddress } from '../core/addressing';
import { normaliseIfName, type Interface } from './device';
import { parseLayout, PORT_TYPES, type PortType } from './ports';

export const MAX_MEMBERS = 8;
export const MAX_MEMBER_NUMBER = 9;
/** How long a member takes to boot, on the virtual clock. */
export const MEMBER_BOOT_MS = 20_000;
const DEFAULT_PRIORITY = 1;

/** The member models on offer, by the ports they have. */
export const STACK_MODELS: Record<string, string> = {
  'ws-c3850-24t': '24ge+4sfp+',
  'ws-c3850-48t': '48ge+4sfp+',
  'ws-c3850-24xs': '24sfp+',
};

export type StackRole = 'Active' | 'Standby' | 'Member';

export interface StackMember {
  /** Its place in the pile, from 0 at the top. Cables and power follow the place, never the number. */
  place: number;
  number: number;
  /** `switch N renumber M`: taken up when the member next boots. */
  next?: number;
  priority: number;
  /** Its own power button. */
  on: boolean;
  /** Whether its power supply gets any power. */
  fed: boolean;
  bootsAt?: number;
  /** Whether the stack cable from its port 2 to port 1 of the member below (the last one's goes to the top) carries traffic. */
  cable: boolean;
  readonly layout: string;
  role?: StackRole;
  /** It was in the stack when it lost touch, and has not been off since: it knows the configuration. */
  kept?: boolean;
  /** What it starts with when it boots alone: the configuration it saved while it was on its own. */
  own?: SavedHalf;
}

/** The settings of the part of a broken stack that lost touch. */
export interface SavedHalf {
  running?: string;
  startup?: string;
  vlans: [number, string][];
}

/** What a member keeps through a save: the running configuration does not hold any of it. */
export interface SavedMember {
  number: number;
  priority: number;
  next?: number;
  off?: boolean;
  cut?: boolean;
  active?: boolean;
  /** It is the active member of a part that lost touch. */
  apart?: SavedHalf;
}

/** `24ge+4sfp+|48ge+4sfp+`: the layouts of the members, from the top. With nothing after the `|` it is a stackable switch on its own. */
export const isStackPlan = (plan: unknown): plan is string => typeof plan === 'string' && plan.includes('|');
export const stackLayouts = (plan: string): string[] => plan.split('|').filter(Boolean);

/** Ports of a member: its own in module 0, and those of the uplink module in module 1. */
export function memberPorts(layout: string, number: number): { name: string; type: PortType }[] {
  const groups = parseLayout('switch', layout);
  let uplink = 0;
  return groups.flatMap((g, k) => Array.from({ length: g.count }, (_, i) => ({ name: `${PORT_TYPES[g.type].prefix}${number}/${k ? 1 : 0}/${k ? ++uplink : i + 1}`, type: g.type })));
}

export const modelOf = (layout: string): string => Object.entries(STACK_MODELS).find(([, l]) => l === layout)?.[0] ?? `ws-c3850-${parseLayout('switch', layout)[0]!.count}t`;

/** What a port is, as opposed to how it is configured. */
const HARDWARE = new Set(['name', 'kind', 'fullName', 'device', 'mac', 'media', 'cage', 'transceiver', 'link', 'isUp', 'counters', 'place', 'offline', 'lent']);

/** Gives a switch port the settings of another, or those it left the factory with. */
export function configurePortLike(port: Interface, from?: Interface): void {
  const to = port as unknown as Record<string, unknown>;
  for (const key of Object.keys(port)) if (!HARDWARE.has(key)) delete to[key];
  Object.assign(port, { adminUp: true, mode: 'access', accessVlan: 1, allowedVlans: 'all', nativeVlan: 1 });
  if (from) for (const [key, v] of Object.entries(from)) if (!HARDWARE.has(key)) to[key] = v;
}

interface StackHost {
  now(): number;
  log(line: string): void;
  ports(): Interface[];
  /** Makes a port that is not in the machine. */
  spare(name: string, type: PortType): Interface;
  /** Puts a port in the machine, for the member at a place. */
  add(name: string, type: PortType, place: number): Interface;
  /** Takes ports out of the machine, with the cables in them. */
  drop(ports: Interface[]): void;
  /** Lists the ports by the place of their member again. */
  sort(): void;
  /** We are a part that lost touch: the cables are those of the whole. True when that was told. */
  cable(place: number, port: 1 | 2, up: boolean): boolean;
  /** Members of parts that lost touch are in reach again. True when everything had to start over with their settings. */
  meet(met: StackMember[]): boolean;
  /** Whether a member runs on in a part that lost touch. */
  away(m: StackMember): boolean;
  /** The settings of the part this member is the active one of. */
  halfOf(m: StackMember): SavedHalf | undefined;
  /** Ports went away, came back or changed name. */
  changed(ports: Interface[]): void;
}

export class Stack {
  members: StackMember[];
  /** Minutes until the stack takes the MAC address of a new active member; 0 is never, undefined at once. */
  macTimer: number | undefined = 0;
  /** Numbers configured for switches that are not here, with their ports. */
  readonly provisioned = new Map<number, { model: string; ports: Interface[] }>();
  /** The member whose MAC address the stack uses. */
  private macPlace = 0;
  private macChangesAt?: number;
  /** Why the last active member was replaced, for `show redundancy`. */
  switchovers = 0;

  constructor(
    layouts: string[],
    private readonly host: StackHost,
  ) {
    if (!layouts.length || layouts.length > MAX_MEMBERS) throw new Error(`A stack has at most ${MAX_MEMBERS} switches`);
    this.members = layouts.map((layout, place) => ({ place, number: place + 1, priority: DEFAULT_PRIORITY, on: true, fed: true, cable: layouts.length > 1, layout }));
  }

  // ---------------------------------------------------------------- who is who

  get active(): StackMember | undefined {
    return this.members.find((m) => m.role === 'Active');
  }

  get standby(): StackMember | undefined {
    return this.members.find((m) => m.role === 'Standby');
  }

  member(number: number): StackMember | undefined {
    return this.members.find((m) => m.number === number && m.role);
  }

  byNumber(): StackMember[] {
    return [...this.members].sort((a, b) => a.number - b.number);
  }

  portsOf(m: StackMember): Interface[] {
    return this.host.ports().filter((p) => p.place === m.place);
  }

  macOf(m: StackMember): MacAddress {
    return this.portsOf(m)[0]!.mac;
  }

  get mac(): MacAddress {
    return this.macOf(this.members[this.macPlace]!);
  }

  running(m: StackMember): boolean {
    return m.on && m.fed && m.bootsAt === undefined;
  }

  stateOf(m: StackMember): string {
    return m.role ? 'Ready' : m.bootsAt !== undefined && m.on && m.fed ? 'Initializing' : 'Removed';
  }

  /** The member at the far end of a stack port. */
  private across(m: StackMember, port: 1 | 2): StackMember {
    const n = this.members.length;
    return this.members[(m.place + (port === 2 ? 1 : n - 1)) % n]!;
  }

  /** Whose `cable` a stack port is on. */
  private cableOf(m: StackMember, port: 1 | 2): StackMember {
    return port === 2 ? m : this.across(m, 1);
  }

  /** The neighbor a stack port reaches, if the cable and both switches are up. */
  neighbor(m: StackMember, port: 1 | 2): StackMember | undefined {
    const far = this.across(m, port);
    return far !== m && this.cableOf(m, port).cable && this.running(m) && this.running(far) ? far : undefined;
  }

  get fullRing(): boolean {
    return this.members.every((m) => this.neighbor(m, 2));
  }

  /** Members that run but cannot be reached from the active one, by the group they form. */
  islands(): StackMember[][] {
    const out: StackMember[][] = [];
    for (const m of this.members) if (this.running(m) && !m.role && !out.some((o) => o.includes(m))) out.push([...this.reachable(m)].sort((a, b) => a.place - b.place));
    return out;
  }

  /** As a part that lost touch: who is in it, and how the cables are. */
  follow(whole: Stack, places: Set<number>): void {
    let changed = false;
    for (const m of this.members) {
      const w = whole.members[m.place]!;
      const on = places.has(m.place);
      if (m.on !== on || m.cable !== w.cable) changed = true;
      if (m.on !== on) m.bootsAt = undefined;
      Object.assign(m, { on, fed: true, cable: w.cable });
    }
    if (changed) this.settle();
  }

  /** The first moment on its own: the same numbers, and the standby takes over if it is among them. */
  breakAway(whole: Stack, members: StackMember[], heir: number | undefined): void {
    for (const w of whole.members) {
      const m = this.members[w.place]!;
      this.rename(m, w.number);
      Object.assign(m, { priority: w.priority, next: w.next, on: members.includes(w), fed: true, cable: w.cable, bootsAt: undefined });
    }
    this.macTimer = whole.macTimer;
    this.boot(heir === undefined ? undefined : this.members[heir]);
    this.macPlace = whole.macPlace;
    this.settle(true);
  }

  private reachable(from: StackMember): Set<StackMember> {
    const seen = new Set([from]);
    for (const m of seen) for (const p of [1, 2] as const) {
      const far = this.neighbor(m, p);
      if (far) seen.add(far);
    }
    return seen;
  }

  /** Highest priority first, then the lowest MAC address. */
  private elect(among: StackMember[]): StackMember | undefined {
    return [...among].sort((a, b) => b.priority - a.priority || (this.macOf(a) < this.macOf(b) ? -1 : 1))[0];
  }

  // ---------------------------------------------------------------- changes

  /** Powers the stack up: every member boots at once, so they elect an active one. */
  boot(active?: StackMember): void {
    for (const m of this.members) m.role = undefined;
    const up = this.members.filter((m) => this.running(m));
    const first = active && this.running(active) ? active : this.elect(up);
    if (first) first.role = 'Active';
    this.macPlace = (first ?? this.members[0]!).place;
    this.macChangesAt = undefined;
    this.settle(true);
  }

  /** Works out the roles after something came, went or was cut. */
  settle(quiet = false): void {
    const log = (line: string) => quiet || this.host.log(line);
    const before = new Map(this.members.map((m) => [m, m.role]));
    let active = this.active;
    if (active && !this.running(active)) {
      active.role = undefined;
      // The standby takes over with everything the old one knew.
      const heir = this.standby && this.running(this.standby) ? this.standby : this.elect(this.members.filter((m) => m.role && this.running(m)));
      active = heir;
      if (heir) {
        heir.role = 'Active';
        this.switchovers++;
        log(`%STACKMGR-6-ACTIVE_ELECTED: ${heir.number} stack-mgr: Switch ${heir.number} has been elected ACTIVE.`);
        log('%REDUNDANCY-3-SWITCHOVER: RP switchover (PEER_NOT_PRESENT)');
      }
    }
    active ??= this.elect(this.members.filter((m) => this.running(m)));
    if (active && !quiet && this.host.away(active) && this.host.meet([active])) return;
    if (active) active.role = 'Active';
    const here = active ? this.reachable(active) : new Set<StackMember>();
    const met = quiet ? [] : [...here].filter((m) => this.host.away(m));
    if (met.length) {
      if (this.host.meet(met)) return;
      // They start again before they join.
      return this.settle();
    }
    for (const m of this.members) {
      if (!here.has(m)) m.role = undefined;
      else if (!m.role) m.role = 'Member';
    }
    if (active && !this.standby) {
      const next = this.elect([...here].filter((m) => m !== active));
      if (next) next.role = 'Standby';
    }
    const speaker = active?.number ?? 1;
    const moved: Interface[] = [];
    for (const m of this.members) {
      const was = Boolean(before.get(m));
      const is = Boolean(m.role);
      if (is || !this.running(m)) m.kept = undefined;
      else if (was) m.kept = true;
      for (const p of this.portsOf(m)) {
        if (Boolean(p.offline) === !is) continue;
        p.offline = !is || undefined;
        moved.push(p);
      }
      if (was && !is) log(`%STACKMGR-4-SWITCH_REMOVED: ${speaker} stack-mgr: Switch ${m.number} has been removed from the stack.`);
      if (!was && is) log(`%STACKMGR-6-SWITCH_ADDED: ${speaker} stack-mgr: Switch ${m.number} has been added to the stack.`);
      if (m.role === 'Standby' && before.get(m) !== 'Standby') {
        log(`%STACKMGR-6-STANDBY_ELECTED: ${speaker} stack-mgr: Switch ${m.number} has been elected STANDBY.`);
        log('%HA_CONFIG_SYNC-6-BULK_CFGSYNC_SUCCEED: Bulk Sync succeeded');
      }
    }
    if (active && active.place !== this.macPlace) {
      if (this.macTimer === undefined) this.macPlace = active.place;
      else if (this.macTimer) this.macChangesAt ??= this.host.now() + this.macTimer * 60_000;
      else this.macChangesAt = undefined;
    } else this.macChangesAt = undefined;
    this.host.changed(moved);
  }

  /** Members that finish booting, and a stack MAC address whose time has come. Returns whether anything happened. */
  runTimers(): boolean {
    let fired = false;
    for (const m of this.members) {
      if (m.bootsAt === undefined || !m.on || !m.fed || this.host.now() < m.bootsAt) continue;
      m.bootsAt = undefined;
      this.renumber(m);
      fired = true;
    }
    if (this.macChangesAt !== undefined && this.host.now() >= this.macChangesAt) {
      this.macChangesAt = undefined;
      if (this.active) this.macPlace = this.active.place;
      fired = true;
    }
    if (fired) this.settle();
    return fired;
  }

  startBoot(m: StackMember): void {
    m.bootsAt = this.host.now() + MEMBER_BOOT_MS;
  }

  /** `reload slot N`: the member leaves and joins again under its new number, if it was given one. */
  reload(m: StackMember): void {
    this.startBoot(m);
    this.settle();
  }

  /** Whether another member would carry on without this one. */
  canLose(m: StackMember): boolean {
    return this.members.some((x) => x !== m && this.running(x));
  }

  setPower(m: StackMember, on: boolean): void {
    if (m.on === on) return;
    if (!on && !this.canLose(m)) throw new Error('This is the last running member. Turn the whole device off instead.');
    m.on = on;
    this.powerChanged(m);
  }

  /** Power comes back to the whole stack: every member boots together. */
  powerUp(fed: boolean[]): void {
    for (const m of this.members) Object.assign(m, { fed: fed[m.place]!, bootsAt: undefined });
    if (this.members.every((m) => !m.on)) this.members[0]!.on = true;
    this.boot();
  }

  /** What the power supplies of the members get. */
  feed(fed: boolean[]): void {
    const turned = this.members.filter((m) => m.fed !== fed[m.place]);
    for (const m of turned) m.fed = fed[m.place]!;
    for (const m of turned) this.powerChanged(m);
  }

  private powerChanged(m: StackMember): void {
    if (m.on && m.fed) this.startBoot(m);
    this.settle();
  }

  /** Enables or disables a stack port. Like the real thing, only a full ring may lose a cable. */
  setPort(m: StackMember, port: 1 | 2, up: boolean): void {
    const end = this.cableOf(m, port);
    if (end.cable === up) return;
    if (!up && !this.fullRing) throw new Error('Disabling stack port not allowed with current stack configuration.');
    this.plug(m, port, up);
  }

  /** Pulls a stack cable, or puts it back. Nobody asks whether the ring can do without. */
  plug(m: StackMember, port: 1 | 2, up: boolean): void {
    const end = this.cableOf(m, port);
    if (end.cable === up || this.host.cable(m.place, port, up)) return;
    end.cable = up;
    const far = this.across(m, port);
    for (const [who, p] of [[m, port], [far, port === 1 ? 2 : 1]] as const) this.host.log(`%STACKMGR-6-STACK_LINK_CHANGE: ${who.number} stack-mgr: Stack port ${p} on switch ${who.number} is ${up ? 'up' : 'down'}`);
    this.settle();
  }

  // ---------------------------------------------------------------- switches that come and go

  /**
   * Makes these the members, in the order of the ring: one that stays says at which place it was, a
   * new one what ports it has. What was configured on the ports of one that leaves stays behind,
   * provisioned. `cables[k]` is the one from port 2 of the k-th member to port 1 of the next.
   */
  become(next: { from?: number; layout: string }[], cables: boolean[], boots: boolean): void {
    if (!next.length || next.length > MAX_MEMBERS) throw new Error(`A stack has at most ${MAX_MEMBERS} switches`);
    const old = this.members;
    const ports = new Map(old.map((m) => [m, this.portsOf(m)]));
    const macOwner = old[this.macPlace];
    const stays = next.map((n) => (n.from === undefined ? undefined : old[n.from]));
    const speaker = this.active?.number ?? 1;
    for (const m of old) {
      if (stays.includes(m)) continue;
      const mine = ports.get(m)!;
      this.provisioned.set(m.number, { model: modelOf(m.layout), ports: this.provisionedCopy(m, mine) });
      this.host.drop(mine);
      if (m.role) this.host.log(`%STACKMGR-4-SWITCH_REMOVED: ${speaker} stack-mgr: Switch ${m.number} has been removed from the stack.`);
    }
    const taken = new Set(stays.flatMap((m) => (m ? [m.number] : [])));
    this.members = next.map(({ layout }, place) => {
      const stay = stays[place];
      if (stay) return stay;
      const number = Array.from({ length: MAX_MEMBER_NUMBER }, (_, k) => k + 1).find((n) => !taken.has(n))!;
      taken.add(number);
      return { place, number, priority: DEFAULT_PRIORITY, on: true, fed: true, cable: false, layout };
    });
    this.members.forEach((m, place) => {
      m.place = place;
      m.cable = cables[place] ?? false;
      const mine = ports.get(m);
      if (mine) {
        for (const p of mine) p.place = place;
        return;
      }
      const waiting = this.provisioned.get(m.number);
      this.provisioned.delete(m.number);
      for (const { name, type } of memberPorts(m.layout, m.number)) {
        const port = this.host.add(name, type, place);
        configurePortLike(port, waiting?.model === modelOf(m.layout) ? waiting.ports.find((w) => w.name === name) : undefined);
      }
      if (boots) this.startBoot(m);
    });
    this.host.sort();
    // A stack whose first switch left keeps the MAC address of the one that leads it now.
    this.macPlace = macOwner && this.members.includes(macOwner) ? macOwner.place : (this.active ?? this.members[0]!).place;
    this.settle();
  }

  /** Sets the cables as they are in the lab. */
  wire(cables: boolean[]): void {
    for (const m of this.members) if (this.members.length > 1) this.plug(m, 2, cables[m.place] ?? false);
  }

  private provisionedCopy(m: StackMember, ports: Interface[]): Interface[] {
    return memberPorts(m.layout, m.number).map(({ name, type }, k) => {
      const spare = this.host.spare(name, type);
      configurePortLike(spare, ports[k]);
      return spare;
    });
  }

  // ---------------------------------------------------------------- numbers and provisioning

  /** Takes up the number a member was given. One in use goes to the lowest free number instead. */
  private renumber(m: StackMember): void {
    const want = m.next;
    m.next = undefined;
    const taken = new Set(this.members.filter((x) => x !== m).map((x) => x.number));
    let number = want ?? m.number;
    if (taken.has(number)) number = Array.from({ length: MAX_MEMBER_NUMBER }, (_, k) => k + 1).find((n) => !taken.has(n))!;
    if (number === m.number) return;
    // Settings belong to the number: the old one keeps them, provisioned, and the new one's apply.
    const ports = this.portsOf(m);
    const old = this.provisionedCopy(m, ports);
    const waiting = this.provisioned.get(number);
    this.provisioned.delete(number);
    this.provisioned.set(m.number, { model: modelOf(m.layout), ports: old });
    this.rename(m, number);
    for (const p of ports) configurePortLike(p, waiting?.ports.find((w) => w.name === p.name));
    this.host.changed(ports);
  }

  private rename(m: StackMember, number: number): void {
    m.number = number;
    const names = memberPorts(m.layout, number);
    this.portsOf(m).forEach((p, k) => (p.name = names[k]!.name));
  }

  provision(number: number, model: string): void {
    const type = model.toLowerCase();
    const here = this.members.find((m) => m.number === number);
    if (here) {
      if (modelOf(here.layout) !== type) throw new Error(`Switch ${number} is present as ${modelOf(here.layout)}, so it cannot be provisioned as ${type}`);
      return;
    }
    const layout = STACK_MODELS[type];
    if (!layout) throw new Error(`Unknown switch type ${model}. Types: ${Object.keys(STACK_MODELS).join(', ')}`);
    if (this.provisioned.get(number)?.model === type) return;
    this.provisioned.set(number, { model: type, ports: memberPorts(layout, number).map((p) => this.host.spare(p.name, p.type)) });
  }

  unprovision(number: number): void {
    if (this.members.some((m) => m.number === number)) throw new Error(`Switch ${number} is present, so its provisioning cannot be removed`);
    this.provisioned.delete(number);
  }

  /** A port of a switch that is not here. */
  provisionedPort(name: string): Interface | undefined {
    const wanted = normaliseIfName(name);
    for (const { ports } of this.provisioned.values()) {
      const found = ports.find((p) => normaliseIfName(p.name) === wanted);
      if (found) return found;
    }
    return undefined;
  }

  /** The physical ports by member number, those of absent members included, as the configuration lists them. */
  configuredPorts(): Interface[] {
    const all: [number, Interface[]][] = [...this.members.map((m): [number, Interface[]] => [m.number, this.portsOf(m)]), ...[...this.provisioned].map(([n, p]): [number, Interface[]] => [n, p.ports])];
    return all.sort(([a], [b]) => a - b).flatMap(([, ports]) => ports);
  }

  config(): string[] {
    const models: [number, string][] = [...this.members.map((m): [number, string] => [m.number, modelOf(m.layout)]), ...[...this.provisioned].map(([n, p]): [number, string] => [n, p.model])];
    return [
      ...models.sort(([a], [b]) => a - b).map(([n, model]) => `switch ${n} provision ${model}`),
      ...(this.macTimer === 0 ? [] : [this.macTimer === undefined ? 'no stack-mac persistent timer' : `stack-mac persistent timer ${this.macTimer}`]),
    ];
  }

  // ---------------------------------------------------------------- saving

  save(): SavedMember[] {
    return this.members.map((m) => ({
      number: m.number,
      priority: m.priority,
      ...(m.next !== undefined ? { next: m.next } : {}),
      ...(m.on ? {} : { off: true }),
      ...(m.cable ? {} : { cut: true }),
      ...(m.role === 'Active' ? { active: true } : {}),
      ...(this.host.halfOf(m) ? { apart: this.host.halfOf(m)! } : {}),
    }));
  }

  /** Puts saved members back. After a reload of the whole stack nobody is active yet, and new numbers count. */
  restore(saved: SavedMember[], booting = false): void {
    if (saved.length !== this.members.length) return;
    const ok = (n: unknown, max: number): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= max;
    const taken = new Set<number>();
    saved.forEach((s, k) => {
      const m = this.members[k]!;
      const wanted = (booting ? s.next : undefined) ?? s.number;
      const number = ok(wanted, MAX_MEMBER_NUMBER) && !taken.has(wanted) ? wanted : Array.from({ length: MAX_MEMBER_NUMBER }, (_, i) => i + 1).find((n) => !taken.has(n))!;
      taken.add(number);
      this.rename(m, number);
      m.priority = ok(s.priority, 15) ? s.priority : DEFAULT_PRIORITY;
      m.next = !booting && ok(s.next, MAX_MEMBER_NUMBER) ? s.next : undefined;
      m.on = !s.off;
      m.cable = !s.cut;
      m.own = s.apart && Array.isArray(s.apart.vlans) ? s.apart : undefined;
    });
    if (this.members.every((m) => !m.on)) this.members[0]!.on = true;
    const active = booting ? undefined : this.members[saved.findIndex((s) => s.active)];
    this.boot(active);
  }
}
