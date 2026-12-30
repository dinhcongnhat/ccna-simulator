import { describe, expect, it } from 'vitest';
import { Server } from '@ccna-sim/engine';
import { DEVICE_PROFILES, modulesFor, portsOf } from '@ccna-sim/device-catalog';
import { planCable } from '@ccna-sim/lab-domain';
import type { BasicCommand } from '@ccna-sim/contracts';
import { LabSessionRuntime } from '../src';

const servers = DEVICE_PROFILES.filter((p) => p.category === 'server');
const engineOf = (rt: LabSessionRuntime, id: string) => rt.engineAdapter.ownDevice(id) as Server;

describe('network cards in the servers of the room', () => {
  it.each(servers.map((p) => p.id))('%s: every card has a place of its own at the back, and its ports carry traffic', (profileId) => {
    const rt = new LabSessionRuntime({ sessionId: 's' });
    const run = (...commands: BasicCommand[]) => {
      for (const c of commands) expect(rt.execute(c), JSON.stringify(c)).toMatchObject({ ok: true });
    };
    run({ type: 'device.create', deviceId: 'srv', profileId, hostname: 'SRV' }, { type: 'device.create', deviceId: 'sw', profileId: 'generic-switch-24', hostname: 'SW' });
    const srv = () => rt.currentPhysical.devices.find((d) => d.id === 'srv')!;
    const cards = modulesFor(srv());
    expect(cards.length).toBeGreaterThan(0);
    run({ type: 'device.addModule', deviceId: 'srv', module: '4ge' }, { type: 'device.addModule', deviceId: 'srv', module: '2sfp+' });
    const added = portsOf(srv()).filter((p) => /^m\d/.test(p.id));
    expect(added.map((p) => p.face)).toEqual(Array(6).fill('rear'));
    const rear = portsOf(srv()).filter((p) => p.face === 'rear');
    for (const [k, a] of rear.entries()) for (const b of rear.slice(k + 1)) expect(Math.hypot(a.anchorMm[0] - b.anchorMm[0], a.anchorMm[1] - b.anchorMm[1]), `${a.id} ${b.id}`).toBeGreaterThan(12);

    const plan = planCable(rt.currentPhysical, { deviceId: 'srv', portId: 'm1p1' }, { deviceId: 'sw', portId: 'eth0' }, 'c');
    expect(plan.ok).toBe(true);
    if (plan.ok) run(...plan.commands);
    const eth1 = engineOf(rt, 'srv').cards[0]!;
    expect(eth1.name).toBe('Ethernet1');
    expect(eth1.isUp).toBe(true);
    // Pulled out while its cable is in: refused.
    run({ type: 'device.removeModule', deviceId: 'srv' });
    expect(rt.execute({ type: 'device.removeModule', deviceId: 'srv' }).ok).toBe(false);

    run({ type: 'cli.execute', deviceId: 'srv', sessionId: 'console', line: 'ip addr add 10.9.0.5/24 dev eth1' });
    const again = new LabSessionRuntime({ sessionId: 's2' });
    expect(again.loadSnapshotJson(JSON.stringify(rt.exportSnapshot()))).toMatchObject({ ok: true });
    expect(again.restoreProblems).toEqual([]);
    expect(engineOf(again, 'srv').cards.map((p) => p.ip?.address)).toEqual(['10.9.0.5', undefined, undefined, undefined]);
    expect(engineOf(again, 'srv').cards[0]!.isUp).toBe(true);
    // Without power it is off, and the address is still there when it comes back.
    for (const on of [false, true]) expect(again.execute({ type: 'device.power', deviceId: 'srv', on }).ok).toBe(true);
    expect(engineOf(again, 'srv').cards[0]!.ip?.address).toBe('10.9.0.5');
  });
});
