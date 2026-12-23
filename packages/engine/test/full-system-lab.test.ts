import { beforeEach, describe, expect, it } from 'vitest';
import { CliSession, LabRun, PcShell, type LabDefinition, type Pc } from '../src';
import { captureDevice, configureDevice } from '../src/labs/capture';
import answer from '../../../docs/examples/kiem-thu-tong-hop-dap-an.cnetlab.json';
import task from '../../../docs/examples/kiem-thu-tong-hop.cnetlab.json';

/** The lab for testing the whole system by hand: every step the guide describes is played here. */
describe('the full system lab', { timeout: 40_000 }, () => {
  let run: LabRun;
  const cli = (name: string, ...lines: string[]) => {
    const s = new CliSession(run.device(name), { loggedIn: true, privilege: 15 });
    return lines.map((l) => s.execute(l)).at(-1)!;
  };
  const conf = (name: string, ...lines: string[]) => cli(name, 'configure terminal', ...lines);
  const pc = (name: string, line: string) => new PcShell(run.device(name) as Pc).execute(line);
  const wait = (seconds: number) => {
    for (let k = 0; k < seconds; k++) run.topology.advance(1000);
  };
  const reaches = (from: string, to: string) => {
    pc(from, `ping ${to}`);
    return /Reply from [\d.]+: bytes/.test(pc(from, `ping ${to}`));
  };
  const failed = () => run.grade({ probes: true }).filter((r) => r.status !== 'pass').map((r) => `${r.objective.text}: ${r.detail ?? ''}`);
  beforeEach(() => {
    run = new LabRun(answer as unknown as LabDefinition);
    wait(60);
  });

  it('passes every objective as the answer has it', () => expect(failed()).toEqual([]));

  it('moves to the other provider when ISP-A fails, and back', () => {
    expect(pc('PC-NV1', 'tracert -d 198.51.100.10')).toContain('203.0.113.1');
    conf('ISP-A', 'interface Gi0/1', 'shutdown');
    wait(60);
    expect(cli('FW1', 'show track')).toMatch(/Down/);
    expect(cli('CORE1', 'show ip route 0.0.0.0')).toContain('10.10.255.1');
    expect(reaches('PC-NV1', '198.51.100.10')).toBe(true);
    conf('ISP-A', 'interface Gi0/1', 'no shutdown');
    wait(60);
    expect(cli('CORE1', 'show ip route 0.0.0.0')).toContain('10.10.254.1');
    expect(reaches('PC-NV1', '198.51.100.10')).toBe(true);
  });

  it('reaches Da Nang through DMVPN when MPLS fails, and back', () => {
    expect(cli('R-HCM', 'show ip route 10.20.10.0')).toMatch(/bgp 65010/);
    conf('PE1', 'interface Gi0/1', 'shutdown');
    wait(30);
    expect(cli('R-HCM', 'show ip route 10.20.10.0')).toMatch(/eigrp 100/);
    expect(reaches('PC-NV1', '10.20.50.10')).toBe(true);
    expect(reaches('PC-DN1', '10.10.40.10')).toBe(true);
    conf('PE1', 'interface Gi0/1', 'no shutdown');
    wait(90);
    expect(cli('R-HCM', 'show ip route 10.20.10.0')).toMatch(/bgp 65010/);
    expect(reaches('PC-NV1', '10.20.50.10')).toBe(true);
  });

  it('goes on with FW2 when FW1 loses its power', () => {
    run.device('FW1').powered = false;
    run.topology.converge();
    wait(60);
    expect(cli('FW2', 'show failover')).toMatch(/This host: Secondary - Active/);
    expect(reaches('PC-NV1', '198.51.100.10')).toBe(true);
    expect(reaches('PC-DT', '10.10.40.10')).toBe(true);
  });

  it('goes on with FW2 when FW1 loses its link to the provider, and hands back', () => {
    conf('SW-BIEN', 'interface Gi0/2', 'shutdown');
    wait(60);
    expect(cli('FW2', 'show failover')).toMatch(/This host: Secondary - Active/);
    // FW1 withdrew the default route under the router ID that FW2 has now.
    expect(cli('CORE1', 'show ip route 0.0.0.0')).toContain('10.10.254.1');
    expect(reaches('PC-NV1', '198.51.100.10')).toBe(true);
    expect(reaches('PC-DT', '10.10.40.10')).toBe(true);
    conf('SW-BIEN', 'interface Gi0/2', 'no shutdown');
    wait(60);
    cli('FW1', 'failover active');
    wait(60);
    expect(cli('FW1', 'show failover')).toMatch(/This host: Primary - Active/);
    expect(reaches('PC-DT', '10.10.40.10')).toBe(true);
  });
  it('gives VLAN 10 to CORE2 when CORE1 loses its way to the router', () => {
    conf('CORE1', 'interface Gi0/2', 'shutdown');
    wait(20);
    expect(cli('CORE2', 'show standby brief')).toMatch(/Vl10 +10 +100 P Active/);
    expect(reaches('PC-NV1', '10.20.50.10')).toBe(true);
  });

  it('lets two branches talk directly once MPLS is gone', () => {
    // While MPLS works the hub sends Da Nang's traffic there, so there is nothing to shorten.
    expect(reaches('PC-CT', '10.20.50.10')).toBe(true);
    expect(cli('R-CT', 'show ip nhrp shortcut')).not.toMatch(/10\.20\.50/);
    conf('PE1', 'interface Gi0/1', 'shutdown');
    wait(30);
    expect(reaches('PC-CT', '10.20.50.10')).toBe(true);
    wait(5);
    expect(cli('R-CT', 'show ip nhrp shortcut')).toMatch(/10\.20\.50\.0\/24 via 10\.0\.100\.2/);
    expect(cli('R-CT', 'show dmvpn')).toMatch(/192\.0\.2\.6 +10\.0\.100\.2 +UP/);
    expect(pc('PC-CT', 'tracert -d 10.20.50.10')).not.toContain('10.0.100.1');
  });

  it('carries multicast from one VLAN to another', () => {
    (run.device('PC-KT1') as Pc).stream('239.10.10.10', { count: 20, interval: 100 });
    wait(5);
    expect(cli('CORE1', 'show ip mroute')).toMatch(/239\.10\.10\.10/);
    expect([...(run.device('PC-NV1') as Pc).igmp.received.values()].at(-1)?.packets).toBeGreaterThan(0);
  });

  it('is solved by typing the answer into the task, in any order of devices', () => {
    run = new LabRun(task as unknown as LabDefinition);
    expect(failed().length).toBeGreaterThan(35);
    run.topology.hold(() => {
      for (const d of answer.topology.devices) {
        const given = task.topology.devices.find((x) => x.hostname === d.hostname)!;
        if ('config' in d && d.config && !('config' in given && given.config)) configureDevice(run.device(d.hostname), d as never);
      }
    });
    wait(60);
    (run.device('PC-NHA') as Pc).remote.connect('Công ty');
    wait(60);
    expect(failed()).toEqual([]);
  });

  it('grades 802.1X on a copy of the lab that has just started, with only the first part done', () => {
    const first = ['SW-BIEN', 'CORE1', 'CORE2', 'ACC1', 'ACC2'];
    const lab = JSON.parse(JSON.stringify(task));
    lab.topology.devices = lab.topology.devices.map((d: { hostname: string }) => (first.includes(d.hostname) ? answer.topology.devices.find((x) => x.hostname === d.hostname) : d));
    run = new LabRun(lab);
    run.settle(15);
    expect(failed().filter((f) => f.includes('PC-NV2'))).toEqual([]);
  });

  it('still works after it was saved, SSH keys included', () => {
    const lab = JSON.parse(JSON.stringify(answer)) as LabDefinition;
    lab.topology.devices = lab.topology.devices.map((d) => ({ ...captureDevice(run.device(d.hostname)), at: d.at }));
    run = new LabRun(lab);
    wait(60);
    expect(run.device('R-HCM')).toHaveProperty('mgmt.rsaModulus', 2048);
    expect(failed()).toEqual([]);
  });
});
