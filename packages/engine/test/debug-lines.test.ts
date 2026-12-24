import { beforeEach, describe, expect, it } from 'vitest';
import { CliSession, Pc, PcShell, Router, Server, Switch, Topology, resetMacAllocator } from '../src';
import { ios } from './helpers';

/** PC1 -- R1 -- R2 -- SRV, OSPF between the routers. */
function lab() {
  resetMacAllocator();
  const net = new Topology();
  const pc = net.add(new Pc('PC1'));
  const srv = net.add(new Server('SRV'));
  const [r1, r2] = [net.add(new Router('R1')), net.add(new Router('R2'))];
  net.connect(pc.nic, r1.iface('g0/0'));
  net.connect(r1.iface('g0/1'), r2.iface('g0/0'));
  net.connect(r2.iface('g0/1'), srv.nic);
  pc.configure('10.0.0.10', 24, '10.0.0.1');
  srv.configure('10.0.2.10', 24, '10.0.2.1');
  ios(r1, 'conf t\nint g0/0\nip address 10.0.0.1 255.255.255.0\nno shut\nint g0/1\nip address 10.0.1.1 255.255.255.0\nno shut\nint lo0\nip address 1.1.1.1 255.255.255.255\nrouter ospf 1\nnetwork 0.0.0.0 255.255.255.255 area 0');
  ios(r2, 'conf t\nint g0/0\nip address 10.0.1.2 255.255.255.0\nno shut\nint g0/1\nip address 10.0.2.1 255.255.255.0\nno shut\nrouter ospf 1\nnetwork 0.0.0.0 255.255.255.255 area 0');
  net.converge();
  return { net, pc, srv, r1, r2 };
}

const cli = (d: Router | Switch, ...lines: string[]) => {
  const c = new CliSession(d);
  c.execute('enable');
  return lines.map((l) => c.execute(l)).at(-1)!;
};

