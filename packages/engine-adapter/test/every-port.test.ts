import { describe, expect, it } from 'vitest';
import type { DomainCommand, PhysicalTopology, PortRef } from '@ccna-sim/contracts';
import { DEVICE_PROFILES, portsOf } from '@ccna-sim/device-catalog';
import { CAGE_RATES as ENGINE_RATES, portSpeedMbps } from '@ccna-sim/engine';
import { CAGE_RATES, cableTargets, createEmptyPhysicalTopology, planCable, planReplug, reducePhysicalCommand } from '@ccna-sim/lab-domain';
import { EngineAdapter } from '../src';

function lab() {
  const adapter = new EngineAdapter();
  let state: PhysicalTopology = createEmptyPhysicalTopology();
  const run = (...commands: DomainCommand[]) => {
    for (const command of commands) {
      const res = reducePhysicalCommand(state, command);
      if (!res.ok) throw new Error(`${command.type}: ${res.error.message}`);
      state = res.state;
    }
    const done = adapter.reconcile(state);
    if (!done.ok) throw new Error(done.message);
  };
  return { adapter, run, state: () => state, set: (s: PhysicalTopology) => (state = s) };
}

/** One port of each sort of every model in the catalogue. */
const kinds = DEVICE_PROFILES.flatMap((profile) => {
  const seen = new Set<string>();
  return profile.ports.flatMap((port) => {
    const sort = `${port.connector}/${port.cage ?? ''}`;
    if ((port.role !== 'network' && port.role !== 'passive') || !port.supported || seen.has(sort)) return [];
    seen.add(sort);
    return [{ profileId: profile.id, portId: port.id, passive: port.role === 'passive' }];
  });
});

describe('every data port of the catalogue', () => {
  it('knows the same cage rates as the engine', () => expect(CAGE_RATES).toEqual(ENGINE_RATES));

  it('has something to plug into on every model that has a network', () => {
    const wireless = new Set(['generic-ap']);
    const without = DEVICE_PROFILES.filter((p) => p.engineFactoryKey && !kinds.some((k) => k.profileId === p.id) && !wireless.has(p.id));
    expect(without.map((p) => p.id)).toEqual([]);
  });

  it('joins every other, and the link comes up', () => {
    const bad: string[] = [];
    // One lab with two of each model; each pair is plugged, looked at, and unplugged.
    const { adapter, run, state } = lab();
    const models = [...new Set(kinds.map((k) => k.profileId))];
    for (const profileId of models)
      for (const side of ['a', 'b']) run({ type: 'device.create', deviceId: `${side}-${profileId}`, hostname: `${side}-${profileId}`.slice(0, 40), profileId });
    for (const dev of adapter.topology.devices.values()) for (const i of dev.interfaces) i.adminUp = true;
    const empty = state();
    kinds.forEach((x, i) =>
      kinds.slice(i).forEach((y) => {
        const a: PortRef = { deviceId: `a-${x.profileId}`, portId: x.portId };
        const b: PortRef = { deviceId: `b-${y.profileId}`, portId: y.portId };
        const name = `${x.profileId}:${x.portId} – ${y.profileId}:${y.portId}`;
        const plan = planCable(empty, a, b, 'probe');
        if (!plan.ok) return bad.push(`${name}: ${plan.error.message}`);
        let next = empty;
        for (const command of plan.commands) {
          const res = reducePhysicalCommand(next, command);
          if (!res.ok) return bad.push(`${name}: ${res.error.message}`);
          next = res.state;
        }
        const done = adapter.reconcile(next);
        if (!done.ok) return bad.push(`${name}: ${done.message}`);
        if (!x.passive && !y.passive) {
          const link = adapter.topology.links[0];
          if (!link?.a.isUp || !link.b.isUp) bad.push(`${name}: ${plan.media} stays down`);
          if (link && portSpeedMbps(link.a) !== portSpeedMbps(link.b)) bad.push(`${name}: ${portSpeedMbps(link.a)} against ${portSpeedMbps(link.b)}`);
        }
        return adapter.reconcile(empty);
      }),
    );

    expect(bad).toEqual([]);
    expect(kinds.length).toBeGreaterThan(20);
  }, 60_000);

  it('is offered as a target while a cable is held', () => {
    const { run, state } = lab();
    const models = [...new Set(kinds.map((k) => k.profileId))];
    for (const profileId of models) run({ type: 'device.create', deviceId: profileId, hostname: profileId.slice(0, 40), profileId });
    for (const from of kinds) {
      const targets = cableTargets(state(), { deviceId: from.profileId, portId: from.portId });
      const missing = kinds.filter((k) => k.profileId !== from.profileId && !targets.has(`${k.profileId}::${k.portId}`));
      expect(missing, from.profileId + from.portId).toEqual([]);
    }
  }, 60_000);
});

describe('expansion modules in the engine', () => {
  it('fits, cables, takes out and puts back, with the configuration of the port kept', () => {
    const { adapter, run, state } = lab();
    run({ type: 'device.create', deviceId: 'sw', hostname: 'SW', profileId: 'generic-switch-24' }, { type: 'device.create', deviceId: 'r', hostname: 'R', profileId: 'generic-router-1u' });
    run({ type: 'device.addModule', deviceId: 'sw', module: '4sfp+' });
    const sw = adapter.getEngineDevice('sw')!;
    expect(sw.interfaces.filter((i) => i.kind === 'physical').slice(-4).map((i) => i.name)).toEqual([27, 28, 29, 30].map((n) => `TenGigabitEthernet0/${n}`));
    const port = sw.interfaces.find((i) => i.name.endsWith('/27'))!;
    port.description = 'to the core';
    const fitted = state();
    run({ type: 'device.removeModule', deviceId: 'sw' });
    expect(sw.interfaces.some((i) => i.name.endsWith('/27'))).toBe(false);
    adapter.reconcile(fitted);
    expect(sw.interfaces.find((i) => i.name.endsWith('/27'))).toBe(port);
    const plan = planCable(fitted, { deviceId: 'r', portId: 'eth0' }, { deviceId: 'sw', portId: 'm1p1' }, 'c');
    expect(plan.ok).toBe(true);
    expect(portsOf(fitted.devices[0]!).at(-1)!.id).toBe('m1p4');
  });

  it('moves a plug from a copper port to a 100G one and back in one step', () => {
    const { run, state } = lab();
    run(
      { type: 'device.create', deviceId: 'pc', profileId: 'generic-pc' },
      { type: 'device.create', deviceId: 'a', profileId: 'generic-switch-24' },
      { type: 'device.create', deviceId: 'b', profileId: 'generic-spine-switch' },
    );
    const first = planCable(state(), { deviceId: 'pc', portId: 'eth0' }, { deviceId: 'a', portId: 'eth0' }, 'c');
    if (first.ok) run({ type: 'batch', commands: first.commands });
    const move = planReplug(state(), 'c', { deviceId: 'a', portId: 'eth0' }, { deviceId: 'b', portId: 'sfp1' });
    expect(move.ok).toBe(true);
    if (move.ok) run({ type: 'batch', commands: move.commands });
    expect(state().cables[0]!.b).toEqual({ deviceId: 'b', portId: 'sfp1' });
    const back = planReplug(state(), 'c', { deviceId: 'b', portId: 'sfp1' }, { deviceId: 'a', portId: 'eth0' });
    expect(back.ok).toBe(true);
  });
});
