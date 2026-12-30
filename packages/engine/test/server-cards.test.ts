import { describe, expect, it } from 'vitest';
import { captureDevice, configureDevice, copyNetwork, createDevice, createShell, layoutOf, Pc, Server, Topology } from '../src';

function twoNetworks() {
  const t = new Topology();
  const srv = t.add(new Server('SRV'));
  const a = t.add(new Pc('A'));
  const b = t.add(new Pc('B'));
  const [eth1] = srv.addPorts(2);
  t.connect(a.nic, srv.nic);
  t.connect(b.nic, eth1!);
  const sh = createShell(srv);
  srv.configure('10.0.1.1', 24);
  a.configure('10.0.1.10', 24, '10.0.1.1');
  b.configure('10.0.2.10', 24, '10.0.2.1');
  return { t, srv, a, b, sh, eth1: eth1! };
}

describe('extra network cards of a server', () => {
  it('names the ports, and refuses more than fit', () => {
    const s = new Server('S');
    expect(s.addPorts(4, 'sfp+').map((p) => p.name)).toEqual(['Ethernet1', 'Ethernet2', 'Ethernet3', 'Ethernet4']);
    s.addPorts(4);
    expect(() => s.addPorts(1)).toThrow(/at most 9/);
    expect(s.dhcpEnabled).toBe(new Server('X').dhcpEnabled);
  });

  it('serves a network of its own on each card, and does not route between them', () => {
    const { t, srv, a, b, sh, eth1 } = twoNetworks();
    expect(sh.execute('ip addr add 10.0.2.1/24 dev eth1')).toBe('');
    expect(eth1.ip).toEqual({ address: '10.0.2.1', prefix: 24 });
    t.converge();
    expect(createShell(b).execute('ping 10.0.2.1')).toMatch(/Reply from 10\.0\.2\.1/);
    expect(sh.execute('ping 10.0.2.10')).toMatch(/10\.0\.2\.10/);
    expect(srv.arpTable.get('10.0.2.10')?.iface).toBe(eth1);
    expect(createShell(a).execute('ping 10.0.2.10')).not.toMatch(/Reply from 10\.0\.2\.10/);
    expect(sh.execute('ip route')).toMatch(/10\.0\.2\.0\/24 dev eth1 .*src 10\.0\.2\.1/);
    expect(sh.execute('ip addr show eth1')).toMatch(/inet 10\.0\.2\.1\/24/);
    expect(sh.execute('ip addr show eth1')).not.toMatch(/eth0/);
  });

  it('says what is wrong with an address, and takes one away', () => {
    const { sh, eth1 } = twoNetworks();
    expect(sh.execute('ip addr add 10.0.2.300/24 dev eth1')).toMatch(/^Error/);
    expect(sh.execute('ip addr add 10.0.2.1 dev eth1')).toMatch(/^Error/);
    expect(sh.execute('ip addr add 10.0.2.1/24 dev eth7')).toMatch(/Cannot find device/);
    sh.execute('ip addr add 10.0.2.1/24 dev eth1');
    expect(sh.execute('ip addr del 10.0.9.9/24 dev eth1')).toMatch(/Cannot assign/);
    expect(sh.execute('ip addr del 10.0.2.1/24 dev eth1')).toBe('');
    expect(eth1.ip).toBeUndefined();
    expect(sh.execute('ip link set eth1 down')).toBe('');
    expect(eth1.adminUp).toBe(false);
    expect(sh.execute('ip link set eth1 up')).toBe('');
  });

  it('leases addresses to the clients behind each card', () => {
    const { t, srv, b, sh } = twoNetworks();
    sh.execute('ip addr add 10.0.2.1/24 dev eth1');
    srv.dhcpServer.pools.set('TWO', { name: 'TWO', network: '10.0.2.0', prefix: 24, defaultRouter: '10.0.2.1', leaseDays: 1 });
    srv.dhcpEnabled = true;
    b.renew();
    t.run();
    expect(b.dhcpState).toBe('bound');
    expect(b.nic.ip?.address).toMatch(/^10\.0\.2\./);
    expect(b.nic.ip?.address).not.toBe('10.0.2.1');
  });

  it('comes back from a saved lab and in a copy with cards and addresses', () => {
    const { t, srv, sh } = twoNetworks();
    sh.execute('ip addr add 10.0.2.1/24 dev eth1');
    const spec = captureDevice(srv);
    expect(spec.layout).toBe('3ge');
    expect(spec.cards).toEqual({ Ethernet1: '10.0.2.1/24' });
    const again = createDevice('server', 'SRV', { portCount: spec.layout }) as Server;
    configureDevice(again, JSON.parse(JSON.stringify(spec)));
    expect(layoutOf([again.nic, ...again.cards])).toBe('3ge');
    expect(again.cards[0]!.ip).toEqual({ address: '10.0.2.1', prefix: 24 });
    const twin = [...copyNetwork(t).topology.devices.values()].find((d) => d.hostname === 'SRV') as Server;
    expect(twin.cards.map((p) => p.ip?.address)).toEqual(['10.0.2.1', undefined]);
  });
});
