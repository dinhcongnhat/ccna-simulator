import { describe, expect, it } from 'vitest';
import { CliSession, Firewall, LabRun, Pc, Router, Server, Switch, Topology, captureDevice, compatibleMedia, createDevice, fitCopper, fitOptic, fitPair, handyCable, layoutOf, mediaFault, opticsFor, parseLayout, portSpeedMbps, setPortType, type LabDefinition } from '../src';

const cli = (d: ConstructorParameters<typeof CliSession>[0], ...lines: string[]) => {
  const s = new CliSession(d, { loggedIn: true, privilege: 15 });
  return lines.map((l) => s.execute(l)).at(-1)!;
};

describe('port layouts', () => {
  it('reads and writes layouts, and keeps what a plain count has always meant', () => {
    for (const text of ['8ge', '8ge+2sfp', '8ge+8sfp++4qsfp28', '48sfp28+6qsfp28', '4sfp+2qsfp28', '2sfp+']) expect(parseLayout('switch', text).map((g) => `${g.count}${g.type}`).join('+')).toBe(text);
    expect(new Switch('S', 26).ports.filter((p) => p.media === 'fiber').map((p) => p.name)).toEqual(['GigabitEthernet0/25', 'GigabitEthernet0/26']);
    expect(() => parseLayout('switch', '8xe')).toThrow(/Unknown port layout/);
    expect(() => new Switch('S', '60ge+6sfp')).toThrow(/at most 64/);
  });

  it('names ports by their speed, numbered on across types', () => {
    const fw = new Firewall('F', '2ge+1sfp+1sfp++1qsfp28');
    expect(fw.interfaces.map((i) => i.name)).toEqual(['GigabitEthernet0/0', 'GigabitEthernet0/1', 'GigabitEthernet0/2', 'TenGigabitEthernet0/3', 'HundredGigE0/4']);
    expect(fw.iface('te0/3')).toBe(fw.iface('TenGigabitEthernet0/3'));
    expect(fw.iface('hu 0/4').fullName).toBe('F Hu0/4');
    expect(cli(fw, 'show version')).toMatch(/3 Gigabit Ethernet interfaces\n1 Ten Gigabit Ethernet interfaces\n1 Hundred Gigabit Ethernet interfaces/);
  });
});

