import { describe, expect, it } from 'vitest';
import type { DomainCommand, PhysicalTopology } from '@ccna-sim/contracts';
import { BENCH, benchLayout, createEmptyPhysicalTopology, externalDeviceWorldPositionMm, planStand, portWorldAnchorMm, reducePhysicalCommand, rowsOf, standsOf } from '../src';

const reduce = (state: PhysicalTopology, ...commands: DomainCommand[]) =>
  commands.reduce((now, c) => {
    const res = reducePhysicalCommand(now, c);
    if (!res.ok) throw new Error(`${c.type}: ${res.error.code} ${res.error.message}`);
    return res.state;
  }, state);
const code = (state: PhysicalTopology, c: DomainCommand) => {
  const res = reducePhysicalCommand(state, c);
  return res.ok ? undefined : res.error.code;
};
const add = (deviceId: string, profileId = 'generic-switch-stackable'): DomainCommand => ({ type: 'device.create', deviceId, profileId });
const pile = (deviceId: string, onto: string): DomainCommand => ({ type: 'stand.pile', deviceId, onto });
const rows = (s: PhysicalTopology) => standsOf(s).flatMap(rowsOf);

describe('switches on top of each other', () => {
  const four = reduce(createEmptyPhysicalTopology(), add('a'), add('b'), add('c'), add('r', 'generic-router-1u'), add('pc', 'generic-pc'));

  it('stand at one place of the desk, each on the one below', () => {
    const s = reduce(four, pile('b', 'a'), pile('r', 'b'));
    expect(rows(s)).toContainEqual(['a', 'b', 'r']);
    const at = ['a', 'b', 'r'].map((id) => externalDeviceWorldPositionMm(s, id));
    expect(new Set(at.map((p) => `${p[0]},${p[2]}`)).size).toBe(1);
    expect(at[1]![1] - at[0]![1]).toBeCloseTo(46.65, 1);
    expect(at[2]![1] - at[1]![1]).toBeCloseTo(46.65, 1);
    // Nobody else stands there, and the pile takes one place.
    const spots = [...benchLayout(s).slots].filter(([, v]) => !v.level).map(([, v]) => `${v.desk}/${v.tier}/${v.column}`);
    expect(new Set(spots).size).toBe(spots.length);
    expect(spots).toHaveLength(3);
  });

  it('go in between when put on one in the middle', () => {
    expect(rows(reduce(four, pile('b', 'a'), pile('c', 'a')))).toContainEqual(['a', 'c', 'b']);
  });

  it('are lifted with everything on top of them', () => {
    const s = reduce(four, pile('b', 'a'), pile('c', 'b'));
    const desk = standsOf(s)[0]!.id;
    expect(rows(reduce(s, { type: 'stand.put', deviceId: 'b', standId: desk, place: 0 }))[0]).toEqual(['b', 'c']);
    expect(rows(reduce(s, pile('b', 'r')))).toContainEqual(['r', 'b', 'c']);
    expect(code(s, pile('a', 'c'))).toBe('VALIDATION_ERROR');
    const plan = planStand(s, 'c', desk, 0);
    expect(plan.ok && plan.commands).toEqual([{ type: 'stand.put', deviceId: 'c', standId: desk, place: 0 }]);
  });

  it('can be taken out one at a time, and close the gap when one leaves', () => {
    const s = reduce(four, pile('b', 'a'), pile('c', 'b'));
    const out = rows(reduce(s, { type: 'stand.unpile', deviceId: 'b' }));
    expect(out).toContainEqual(['a', 'c']);
    expect(out).toContainEqual(['b']);
    expect(rows(reduce(s, { type: 'device.remove', deviceId: 'a' }))).toContainEqual(['b', 'c']);
    expect(code(s, { type: 'stand.unpile', deviceId: 'r' })).toBe('VALIDATION_ERROR');
  });

  it('only with flat machines, and not up to the next shelf', () => {
    expect(code(four, pile('pc', 'a'))).toBe('NOT_PILEABLE');
    expect(code(four, pile('a', 'pc'))).toBe('NOT_PILEABLE');
    let s = createEmptyPhysicalTopology();
    for (let i = 0; i < 9; i++) s = reduce(s, add(`s${i}`));
    for (let i = 1; i < 8; i++) s = reduce(s, pile(`s${i}`, `s${i - 1}`));
    const top = externalDeviceWorldPositionMm(s, 's7')[1] + 22;
    expect(top).toBeLessThan(BENCH.surfaceMm + BENCH.tierMm - BENCH.boardMm - 60);
    expect(code(s, pile('s8', 's7'))).toBe('PILE_TOO_HIGH');
  });

  it('are joined at the back by a short stack cable in a bow', () => {
    const s = reduce(four, pile('b', 'a'), { type: 'cable.connect', cableId: 'k', a: { deviceId: 'a', portId: 'stack2' }, b: { deviceId: 'b', portId: 'stack1' }, media: 'stack' });
    const way = s.cables[0]!.routeWaypoints;
    const from = portWorldAnchorMm(s, s.cables[0]!.a)!.positionMm;
    expect(way.length).toBeGreaterThanOrEqual(5);
    // Behind the switches, and close to them.
    for (const p of way) expect(p[2]).toBeLessThanOrEqual(from[2] + 0.1);
    for (const p of way) expect(from[2] - p[2]).toBeLessThan(150);
    expect(s.devices.find((d) => d.id === 'a')!.stackLead).toBe(true);
    expect(code(s, { type: 'cable.setConditions', cableId: 'k', conditions: { cableM: 5 } })).toBe('WRONG_MEDIA');
  });
});
