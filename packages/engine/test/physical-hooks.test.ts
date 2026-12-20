import { describe, expect, it } from 'vitest';
import { CliSession, Pc, Router, Switch, Topology, createDevice } from '../src';

describe('engine physical integration hooks', () => {
  it('drops scheduled frames when the wired link is unplugged before delivery', () => {
    const net = new Topology();
    const pc1 = net.add(new Pc('PC1'));
    const pc2 = net.add(new Pc('PC2'));
    pc1.configure('10.0.0.1', 24);
    pc2.configure('10.0.0.2', 24);
    const link = net.connect(pc1.nic, pc2.nic);

    // Queue an ARP/ICMP frame on the wire, then unplug BEFORE scheduler runs.
    pc1.ping('10.0.0.2', 1);
    expect(net.scheduler.pending).toBeGreaterThan(0);
    net.disconnect(link);

    const beforeIn = pc2.nic.counters.in;
    net.run();
    expect(pc2.nic.counters.in).toBe(beforeIn);
    expect(net.trace.length).toBe(0);

    // Reconnecting creates a new link ID, and subsequent pings succeed.
    net.connect(pc1.nic, pc2.nic);
    const results = pc1.ping('10.0.0.2', 2);
    net.run();
    expect(results.some((r) => r.success)).toBe(true);
  });

  it('gates interface line state, forwarding, and protocol rounds on device.powered without altering adminUp', () => {
    const net = new Topology();
    const sw = net.add(new Switch('SW1'));
    const pc1 = net.add(new Pc('PC1'));
    const pc2 = net.add(new Pc('PC2'));
    pc1.configure('192.168.10.10', 24);
    pc2.configure('192.168.10.20', 24);
    net.connect(pc1.nic, sw.iface('g0/1'));
    net.connect(pc2.nic, sw.iface('g0/2'));
    net.converge();

    // Baseline ping works.
    const up1 = pc1.ping('192.168.10.20', 2);
    net.run();
    expect(up1.some((r) => r.success)).toBe(true);

    // Power off switch: ports go down, peers see down, adminUp remains true!
    sw.powered = false;
    expect(sw.iface('g0/1').adminUp).toBe(true);
    expect(sw.iface('g0/1').isUp).toBe(false);
    expect(pc1.nic.isUp).toBe(false);
    net.advance(30_000);
    net.converge();

    const down = pc1.ping('192.168.10.20', 2);
    net.run();
    expect(down.every((r) => !r.success)).toBe(true);

    // Power off in-flight delivery drop check
    sw.powered = true;
    net.converge();
    pc1.ping('192.168.10.20', 1);
    sw.powered = false;
    const swInBefore = sw.iface('g0/1').counters.in;
    net.run();
    expect(sw.iface('g0/1').counters.in).toBe(swInBefore);

    // Restore power: ports come back up and traffic resumes.
    sw.powered = true;
    net.converge();
    expect(sw.iface('g0/1').isUp).toBe(true);
    expect(pc1.nic.isUp).toBe(true);
    const up2 = pc1.ping('192.168.10.20', 2);
    net.run();
    expect(up2.every((r) => r.success)).toBe(true);
  });

  it('drops wireless air frames when an endpoint is powered off in flight', () => {
    const net = new Topology();
    const laptop = net.add(createDevice('pc', 'LAP1', { wireless: true })) as Pc;
    const ap = net.add(createDevice('ap', 'AP1'));
    laptop.powered = false;
    net.transmitAir(laptop.nic, ap.interfaces[0]!, `air:${ap.id}`, {
      src: laptop.nic.mac,
      dst: ap.interfaces[0]!.mac,
      payload: { kind: 'arp', op: 'request', senderMac: laptop.nic.mac, senderIp: '10.0.0.1', targetMac: '0000.0000.0000', targetIp: '10.0.0.2' },
    });
    const beforeIn = ap.interfaces[0]!.counters.in;
    net.run();
    expect(ap.interfaces[0]!.counters.in).toBe(beforeIn);
  });

  it('supports verified 24-port switches and custom-port routers via createDevice', () => {
    const net = new Topology();
    const sw24 = net.add(createDevice('switch', 'SW24', { portCount: 24 })) as Switch;
    const r4 = net.add(createDevice('router', 'R4', { portCount: 4 })) as Router;
    const pc1 = net.add(new Pc('PC1'));
    const pc2 = net.add(new Pc('PC2'));

    expect(sw24.ports).toHaveLength(24);
    expect(sw24.iface('g0/24').name).toBe('GigabitEthernet0/24');
    expect(r4.interfaces.filter((i) => i.kind === 'physical')).toHaveLength(4);
    expect(r4.iface('g0/3').name).toBe('GigabitEthernet0/3');

    net.connect(pc1.nic, sw24.iface('g0/1'));
    net.connect(pc2.nic, sw24.iface('g0/24'));
    pc1.configure('10.24.0.1', 24);
    pc2.configure('10.24.0.2', 24);

    const cli = new CliSession(sw24, { loggedIn: true });
    cli.execute('enable');
    cli.execute('configure terminal');
    cli.execute('vlan 24');
    cli.execute('interface range g0/1 - 24');
    cli.execute('switchport mode access');
    cli.execute('switchport access vlan 24');
    cli.execute('end');
    net.converge();

    expect(sw24.iface('g0/24').accessVlan).toBe(24);
    const res = pc1.ping('10.24.0.2', 3);
    net.run();
    expect(res.filter((r) => r.success).length).toBeGreaterThanOrEqual(2);
  });
});
