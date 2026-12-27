import type { Interface } from '../devices/device';
import { PORT_TYPES, cageOf, isCopper, type ModuleGrade } from '../devices/ports';
import type { LinkConditions } from './latency';
import type { CableType } from './topology';

/**
 * What a run of cable does to the signal: how much light leaves one module, what the glass, the
 * connectors and the splices take, and whether the module at the far end still reads the rest.
 * Power figures and distances are those of Cisco's transceiver data sheets; the losses per kilometre,
 * connector and splice are the "normal" column of Cisco TAC document 27042, and those of TIA-568 for multimode.
 */
export interface OpticSpecs {
  /** dBm, per lane where a module has four. */
  tx: readonly [min: number, max: number];
  rx: readonly [min: number, max: number];
  /** What the data sheet promises, in metres (OM3 for multimode). */
  reachM: number;
}

const SPECS: Record<string, OpticSpecs> = {
  '1000BASE-SX': { tx: [-9.5, -3], rx: [-17, 0], reachM: 1_000 },
  '1000BASE-LX': { tx: [-9.5, -3], rx: [-20, -3], reachM: 10_000 },
  '1000BASE-EX': { tx: [-1, 3], rx: [-22, 1], reachM: 40_000 },
  '1000BASE-ZX': { tx: [0, 5], rx: [-23, -3], reachM: 70_000 },
  '10GBASE-SR': { tx: [-7.3, -1.2], rx: [-9.9, -1], reachM: 300 },
  '10GBASE-LR': { tx: [-8.2, 0.5], rx: [-14.4, 0.5], reachM: 10_000 },
  '10GBASE-ER': { tx: [-4.7, 4], rx: [-15.8, -1], reachM: 40_000 },
  '10GBASE-ZR': { tx: [0, 4], rx: [-24, -7], reachM: 80_000 },
  '25GBASE-SR': { tx: [-8.4, 2.4], rx: [-10.3, 2.4], reachM: 70 },
  '25GBASE-LR': { tx: [-7, 2], rx: [-13.3, 2], reachM: 10_000 },
  '40GBASE-SR4': { tx: [-7.6, -1], rx: [-9.5, 2.4], reachM: 100 },
  '40GBASE-LR4': { tx: [-7, 2.3], rx: [-13.7, 2.3], reachM: 10_000 },
  '40GBASE-ER4': { tx: [-2.7, 4.5], rx: [-21.2, -4.5], reachM: 40_000 },
  '100GBASE-SR4': { tx: [-8.4, 2.4], rx: [-10.3, 2.4], reachM: 70 },
  '100GBASE-LR4': { tx: [-4.3, 4.5], rx: [-10.6, 4.5], reachM: 10_000 },
  '100GBASE-ER4L': { tx: [-2.5, 6.5], rx: [-20.5, -3.5], reachM: 40_000 },
};
export const opticSpecs = (type: string): OpticSpecs | undefined => SPECS[type];

interface Losses {
  perKm: number;
  connector: number;
  splice: number;
}
const LOSSES: Record<'mm' | 1310 | 1550, Losses> = {
  mm: { perKm: 3, connector: 0.5, splice: 0.3 },
  1310: { perKm: 0.38, connector: 0.6, splice: 0.1 },
  1550: { perKm: 0.22, connector: 0.35, splice: 0.05 },
};
const lossesOf = (fiber: string, wavelength: number): Losses => (fiber === 'mm' ? LOSSES.mm : wavelength >= 1500 ? LOSSES[1550] : LOSSES[1310]);

/** Twisted pair at 100 MHz, where 1000BASE-T is judged: cable and connector loss, and what a channel may lose (TIA-568, Cat 5e). */
const COPPER = { perM: 0.22, connector: 0.4, limit: 24, reachM: 100 } as const;
/** Direct attach cables come up to these lengths: passive ones, and active ones for 10G. */
const DAC_M = { most: 5, active: 10 } as const;
/** A patch cord. */
export const PATCH_M = 3;
/** Spare light TAC advises to keep for bends, repairs and ageing. */
export const SPARE_DB = 3;
/** Closer to the limit than this, some frames arrive broken. */
const EDGE_DB = 1;
export const DARK_DBM = -40;

