import { expect, it } from 'vitest';
import { LabRun, Pc, PcShell, type LabDefinition, PUBLIC_DIR } from '../src';
import sample from '../../../docs/examples/office-network.cnetlab.json';
function setup() {
  const run = new LabRun(sample as LabDefinition);
  const client = run.device('PC1') as Pc;
  const server = run.device('PC2') as Pc;
  return { client, server, shell: new PcShell(client) };
}
it('releases, renews, resolves a domain and requests the page from the DHCP-provided DNS server', () => {
  const { client, shell } = setup();
  expect(client.dhcpState).toBe('bound');
  expect(client.nic.ip?.address).toBe('192.168.10.21');
  expect(client.defaultGateway).toBe('192.168.10.1');
  expect(shell.execute('nslookup 192.168.10.100')).toContain('Server:  ns.office.lab');
  expect(shell.execute('ipconfig release')).not.toContain('IPv4 Address');
  expect(client.dnsServer).toBeUndefined();
  expect(shell.execute('IPCONFIG /RENEW Ethernet')).toContain('192.168.10.');
  expect(shell.execute('ipconfig all')).toContain('192.168.10.100');
  expect(shell.execute('nslookup www.office.lab')).toContain('Name:    www.office.lab');
  expect(shell.execute('curl http://www.office.lab')).toContain('Office Portal');
  expect(shell.execute('ipconfig displaydns')).toContain('www.office.lab');
  shell.execute('ipconfig flushdns');
  expect(client.dnsCache()).toEqual([]);
  expect(shell.execute('ipconfig /release')).not.toContain('IPv4 Address');
  expect(shell.execute('ipconfig renew')).toContain('192.168.10.21');
  expect(shell.execute('netsh interface ipv4 show dnsservers')).toContain('192.168.10.100');
  expect(shell.execute('route print')).toContain('192.168.10.1');
});
it('shares files between Explorer, CMD, UNC and mapped drives without exposing private folders', () => {
  const { client, server, shell } = setup();
  expect(shell.execute('md D:\\Work')).toContain('success');
  expect(shell.execute('cd /d d:\\work')).toBe('');
  expect(shell.execute('echo hello > note.txt')).toBe('');
  expect(shell.execute('type NOTE.txt')).toContain('hello');
  expect(shell.execute('copy note.txt "C:\\Public\\test file.txt"')).toContain('copied');
  expect(client.shares.directory(PUBLIC_DIR)?.files).toHaveLength(1);
  expect(shell.execute('net view \\\\pc2.office.lab')).toContain('Public');
  expect(shell.execute('net use Z: \\\\pc2.office.lab\\public')).toContain('success');
  expect(shell.execute('dir Z:')).toContain('index.html');
  expect(shell.execute('copy note.txt Z:\\')).toContain('copied');
  expect(shell.execute('type Z:\\note.txt')).toContain('hello');
  expect(shell.execute('type \\\\pc2.office.lab\\Public\\note.txt')).toContain('hello');
  expect(shell.execute('net use Z: /delete')).toContain('success');
  expect(shell.execute('dir Z:')).toContain('cannot find');
  expect(server.shares.request(client.nic.ip!.address + '\\Work', { op: 'list' }).ok).toBe(false);
  expect(client.shares.configure({ enabled: true, writable: false, folder: 'Team' }, 'D:\\Work')).toBe(true);
  expect(server.shares.request(client.nic.ip!.address + '\\team', { op: 'read', name: 'Note.txt' })).toMatchObject({
    file: { name: 'note.txt' },
  });
  expect(server.shares.request(client.nic.ip!.address + '\\team\\..', { op: 'list' }).ok).toBe(false);
  expect(server.shares.restore(client.shares.snapshot())).toBe(true);
  expect(server.shares.directory('D:\\Work')?.files[0]?.content).toContain('hello');
});
it('keeps nested folders private and rejects duplicate share names and invalid imports', () => {
  const { client } = setup(),
    disk = client.shares;
  expect(disk.mkdir('D:\\Projects').ok).toBe(true);
  expect(disk.mkdir('D:\\Projects\\Private').ok).toBe(true);
  expect(disk.mkdir('D:\\Projects\\..').ok).toBe(false);
  expect(disk.configure({ enabled: true, writable: false, folder: 'Team' }, 'D:\\Projects')).toBe(true);
  expect(disk.configure({ enabled: true, writable: false, folder: 'team' }, 'D:\\Projects\\Private')).toBe(false);
  expect(disk.renameDirectory('D:\\Projects', 'New').ok).toBe(true);
  expect(disk.directory('D:\\New\\Private')?.enabled).toBe(false);
  expect(disk.shares).toContainEqual({ path: 'D:\\New', name: 'Team', writable: false });
  const before = disk.snapshot();
  expect(disk.restore({ ...before, directories: [['C:\\..', before]] })).toBe(false);
  expect(disk.snapshot()).toEqual(before);
});
