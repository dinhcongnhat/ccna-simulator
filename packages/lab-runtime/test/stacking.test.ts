import { describe, expect, it } from 'vitest';
import { CliSession, Pc, Switch } from '@ccna-sim/engine';
import { DEVICE_PROFILES, modulesFor } from '@ccna-sim/device-catalog';
import { LabSessionRuntime } from '../src';

type Command = Parameters<LabSessionRuntime['execute']>[0];
function lab(count = 2) {
  const rt = new LabSessionRuntime({ sessionId: 's-stacking' });
  const run = (c: Command) => expect(rt.execute(c), JSON.stringify(c)).toMatchObject({ ok: true });
  for (let n = 1; n <= count; n++) run({ type: 'device.create', deviceId: `sw${n}`, profileId: 'generic-switch-stackable' });
  /** A stack cable from STACK 2 of one switch to STACK 1 of another. */
  const cable = (a: number, b: number): Command => ({ type: 'cable.connect', cableId: `s${a}${b}`, a: { deviceId: `sw${a}`, portId: 'stack2' }, b: { deviceId: `sw${b}`, portId: 'stack1' }, media: 'stack' });
  const pass = (seconds: number) => { for (let k = 0; k < seconds; k++) rt.engineAdapter.topology.advance(1000); };
  const sw = (n: number) => rt.engineAdapter.getEngineDevice(`sw${n}`) as Switch;
  const type = (n: number, text: string) => {
    const cli = new CliSession(sw(n), { loggedIn: true, privilege: 15 });
    cli.execute('configure terminal');
    for (const l of text.split('\n')) expect(cli.execute(l), l).not.toMatch(/^%|\^/);
  };
  const seen = (n: number) => rt.getProjection().devices.find((d) => d.id === `sw${n}`)!;
  return { rt, run, cable, pass, sw, type, seen };
}
const pc = (l: ReturnType<typeof lab>, id: string, address: string, to: number, port = 'eth0') => {
  l.run({ type: 'device.create', deviceId: id, profileId: 'generic-pc' });
  l.run({ type: 'cable.connect', cableId: `c-${id}`, a: { deviceId: id, portId: 'eth0' }, b: { deviceId: `sw${to}`, portId: port }, media: 'copper-straight' });
  const host = l.rt.engineAdapter.getEngineDevice(id) as Pc;
  host.configure(address, 24);
  return host;
};
const reaches = (l: ReturnType<typeof lab>, from: Pc, to: string) => {
  const cli = l.rt.execute({ type: 'cli.execute', deviceId: l.rt.engineAdapter.getAcademyDeviceId(from.id)!, sessionId: 'console', line: `ping ${to}` });
  l.pass(6);
  return cli.ok && /Reply from/.test(JSON.stringify([cli.cli?.output, from.log]));
};

