import { describe, expect, it } from 'vitest';
import { CliSession, Firewall, Pc, PcShell, Server, Topology, captureDevice, configureDevice, runningConfig } from '../src';

/** Reading HTTPS on the firewall: attacks inside TLS, and who notices. */

const run = (d: ConstructorParameters<typeof CliSession>[0], text: string): string[] => {
  const s = new CliSession(d, { privilege: 15, loggedIn: true });
  return text.trim().split('\n').map((l) => s.execute(l.trim())).filter((o) => /^\s*\^|^%|\n%|does not exist|in use/.test(o) && !/^%FW|^%SYS|^%LINK/.test(o));
};
const show = (d: ConstructorParameters<typeof CliSession>[0], line: string) => new CliSession(d, { privilege: 15, loggedIn: true }).execute(line);

function site() {
  const net = new Topology();
  const f = net.add(new Firewall('FW1'));
  const pc = net.add(new Pc('PC1'));
  const [web, far] = [net.add(new Server('WEB')), net.add(new Server('INET'))];
  net.connect(pc.nic, f.iface('g0/1'));
  net.connect(web.nic, f.iface('g0/2'));
  net.connect(far.nic, f.iface('g0/0'));
  pc.configure('10.0.0.10', 24, '10.0.0.1');
  web.configure('172.16.0.10', 24, '172.16.0.1');
  far.configure('198.51.100.10', 24, '198.51.100.1');
  far.web.defaultSite.files.set('/virus.txt', { contentType: 'text/plain', body: 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*' });
  expect(run(f, `configure terminal
interface g0/0
nameif outside
ip address 198.51.100.1 255.255.255.0
no shutdown
interface g0/1
nameif inside
ip address 10.0.0.1 255.255.255.0
no shutdown
interface g0/2
nameif dmz
security-level 50
ip address 172.16.0.1 255.255.255.0
no shutdown
exit
object network WEB
host 172.16.0.10
access-list OUT extended permit tcp any object WEB eq 443
access-group OUT in interface outside
policy-map global_policy
class inspection_default
ips inline fail-open`)).toEqual([]);
  net.converge();
  return { net, f, pc, web, far };
}
const POLICY = `configure terminal
crypto ca trustpoint CTY
enrollment self
subject-name CN=Cong ty CA
ssl-policy TLS
bypass domain nganhang.vn
decrypt known-key object WEB
decrypt resign CTY
policy-map global_policy
class inspection_default
inspect tls TLS`;

describe('reading HTTPS', () => {
  it('cannot see an attack inside HTTPS until it decrypts, then blocks it both ways', () => {
    const { f, pc, far } = site();
    const attack = "https://172.16.0.10/?id=1'%20or%20'1'='1";
    expect(far.web.fetch(attack, { insecure: true }).response?.status).toBe(200);
    expect(pc.web.fetch('https://198.51.100.10/virus.txt', { insecure: true }).response?.status).toBe(200);
    expect(run(f, POLICY)).toEqual([]);
    // Our own server: the visitor sees the real certificate, and the attack is stopped.
    const fine = far.web.fetch('https://172.16.0.10/', { insecure: true });
    expect(fine).toMatchObject({ response: { status: 200 }, certificate: { issuer: 'WEB' } });
    expect(fine.certificate?.signedBy).toBeUndefined();
    expect(far.web.fetch(attack, { insecure: true }).error).toMatch(/reset by peer/);
    expect(pc.web.fetch('https://198.51.100.10/virus.txt', { insecure: true }).response).toBeUndefined();
    expect(show(f, 'show ips')).toMatch(/SQL injection[\s\S]*blocked/);
    expect(show(f, 'show ssl-policy')).toMatch(/TLS \(in use\)[\s\S]*1 signed again, 2 with the key of the server, 0 bypassed/);
  });

  it('warns computers that do not trust the company CA, and leaves banks alone', () => {
    const { f, pc } = site();
    run(f, POLICY);
    const sh = new PcShell(pc);
    expect(sh.execute('curl https://198.51.100.10/')).toMatch(/\(60\) Certificate signed by an authority this computer does not trust: CN=Cong ty CA/);
    expect(sh.execute('certutil -addstore Root "CN=Khac"')).toMatch(/FAILED/);
    expect(sh.execute('certutil -addstore Root "CN=Cong ty CA"')).toMatch(/added to store[\s\S]*completed successfully/);
    expect(sh.execute('certutil -store Root')).toContain('CN=Cong ty CA');
    expect(sh.execute('curl https://198.51.100.10/')).toContain('<h1>');
    // The trust is kept with the lab, and the CA is the same one after a reload.
    const pc2 = new Pc('PC2');
    configureDevice(pc2, JSON.parse(JSON.stringify(captureDevice(pc))));
    expect([...pc2.web.trusted.values()]).toEqual(['CN=Cong ty CA']);
    expect(sh.execute('certutil -delstore Root "CN=Cong ty CA"')).toMatch(/completed successfully/);
    expect(sh.execute('curl https://198.51.100.10/')).toMatch(/\(60\)/);
    expect(show(f, 'show crypto ca certificates')).toMatch(/Subject Name: CN=Cong ty CA\n {2}Fingerprint: [0-9A-F]{16}/);
  });

  it('keeps private domains private and its configuration through a reload', () => {
    const { net, f, pc, far } = site();
    run(f, POLICY);
    far.files.set('nganhang.vn.zone', '$TTL 60\n@ IN SOA ns admin 1 3600 600 86400 60\n@ IN NS ns\nns IN A 198.51.100.10\nwww IN A 198.51.100.10\n');
    far.web.defaultSite.certificate.san = ['www.nganhang.vn'];
    pc.dnsServer = '198.51.100.10';
    const r = pc.web.fetch('https://www.nganhang.vn/virus.txt');
    expect(r).toMatchObject({ response: { status: 200 }, certificate: { issuer: 'INET' } });
    expect(show(f, 'show ssl-policy')).toMatch(/1 bypassed/);
    expect(run(f, 'configure terminal\nno crypto ca trustpoint CTY')).toHaveLength(1);
    expect(run(f, 'configure terminal\nno ssl-policy TLS')).toHaveLength(1);
    const before = runningConfig(f);
    expect(before).toMatch(/ssl-policy TLS\n decrypt known-key object WEB\n bypass domain nganhang\.vn\n decrypt resign CTY/);
    show(f, 'write memory');
    f.reload();
    net.converge();
    expect(runningConfig(f)).toBe(before);
  });
});
