import type { CableMedia, CageType, OpticSpec, PhysicalDevice, PortSpec } from '@ccna-sim/contracts';

/** Rates of the modules each cage takes, its own first. The engine has the same table; a test in engine-adapter compares them. */
export const CAGE_RATES: Record<CageType, number[]> = {
  sfp: [1_000],
  'sfp+': [10_000, 1_000],
  sfp28: [25_000, 10_000, 1_000],
  qsfp28: [100_000, 40_000, 25_000, 10_000, 1_000],
};

export type Joint = 'mm' | 'sm' | 't';

export const cageOfPort = (p: PortSpec): CageType | undefined => (p.connector === 'sfp' ? (p.cage ?? 'sfp') : undefined);
export const opticIn = (d: PhysicalDevice, p: PortSpec): OpticSpec | undefined => (cageOfPort(p) ? d.optics?.[p.id] : undefined);
export const jointOf = (o: OpticSpec): Joint => o.split('@')[0] as Joint;
export const rateOf = (o: OpticSpec, cage: CageType): number => Number(o.split('@')[1] ?? CAGE_RATES[cage][0]);

/** The module of a kind and rate as a cage names it. Copper modules stop at 10G. */
export function moduleFor(cage: CageType, joint: Joint, mbps: number): OpticSpec | undefined {
  if (!CAGE_RATES[cage].includes(mbps) || (joint === 't' && mbps > 10_000)) return undefined;
  return mbps === CAGE_RATES[cage][0] ? joint : `${joint}@${mbps}`;
}

const isQuad = (c: CageType) => c === 'qsfp28';
export const sameCageSize = (a: CageType, b: CageType) => isQuad(a) === isQuad(b);

/** The cables that go into a port as it is now: a copper module makes a cage an RJ45 socket. */
export function mediaNow(d: PhysicalDevice, p: PortSpec): CableMedia[] {
  const optic = opticIn(d, p);
  return optic && jointOf(optic) === 't' ? ['copper-straight', 'copper-crossover'] : p.media;
}

/** The cables a port can take once the right module is in. */
export const mediaEver = (p: PortSpec): CableMedia[] => (cageOfPort(p) ? [...p.media, 'copper-straight', 'copper-crossover'] : p.media);