describe('debug commands', () => {
  let t: ReturnType<typeof lab>;
  beforeEach(() => (t = lab()));
  const seen = (d: Router | Switch, run: () => void) => {
    const from = d.log.length;
    run();
    return d.log.slice(from).join('\n');
  };

  it('tells what enters and leaves the routing table', () => {
    cli(t.r1, 'debug ip routing');
    const lost = seen(t.r1, () => {
      ios(t.r2, 'conf t\nint g0/1\nshutdown');
      t.net.converge();
    });
    expect(lost).toContain('RT: del 10.0.2.0/24 via 10.0.1.2, ospf metric [110/2]');
    const back = seen(t.r1, () => {
      ios(t.r2, 'conf t\nint g0/1\nno shutdown');
      t.net.converge();
    });
    expect(back).toContain('RT: add 10.0.2.0/24 via 10.0.1.2, ospf metric [110/2]');
    expect(back).not.toContain('RT: add 10.0.0.0/24');
  });

  it('follows OSPF through its events and SPF runs', () => {
    cli(t.r1, 'debug ip ospf events');
    cli(t.r1, 'debug ip ospf spf');
    const out = seen(t.r1, () => {
      ios(t.r2, 'conf t\nint lo5\nip address 5.5.5.5 255.255.255.255');
      t.net.converge();
    });
    expect(out).toMatch(/OSPF-1 EVENT: Rcv Changed Type-1 LSA, LSID 10\.0\.2\.1, Adv-Rtr 10\.0\.2\.1, Seq# 8000000\w/);
    expect(out).toContain('OSPF-1 INTRA: Running SPF for area 0, SPF-type Full');
    // Nothing changed: the tree is not computed again.
    expect(seen(t.r1, () => t.net.converge())).not.toContain('SPF');
  });

  it('shows a DHCP lease being given and taken back', () => {
    ios(t.r1, 'conf t\nip dhcp excluded-address 10.0.0.1 10.0.0.9\nip dhcp pool LAN\nnetwork 10.0.0.0 255.255.255.0\ndefault-router 10.0.0.1');
    cli(t.r1, 'debug ip dhcp server events');
    const out = seen(t.r1, () => {
      const pc = new PcShell(t.pc);
      pc.execute('ipconfig /renew');
      pc.execute('ipconfig /release');
    });
    expect(out).toMatch(/DHCPD: assigned IP address 10\.0\.0\.10 to client 01[\da-f]{2}\./);
    expect(out).toContain('DHCPD: returned 10.0.0.10 to address pool LAN.');
  });

  it('shows RADIUS packets, the methods tried and their verdict', () => {
    cli(t.r1, 'debug aaa authentication');
    cli(t.r1, 'debug radius');
    ios(t.r1, 'conf t\nusername admin secret cisco\naaa new-model\nradius server ISE\naddress ipv4 10.0.2.99 auth-port 1812 acct-port 1813\nkey k\ntimeout 2\nretransmit 1\nexit\naaa authentication login default group radius local');
    const at = t.net.scheduler.now;
    const out = seen(t.r1, () => {
      expect(t.r1.login('vty', 'ssh', 'admin', 'cisco').ok).toBe(true);
    });
    expect(out).toMatch(/AAA\/AUTHEN\/START \(\d+\): Method=radius/);
    expect(out).toContain('RADIUS: Retransmit to (10.0.2.99:1812,1813)');
    expect(out).toContain('RADIUS: No response from (10.0.2.99:1812,1813)');
    expect(out).toMatch(/AAA\/AUTHEN\/START \(\d+\): Method=LOCAL/);
    expect(out).toMatch(/AAA\/AUTHEN \(\d+\): status = PASS/);
    // Two tries of two seconds each.
    expect(t.net.scheduler.now - at).toBeGreaterThanOrEqual(4000);
    expect(t.net.scheduler.now - at).toBeLessThan(5000);
  });

  it('prints one flag by several names, and turns everything off', () => {
    expect(cli(t.r1, 'debug standby events')).toBe('HSRP debugging is on');
    expect(cli(t.r1, 'show debugging')).toContain('HSRP debugging is on');
    expect(cli(t.r1, 'undebug all')).toContain('All possible debugging has been turned off');
    expect(cli(t.r1, 'show debugging')).not.toContain('HSRP');
  });
});

describe('source interfaces', () => {
  it('sends syslog, TFTP, telnet, DNS and traps from the interface that is named', () => {
    const t = lab();
    const from = new Map<string, string>();
    t.srv.nic.device.watchFrame = (dir, _i, f) => {
      const p = f.payload;
      if (dir === 'in' && 'srcPort' in p && (p.kind === 'udp' || p.kind === 'tcp')) from.set(`${p.kind}/${p.dstPort}`, p.src);
    };
    const tries = () => {
      from.clear();
      cli(t.r1, 'copy running-config tftp:', '10.0.2.10', 'r1.cfg');
      cli(t.r1, 'telnet 10.0.2.10');
      cli(t.r1, 'ping www.lab.local');
      ios(t.r1, 'conf t\nint lo9\nshutdown');
      t.net.converge();
      ios(t.r1, 'conf t\nint lo9\nno shutdown');
      t.net.converge();
      return Object.fromEntries(from);
    };
    ios(t.r1, 'conf t\nip name-server 10.0.2.10\nsnmp-server host 10.0.2.10 version 2c public\nsnmp-server enable traps\nint lo9\nip address 9.9.9.9 255.255.255.255');
    t.net.converge();
    expect(tries()).toMatchObject({ 'udp/69': '10.0.1.1', 'tcp/23': '10.0.1.1', 'udp/53': '10.0.1.1', 'udp/162': '10.0.1.1' });
    ios(t.r1, 'conf t\nip tftp source-interface lo0\nip telnet source-interface lo0\nip domain lookup source-interface lo0\nsnmp-server trap-source lo0');
    expect(tries()).toMatchObject({ 'udp/69': '1.1.1.1', 'tcp/23': '1.1.1.1', 'udp/53': '1.1.1.1', 'udp/162': '1.1.1.1' });
    // An interface that is down has no address to speak from.
    ios(t.r1, 'conf t\nint lo0\nshutdown');
    t.net.converge();
    expect(tries()).toMatchObject({ 'udp/69': '10.0.1.1' });
  });
});
