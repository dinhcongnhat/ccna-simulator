import { beforeAll, describe, expect, it } from 'vitest';
import { CliSession, LabRun, PcShell, ServerShell, type LabDefinition, type Pc, type Router, type Server } from '../src';
import sample from '../../../docs/examples/three-branches.cnetlab.json';

/** The acceptance scenario: three branches on OSPF, EIGRP and BGP, with NAT, VLANs, Wi-Fi, syslog and NTP. */
describe('three branches over a WAN', () => {
  let run: LabRun;
  const cli = (name: string, ...lines: string[]) => {
    const s = new CliSession(run.device(name), { loggedIn: true, privilege: 15 });
    return lines.map((l) => s.execute(l)).at(-1)!;
  };
  const pc = (name: string, line: string) => new PcShell(run.device(name) as Pc).execute(line);
  const wait = (seconds: number) => {
    for (let k = 0; k < seconds; k++) run.topology.advance(1000);
  };
  /** Round trip times a PC measured, in ms. */
  const times = (out: string) => [...out.matchAll(/time[=<](\d+)ms/g)].map((m) => Number(m[1]));
  beforeAll(() => {
    run = new LabRun(sample as unknown as LabDefinition);
    wait(150);
  });

  it('passes every objective', () => {
    expect(run.grade({ probes: true }).filter((r) => r.status !== 'pass').map((r) => `${r.objective.text}: ${r.detail ?? ''}`)).toEqual([]);
  });

  it('carries each branch by its own protocol', () => {
    const table = cli('HQ', 'show ip route');
    expect(table).toMatch(/O +10\.2\.10\.0\/24 \[110\/2\] via 10\.255\.1\.2/);
    expect(table).toMatch(/O E2 +10\.3\.10\.0\/24 \[110\/20\] via 10\.255\.2\.2/);
    expect(table).toMatch(/B +10\.4\.10\.0\/24 \[20\/0\] via 203\.0\.113\.1/);
    expect(cli('FLOOR2', 'show ip route')).toMatch(/D EX +10\.4\.10\.0\/24 \[170\/\d+\] via 10\.255\.4\.1/);
  });

  it('measures the distance of each site, hop by hop', () => {
    pc('PC1', 'ping 10.2.10.10');
    // 600 km of fibre there and back is 6 ms; two routers leave TTL 126.
    const near = pc('PC1', 'ping 10.2.10.10');
    expect(near).toMatch(/TTL=126/);
    for (const ms of times(near)) expect(ms).toBeGreaterThanOrEqual(6), expect(ms).toBeLessThan(9);
    pc('PC1', 'ping 10.4.10.10');
    const far = pc('PC1', 'ping 10.4.10.10');
    expect(far).toMatch(/TTL=125/);
    for (const ms of times(far)) expect(ms).toBeGreaterThanOrEqual(21), expect(ms).toBeLessThan(26);
  });

  it('translates the way out and nothing between the sites', () => {
    pc('LAPTOP1', 'ping 198.51.100.10');
    pc('PC1', 'ping 10.4.10.10');
    const nat = cli('HQ', 'show ip nat translations');
    expect(nat).toMatch(/icmp 203\.0\.113\.2:\d+ +10\.1\.20\.\d+:\d+ +198\.51\.100\.10/);
    expect(nat).not.toContain('10.4.10.10');
  });

  it('keeps the clocks together and collects the messages of every site', () => {
    for (const r of ['BR1', 'BR2', 'FLOOR2', 'BR3']) expect(cli(r, 'show ntp status'), r).toMatch(/Clock is synchronized, stratum 4, reference is 10\.1\.30\.1/);
    for (const r of ['BR1', 'BR3']) cli(r, 'configure terminal', 'end');
    run.topology.converge();
    const log = new ServerShell(run.device('SRV1') as Server).execute('cat /var/log/syslog');
    expect(log).toMatch(/BR1.*%SYS-5-CONFIG_I|10\.2\.10\.1.*%SYS-5-CONFIG_I/);
    expect(log).toMatch(/BR3.*%SYS-5-CONFIG_I|10\.4\.10\.1.*%SYS-5-CONFIG_I/);
  });

  it('logs a pulled cable and goes the long way round, then comes back', () => {
    const hq = run.device('HQ') as Router;
    const before = pc('PC1', 'tracert 10.2.10.10');
    expect(before).toMatch(/10\.255\.1\.2[\s\S]*10\.2\.10\.10/);
    const link = run.topology.links.find((l) => [l.a, l.b].includes(hq.iface('g0/1')))!;
    run.topology.disconnect(link);
    wait(10);
    const log = cli('HQ', 'show logging');
    expect(log).toMatch(/%LINK-3-UPDOWN: Interface GigabitEthernet0\/1, changed state to down/);
    expect(log).toMatch(/%OSPF-5-ADJCHG: Process 1, Nbr 2\.2\.2\.2 on GigabitEthernet0\/1 from FULL to DOWN/);
    expect(cli('HQ', 'show ip route 10.2.10.0')).toContain('10.255.2.2');
    pc('PC1', 'ping 10.2.10.10');
    const after = pc('PC1', 'tracert 10.2.10.10');
    expect(after).toMatch(/10\.255\.2\.2[\s\S]*10\.255\.3\.1[\s\S]*10\.2\.10\.10/);
    // 2100 km each way now.
    for (const ms of times(pc('PC1', 'ping 10.2.10.10'))) expect(ms).toBeGreaterThanOrEqual(21);
    run.topology.connect(link.a, link.b);
    wait(60);
    expect(cli('HQ', 'show ip route 10.2.10.0')).toContain('10.255.1.2');
  });
});
