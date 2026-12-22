import { it, expect } from 'vitest';
import { createEmptyPhysicalTopology, reducePhysicalCommand } from '@ccna-sim/lab-domain';
import type { DomainCommand } from '@ccna-sim/contracts';
import { EngineAdapter } from '../src';

it('reconciles module changes on an existing fiber path without unplugging it', () => {
  const adapter = new EngineAdapter();
  let state = createEmptyPhysicalTopology();
  function run(command: DomainCommand) {
    const result = reducePhysicalCommand(state, command);
    if (!result.ok) throw new Error(result.error.message);
    state = result.state;
    expect(adapter.reconcile(state).ok).toBe(true);
  }
  for (const id of ['a', 'b']) {
    run({ type: 'device.create', deviceId: id, hostname: id, profileId: 'generic-switch-24' });
    run({ type: 'device.optic', deviceId: id, portId: 'sfp1', fiber: 'sm' });
  }
  run({
    type: 'cable.connect',
    cableId: 'f1',
    media: 'fiber-sm',
    a: { deviceId: 'a', portId: 'sfp1' },
    b: { deviceId: 'b', portId: 'sfp1' },
  });
  const link = adapter.topology.links[0]!;
  expect(link.cable).toBe('fiber-sm');
  expect(link.a.isUp).toBe(true);
  run({ type: 'device.optic', deviceId: 'a', portId: 'sfp1', fiber: null });
  expect(adapter.topology.links[0]).toBe(link);
  expect(link.b.isUp).toBe(false);
});

it('reconciles a direct attach cable only on SFP cages, with no optical modules needed', () => {
  const adapter = new EngineAdapter();
  let state = createEmptyPhysicalTopology();
  for (const deviceId of ['left', 'right']) {
    const created = reducePhysicalCommand(state, { type: 'device.create', deviceId, profileId: 'generic-switch-24' });
    if (!created.ok) throw Error(created.error.message);
    state = created.state;
  }
  const cable = {
    type: 'cable.connect',
    cableId: 'dac1',
    media: 'sfp-dac',
    a: { deviceId: 'left', portId: 'sfp1' },
    b: { deviceId: 'right', portId: 'sfp2' },
  } as const;
  const connected = reducePhysicalCommand(state, cable);
  if (!connected.ok) throw Error(connected.error.message);
  expect(adapter.reconcile(connected.state).ok).toBe(true);
  expect(adapter.topology.links[0]?.cable).toBe('sfp-dac');
  expect(adapter.topology.links[0]?.a.isUp).toBe(true);
  expect(reducePhysicalCommand(state, { ...cable, a: { deviceId: 'left', portId: 'eth0' } }).ok).toBe(false);
});
it('does not allow optical modules to share cages with captive DAC plugs', () => {
  let state = createEmptyPhysicalTopology();
  for (const deviceId of ['a', 'b']) {
    const result = reducePhysicalCommand(state, { type: 'device.create', deviceId, profileId: 'generic-switch-24' });
    if (!result.ok) throw Error(result.error.message);
    state = result.state;
  }
  const cmd = {
    type: 'cable.connect',
    cableId: 'dac',
    media: 'sfp-dac',
    a: { deviceId: 'a', portId: 'sfp1' },
    b: { deviceId: 'b', portId: 'sfp1' },
  } as const;
  const optic = { type: 'device.optic', deviceId: 'a', portId: 'sfp1', fiber: 'sm' } as const;
  const installed = reducePhysicalCommand(state, optic);
  const plugged = reducePhysicalCommand(state, cmd);
  if (!installed.ok || !plugged.ok) throw Error('Expected available SFP slots');
  expect(reducePhysicalCommand(installed.state, cmd).ok).toBe(false);
  expect(reducePhysicalCommand(plugged.state, optic).ok).toBe(false);
});
