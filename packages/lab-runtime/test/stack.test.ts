import { describe, expect, it } from 'vitest';
import { CliSession, Switch } from '@ccna-sim/engine';
import { DEVICE_PROFILES, modulesFor } from '@ccna-sim/device-catalog';
import { LabSessionRuntime } from '../src';

function lab() {
  const rt = new LabSessionRuntime({ sessionId: 's-stack' });
  const run = (c: Parameters<LabSessionRuntime['execute']>[0]) => expect(rt.execute(c)).toMatchObject({ ok: true });
  run({ type: 'device.create', deviceId: 'sw', profileId: 'generic-switch-stack-3' });
  run({ type: 'device.create', deviceId: 'pdu', profileId: 'rack-pdu-8' });
  const sw = () => rt.engineAdapter.getEngineDevice('sw') as Switch;
  const pass = (seconds: number) => { for (let k = 0; k < seconds; k++) rt.engineAdapter.topology.advance(1000); };
  return { rt, run, sw, pass };
}

describe('a switch stack in the rack', () => {
  it('has a chassis, ports and a power supply for every member', () => {
    for (const p of DEVICE_PROFILES.filter((x) => x.id.startsWith('generic-switch-stack-'))) {
      const members = p.engineLayout!.split('|').length;
      expect(p.heightU).toBe(members);
      expect(p.ports.filter((x) => x.role === 'power').map((x) => x.id)).toEqual(Array.from({ length: members }, (_, k) => `psu${k + 1}`));
      expect(new Set(p.ports.map((x) => x.id)).size).toBe(p.ports.length);
      expect(new Set(p.ports.map((x) => `${x.face}${x.anchorMm.join()}`)).size).toBe(p.ports.length);
      expect(modulesFor({ profileId: p.id })).toEqual([]);
    }
  });

  it('loses the member whose outlet goes off, and only that one', () => {
    const { rt, run, sw, pass } = lab();
    const outlets = DEVICE_PROFILES.find((p) => p.id === 'rack-pdu-8')!.ports.filter((p) => p.connector === 'iec-c13');
    for (const k of [0, 1, 2]) run({ type: 'cable.connect', cableId: `p${k}`, a: { deviceId: 'pdu', portId: outlets[k]!.id }, b: { deviceId: 'sw', portId: `psu${k + 1}` }, media: 'power' } as never);
    pass(25);
    expect(sw().stack!.members.map((m) => m.role)).toEqual(['Active', 'Standby', 'Member']);
    run({ type: 'pdu.outletPower', deviceId: 'pdu', portId: outlets[0]!.id, on: false } as never);
    expect(sw().powered).toBe(true);
    expect(sw().stack!.members.map((m) => m.role)).toEqual([undefined, 'Active', 'Standby']);
    const port = rt.getProjection().devices.find((d) => d.id === 'sw')!.ports.find((p) => p.id === 'eth0')!;
    expect(port).toMatchObject({ led: 'off', statusLabel: 'Stack Member Down' });
    run({ type: 'pdu.outletPower', deviceId: 'pdu', portId: outlets[0]!.id, on: true } as never);
    pass(25);
    expect(sw().stack!.members[0]!.role).toBe('Member');
  });

  it('is saved and opened again with numbers, priorities and settings', () => {
    const { rt, sw, pass } = lab();
    const cli = new CliSession(sw(), { loggedIn: true, privilege: 15 });
    for (const l of ['switch 2 priority 12', 'switch 3 renumber 6', '', 'reload slot 3', '']) cli.execute(l);
    pass(25);
    for (const l of ['configure terminal', 'vlan 30', 'interface g6/0/4', 'switchport access vlan 30', 'end']) cli.execute(l);
    const saved = JSON.parse(JSON.stringify(rt.exportSnapshot()));
    const again = new LabSessionRuntime({ sessionId: 's-stack-2' });
    again.loadSnapshot(saved);
    const sw2 = again.engineAdapter.getEngineDevice('sw') as Switch;
    expect(sw2.stack!.save()).toEqual(sw().stack!.save());
    expect(sw2.iface('g6/0/4').accessVlan).toBe(30);
  });

  it('is saved in two parts when it is broken in two, each with its own settings', () => {
    const { rt, sw, pass } = lab();
    const stack = sw().stack!;
    stack.plug(stack.members[1]!, 2, false);
    stack.plug(stack.members[2]!, 2, false);
    rt.engineAdapter.topology.converge();
    expect(sw().unitOf(2)).not.toBe(sw());
    const cli = new CliSession(sw().unitOf(2), { loggedIn: true, privilege: 15 });
    for (const l of ['configure terminal', 'vlan 30', 'interface g3/0/4', 'switchport access vlan 30', 'end']) cli.execute(l);
    const saved = JSON.parse(JSON.stringify(rt.exportSnapshot()));
    const again = new LabSessionRuntime({ sessionId: 's-stack-3' });
    again.loadSnapshot(saved);
    again.engineAdapter.topology.converge();
    const sw2 = again.engineAdapter.getEngineDevice('sw') as Switch;
    expect(sw2.unitOf(2)).not.toBe(sw2);
    expect(sw2.unitOf(2).iface('g3/0/4').accessVlan).toBe(30);
    expect(sw2.vlans.has(30)).toBe(false);
  });
});