describe('switches joined by stack cables', () => {
  it('are stackable models with two stack ports at the back', () => {
    const models = DEVICE_PROFILES.filter((p) => p.ports.some((x) => x.role === 'stack'));
    expect(models.map((p) => p.id)).toEqual(['generic-switch-stackable', 'generic-switch-stackable-48', 'generic-switch-stackable-fiber']);
    for (const p of models) {
      expect(p.ports.filter((x) => x.role === 'stack').map((x) => [x.id, x.face])).toEqual([['stack1', 'rear'], ['stack2', 'rear']]);
      expect(new Set(p.ports.map((x) => `${x.face}${x.anchorMm.join()}`)).size).toBe(p.ports.length);
      expect(modulesFor({ profileId: p.id })).toEqual([]);
    }
  });

  it('become one switch, and each its own again without the cables', () => {
    const l = lab();
    const { rt, run, cable, pass, sw, type, seen } = l;
    type(1, 'vlan 30\ninterface g1/0/5\nswitchport access vlan 30');
    type(2, 'vlan 77');
    const [first, second] = [sw(1), sw(2)];
    expect(seen(1).stack).toBeUndefined();
    run(cable(1, 2));
    expect(sw(2)).toBe(first);
    expect(rt.engineAdapter.topology.devices.has(second.id)).toBe(false);
    expect(seen(2).stack).toMatchObject({ leadId: 'sw1', number: 2, state: 'Initializing', ring: false });
    pass(25);
    run(cable(2, 1));
    expect(seen(1).stack).toMatchObject({ number: 1, role: 'Active', ring: true, members: ['sw1', 'sw2'] });
    expect(seen(2).stack).toMatchObject({ number: 2, role: 'Standby' });
    expect(seen(2).hostname).toBe('SW2');
    expect(seen(2).ports.find((p) => p.id === 'eth0')!.nativeName).toBe('Gi2/0/1');
    expect(seen(2).ports.find((p) => p.id === 'stack1')).toMatchObject({ led: 'green', statusLabel: 'Stack Link OK' });
    expect(rt.getProjection().logicalLinks.filter((x) => x.isStack && x.up)).toHaveLength(2);
    // Every console reaches the one switch.
    const out = rt.execute({ type: 'cli.execute', deviceId: 'sw2', sessionId: 'console', line: 'show switch' });
    expect(out.cli!.output).toMatch(/\*1 +Active[^]*2 +Standby/);
    expect(out.cli!.prompt).toBe('SW1>');

    const [a, b] = [pc(l, 'pc1', '10.0.0.1', 1), pc(l, 'pc2', '10.0.0.2', 2)];
    pass(35);
    expect(reaches(l, a, '10.0.0.2')).toBe(true);
    type(1, 'interface g2/0/9\nswitchport access vlan 30');

    run({ type: 'cable.disconnect', cableId: 's21' });
    expect(seen(2).stack).toMatchObject({ role: 'Standby', ring: false });
    run({ type: 'cable.disconnect', cableId: 's12' });
    expect(sw(1)).toBe(first);
    expect(sw(2)).toBe(second);
    expect(second.vlans.has(77)).toBe(true);
    expect(b.nic.link!.a.device === second || b.nic.link!.b.device === second).toBe(true);
    expect(seen(2).ports.find((p) => p.id === 'eth0')!.nativeName).toBe('Gi1/0/1');
    expect(rt.currentPhysical.devices.some((d) => d.stackLead)).toBe(false);

    run({ type: 'history.undo' });
    pass(25);
    expect(sw(2)).toBe(first);
    expect(first.iface('g2/0/9').accessVlan).toBe(30);
  });

  it('refuse what does not fit', () => {
    const { rt, run, cable } = lab(3);
    run({ type: 'device.create', deviceId: 'plain', profileId: 'generic-switch-24' });
    const wrong = (a: [string, string], b: [string, string], media = 'stack') =>
      rt.execute({ type: 'cable.connect', cableId: 'x', a: { deviceId: a[0], portId: a[1] }, b: { deviceId: b[0], portId: b[1] }, media } as Command).error?.code;
    expect(wrong(['sw1', 'stack1'], ['sw2', 'stack1'])).toBe('STACK_PORTS');
    expect(wrong(['sw1', 'stack1'], ['sw1', 'stack2'])).toBe('SAME_DEVICE');
    expect(wrong(['sw1', 'stack1'], ['plain', 'eth0'])).toBe('WRONG_MEDIA');
    expect(wrong(['sw1', 'eth0'], ['sw2', 'eth0'])).toBe('WRONG_MEDIA');
    run({ type: 'stand.create', standId: 'far', kind: 'desk', at: [5200, 0], columns: 2 });
    run({ type: 'stand.put', deviceId: 'sw3', standId: 'far', place: 0 });
    expect(rt.execute(cable(1, 3)).error?.code).toBe('STACK_TOO_FAR');
  });

  it('take in a third one, keep the first in charge and go on when it is taken away', () => {
    const { rt, run, cable, pass, sw, type, seen } = lab(3);
    // The one that was cabled first leads, though it is not the oldest.
    run(cable(2, 3));
    pass(25);
    type(2, 'hostname CORE');
    rt.execute({ type: 'cli.execute', deviceId: 'sw2', sessionId: 'console', line: '' });
    type(2, 'vlan 50\ninterface g2/0/3\nswitchport access vlan 50');
    const machine = sw(2);
    run(cable(3, 1));
    pass(25);
    run(cable(1, 2));
    expect([1, 2, 3].map((n) => [seen(n).stack!.leadId, seen(n).stack!.number])).toEqual([['sw2', 3], ['sw2', 1], ['sw2', 2]]);
    expect(seen(1).stack!.ring).toBe(true);

    run({ type: 'device.remove', deviceId: 'sw2' });
    expect(sw(3)).toBe(machine);
    expect(sw(1)).toBe(machine);
    expect(machine.stack!.members.map((m) => m.number).sort()).toEqual([2, 3]);
    expect(machine.iface('g2/0/3').accessVlan).toBe(50);
    expect(machine.powered).toBe(true);

    run({ type: 'history.undo' });
    expect(sw(2)).toBe(machine);
    expect([1, 2, 3].map((n) => seen(n).stack!.number)).toEqual([3, 1, 2]);
    expect(machine.iface('g2/0/3').accessVlan).toBe(50);
    expect(rt.engineAdapter.topology.devices.size).toBe(1);
  });

  it('lose only the member whose power goes', () => {
    const { run, cable, pass, sw, seen } = lab();
    run(cable(1, 2));
    run(cable(2, 1));
    pass(25);
    run({ type: 'device.power', deviceId: 'sw1', on: false });
    pass(2);
    expect(sw(2).powered).toBe(true);
    expect(seen(2).stack).toMatchObject({ role: 'Active' });
    expect(seen(1).powered).toBe(false);
    run({ type: 'device.power', deviceId: 'sw2', on: false });
    expect(sw(2).powered).toBe(false);
    run({ type: 'device.power', deviceId: 'sw2', on: true });
    run({ type: 'device.power', deviceId: 'sw1', on: true });
    pass(25);
    expect([seen(1).stack!.role, seen(2).stack!.role].sort()).toEqual(['Active', 'Standby']);
  });

  it('are saved and opened again as they were', () => {
    const { rt, run, cable, pass, sw, type } = lab(3);
    type(3, 'vlan 99');
    run(cable(1, 2));
    run(cable(2, 3));
    pass(25);
    type(1, 'vlan 30\ninterface g3/0/4\nswitchport access vlan 30');
    new CliSession(sw(1), { loggedIn: true, privilege: 15 }).execute('switch 2 priority 9');
    const saved = JSON.parse(JSON.stringify(rt.exportSnapshot()));
    const again = new LabSessionRuntime({ sessionId: 's-stacking-2' });
    again.loadSnapshot(saved);
    expect(again.restoreProblems).toEqual([]);
    const two = again.engineAdapter.getEngineDevice('sw3') as Switch;
    expect(two).toBe(again.engineAdapter.getEngineDevice('sw1'));
    expect(two.stack!.save()).toEqual(sw(1).stack!.save());
    expect(two.iface('g3/0/4').accessVlan).toBe(30);
    // What the third had before it joined is still there when it leaves.
    expect(again.execute({ type: 'cable.disconnect', cableId: 's23' }).ok).toBe(true);
    expect((again.engineAdapter.getEngineDevice('sw3') as Switch).vlans.has(99)).toBe(true);
  });
});
