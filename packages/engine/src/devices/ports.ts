import type { Interface } from './device';

/** What a port takes: an RJ45 plug, or an optical module or direct attach cable in a cage. */
export type PortType = 'ge' | 'sfp' | 'sfp+' | 'sfp28' | 'qsfp28';
export type Cage = Exclude<PortType, 'ge'>;
export type FiberMode = 'mm' | 'sm';
/** What a module joins: a kind of fiber, or `t` for twisted pair, the module with an RJ45 socket. */
export type ModuleMedia = FiberMode | 't';
/** The modules on offer: one for each kind of cable, and `er` (40 km) and `zr` (80 km) for long runs of single mode. */
export type ModuleGrade = ModuleMedia | 'er' | 'zr';
/** A module in a cage: its kind, and its rate when that is lower than the cage's (`mm@1000` in a 10G cage). */
export type Optic = ModuleGrade | `${ModuleGrade}@${number}`;

export interface Transceiver {
  type: string;
  grade: ModuleGrade;
  fiber: ModuleMedia;
  /** nm; 0 on copper. */
  wavelength: number;
  mbps: number;
}

export const PORT_TYPES: Record<PortType, { prefix: string; short: string; mbps: number; label: string }> = {
  ge: { prefix: 'GigabitEthernet', short: 'Gi', mbps: 1_000, label: 'RJ45 1G' },
  sfp: { prefix: 'GigabitEthernet', short: 'Gi', mbps: 1_000, label: 'SFP 1G' },
  'sfp+': { prefix: 'TenGigabitEthernet', short: 'Te', mbps: 10_000, label: 'SFP+ 10G' },
  sfp28: { prefix: 'TwentyFiveGigE', short: 'Twe', mbps: 25_000, label: 'SFP28 25G' },
  qsfp28: { prefix: 'HundredGigE', short: 'Hu', mbps: 100_000, label: 'QSFP28 100G' },
};

/**
 * Rates of the modules each cage takes, its own first: a 10G cage also takes a 1G module. Below 40G a
 * QSFP28 cage holds the small module in an adapter (QSA).
 */
export const CAGE_RATES: Record<Cage, number[]> = { sfp: [1_000], 'sfp+': [10_000, 1_000], sfp28: [25_000, 10_000, 1_000], qsfp28: [100_000, 40_000, 25_000, 10_000, 1_000] };

const GRADES = ['mm', 'sm', 'er', 'zr', 't'] as const;
const MODULES: Record<number, Partial<Record<ModuleGrade, [type: string, wavelength: number]>>> = {
  1_000: { mm: ['1000BASE-SX', 850], sm: ['1000BASE-LX', 1310], er: ['1000BASE-EX', 1310], zr: ['1000BASE-ZX', 1550], t: ['1000BASE-T', 0] },
  10_000: { mm: ['10GBASE-SR', 850], sm: ['10GBASE-LR', 1310], er: ['10GBASE-ER', 1550], zr: ['10GBASE-ZR', 1550], t: ['10GBASE-T', 0] },
  25_000: { mm: ['25GBASE-SR', 850], sm: ['25GBASE-LR', 1310] },
  40_000: { mm: ['40GBASE-SR4', 850], sm: ['40GBASE-LR4', 1310], er: ['40GBASE-ER4', 1310] },
  100_000: { mm: ['100GBASE-SR4', 850], sm: ['100GBASE-LR4', 1310], er: ['100GBASE-ER4L', 1310] },
};

export const cageOf = (i: Interface): Cage | undefined => (i.media === 'fiber' ? (i.cage ?? 'sfp') : undefined);
const isQuad = (c: Cage) => c === 'qsfp28';
/** Whether a port takes an RJ45 plug: a socket of its own, or a copper module in its cage. */
export const isCopper = (i: Interface): boolean => i.media === 'copper' || i.transceiver?.fiber === 't';
/** Whether the same direct attach cable goes into both cages. */
export const sameFormFactor = (a: Cage, b: Cage): boolean => isQuad(a) === isQuad(b);

/** Every module that fits a cage. */
export function opticsFor(cage: Cage): { optic: Optic; module: Transceiver }[] {
  return CAGE_RATES[cage].flatMap((mbps, k) => GRADES.filter((m) => MODULES[mbps]![m]).map((m) => ({ optic: (k ? `${m}@${mbps}` : m) as Optic, module: moduleOf(mbps, m) })));
}

function moduleOf(mbps: number, grade: ModuleGrade): Transceiver {
  const made = MODULES[mbps]?.[grade];
  if (!made) throw new Error(`There is no ${mbps / 1000}G module ${grade === 't' ? 'with an RJ45 socket' : `for ${grade === 'zr' ? 80 : 40} km`}`);
  return { type: made[0], grade, fiber: grade === 'er' || grade === 'zr' ? 'sm' : grade, wavelength: made[1], mbps };
}

export function isOptic(text: unknown): text is Optic {
  return typeof text === 'string' && /^(mm|sm|er|zr|t)(@\d{4,6})?$/.test(text);
}

/** Puts an optical module in a cage, or takes it out. */
export function fitOptic(port: Interface, optic?: Optic): void {
  const cage = cageOf(port);
  if (!cage) throw new Error('SFP requires an optical port');
  if (!optic) return void (port.transceiver = undefined);
  const [grade, rate] = optic.split('@') as [ModuleGrade, string | undefined];
  const mbps = rate ? Number(rate) : CAGE_RATES[cage][0]!;
  if (!CAGE_RATES[cage].includes(mbps)) throw new Error(`${PORT_TYPES[cage].label} does not take a ${mbps / 1000}G module`);
  port.transceiver = moduleOf(mbps, grade);
}

