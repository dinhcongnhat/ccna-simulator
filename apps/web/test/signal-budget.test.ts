import { describe, expect, it } from 'vitest';
import { Switch, Topology, fitOptic, linkConditions, opticsFor, signalOf, type CableType, type LinkConditions, type Optic } from '@ccna-sim/engine';
import { conditionsLabel } from '../src/components/LinkConditionsForm';
import { opticLabel } from '../src/components/OpticSelect';
import { metres, verdict } from '../src/components/SignalBudget';

function told(optic: Optic | undefined, cable: CableType, conditions: LinkConditions, vi = true): string {
  const net = new Topology();
  const [a, b] = ['A', 'B'].map((n) => net.add(new Switch(n, '1ge+1sfp+')).ports.at(optic ? -1 : 0)!) as [Switch['ports'][0], Switch['ports'][0]];
  if (optic) for (const p of [a, b]) fitOptic(p, optic);
  const link = net.connect(a, b, cable);
  link.conditions = linkConditions(conditions);
  return verdict(signalOf(link)!, vi);
}

describe('what is said about the loss of a cable', () => {
  it('names the fault and the way out of it', () => {
    expect(told('sm', 'fiber-sm', { cableM: 2_000 })).toBe('Tín hiệu tốt');
    expect(told('sm', 'fiber-sm', { cableM: 60_000 })).toContain('ER, ZR');
    expect(told('zr', 'fiber-sm', { cableM: 5 })).toContain('suy hao');
    expect(told('zr', 'fiber-sm', { cableM: 5, attenuatorDb: 15 })).not.toContain('Mất link');
    expect(told(undefined, 'crossover', { cableM: 90 }, false)).toBe('Good signal');
    expect(told(undefined, 'crossover', { cableM: 200 })).toBe('Mất link: dài quá 100 m');
  });

  it('writes lengths and modules the short way', () => {
    expect([metres(90, true), metres(12_500, true), metres(12_500, false)]).toEqual(['90 m', '12,5 km', '12.5 km']);
    expect(conditionsLabel({ cableM: 2_000, attenuatorDb: 5 })).toBe('2 km, −5 dB');
    const labels = opticsFor('sfp+').map(({ module }) => opticLabel(module, false));
    expect(labels).toContain('10GBASE-LR · SM · 10 km');
    expect(labels).toContain('10GBASE-ER · SM · 40 km');
    expect(labels.every((l) => / k?m$/.test(l))).toBe(true);
  });
});