describe('modules and cables', () => {
  const two = (a: string, b: string) => {
    const net = new Topology();
    const [x, y] = [net.add(new Switch('A', a)), net.add(new Switch('B', b))];
    return { net, x, y, a: x.ports[0]!, b: y.ports[0]! };
  };

  it('runs a 100G link over modules and over a direct attach cable', () => {
    const { net, a, b, x } = two('2qsfp28', '2qsfp28');
    expect(handyCable(a, b)).toBe('sfp-dac');
    const link = net.connect(a, b, 'sfp-dac');
    expect([a.isUp, portSpeedMbps(a)]).toEqual([true, 100_000]);
    net.disconnect(link);
    expect(fitPair(a, b, 'sm')).toBe(true);
    net.connect(a, b);
    expect(a.link!.cable).toBe('fiber-sm');
    expect(a.isUp).toBe(true);
    expect(cli(x, 'show interfaces hu0/1')).toMatch(/BW 100000000 Kbit[\s\S]*100Gb\/s[\s\S]*100GBASE-LR4/);
    expect(cli(x, 'show interfaces transceiver')).toMatch(/^Hu0\/1 +\d/m);
    expect(cli(x, 'show inventory')).toMatch(/NAME: "HundredGigE0\/1", DESCR: "QSFP 100GBase-LR4"\nPID: QSFP-100G-LR4-S/);
  });

  it('lets a 10G port talk to a 1G one with a 1G module, and says why other pairs fail', () => {
    const { net, a, b } = two('1sfp+', '1sfp');
    fitOptic(a, 'mm');
    fitOptic(b, 'mm');
    net.connect(a, b, 'fiber-mm');
    expect(mediaFault(a.link!)).toMatch(/10GBASE-SR and 1000BASE-SX/);
    expect(a.isUp).toBe(false);
    fitOptic(a, 'mm@1000');
    expect([a.isUp, portSpeedMbps(a), portSpeedMbps(b)]).toEqual([true, 1000, 1000]);
    expect(() => fitOptic(b, 'mm@10000')).toThrow(/does not take a 10G module/);
    const q = two('1qsfp28', '1sfp+');
    q.net.connect(q.a, q.b, 'sfp-dac');
    expect(mediaFault(q.a.link!)).toMatch(/does not fit both QSFP28 100G and SFP\+ 10G/);
    expect(opticsFor('sfp+').map((o) => o.module.type)).toEqual(['10GBASE-SR', '10GBASE-LR', '10GBASE-ER', '10GBASE-ZR', '10GBASE-T', '1000BASE-SX', '1000BASE-LX', '1000BASE-EX', '1000BASE-ZX', '1000BASE-T']);
  });

  it('prefers the faster way in spanning tree, and refuses a fixed speed', () => {
    const net = new Topology();
    const [a, b] = [net.add(new Switch('A', '2ge+1sfp+')), net.add(new Switch('B', '2ge+1sfp+'))];
    net.connect(a.iface('g0/1'), b.iface('g0/1'));
    net.connect(a.iface('te0/3'), b.iface('te0/3'), 'sfp-dac');
    net.converge();
    const blocked = [a, b].flatMap((s) => s.ports.filter((p) => p.link && !s.stp.forwarding(p, 1)).map((p) => p.name));
    expect(blocked).toEqual(['GigabitEthernet0/1']);
    expect(cli(a, 'configure terminal', 'interface te0/3', 'speed 1000')).toMatch(/fixed by the module/);
  });

  it('serves a page from a server with a 10G card', () => {
    const net = new Topology();
    const sw = net.add(new Switch('S', '1ge+1sfp+'));
    const srv = net.add(createDevice('server', 'SRV', { nic: 'sfp+' }) as Server);
    const pc = net.add(new Pc('PC'));
    net.connect(srv.nic, sw.iface('te0/2'), 'sfp-dac');
    net.connect(pc.nic, sw.iface('g0/1'));
    srv.configure('10.0.0.1', 24);
    pc.configure('10.0.0.2', 24);
    net.converge();
    const c = pc.connect('10.0.0.1', 80);
    net.run();
    expect(c.status).toBe('open');
    expect(portSpeedMbps(srv.nic)).toBe(10_000);
  });
});

it('adds modules, and saves, reloads and reopens them', () => {
  const net = new Topology();
  const r = net.add(new Router('R1'));
  r.addPorts(2, 'sfp+');
  r.addPorts(1, 'qsfp28');
  fitOptic(r.iface('te0/3'), 'sm@1000');
  cli(r, 'configure terminal', 'interface te0/3', 'ip address 10.0.0.1 255.255.255.0', 'no shutdown', 'end');
  cli(r, 'write memory');
  const spec = captureDevice(r);
  expect([spec.layout, spec.optics]).toEqual(['3ge+2sfp++1qsfp28', { 'TenGigabitEthernet0/3': 'sm@1000' }]);
  r.reload('reload');
  expect(layoutOf(r.interfaces.filter((i) => i.kind === 'physical'))).toBe('3ge+2sfp++1qsfp28');
  expect(r.iface('te0/3').transceiver?.type).toBe('1000BASE-LX');
  const again = new LabRun({ id: 'x', title: 'x', summary: '', briefing: '', domain: '1.0', blueprint: [], difficulty: 1, kind: 'guided', objectives: [], solution: {}, topology: { devices: [{ ...spec, at: [0, 0] }], links: [] } } as unknown as LabDefinition);
  expect(again.device('R1').iface('te0/3').ip?.address).toBe('10.0.0.1');
  expect(again.device('R1').interfaces.map((i) => i.name)).toContain('HundredGigE0/5');
  // Two ports added to a three-port router stay copper: the five-port model has optics.
  const plain = new Router('R2');
  plain.addPorts(2);
  expect(captureDevice(plain).layout).toBe('5ge');
  setPortType(plain.iface('g0/4'), 'sfp');
  expect(captureDevice(plain).layout).toBe('4ge+1sfp');
});

