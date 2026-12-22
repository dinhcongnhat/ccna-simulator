import { beforeEach, describe, expect, it } from 'vitest';
import { captureDevice, CliSession, configureDevice, Pc, resetMacAllocator, runningConfig, Switch, Topology } from '../src';
import { pings, roundTrip, settle, show, type } from './kit';

beforeEach(() => resetMacAllocator());
const PLAN = '24ge+4sfp+|24ge+4sfp+|24ge+4sfp+';

/** Types a command and answers what it asks with Enter. */
function confirm(sw: Switch, line: string): string {
  const cli = new CliSession(sw, { loggedIn: true, privilege: 15 });
  const out = cli.execute(line);
  return out + cli.execute('');
}
function stacked(plan = PLAN) {
  const net = new Topology();
  const sw = net.add(new Switch('STACK', plan));
  const pcs = [1, 2, 3].slice(0, plan.split('|').length).map((n) => {
    const pc = net.add(new Pc(`PC${n}`));
    pc.configure(`10.0.0.${n}`, 24);
    net.connect(pc.nic, sw.iface(`g${n}/0/1`));
    return pc;
  }) as [Pc, Pc, Pc];
  settle(net, 4);
  return { net, sw, stack: sw.stack!, pcs };
}
const roles = (sw: Switch) => sw.stack!.members.map((m) => m.role);

