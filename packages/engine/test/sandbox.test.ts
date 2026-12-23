import { describe, expect, it } from 'vitest';
import { captureDevice, configureDevice, Firewall, Pc, runningConfig, Server, Topology } from '../src/index';
import { settle, show, type } from './kit';

const BAD = 'vssadmin delete shadows /all\nAll files have been encrypted. Pay now.';

function office(mode: string) {
  const net = new Topology();
  const f = net.add(new Firewall('FW1'));
  const [a, b] = [net.add(new Pc('A')), net.add(new Pc('B'))];
  const far = net.add(new Server('INET'));
  net.connect(a.nic, f.iface('g0/1'));
  net.connect(b.nic, f.iface('g0/2'));
  net.connect(far.nic, f.iface('g0/0'));
  a.configure('10.0.1.10', 24, '10.0.1.1');
  b.configure('10.0.2.10', 24, '10.0.2.1');
  far.configure('198.51.100.10', 24, '198.51.100.1');
  far.web.defaultSite.files.set('/hoadon.exe', { contentType: 'application/octet-stream', body: BAD });
  far.web.defaultSite.files.set('/bao-gia.txt', { contentType: 'text/plain', body: 'Bang gia thang 12' });
  const port = (i: string, name: string, level: number, ip: string) => `interface ${i}\nnameif ${name}\nsecurity-level ${level}\nip address ${ip} 255.255.255.0\nno shutdown\nexit`;
  expect(type(f, `${port('g0/0', 'outside', 0, '198.51.100.1')}\n${port('g0/1', 'inside', 100, '10.0.1.1')}\n${port('g0/2', 'users', 90, '10.0.2.1')}\npolicy-map global_policy\nclass inspection_default\ninspect file ${mode}`)).toEqual([]);
  net.converge();
  const get = (pc: Pc, file: string) => pc.web.fetch(`http://198.51.100.10/${file}`);
  return { net, f, a, b, get };
}

describe('file sandbox', () => {
  it('lets the first copy through, names who has it, and stops the next one', () => {
    const { net, f, a, b, get } = office('block');
    expect(get(a, 'hoadon.exe').response?.status).toBe(200);
    expect(show(f, 'show sandbox')).toMatch(/hoadon\.exe[\s\S]*analysing/);
    settle(net, 2, 40_000);
    expect(show(f, 'show sandbox')).toMatch(/Verdict: malicious, score 100[\s\S]*Deletes the backups[\s\S]*Received by: 10\.0\.1\.10/);
    expect(show(f, 'show sandbox report hoadon.exe')).toMatch(/Deletes the backups/);
    expect(show(f, 'show logging')).toMatch(/hoadon\.exe was let through before the verdict\. Check 10\.0\.1\.10/);
    expect(get(b, 'hoadon.exe').error).toMatch(/reset/);
    expect(show(f, 'show asp drop')).toMatch(/file-drop|File blocked by the sandbox/);
    expect(get(b, 'bao-gia.txt').response?.status).toBe(200);
    expect(get(b, '').response?.status).toBe(200);
  });

  it('holds an unknown file until the verdict, then lets a clean one through', () => {
    const { net, f, a, get } = office('hold');
    expect(get(a, 'bao-gia.txt').error).toMatch(/reset/);
    expect(get(a, 'hoadon.exe').error).toMatch(/reset/);
    settle(net, 2, 40_000);
    expect(get(a, 'bao-gia.txt').response?.status).toBe(200);
    expect(get(a, 'hoadon.exe').error).toMatch(/reset/);
    expect(show(f, 'show sandbox')).toMatch(/clean, score 0/);
  });

  it('only reports in monitor mode, and the configuration survives a save', () => {
    const { net, f, a, get } = office('monitor');
    get(a, 'hoadon.exe');
    settle(net, 2, 40_000);
    expect(get(a, 'hoadon.exe').response?.status).toBe(200);
    expect(show(f, 'show logging')).toMatch(/430005: Malware hoadon\.exe/);
    expect(runningConfig(f)).toContain('  inspect file monitor');
    const again = new Topology().add(new Firewall('FW1'));
    configureDevice(again, captureDevice(f));
    expect(again.engine.sandbox.mode).toBe('monitor');
    expect(type(f, 'policy-map global_policy\nclass inspection_default\nno inspect file')).toEqual([]);
    expect(runningConfig(f)).not.toContain('inspect file');
  });
});