describe('every data port takes a cable to every other', () => {
  const pair = (left: string, right: string) => {
    const net = new Topology();
    const [a, b] = [net.add(new Switch('A', left)), net.add(new Switch('B', right))];
    return { net, a: a.ports[0]!, b: b.ports[0]! };
  };

  it('joins an RJ45 port and any cage with a copper module', () => {
    for (const cage of ['sfp', 'sfp+', 'sfp28', 'qsfp28']) {
      const { net, a, b } = pair('1ge', `1${cage}`);
      expect(compatibleMedia(a, b, 'straight')).toBe(false);
      fitCopper(b);
      expect(b.transceiver?.type).toBe('1000BASE-T');
      net.connect(a, b);
      net.converge();
      expect([a.link!.cable, mediaFault(a.link!), a.isUp, b.isUp, portSpeedMbps(b)], cage).toEqual(['crossover', undefined, true, true, 1000]);
    }
  });

  it('settles on the slower end over copper, and has no 25G copper module', () => {
    const { net, a, b } = pair('1sfp+', '1sfp+');
    fitOptic(a, 't');
    fitOptic(b, 't@1000');
    net.connect(a, b);
    expect([mediaFault(a.link!), portSpeedMbps(a), portSpeedMbps(b)]).toEqual([undefined, 1000, 1000]);
    expect(() => fitOptic(pair('1sfp28', '1ge').a, 't')).toThrow(/no 25G module/);
  });

  it('runs a small module in a QSFP28 cage with an adapter', () => {
    const { net, a, b } = pair('1qsfp28', '1sfp+');
    expect(fitPair(a, b, 'mm')).toBe(true);
    net.connect(a, b, 'fiber-mm');
    expect([mediaFault(a.link!), a.isUp, portSpeedMbps(a)]).toEqual([undefined, true, 10_000]);
  });

  it('gives a laptop a wire, and its Wi-Fi back afterwards', () => {
    const net = new Topology();
    const r = net.add(new Router('R'));
    const lap = net.add(createDevice('pc', 'LAP', { wireless: true }) as Pc);
    const cli = new CliSession(r, { loggedIn: true, privilege: 15 });
    for (const l of ['conf t', 'int g0/0', 'ip address 10.0.0.1 255.255.255.0', 'no shut', 'ip dhcp pool P', 'network 10.0.0.0 255.255.255.0', 'default-router 10.0.0.1']) cli.execute(l);
    lap.dhcp = true;
    const link = net.connect(r.iface('g0/0'), lap.iface('Eth0'));
    net.converge();
    for (let k = 0; k < 40; k++) net.advance(1000);
    expect([lap.nic.isUp, lap.wifi, lap.isLaptop, lap.nic.ip?.prefix, lap.nic.name]).toEqual([true, undefined, true, 24, 'Ethernet0']);
    expect(captureDevice(lap)).toMatchObject({ wireless: true, ip: 'dhcp' });
    net.disconnect(link);
    expect([lap.wifi?.state, lap.nic.isUp, lap.nic.name]).toEqual(['disconnected', false, 'Wireless0']);
  });

  it('pulls a module without cables and puts the same ports back', () => {
    const net = new Topology();
    const sw = net.add(new Switch('S', 8));
    const [p] = sw.addPorts(2, 'sfp+');
    p!.description = 'uplink';
    const out = sw.pullModule(2);
    expect(sw.ports).toHaveLength(8);
    sw.refit(out);
    expect([sw.ports.length, sw.ports[8]!.description]).toEqual([10, 'uplink']);
    fitCopper(p!);
    const other = net.add(new Switch('T', 8));
    net.connect(other.ports[0]!, p!);
    expect(() => sw.pullModule(2)).toThrow(/still has a cable/);
  });
});
