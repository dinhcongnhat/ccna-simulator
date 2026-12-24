import { beforeEach, describe, expect, it } from 'vitest';
import { ApShell, LightweightAp, Pc, PcShell, Server, ServerShell, Switch, Topology, WirelessController, WlcShell, resetMacAllocator } from '../src';

/** The commands of PCs, servers, access points and the wireless controller: they read and change what is really there. */

beforeEach(() => resetMacAllocator());

function office() {
  const net = new Topology();
  const sw = net.add(new Switch('SW1'));
  const pc = net.add(new Pc('PC1'));
  const srv = net.add(new Server('SRV'));
  net.connect(pc.nic, sw.iface('g0/1'));
  net.connect(srv.nic, sw.iface('g0/2'));
  pc.configure('10.0.0.10', 24, '10.0.0.1');
  srv.configure('10.0.0.5', 24, '10.0.0.1');
  net.converge();
  return { net, sw, pc, srv, p: new PcShell(pc), s: new ServerShell(srv) };
}

describe('Windows prompt', () => {
  it('tests ports, and stops a service by its process', () => {
    const { p, s, pc } = office();
    expect(p.execute('Test-NetConnection 10.0.0.5 -Port 80')).toContain('TcpTestSucceeded         : True');
    expect(s.execute('systemctl stop nginx')).toBe('');
    expect(p.execute('Test-NetConnection 10.0.0.5 -Port 80')).toMatch(/PingSucceeded +: True\nTcpTestSucceeded +: False/);
    expect(p.execute('tnc 10.0.0.99')).toContain('WARNING: Ping to 10.0.0.99 failed');
    expect(p.execute('taskkill /PID 2080')).toContain('SUCCESS');
    expect(pc.httpEnabled).toBe(false);
    expect(p.execute('taskkill /IM System')).toContain('critical system process');
    expect(p.execute('taskkill /IM nothing.exe')).toContain('not found');
  });

  it('knows itself, the time and its variables', () => {
    const { net, p } = office();
    expect(p.execute('whoami')).toBe('pc1\\admin');
    expect(p.execute('date /t')).toMatch(/^Thu 01\/01\/2026$/);
    net.advance(3_600_000);
    expect(p.execute('time /t')).toBe('01:00 AM');
    p.execute('set COLOR=blue');
    expect(p.execute('set COLOR')).toBe('COLOR=blue');
    p.execute('set COLOR=');
    expect(p.execute('set COLOR')).toContain('not defined');
    expect(p.execute('Get-NetIPAddress')).toMatch(/IPAddress +: 10\.0\.0\.10/);
    expect(p.execute('nbtstat -a 10.0.0.5')).toContain('SRV');
    expect(p.execute('nbtstat -a 10.0.0.77')).toContain('Host not found');
    expect(p.execute('nothere')).toContain('is not recognized');
  });

  it('copies files with TFTP and FTP', () => {
    const { p, s, srv } = office();
    srv.files.set('a.txt', 'hello');
    expect(p.execute('tftp -i 10.0.0.5 get a.txt')).toBe('Transfer successful: 5 bytes');
    expect(p.execute('type a.txt')).toBe('hello');
    expect(p.execute('ftp 10.0.0.5')).toContain('Connection refused');
    s.execute('adduser bob pw');
    expect(p.execute('ftp 10.0.0.5')).toContain('220');
    p.execute('bob');
    expect(p.execute('wrong')).toContain('530');
    p.execute('quit');
    p.execute('ftp 10.0.0.5');
    p.execute('bob');
    expect(p.execute('pw')).toContain('230');
    expect(p.execute('put a.txt b.txt')).toContain('226 Transfer complete');
    expect(srv.files.get('b.txt')).toBe('hello');
    expect(p.execute('get none.txt')).toContain('550');
    expect(p.execute('quit')).toContain('221');
    expect(p.prompt).toMatch(/>$/);
  });

  it('restarts', () => {
    const { p, pc } = office();
    p.execute('ping 10.0.0.5');
    expect(pc.arpTable.size).toBeGreaterThan(0);
    p.execute('shutdown /r');
    expect(pc.arpTable.size).toBe(0);
    expect(p.execute('ping 10.0.0.5')).toContain('Reply from 10.0.0.5');
  });
});