/** How the module in a cage is written down. */
export function opticOf(port: Interface): Optic | undefined {
  const [cage, t] = [cageOf(port), port.transceiver];
  if (!cage || !t) return undefined;
  return t.mbps === CAGE_RATES[cage][0] ? t.grade : `${t.grade}@${t.mbps}`;
}

/** Puts a module with an RJ45 socket in a cage, so that it takes the same cable as any copper port. */
export function fitCopper(port: Interface): void {
  if (!isCopper(port)) fitOptic(port, cageOf(port) === 'sfp' ? 't' : 't@1000');
}

/** The fastest rate two cages have in common, for modules bought as a pair. */
export function commonRate(a: Cage, b: Cage): number | undefined {
  return CAGE_RATES[a].find((r) => CAGE_RATES[b].includes(r));
}

/** Fits both ends of a fiber with modules that talk to each other. False when no pair does. */
export function fitPair(a: Interface, b: Interface, fiber: FiberMode): boolean {
  const [ca, cb] = [cageOf(a), cageOf(b)];
  const rate = ca && cb && commonRate(ca, cb);
  if (!rate) return false;
  for (const i of [a, b]) fitOptic(i, `${fiber}@${rate}`);
  return true;
}

// ---------------------------------------------------------------- layouts

/** A number of ports of the model everyone knows, or a layout such as `8ge+4sfp++2qsfp28`. */
export type PortPlan = number | string;
export interface PortGroup {
  count: number;
  type: PortType;
}
type Family = 'router' | 'firewall' | 'switch';

const KNOWN: Record<Family, Record<number, string>> = {
  router: { 5: '3ge+2sfp' },
  firewall: { 16: '12ge+4sfp' },
  switch: { 26: '24ge+2sfp', 52: '48ge+4sfp' },
};
const MAX_LAYOUT_PORTS = 64;

export function parseLayout(family: Family, plan: PortPlan): PortGroup[] {
  const text = typeof plan === 'number' ? (KNOWN[family][plan] ?? `${plan}ge`) : plan;
  const groups: PortGroup[] = [];
  // `+` also ends the name of SFP+, so groups are read off the front rather than split.
  for (let rest = text; rest; ) {
    const m = /^(\d{1,2})(qsfp28|sfp28|sfp\+|sfp|ge)(?:\+(?=\d)|$)/.exec(rest);
    if (!m) throw new Error(`Unknown port layout ${text}`);
    groups.push({ count: Number(m[1]), type: m[2] as PortType });
    rest = rest.slice(m[0].length);
  }
  const total = groups.reduce((n, g) => n + g.count, 0);
  if (total > MAX_LAYOUT_PORTS) throw new Error(`A device has at most ${MAX_LAYOUT_PORTS} ports`);
  return groups;
}

export const typeOfPort = (i: Interface): PortType => cageOf(i) ?? 'ge';

export function layoutOf(ports: Interface[]): string {
  // The members of a stack each have their own, with `|` in between.
  const places = new Set(ports.map((p) => p.place));
  if (places.size > 1) return [...places].map((k) => plainLayout(ports.filter((p) => p.place === k))).join('|');
  const plain = plainLayout(ports);
  // A stackable switch that is still alone.
  return ports[0]?.place === undefined ? plain : `${plain}|`;
}

function plainLayout(ports: Interface[]): string {
  const groups: PortGroup[] = [];
  for (const p of ports) {
    const type = typeOfPort(p);
    const last = groups.at(-1);
    if (last?.type === type) last.count++;
    else groups.push({ count: 1, type });
  }
  return groups.map((g) => `${g.count}${g.type}`).join('+');
}

/** The ports of a layout by name. Numbers run on across types, so no two ports share one. */
export function portNames(groups: PortGroup[], first: number): { name: string; type: PortType }[] {
  return groups.flatMap((g) => Array.from({ length: g.count }, () => g.type)).map((type, k) => ({ name: `${PORT_TYPES[type].prefix}0/${first + k}`, type }));
}

/** Makes a port the type its name says. */
export function setPortType(port: Interface, type: PortType): void {
  port.media = type === 'ge' ? 'copper' : 'fiber';
  port.cage = type === 'ge' ? undefined : type;
}

/** The rate of a port with a cage: its module's, the slower end's over a direct attach cable, or its own. */
export function cageMbps(i: Interface): number {
  const own = PORT_TYPES[cageOf(i)!].mbps;
  const peer = i.link && (i.link.a === i ? i.link.b : i.link.a);
  if (i.transceiver) {
    const { mbps, fiber } = i.transceiver;
    // Over copper both ends settle on what the slower one can do.
    if (fiber !== 't' || !peer || !isCopper(peer)) return mbps;
    return Math.min(mbps, peer.transceiver?.mbps ?? peer.speed ?? 1_000);
  }
  const far = i.link?.cable === 'sfp-dac' ? peer : undefined;
  const other = far && cageOf(far);
  return other ? Math.min(own, PORT_TYPES[other].mbps) : own;
}

/** The layout a plain port count stands for. */
export const layoutText = (family: Family, plan: PortPlan): string => parseLayout(family, plan).map((g) => `${g.count}${g.type}`).join('+');