export interface SignalReport {
  medium: 'fiber' | 'copper' | 'dac';
  lengthM: number;
  reachM: number;
  connectors: number;
  splices: number;
  attenuatorDb: number;
  perKm: number;
  loss: { cable: number; connectors: number; splices: number; attenuator: number; total: number };
  /** Optical: weakest transmitter against the most sensitive the receiver has to be. Copper: what a channel may lose. */
  budget?: number;
  /** What is left of the budget. */
  margin?: number;
  /** Optical: what the module at each end sends and gets, and the range it reads. */
  tx?: [a: number, b: number];
  rx?: [a: number, b: number];
  reads?: readonly [min: number, max: number];
  state: 'ok' | 'thin' | 'errors' | 'down';
  /** `weak`: too little arrives. `strong`: too much. `long`: farther than the medium carries this rate. */
  why?: 'weak' | 'strong' | 'long';
  /** Frames that arrive broken, in percent. */
  errorPct: number;
}

type Run = { a: Interface; b: Interface; cable: CableType; conditions?: LinkConditions };
const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

/** Modules of one type differ a little; the same one always reads the same. */
function sends(port: Interface, spec: OpticSpecs): number {
  const n = [...port.mac].reduce((k, c) => (k * 31 + c.charCodeAt(0)) % 997, 7) / 997;
  return (spec.tx[0] + spec.tx[1]) / 2 + (n - 0.5) * 0.8;
}
/** What a module transmits with its port on. */
export const launchPower = (port: Interface): number | undefined => {
  const spec = port.transceiver && opticSpecs(port.transceiver.type);
  return spec && round(sends(port, spec), 1);
};

/** Frames broken on their way, as the signal nears the limit (0) from `EDGE_DB` above it. */
const broken = (above: number): number => round(Math.min(20, 0.5 * 40 ** (1 - above / EDGE_DB)), 1);

