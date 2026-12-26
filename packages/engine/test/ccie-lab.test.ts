import { beforeAll, describe, expect, it } from 'vitest';
import { CliSession, LabRun, PcShell, type LabDefinition, type Pc } from '../src';
import sample from '../../../docs/examples/ccie-ospf-mpls.cnetlab.json';

/** Six routers, four switches and three backbones: OSPF in four areas, MPLS, RIP and EIGRP, for IPv4 and IPv6. */
describe('a large routing lab', () => {
  let run: LabRun;
  const cli = (name: string, ...lines: string[]) => {
    const s = new CliSession(run.device(name), { loggedIn: true, privilege: 15 });
    return lines.map((l) => s.execute(l)).at(-1)!;
  };
  const pc = (name: string, line: string) => new PcShell(run.device(name) as Pc).execute(line);
  const wait = (seconds: number) => {
    for (let k = 0; k < seconds; k++) run.topology.advance(1000);
  };
  beforeAll(() => {
    run = new LabRun(sample as unknown as LabDefinition);
    wait(30);
  }, 60_000);

  it('passes every objective', () => {
    // The first ping over each new path loses packets to ARP, as on real routers.
    run.grade({ probes: true });
    expect(run.grade({ probes: true }).filter((r) => r.status !== 'pass').map((r) => `${r.objective.text}: ${r.detail ?? ''}`)).toEqual([]);
  });

  it('gives each router the neighbors its circuits lead to, and no others', () => {
    const ids = (name: string) => [...cli(name, 'show ip ospf neighbor').matchAll(/^150\.1\.(\d+)\.\d+ .*(?:GigabitEthernet|Vlan|Port)/gm)].map((m) => Number(m[1])).sort((a, b) => a - b);
    expect(Object.fromEntries(['R1', 'R2', 'R3', 'R4', 'R5', 'R6'].map((r) => [r, ids(r)]))).toEqual({ R1: [4, 5, 7], R2: [3, 5, 8], R3: [2, 4, 6, 9], R4: [1, 3, 5], R5: [1, 2, 4, 6, 10], R6: [3, 5] });
  });

  it('joins the far areas to the backbone with virtual links', () => {
    for (const [name, peer] of [['R1', '150.1.5.5'], ['R5', '150.1.1.1'], ['R2', '150.1.8.8'], ['SW2', '150.1.2.2']] as const) expect(cli(name, 'show ip ospf virtual-links')).toMatch(new RegExp(`to router ${peer.replaceAll('.', '\\.')} is up[^]*Adjacency State FULL`));
  });

  it('hears every external IPv6 route on a router with two ways to the one that brings it', () => {
    // A database description made earlier came in later, over the slower of two links, and took the news back out.
    for (const name of ['R1', 'R2', 'R3', 'R4', 'R5']) expect(cli(name, 'show ipv6 route ospf'), name).toMatch(/OE2 2001:200::\/64/);
  });

  it('announces a loopback by its address in other areas: /128 for IPv6, and circuits as /32', () => {
    const six = cli('SW1', 'show ipv6 route ospf');
    expect(six).toMatch(/OI +2001:150:1:1::1\/128/);
    expect(six).not.toMatch(/\/32 /);
    expect(cli('SW1', 'show ip route ospf')).toMatch(/O IA +178\.1\.0\.5\/32 \[110\/66\]/);
    expect(cli('SW1', 'show ip route ospf')).not.toMatch(/O IA +178\.1\.0\.0\/24/);
  });

  it('has a label from both ends of every LDP session', () => {
    expect(cli('R1', 'show mpls forwarding-table')).toMatch(/Pop Label +150\.1\.5\.5\/32/);
    expect(cli('R5', 'show mpls forwarding-table')).toMatch(/Pop Label +150\.1\.1\.1\/32/);
    expect(cli('R6', 'show mpls forwarding-table')).toMatch(/Pop Label +150\.1\.3\.3\/32/);
  });

  it('comes to rest: equal-cost RIP routes keep their order, so a show command changes nothing', () => {
    for (const name of ['BB2', 'BB3', 'R5']) {
      const routes = () => cli(name, 'show ip route rip').replace(/\d\d:\d\d:\d\d/g, '');
      const first = routes();
      for (let k = 0; k < 6; k++) expect(routes(), name).toBe(first);
    }
  });

  it('finds the other way round when R5 loses its LAN to the switches', () => {
    expect(pc('PC1', 'tracert 178.1.3.100')).toMatch(/178\.1\.50\.10/);
    cli('R5', 'configure terminal', 'interface Gi0/0', 'shutdown', 'end');
    wait(5);
    pc('PC1', 'ping 178.1.3.100');
    expect(pc('PC1', 'ping 178.1.3.100')).toMatch(/Received = 4/);
    expect(pc('PC1', 'tracert 178.1.3.100')).not.toMatch(/178\.1\.50\.10/);
  }, 20_000);
});
