import { expect, it } from 'vitest';
import { LabRun, type LabDefinition, Pc, PcShell, Server, Switch, CliSession, USER_DIR, mediaFault } from '../src';
import sample from '../../../docs/examples/enterprise-hq.cnetlab.json';

function setup() {
  const run = new LabRun(sample as LabDefinition);
  const pc = (id: string) => run.device(id) as Pc;
  const core = run.device('CORE1') as Switch;
  const server = run.device('DHCP1') as Server;
  return { run, pc, core, server };
}
it('starts HQ with healthy links and all authored probes passing', () => {
  const { run, pc, server } = setup();
  expect(run.topology.links.every((link) => !mediaFault(link) && link.a.isUp && link.b.isUp)).toBe(true);
  expect(server.dhcpServer.bindings.size).toBe(4);
  for (const [id, v] of [
    ['PC1', 10],
    ['PC2', 20],
    ['LAPTOP1', 50],
    ['AP1', 99],
  ] as const) {
    expect(pc(id).nic.ip?.address).toBe('10.60.' + v + '.100');
    expect(pc(id).lease).toMatchObject({ giaddr: '10.60.' + v + '.1', serverId: '10.60.40.20', dns: '10.60.40.10' });
  }
  const results = run.grade({ probes: true });
  expect(results).toHaveLength(27);
  expect(results.filter((r) => r.status !== 'pass').map((r) => r.detail ?? r.objective.text)).toEqual([]);
});
it('uses DNS from the relay lease for the portal, file share, routed printing and WLAN scanning', () => {
  const { pc } = setup();
  const client = pc('PC1'),
    laptop = pc('LAPTOP1');
  expect(client.web.fetch('https://portal.corp.lab').response?.body).toContain('Cổng nội bộ');
  expect(client.shares.request('files.corp.lab\\Public', { op: 'read', name: 'CORE1.txt' })).toMatchObject({
    ok: true,
    file: { content: expect.stringContaining('ip helper-address 10.60.40.20') },
  });
  expect(client.shares.request('files.corp.lab\\Public', { op: 'write', name: 'extra.txt', content: 'file' })).toMatchObject({
    ok: false,
    error: 'readonly',
  });
  expect(
    pc('PC2').office.request('print.corp.lab', { op: 'print', file: { name: 'Report.txt', content: 'HQ' }, copies: 2, duplex: true }),
  ).toMatchObject({ ok: true, paper: 98 });
  expect(pc('MFP1').office.output[0]?.source).toBe('10.60.20.100');
  pc('SCAN1').office.setDocument('Signed HQ');
  expect(laptop.office.request('scan.corp.lab', { op: 'scan' })).toMatchObject({ ok: true, saved: 'Scan-001.txt' });
  expect(laptop.shares.directory(USER_DIR + '\\Documents')?.files[0]?.content).toBe('Signed HQ');
});
it('relays only with a helper and routing, and supports release and renewal from the PC shell', () => {
  const { pc, server, core } = setup();
  const admin = new CliSession(core, { loggedIn: true });
  admin.execute('enable');
  const shell = new PcShell(pc('PC1'));
  expect(shell.execute('ipconfig /release')).not.toContain('IPv4 Address');
  expect(server.dhcpServer.bindings.has('10.60.10.100')).toBe(false);
  const change = (cmd: string) => ['configure terminal', 'interface vlan 10', cmd, 'end'].forEach((line) => admin.execute(line));
  change('no ip helper-address');
  shell.execute('ipconfig /renew');
  expect(pc('PC1').lease).toBeUndefined();
  change('ip helper-address 10.60.40.20');
  core.ipRouting = false;
  shell.execute('ipconfig /renew');
  expect(pc('PC1').lease).toBeUndefined();
  core.ipRouting = true;
  expect(shell.execute('ipconfig /renew')).toContain('10.60.10.100');
  expect(shell.execute('nslookup scan.corp.lab')).toContain('10.60.30.20');
});
it('losing the second floor fiber isolates the scanner without disrupting local printing', () => {
  const { pc, run } = setup();
  const link = run.topology.links.find((l) => l.cable === 'fiber-mm')!;
  run.topology.disconnect(link);
  run.topology.converge();
  expect(pc('PC1').office.request('scan.corp.lab', { op: 'status' }).ok).toBe(false);
  expect(pc('PC1').office.request('print.corp.lab', { op: 'status' }).ok).toBe(true);
  run.topology.connect(link.a, link.b, link.cable);
  run.topology.converge();
  expect(pc('PC1').office.request('scan.corp.lab', { op: 'status' }).ok).toBe(true);
});
