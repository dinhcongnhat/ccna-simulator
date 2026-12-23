import { createShell, runToEnd, type Pc } from '@ccna-sim/engine';
import { beforeEach, describe, expect, it } from 'vitest';
import { useUiPrefs } from '../src/i18n/locale';
import { useNetwork } from '../src/state/network';

const net = () => useNetwork.getState();
const type = (host: string, ...lines: string[]) => {
  const shell = createShell(net().topology.find(host)!);
  return lines.map((l) => (shell.start ? runToEnd(shell.start(l)) : shell.execute(l))).join('\n');
};

describe('the office the Sandbox opens with', () => {
  beforeEach(() => net().loadDemo());

  it('has every cable up and every device inside a zone of its own', () => {
    const { topology, positions, annotations } = net();
    expect(topology.devices.size).toBe(18);
    expect(topology.links.filter((l) => !l.a.isUp || !l.b.isUp)).toEqual([]);
    expect(annotations).toHaveLength(5);
    for (const d of topology.devices.values()) {
      const p = positions.get(d.id)!;
      const inside = annotations.filter((z) => p.x >= z.at[0] && p.y >= z.at[1] && p.x + 140 <= z.at[0] + z.size[0] && p.y + 100 <= z.at[1] + z.size[1]);
      expect(inside, d.hostname).toHaveLength(1);
    }
  });

  it.each(['192.168.20.10', '192.168.20.60', '192.168.40.10', '192.168.30.10', '192.168.30.20', '198.51.100.10', 'www.onenet.lab'])('PC1 reaches %s', (to) => {
    expect(type('PC1', `ping ${to}`)).toMatch(/Reply from|Received = [1-4]/);
  });

  it('lets the branch out and keeps the internet from coming in', () => {
    expect(type('PC3', 'ping 198.51.100.10')).toContain('Reply from');
    expect(type('WEB1', 'ping 192.168.10.10')).not.toContain('Reply from');
  });

  it('has the laptop on Wi-Fi and both phones registered', () => {
    const pc = (name: string) => net().topology.find(name) as Pc;
    expect(pc('LAPTOP1').nic.ip?.address).toMatch(/^192\.168\.50\./);
    expect(type('LAPTOP1', 'ping 198.51.100.10')).toContain('Reply from');
    expect(['PHONE1', 'PHONE2'].map((p) => pc(p).nic.ip?.address.startsWith('192.168.60.'))).toEqual([true, true]);
    expect(type('R1', 'enable', 'show ephone registered')).toMatch(/1001[\s\S]*1002/);
  });

  it('names its zones in the language of the page, but keeps a name somebody gave', () => {
    const titles = () => net().annotations.map((a) => ('title' in a ? a.title : ''));
    useUiPrefs.getState().setLocale('en');
    expect(titles()).toEqual(['Internet', 'Network edge', 'Servers', 'Branch office', 'Head office']);
    net().setAnnotations(net().annotations.map((a) => (a.id === 'office-branch' ? { ...a, title: 'Huế' } as typeof a : a)));
    useUiPrefs.getState().setLocale('vi');
    expect(titles()).toEqual(['Internet', 'Biên mạng', 'Máy chủ', 'Huế', 'Văn phòng']);
  });
});