export function signalOf(link: Run): SignalReport | undefined {
  const { a, b, cable, conditions: c } = link;
  const lengthM = c?.cableM ?? PATCH_M;
  const [splices, attenuatorDb] = [c?.splices ?? 0, c?.attenuatorDb ?? 0];
  const connectors = 2 + (c?.couplers ?? 0);
  if (cable === 'sfp-dac') {
    const slow = [a, b].every((p) => cageOf(p) && PORT_TYPES[cageOf(p)!].mbps <= 10_000);
    const reachM = slow ? DAC_M.active : DAC_M.most;
    const down = lengthM > reachM;
    return { medium: 'dac', lengthM, reachM, connectors: 2, splices: 0, attenuatorDb: 0, perKm: 0, loss: { cable: 0, connectors: 0, splices: 0, attenuator: 0, total: 0 }, state: down ? 'down' : 'ok', ...(down ? { why: 'long' as const } : {}), errorPct: 0 };
  }
  if (cable === 'straight' || cable === 'crossover') {
    if (!isCopper(a) || !isCopper(b)) return undefined;
    const loss = { cable: round(COPPER.perM * lengthM), connectors: round(COPPER.connector * connectors), splices: 0, attenuator: 0, total: 0 };
    loss.total = round(loss.cable + loss.connectors);
    const margin = round(COPPER.limit - loss.total);
    const long = lengthM > COPPER.reachM;
    // Past 100 m the echo and the timing suffer as well; by half as much again nothing links up.
    const state = margin < -8 ? 'down' : margin < 0 || long ? 'errors' : 'ok';
    return { medium: 'copper', lengthM, reachM: COPPER.reachM, connectors, splices: 0, attenuatorDb: 0, perKm: COPPER.perM * 1000, loss, budget: COPPER.limit, margin, state, ...(state === 'ok' ? {} : { why: 'long' as const }), errorPct: state === 'errors' ? broken(Math.min(EDGE_DB, margin / 4)) : 0 };
  }
  const [ta, tb] = [a.transceiver, b.transceiver];
  const [sa, sb] = [ta && opticSpecs(ta.type), tb && opticSpecs(tb.type)];
  if (!ta || !tb || !sa || !sb || ta.type !== tb.type) return undefined;
  const l = lossesOf(ta.fiber, ta.wavelength);
  const loss = { cable: round((l.perKm * lengthM) / 1000), connectors: round(l.connector * connectors), splices: round(l.splice * splices), attenuator: attenuatorDb, total: 0 };
  loss.total = round(loss.cable + loss.connectors + loss.splices + loss.attenuator);
  const tx: [number, number] = [round(sends(a, sa), 1), round(sends(b, sb), 1)];
  const rx: [number, number] = [round(tx[1] - loss.total, 1), round(tx[0] - loss.total, 1)];
  const reads = sa.rx;
  const budget = round(sa.tx[0] - reads[0], 1);
  const margin = round(budget - loss.total);
  const [least, most] = [Math.min(...rx), Math.max(...rx)];
  const report = { medium: 'fiber' as const, lengthM, reachM: sa.reachM, connectors, splices, attenuatorDb, perKm: l.perKm, loss, budget, margin, tx, rx, reads };
  if (least < reads[0]) return { ...report, state: 'down', why: 'weak', errorPct: 0 };
  if (most > reads[1]) return { ...report, state: 'down', why: 'strong', errorPct: 0 };
  // Multimode carries the light farther than it keeps the bits apart, so its distance is a limit of its own.
  const stretch = lengthM / sa.reachM;
  const most1 = ta.fiber === 'mm' ? 1.3 : 2;
  if (stretch > most1) return { ...report, state: 'down', why: 'long', errorPct: 0 };
  if (least - reads[0] < EDGE_DB) return { ...report, state: 'errors', why: 'weak', errorPct: broken(least - reads[0]) };
  if (ta.fiber === 'mm' && stretch > 1) return { ...report, state: 'errors', why: 'long', errorPct: broken((most1 - stretch) / (most1 - 1)) };
  // Works with these two modules, though not with every pair the data sheet allows.
  const risky = sa.tx[1] - loss.total > reads[1];
  if (margin < SPARE_DB || stretch > 1 || risky) return { ...report, state: 'thin', why: risky ? 'strong' : stretch > 1 ? 'long' : 'weak', errorPct: 0 };
  return { ...report, state: 'ok', errorPct: 0 };
}

/** Long-haul modules blind each other over a patch cord, so those are judged even when nobody gave the cable a length. */
const HOT: readonly ModuleGrade[] = ['er', 'zr'];
const measured = (link: Run): boolean => {
  const c = link.conditions;
  return Boolean(c && (c.cableM || c.couplers || c.splices || c.attenuatorDb)) || (link.a.transceiver !== undefined && HOT.includes(link.a.transceiver.grade));
};
/** The signal where it can matter: cheap for the patch cords most cables are. */
const judged = (link: Run): SignalReport | undefined => (measured(link) ? signalOf(link) : undefined);

/** Why the ports at the ends of a cable do not link up, if it is the signal. */
export function signalFault(link: Run): string | undefined {
  const s = judged(link);
  if (s?.state !== 'down') return undefined;
  if (s.medium === 'dac') return `No direct attach cable is ${s.lengthM} m long (${s.reachM} m at most)`;
  if (s.medium === 'copper') return `Cable too long: ${s.lengthM} m (${s.reachM} m at most)`;
  if (s.why === 'strong') return `Receiver overload: ${Math.max(...s.rx!)} dBm (${s.reads![1]} dBm at most)`;
  if (s.why === 'weak') return `Loss of light: ${Math.min(...s.rx!)} dBm (${s.reads![0]} dBm at least)`;
  return `Fiber too long for ${link.a.transceiver!.type}: ${s.lengthM} m (${s.reachM} m)`;
}

/** Share of the frames that arrive broken, in percent. */
export const signalErrors = (link: Run): number => judged(link)?.errorPct ?? 0;