describe('Linux prompt', () => {
  it('moves through folders, writes and searches files', () => {
    const { s } = office();
    expect(s.execute('pwd')).toBe('/root');
    s.execute('echo "line one" > notes.txt');
    s.execute('echo line two >> notes.txt');
    expect(s.execute('cat notes.txt')).toBe('line one\nline two\n');
    expect(s.execute('grep two notes.txt')).toBe('line two');
    expect(s.execute('cat notes.txt | grep -c line')).toBe('2');
    expect(s.execute('cat notes.txt | tail -n 1 | wc -l')).toBe('1');
    expect(s.execute('cd /var/log')).toBe('');
    expect(s.prompt).toBe('root@SRV:/var/log# ');
    expect(s.execute('ls')).toContain('syslog');
    expect(s.execute('cat ../../etc/hostname')).toBe('SRV\n');
    expect(s.execute('echo x > y')).toContain('Permission denied');
    expect(s.execute('cd /nowhere')).toContain('No such file');
    s.execute('cd');
    expect(s.execute('rm notes.txt')).toBe('');
    expect(s.execute('cat notes.txt')).toContain('No such file');
    expect(s.execute('bogus')).toBe('-bash: bogus: command not found');
    expect(s.execute('sudo whoami')).toBe('root');
  });

  it('runs services, and asks DNS with dig and host', () => {
    const { s, p, srv } = office();
    srv.files.set('ccna.lab.zone', '$TTL 300\n@ IN SOA ns admin 1 60 60 60 60\n@ IN NS ns\nns IN A 10.0.0.5\nwww IN A 10.0.0.80\n');
    expect(s.execute('dig @10.0.0.5 www.ccna.lab +short')).toBe('10.0.0.80');
    expect(s.execute('dig @10.0.0.5 www.ccna.lab')).toMatch(/status: NOERROR[\s\S]*ANSWER SECTION:\nwww\.ccna\.lab\..*A +10\.0\.0\.80/);
    expect(s.execute('host www.ccna.lab 10.0.0.5')).toContain('has address 10.0.0.80');
    expect(p.execute('Resolve-DnsName www.ccna.lab -Server 10.0.0.5')).toContain('10.0.0.80');
    s.execute('systemctl stop bind9');
    expect(s.execute('systemctl is-active bind9')).toBe('inactive');
    expect(s.execute('dig @10.0.0.5 www.ccna.lab')).toContain('no servers could be reached');
    expect(s.execute('systemctl start nothing')).toContain('could not be found');
    expect(s.execute('service nginx status')).toContain('active (running)');
    expect(s.execute('ps aux')).toContain('nginx: http');
  });

  it('shows packets as they pass', () => {
    const { s, p } = office();
    const job = s.start('tcpdump -c 2 icmp');
    expect(job.next().text).toContain('listening on eth0');
    p.execute('ping -n 1 10.0.0.5');
    const step = job.next();
    expect(step.text).toMatch(/IP 10\.0\.0\.10 > 10\.0\.0\.5/);
    expect(step.text).toContain('2 packets captured');
    expect(step.done).toBe(true);
    expect(s.execute('tcpdump -i eth9')).toContain('No such device');
  });

  it('takes a new name, unless another device has it', () => {
    const { s, srv } = office();
    expect(s.execute('hostnamectl set-hostname PC1')).toContain('in use');
    s.execute('hostnamectl set-hostname web01');
    expect(srv.hostname).toBe('web01');
  });
});

describe('wireless controller and access point', () => {
  function air() {
    const net = new Topology();
    const sw = net.add(new Switch('SW1'));
    const wlc = net.add(new WirelessController('WLC1'));
    const ap = net.add(new LightweightAp('AP1'));
    const lap = net.add(new Pc('LAP', { wireless: true }));
    net.connect(wlc.port, sw.iface('g0/1'));
    net.connect(ap.nic, sw.iface('g0/2'));
    const w = new WlcShell(wlc);
    const a = new ApShell(ap);
    w.execute('config interface address management 10.0.0.5 255.255.255.0 10.0.0.1');
    a.execute('capwap ap ip address 10.0.0.20 255.255.255.0');
    for (const c of ['config wlan create 1 Staff Staff', 'config wlan security wpa disable 1', 'config wlan enable 1']) expect(w.execute(c)).toBe('');
    net.converge();
    return { net, wlc, ap, lap, w, a, l: new PcShell(lap) };
  }

  it('hides a network from the list, which a client can still join by name', () => {
    const t = air();
    expect(t.l.execute('netsh wlan show networks')).toContain(': Staff');
    t.w.execute('config wlan disable 1');
    expect(t.w.execute('config wlan broadcast-ssid disable 1')).toBe('');
    t.w.execute('config wlan enable 1');
    t.net.converge();
    expect(t.l.execute('netsh wlan show networks')).not.toContain('Staff');
    expect(t.l.execute('netsh wlan connect ssid=Staff')).toContain('successfully');
    expect(t.w.execute(`show client detail ${t.lap.nic.mac}`)).toMatch(/AP Name\.+ AP1/);
    expect(t.w.config()).toContain('config wlan broadcast-ssid disable 1');
  });

  it('switches a band off, renames and restarts an access point', () => {
    const t = air();
    t.w.execute('config 802.11a disable network');
    t.net.converge();
    expect(t.ap.radios.map((r) => r.isUp)).toEqual([true, false]);
    expect(t.w.execute('show 802.11a')).toMatch(/Network\.+ Disabled/);
    expect(t.w.execute('config ap name HQ-AP AP1')).toBe('');
    t.net.converge();
    expect(t.ap.hostname).toBe('HQ-AP');
    expect([...t.wlc.aps.keys()]).toEqual(['HQ-AP']);
    expect(t.w.execute('show ap config general HQ-AP')).toMatch(/IP Address\.+ 10\.0\.0\.20/);
    t.w.execute('config ap reset HQ-AP');
    t.w.execute('y');
    expect(t.ap.joined).toBe(true);
    expect(t.ap.log.join('\n')).toContain('reset by the controller');
    t.w.execute('reset system');
    expect(t.w.execute('y')).toContain('restart');
    expect(t.ap.joined).toBe(true);
    expect(t.w.execute('show time')).toContain('2026');
  });

  it('the access point keeps its settings', () => {
    const t = air();
    expect(t.a.execute('capwap ap controller ip address 10.0.0.5')).toBe('');
    expect(t.a.execute('show capwap client config')).toMatch(/mwarIPAddress +10\.0\.0\.5/);
    expect(t.a.execute('capwap ap hostname WLC1')).toContain('in use');
    expect(t.a.execute('show interfaces dot11Radio 0')).toContain('Dot11Radio0 is up');
    t.a.execute('reload');
    t.a.execute('');
    expect(t.ap.joined).toBe(true);
  });
});
