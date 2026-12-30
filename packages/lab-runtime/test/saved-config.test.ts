import { describe, expect, it } from 'vitest';
import { IosDevice, captureDevice } from '@ccna-sim/engine';
import { planRackKit, type RackKit } from '@ccna-sim/lab-domain';
import { LabSessionRuntime } from '../src';

const KITS: RackKit[] = ['small-office', 'floor', 'core', 'security'];

function built(kit: RackKit | 'hall'): LabSessionRuntime {
  if (kit === 'hall') return LabSessionRuntime.createHall('s-hall');
  const rt = new LabSessionRuntime({ sessionId: `s-${kit}` });
  const plan = planRackKit(rt.currentPhysical, kit, 'k', 1).commands;
  expect(rt.execute({ type: 'batch', commands: plan })).toMatchObject({ ok: true });
  return rt;
}
const ios = (rt: LabSessionRuntime) => rt.currentPhysical.devices.flatMap((d) => { const e = rt.engineAdapter.ownDevice(d.id); return e instanceof IosDevice ? [[d.id, e] as const] : []; });
const running = (rt: LabSessionRuntime) => Object.fromEntries(ios(rt).map(([id]) => [id, rt.engineAdapter.exportDeviceRunningConfig(id)]));
const hosts = (rt: LabSessionRuntime) => Object.fromEntries(rt.currentPhysical.devices.flatMap((d) => { const e = rt.engineAdapter.ownDevice(d.id); return e && !(e instanceof IosDevice) ? [[d.id, settled(captureDevice(e))]] : []; }));
/** A gateway that came with a lease is asked for again when the lab opens, not saved. */
const settled = (spec: ReturnType<typeof captureDevice>) => JSON.parse(JSON.stringify(spec.ip === 'dhcp' ? { ...spec, gateway: undefined } : spec)) as unknown;
const save = (rt: LabSessionRuntime) => {
  for (const [deviceId] of ios(rt)) for (const line of ['end', 'enable', 'write memory']) rt.execute({ type: 'cli.execute', deviceId, sessionId: 'console', line });
};

describe('a saved configuration stays saved', () => {
  it.each([...KITS, 'hall' as const])('%s: through write memory, a reload of the page and a power cycle', (kit) => {
    const rt = built(kit);
    save(rt);
    const before = running(rt);
    for (const [, d] of ios(rt)) expect(d.startupConfig, d.hostname).toBeTruthy();

    const again = new LabSessionRuntime({ sessionId: 's-again' });
    expect(again.loadSnapshotJson(JSON.stringify(rt.exportSnapshot()))).toMatchObject({ ok: true });
    expect(again.restoreProblems).toEqual([]);
    expect(running(again)).toEqual(before);
    expect(hosts(again)).toEqual(hosts(rt));

    for (const on of [false, true]) expect(again.execute({ type: 'batch', commands: ios(again).map(([deviceId]) => ({ type: 'device.power' as const, deviceId, on })) }).ok).toBe(true);
    expect(running(again)).toEqual(before);
  });
});
