import { beforeEach, describe, expect, it } from 'vitest';
import { CliSession, LabRun, PcShell, ServerShell, Switch, suggestObjectives, type Firewall, type LabDefinition, type Pc, type Server } from '../src';
import sample from '../../../docs/examples/enterprise-security.cnetlab.json';

/** An enterprise: two ISPs, a firewall pair, a DMZ, a redundant core, guest Wi-Fi and a branch over IPsec. */
describe('enterprise with firewalls', () => {
  let run: LabRun;
  const cli = (name: string, ...lines: string[]) => {
    const s = new CliSession(run.device(name), { loggedIn: true, privilege: 15 });
    return lines.map((l) => s.execute(l)).at(-1)!;
  };
  const pc = (name: string, line: string) => new PcShell(run.device(name) as Pc).execute(line);
  const fw = (name: string) => run.device(name) as Firewall;
  const wait = (seconds: number) => {
    for (let k = 0; k < seconds; k++) run.topology.advance(1000);
  };
  const unplug = (name: string, port: string) => {
    const i = run.device(name).iface(port);
    const link = run.topology.links.find((l) => l.a === i || l.b === i)!;
    run.topology.disconnect(link);
    run.topology.converge();
    wait(10);
    return () => {
      run.topology.connect(link.a, link.b);
      wait(60);
    };
  };
  /** Replies to four pings, once ARP has been resolved. */
  const reaches = (from: string, to: string) => {
    pc(from, `ping ${to}`);
    return pc(from, `ping ${to}`).match(/Reply from [\d.]+: bytes/g)?.length ?? 0;
  };
  beforeEach(() => {
    run = new LabRun(sample as unknown as LabDefinition);
    wait(90);
  });

  it('passes every objective', () => {
    expect(run.grade({ probes: true }).filter((r) => r.status !== 'pass').map((r) => `${r.objective.text}: ${r.detail ?? ''}`)).toEqual([]);
  });

  it('starts without a broadcast storm: every ring of switches is cut before traffic flows', () => {
    expect(run.topology.scheduler.pending).toBeLessThan(50);
    for (const vlan of [10, 99]) {
      const blocked = ['CORE1', 'CORE2', 'SSW1', 'ASW1', 'ASW2'].flatMap((n) => {
        const s = run.device(n) as Switch;
        return [...(s.stp.vlans.get(vlan)?.ports.keys() ?? [])].filter((p) => !s.stp.forwarding(p, vlan));
      });
      expect(blocked.length, `VLAN ${vlan}`).toBe(vlan === 10 ? 1 : 3);
    }
  });

  it('keeps an open connection and the tunnel when the active firewall loses the inside', () => {
    const user = run.device('PC1') as Pc;
    const conn = user.connect('198.51.100.10', 80);
    run.topology.run();
    expect(conn.status).toBe('open');
    expect(reaches('BPC1', '10.80.40.10')).toBe(4);
    const back = unplug('FW1', 'Gi0/1');
    expect(fw('FW2').failover.role).toBe('active');
    expect(cli('FW2', 'show conn')).toContain(`10.80.10.100:${conn.localPort}`);
    expect(reaches('PC1', '198.51.100.10')).toBe(4);
    expect(reaches('BPC1', '10.80.40.10')).toBe(4);
    expect(fw('BFW1').vpn.isUp('203.0.113.2')).toBe(true);
    back();
    expect(fw('FW1').failover.role).toBe('standby');
    expect(reaches('PC1', '198.51.100.10')).toBe(4);
  });

  it('survives the loss of an ISP', () => {
    unplug('EDGE1', 'Gi0/0');
    expect(cli('EDGE2', 'show standby brief')).toMatch(/Gi0\/1 .*Active/);
    expect(reaches('PC2', '198.51.100.10')).toBe(4);
  });

  it('survives the loss of a core switch', () => {
    run.device('CORE1').powered = false;
    run.topology.converge();
    wait(30);
    expect(cli('CORE2', 'show standby brief')).toMatch(/Vl10 .*Active/);
    // FW1 lost its inside with CORE1, so FW2 has taken over.
    expect(fw('FW2').failover.role).toBe('active');
    expect(reaches('PC1', '10.80.40.10')).toBe(4);
    expect(reaches('PC1', '198.51.100.10')).toBe(4);
  });

  it('publishes the web site to everybody and nothing else to guests', () => {
    for (const who of ['GUEST1', 'PC1', 'BPC1']) expect(pc(who, 'curl http://www.corp.lab'), who).toContain('<title>Corp</title>');
    expect(pc('GUEST1', 'curl http://10.80.40.10')).toMatch(/Failed to connect/);
    expect(pc('PC1', 'curl http://www.games.lab')).not.toContain('<title>');
    expect(cli('FW1', 'show access-list GUEST-IN')).toMatch(/deny ip any object-group PRIVATE log \(hitcnt=[1-9]/);
    const log = new ServerShell(run.device('LOG1') as Server).execute('cat /var/log/syslog');
    expect(log).toMatch(/FW1: .*%FW-5-304002: Access denied URL http:\/\/www\.games\.lab/);
    expect(log).toMatch(/%FW-6-106100: access-list GUEST-IN denied tcp/);
  });
});

describe('objective suggestions', () => {
  it('lists what the running network can be graded on, and every one of them holds', () => {
    const run = new LabRun(sample as unknown as LabDefinition);
    for (let k = 0; k < 90; k++) run.topology.advance(1000);
    const found = suggestObjectives(run.topology);
    const of = (type: string) => found.filter((s) => s.check.type === type).map((s) => s.text);
    expect(new Set(found.map((s) => s.topic))).toEqual(new Set(['routing', 'switching', 'redundancy', 'services', 'firewall', 'wireless']));
    expect(of('bgpNeighbor')).toContain('EDGE1 · BGP 100.64.1.1 (AS 64501)');
    expect(of('failover')).toEqual(['FW1 · Failover', 'FW2 · Failover']);
    expect(of('firewallZone')).toContain('FW1 · Gi0/2 = dmz (50)');
    expect(of('hsrp')).toContain('CORE2 · HSRP 20 Active · 10.80.20.1');
    expect(of('etherchannel')).toContain('CORE1 · EtherChannel 1 (2)');
    expect(of('wirelessClient')).toEqual(['LAPTOP1 · Wi-Fi Corp', 'GUEST1 · Wi-Fi Guest']);
    // Taken to a network without the configuration, they are what is left to do.
    const blank = JSON.parse(JSON.stringify(sample)) as LabDefinition;
    for (const d of blank.topology.devices) if (d.kind !== 'pc') delete d.config;
    blank.objectives = found.map(({ text, check }) => ({ text, check }));
    const passing = new LabRun(blank).grade().filter((r) => r.status === 'pass');
    expect(passing.map((r) => r.objective.text)).toEqual([]);
  });
});