describe('StackWise', () => {
  it('is one switch with ports named by member', () => {
    const { net, sw, pcs } = stacked();
    expect(sw.ports).toHaveLength(84);
    expect(sw.ports[24]!.name).toBe('TenGigabitEthernet1/1/1');
    expect(sw.iface('te3/1/4').name).toBe('TenGigabitEthernet3/1/4');
    expect(pings(net, pcs[0], '10.0.0.3')).toBe(true);
    expect(roles(sw)).toEqual(['Active', 'Standby', 'Member']);
    expect(show(sw, 'show switch')).toMatch(/\*1 +Active .* 1 +V01 +Ready/);
    expect(show(sw, 'show switch detail')).toMatch(/ 2 +OK +OK +1 +3/);
    expect(show(sw, 'show switch stack-ring speed')).toContain('480G');
    expect(show(sw, 'show version')).toMatch(/\* +1 28 +WS-C3850-24T/);
    expect(show(sw, 'show inventory')).toContain('NAME: "Switch 3"');
  });

  it('gives every port of a stack its own spanning tree number', () => {
    const { sw } = stacked('48ge+4sfp+|48ge+4sfp+');
    const numbers = sw.ports.map((p) => (sw.stp as unknown as { host: { portNumber(i: unknown): number } }).host.portNumber(p));
    expect(new Set(numbers).size).toBe(104);
  });

  it('elects by priority, but only when it boots', () => {
    const { net, sw } = stacked();
    expect(show(sw, 'switch 3 priority 15')).toBe('');
    settle(net);
    expect(sw.stack!.active!.number).toBe(1);
    show(sw, 'write memory');
    sw.reload();
    settle(net, 3);
    expect(roles(sw)).toEqual(['Standby', 'Member', 'Active']);
    expect(show(sw, 'show switch')).toMatch(/\*3 +Active .* 15 /);
  });

  it('hands over to the standby and loses only the ports of the dead member', () => {
    const { net, sw, stack, pcs } = stacked();
    const mac = sw.bridgeMac;
    type(sw, 'interface vlan 1\nip address 10.0.0.254 255.255.255.0\nno shutdown');
    stack.setPower(stack.members[0]!, false);
    settle(net, 3);
    expect(roles(sw)).toEqual([undefined, 'Active', 'Standby']);
    expect(sw.iface('g1/0/1').isUp).toBe(false);
    expect(pcs[0].nic.isUp).toBe(false);
    expect(pings(net, pcs[1], '10.0.0.3')).toBe(true);
    expect(pings(net, pcs[1], '10.0.0.254')).toBe(true);
    expect(sw.bridgeMac).toBe(mac);
    expect(sw.log.join('\n')).toMatch(/Switch 2 has been elected ACTIVE[^]*Switch 1 has been removed/);
    expect(show(sw, 'show redundancy')).toContain('Switchovers system experienced = 1');
    expect(show(sw, 'show switch')).toMatch(/ 1 +Member +0000\.0000\.0000 .*Removed/);
    stack.setPower(stack.members[0]!, true);
    expect(stack.stateOf(stack.members[0]!)).toBe('Initializing');
    settle(net, 25);
    // It comes back as a member: a running active switch is never pushed aside.
    expect(roles(sw)).toEqual(['Member', 'Active', 'Standby']);
    expect(pings(net, pcs[0], '10.0.0.3')).toBe(true);
  });

  it('keeps a bundle across members up when one of them dies', () => {
    const net = new Topology();
    const sw = net.add(new Switch('STACK', PLAN));
    const acc = net.add(new Switch('ACC', 8));
    const [a, b] = [net.add(new Pc('A')), net.add(new Pc('B'))];
    a.configure('10.0.0.1', 24);
    b.configure('10.0.0.2', 24);
    net.connect(a.nic, sw.iface('g3/0/5'));
    net.connect(b.nic, acc.iface('g0/5'));
    net.connect(sw.iface('g1/0/1'), acc.iface('g0/1'));
    net.connect(sw.iface('g2/0/1'), acc.iface('g0/2'));
    expect(type(sw, 'interface range g1/0/1, g2/0/1\nswitchport mode trunk\nchannel-group 1 mode active')).toEqual([]);
    expect(type(acc, 'interface range g0/1 - 2\nswitchport mode trunk\nchannel-group 1 mode active')).toEqual([]);
    settle(net);
    expect(pings(net, a, '10.0.0.2')).toBe(true);
    expect(acc.bundledMembers(acc.portChannel(1)!)).toHaveLength(2);
    sw.stack!.setPower(sw.stack!.members[0]!, false);
    settle(net);
    expect(acc.bundledMembers(acc.portChannel(1)!)).toHaveLength(1);
    expect(pings(net, a, '10.0.0.2')).toBe(true);
  });

  it('survives one cut cable and refuses the second', () => {
    const { net, sw, pcs } = stacked();
    expect(confirm(sw, 'switch 1 stack port 2 disable')).not.toContain('not allowed');
    expect(show(sw, 'show switch stack-ring speed')).toContain('Half');
    expect(show(sw, 'show switch neighbors')).toMatch(/ 1 +3 +None/);
    expect(pings(net, pcs[0], '10.0.0.2')).toBe(true);
    expect(confirm(sw, 'switch 2 stack port 2 disable')).toContain('not allowed with current stack configuration');
    confirm(sw, 'switch 1 stack port 2 enable');
    expect(sw.stack!.fullRing).toBe(true);
  });

  it('leaves the settings of a renumbered member with the old number', () => {
    const { net, sw } = stacked();
    expect(type(sw, 'vlan 10\nvlan 20\nswitch 5 provision ws-c3850-24t\ninterface g5/0/1\nswitchport access vlan 20\ninterface g3/0/1\nswitchport access vlan 10')).toEqual([]);
    expect(show(sw, 'show switch')).toMatch(/ 5 +Member .*Provisioned/);
    confirm(sw, 'switch 3 renumber 5');
    const cable = sw.iface('g3/0/1').link;
    confirm(sw, 'reload slot 3');
    settle(net, 25);
    expect(sw.iface('g5/0/1').link).toBe(cable);
    expect(sw.iface('g5/0/1').accessVlan).toBe(20);
    const text = runningConfig(sw);
    expect(text).toContain('switch 3 provision ws-c3850-24t');
    expect(text).toMatch(/interface GigabitEthernet3\/0\/1\n switchport access vlan 10/);
    roundTrip(sw, new Switch('X', PLAN));
    show(sw, 'write memory');
    sw.reload();
    settle(net, 3);
    expect(sw.iface('g5/0/1').accessVlan).toBe(20);
    expect(runningConfig(sw)).toMatch(/interface GigabitEthernet3\/0\/1\n switchport access vlan 10/);
  });

  it('is saved with priorities, numbers, power and the active member', () => {
    const { net, sw, stack } = stacked();
    show(sw, 'switch 2 priority 14');
    stack.setPower(stack.members[0]!, false);
    type(sw, 'stack-mac persistent timer 7');
    settle(net, 2);
    const again = new Topology().add(new Switch('X', PLAN));
    configureDevice(again, JSON.parse(JSON.stringify(captureDevice(sw))));
    expect(again.stack!.save()).toEqual(stack.save());
    expect(roles(again)).toEqual(roles(sw));
    expect(runningConfig(again)).toContain('stack-mac persistent timer 7');
  });

  it('changes its MAC address with the active switch when told to', () => {
    const { net, sw, stack } = stacked();
    type(sw, 'stack-mac persistent timer 1');
    const mac = sw.bridgeMac;
    confirm(sw, 'redundancy force-switchover');
    settle(net, 3);
    expect(sw.bridgeMac).toBe(mac);
    settle(net, 70);
    expect(sw.bridgeMac).toBe(stack.macOf(stack.members[1]!));
  });

  it('refuses what a stack cannot do, and single switches know none of it', () => {
    const { sw, stack } = stacked('24ge+4sfp+|24ge+4sfp+');
    expect(() => sw.addPorts(4)).toThrow();
    expect(show(sw, 'switch 7 priority 3')).toContain('not present');
    stack.setPower(stack.members[0]!, false);
    expect(() => stack.setPower(stack.members[1]!, false)).toThrow(/last running/);
    expect(show(new Switch('S', 8), 'show switch')).toContain('Invalid input');
  });

  it('gives ports their factory settings back', () => {
    const sw = new Topology().add(new Switch('S', 8));
    type(sw, 'vlan 10\ninterface g0/1\nswitchport access vlan 10\ndescription X\nspanning-tree portfast');
    expect(show(sw, 'conf t')).toBeDefined();
    type(sw, 'default interface g0/1');
    expect(sw.iface('g0/1').accessVlan).toBe(1);
    expect(runningConfig(sw)).toMatch(/interface GigabitEthernet0\/1\n switchport mode access\n!/);
  });
});

it('saves the traffic flows of a PC', () => {
  const pc = new Topology().add(new Pc('A'));
  configureDevice(pc, { flows: ['V 10.0.0.2 rate 240 tcp 5001 size 200 dscp 46 burst 50 60 rtt 20'] });
  expect(captureDevice(pc).flows).toEqual(['V 10.0.0.2 rate 240 tcp 5001 size 200 dscp 46 burst 50 60 rtt 20']);
});
