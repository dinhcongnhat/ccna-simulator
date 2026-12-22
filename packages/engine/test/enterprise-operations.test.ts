import { beforeEach, describe, expect, it } from 'vitest';
import { CliSession, LabRun, PcShell, suggestObjectives, type Firewall, type LabDefinition, type Pc } from '../src';
import sample from '../../../docs/examples/enterprise-operations.cnetlab.json';

/** How a company really runs: a leased line with a PPPoE backup, a branch on PPPoE, and people at home on the VPN. */
describe('enterprise operations', { timeout: 30_000 }, () => {
  let run: LabRun;
  const cli = (name: string, ...lines: string[]) => {
    const s = new CliSession(run.device(name), { loggedIn: true, privilege: 15 });
    return lines.map((l) => s.execute(l)).at(-1)!;
  };
  const pc = (name: string, line: string) => new PcShell(run.device(name) as Pc).execute(line);
  const wait = (seconds: number) => {
    for (let k = 0; k < seconds; k++) run.topology.advance(1000);
  };
  const reaches = (from: string, to: string) => {
    pc(from, `ping ${to}`);
    return pc(from, `ping ${to}`).match(/Reply from [\d.]+: bytes/g)?.length ?? 0;
  };
  beforeEach(() => {
    run = new LabRun(sample as unknown as LabDefinition);
    wait(60);
  });

  it('takes every line of every configuration', () => {
    const refused = sample.topology.devices.flatMap((d) => {
      if (!('config' in d) || !d.config || d.kind === 'server') return [];
      const s = new CliSession(run.device(d.hostname), { loggedIn: true, privilege: 15 });
      return d.config.split('\n').map((l) => [l, s.execute(l)] as const).filter(([, o]) => /^\s*\^|^%/.test(o) && !/^%Warning: portfast|already exists/.test(o)).map(([l, o]) => `${d.hostname}: ${l} -> ${o}`);
    });
    expect(refused).toEqual([]);
  });

  it('is graded at once from a copy, as My Lab does: the VPN is up as soon as the copy starts', () => {
    const results = new LabRun(sample as unknown as LabDefinition).grade({ probes: true });
    expect(results.filter((r) => r.status !== 'pass').map((r) => `${r.objective.text}: ${r.detail ?? ''}`)).toEqual([]);
  });

  it('passes every objective', () => {
    expect(run.grade({ probes: true }).filter((r) => r.status !== 'pass').map((r) => `${r.objective.text}: ${r.detail ?? ''}`)).toEqual([]);
  });

  it('moves to the PPPoE line when the leased line dies with its cable still up, and back', () => {
    expect(reaches('PC-NV1', '198.51.100.10')).toBe(4);
    cli('ISP-A', 'configure terminal', 'interface Gi0/1', 'ip address 203.0.113.6 255.255.255.248');
    wait(40);
    expect(run.device('FW-HCM').iface('Gi0/0').isUp).toBe(true);
    expect(cli('FW-HCM', 'show track')).toMatch(/Down/);
    expect(cli('FW-HCM', 'show route')).toMatch(/0\.0\.0\.0.*192\.0\.2\.1/);
    expect(reaches('PC-NV1', '198.51.100.10')).toBe(4);
    cli('ISP-A', 'configure terminal', 'interface Gi0/1', 'ip address 203.0.113.1 255.255.255.248');
    wait(40);
    expect(cli('FW-HCM', 'show route')).toMatch(/0\.0\.0\.0.*203\.0\.113\.1/);
    expect(reaches('PC-NV1', '198.51.100.10')).toBe(4);
  });

  it('keeps the branch, the public web site and people at home working on the backup line', () => {
    expect(reaches('PC-DN1', '10.10.40.10')).toBe(4);
    expect(pc('PC-AN', 'curl http://192.0.2.11')).toContain('<title>Công ty</title>');
    cli('ISP-A', 'configure terminal', 'interface Gi0/1', 'shutdown');
    wait(60);
    reaches('PC-DN1', '10.10.40.10');
    wait(60);
    expect(reaches('PC-DN1', '10.10.40.10')).toBe(4);
    expect(cli('FW-DN', 'show crypto ikev2 sa')).toContain('192.0.2.10');
    expect(pc('PC-AN', 'curl http://192.0.2.11')).toContain('<title>Công ty</title>');
    const binh = run.device('PC-BINH') as Pc;
    expect(binh.remote.connect('Công ty (đường phụ, IKEv2)')).toMatchObject({ status: 'connected', ike: { session: expect.any(Number) } });
    expect(pc('PC-BINH', 'curl http://10.10.40.10')).toContain('<title>Cổng nội bộ</title>');
    // Back on the main line, the branch returns to it by itself.
    cli('ISP-A', 'configure terminal', 'interface Gi0/1', 'no shutdown');
    wait(60);
    reaches('PC-DN1', '10.10.40.10');
    wait(60);
    expect(reaches('PC-DN1', '10.10.40.10')).toBe(4);
  });

  it('stops an attack inside HTTPS on the public web site', () => {
    expect(pc('PC-AN', 'curl -k https://203.0.113.3')).toContain('<title>Công ty</title>');
    expect(pc('PC-AN', "curl -k https://203.0.113.3/?id=1'%20or%20'1'='1")).not.toContain('<title>');
    expect(cli('FW-HCM', 'show ssl-policy')).toMatch(/2 with the key of the server/);
  });

  it('lets people at home reach the servers and nothing else, by either kind of line', () => {
    expect(pc('PC-AN', 'curl http://file.congty.lab')).toContain('<title>Cổng nội bộ</title>');
    expect(reaches('PC-AN', '10.10.10.1')).toBe(0);
    const binh = run.device('PC-BINH') as Pc;
    expect(binh.remote.dialSession?.local).toMatch(/^100\.70\.0\./);
    expect(binh.remote.connect('Công ty')).toMatchObject({ status: 'connected' });
    expect(pc('PC-BINH', 'curl http://10.10.40.10')).toContain('<title>Cổng nội bộ</title>');
    expect([...(run.device('FW-HCM') as Firewall).users.sessions.values()].map((s) => s.user).sort()).toEqual(['an', 'binh']);
  });

  it('blocks an attack on the public web site, and a port scan', () => {
    expect(pc('PC-AN', 'curl http://203.0.113.3')).toContain('<title>Công ty</title>');
    pc('PC-BINH', "curl http://203.0.113.3/?id=1'%20or%20'1'='1");
    expect(cli('FW-HCM', 'show ips')).toMatch(/SQL injection/);
    const binh = run.device('PC-BINH') as Pc;
    for (let port = 20; port < 45; port++) {
      binh.connect('203.0.113.3', port);
      wait(1);
    }
    expect(cli('FW-HCM', 'show threat-detection scanning-threat')).toMatch(/100\.70\.0\.\d+ .*shunned/);
    // Shut out: even the open port does not answer any more, while others still get in.
    expect(pc('PC-BINH', 'curl http://203.0.113.3')).not.toContain('<title>');
    expect(pc('PC-AN', 'curl http://203.0.113.3')).toContain('<title>Công ty</title>');
  });

  it('offers the new checks when it is saved as a lab', () => {
    const kinds = new Set(suggestObjectives(run.topology).map((s) => s.check.type));
    expect([...kinds]).toEqual(expect.arrayContaining(['pppoeSession', 'vpnUser', 'track']));
  });
});
