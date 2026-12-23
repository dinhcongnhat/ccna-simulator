import type { Check, LabDefinition, LabDeviceSpec, Objective, LabTopology } from '@ccna-sim/engine';
import data from './pathData.json';
import steps from './labSteps.json';

const questions: Record<number, [string, string, string, string, string]> = {
  1: ['Dấu nhắc cấu hình toàn cục?', 'Global configuration prompt?', 'Switch(config)#', 'Switch>', 'Switch#'],
  6: ['Gi0/1 thuộc VLAN nào?', 'VLAN of Gi0/1?', '20', '1', '10'],
  19: ['Cổng nào trống?', 'Which port has no cable?', 'Gi0/4', 'Gi0/3', 'Gi0/1'],
  24: [
    'Chế độ nào truyền đồng thời hai chiều?',
    'Which mode transmits in both directions simultaneously?',
    'Full duplex',
    'Half duplex',
    'Simplex',
  ],
  25: ['Trường chỉ giao thức lớp trên?', 'Which field identifies the payload protocol?', 'EtherType', 'FCS', 'Preamble'],
  26: [
    'Switch xử lý unicast chưa biết bằng cách nào?',
    'What happens to an unknown unicast?',
    'Flood (same VLAN)',
    'Drop',
    'Flood (all VLANs)',
  ],
  27: ['Switch học địa chỉ nào?', 'Which address does a switch learn?', 'Source MAC', 'Destination MAC', 'Source IP'],
  28: ['MAC của PC-A học qua cổng nào?', 'Which port learns PC-A’s MAC?', 'Gi0/1', 'Gi0/2', 'Gi0/3'],
  29: ['Giao thức tìm MAC từ IPv4?', 'Which protocol resolves IPv4 to MAC?', 'ARP', 'ICMP', 'DNS'],
  30: ['Cần gì để nối hai VLAN?', 'What enables communication between VLANs?', 'Routing', 'PortFast', 'LACP'],
  31: ['Có bao nhiêu miền quảng bá?', 'Number of broadcast domains across these two VLANs?', '2', '1', '3'],
  40: ['VLAN của PC-C?', 'PC-C VLAN?', '20', '10', '30'],
  42: ['Cổng mang nhiều VLAN?', 'Which port carries multiple VLANs?', 'Trunk', 'Access', 'Console'],
  44: ['Cơ chế đánh dấu VLAN 10?', 'What tags VLAN 10 on the trunk?', '802.1Q', '802.1X', '802.11'],
  50: ['Giao thức chống lặp?', 'Which protocol prevents bridging loops?', 'STP', 'ARP', 'DHCP'],
  51: [
    'Vai trò cổng dự phòng trên switch không phải root?',
    'Role of a redundant port on a non-root switch?',
    'Alternate',
    'Root',
    'Designated',
  ],
  56: ['Chuẩn thương lượng kênh?', 'Standard aggregation protocol?', 'LACP', 'PAgP', 'STP'],
  60: [
    'Một trong hai cổng mất kết nối, còn bao nhiêu thành viên hoạt động?',
    'How many active members remain after losing one of two links?',
    '1',
    '2',
    '0',
  ],
};
// The simulator uses a smaller topology for some lessons. Summaries should reflect its checks.
const localSummary: Record<number, string> = {
  6: 'Inspect the VLAN table and identify the VLAN assigned to Gi0/1.',
  7: 'Create VLANs 10 and 20, then remove VLAN 20 and verify that VLAN 10 remains.',
  28: 'Generate traffic and use the MAC address table to find PC-A’s port.',
  41: 'Assign three access ports to SALES and HR and verify their VLANs.',
  47: 'Restore native VLAN 1 on the trunk between the two switches.',
  49: 'Build a trunk with native VLAN 99 and allow only VLANs 10 and 20.',
  55: 'Apply PortFast and BPDU Guard on the two host-facing ports.',
  60: 'Inspect the LACP bundle and predict what happens if a member fails.',
  69: 'Add static routes in both directions across three routers to connect two LANs.',
};
const mask = '255.255.255.0';
function build(row: (typeof data.lessons)[number], vi: boolean): LabDefinition {
  const n = row.key;
  const topology: LabTopology = { devices: [], links: [] };
  const objectives: Objective[] = [];
  const solution: Record<string, string> = {};
  const add = (text: string, check: Check) => objectives.push({ text, check });
  const dev = (hostname: string, kind: LabDeviceSpec['kind'], x: number, y: number, config = '', ports?: number) =>
    topology.devices.push({ hostname, kind, at: [x, y], ports, config: config ? 'conf t\n' + config : undefined });
  const pc = (name: string, at: [number, number], ip: string, gateway: string | undefined, port: string) => {
    topology.devices.push({ hostname: name, at, kind: 'pc', ip, gateway });
    topology.links.push([name + ' Eth0', port]);
  };
  const config = (device: string, ...lines: string[]) =>
    (solution[device] = ['enable', 'conf t', ...lines.filter(Boolean), 'end'].join('\n'));
  const access = (i: number, v: number) => 'int g0/' + i + '\nswitchport mode access\nswitchport access vlan ' + v + '\nexit\n';
  const trunk = (i: number) => 'int g0/' + i + '\nswitchport mode trunk\n';
  const vlan = (device: string, id: number, name?: string) =>
    add(device + ' · VLAN ' + id + ' ' + (name ?? ''), { type: 'vlan', device, id, name });
  const assign = (device: string, i: number, v: number) =>
    add(device + ' Gi0/' + i + ' → VLAN ' + v, { type: 'accessVlan', device, interface: 'Gi0/' + i, vlan: v });
  const up = (device: string, i: number) => add(device + ' Gi0/' + i + ' up', { type: 'interfaceUp', device, interface: 'Gi0/' + i });
  const includes = (device: string, contains: string) => add(device + ' · ' + contains, { type: 'runningConfig', device, contains });
  const ping = (to: string, expect: 'success' | 'fail' = 'success') =>
    add('PC-A → ' + to + ' · ' + (vi ? (expect === 'success' ? 'thành công' : 'bị chặn') : expect), {
      type: 'ping',
      from: 'PC-A',
      to,
      expect,
    });
  const vlans = 'vlan 10\nname SALES\nvlan 20\nname HR\nexit\n';
  const quiz = questions[n];
  if (quiz) {
    const [vn, en, a, b, c] = quiz,
      options = [b, c];
    options.splice(n % 3, 0, a);
    add(vi ? 'Quan sát và trả lời' : 'Inspect and answer', { type: 'quiz', question: vi ? vn : en, options, answer: n % 3 });
  }
  if (n <= 42 || n === 54 || n === 55) {
    const d = n <= 18 ? 'Switch' : 'Branch-SW';
    let seed = '';
    if (n === 6) seed = vlans + access(1, 20) + 'int g0/1\nshutdown';
    if ([8, 10].includes(n)) seed = 'int g0/3\nshutdown';
    if (n === 16) seed = 'enable password netadmin\nusername admin password admin123';
    if ((n >= 19 && n <= 31) || n === 39 || n === 40) seed = vlans + access(1, 10) + access(2, 10) + access(3, 20);
    if (n === 21 || n === 22) seed += 'int g0/2\nshutdown';
    if (n === 34) seed = 'vlan 10\nname SALESS';
    if ((n >= 36 && n <= 38) || n === 41) seed = vlans;
    dev(d, 'switch', 240, 60, seed);
    const count = n <= 18 && ![8, 10].includes(n) ? 2 : [37, 23].includes(n) ? 4 : 3;
    for (let i = 1; i <= count; i++)
      pc(
        'PC-' + String.fromCharCode(64 + i),
        [40 + 165 * (i - 1), 260],
        '192.168.' + (n <= 18 ? 1 : i === 3 && n !== 39 ? 20 : 10) + '.' + i + '0/24',
        undefined,
        d + ' Gi0/' + i,
      );
    const lines: string[] = [];
    if (n === 1) lines.push('');
    if ([2, 3, 10, 17, 18].includes(n)) {
      const name = n === 3 ? 'Sandbox-SW1' : n === 17 ? 'Floor1-SW1' : n === 18 ? 'SW1' : 'Branch-SW1';
      lines.push('hostname ' + name);
      add(name, { type: 'hostname', device: d, name });
    }
    if ([4, 7, 10].includes(n)) {
      lines.push('vlan 10', 'exit');
      vlan(d, 10);
    }
    if (n === 7) {
      lines.push('vlan 20', 'exit', 'no vlan 20');
      add('VLAN 20 ∅', { type: 'vlan', id: 20, absent: true, device: d });
    }
    if (n === 10) {
      lines.push('vlan 20', 'vlan 30', 'exit');
      vlan(d, 20);
      vlan(d, 30);
    }
    if (n === 8 || n === 10) {
      lines.push('int g0/3', 'no shutdown', 'exit');
      up(d, 3);
    }
    if (n === 11) {
      const msg = 'Authorized Access Only - Branch Office';
      lines.push('banner motd #' + msg + '#');
      includes(d, msg);
    }
    if (n === 12 || n === 17) {
      const cmd = 'enable password ' + (n === 12 ? 'CCNA' : 'cisco');
      lines.push(cmd);
      includes(d, cmd);
    }
    if (n === 13 || n === 18) {
      const password = n === 13 ? 'CCNA' : 'cisco';
      lines.push('enable secret ' + password);
      add('enable secret', { type: 'enableSecretIs', device: d, password });
    }
    if ([13, 16, 17].includes(n)) {
      const pwd = n === 13 ? 'Console123' : n === 16 ? 'lobbyconsole' : 'console123';
      lines.push('line console 0', 'password ' + pwd, 'login', 'exit');
      includes(d, 'password ' + pwd + '\n login');
    }
    if ([15, 17, 18].includes(n)) {
      const username = n === 17 ? 'tech' : 'admin',
        privilege = n === 17 ? 1 : 15;
      lines.push(
        'username ' + username + ' privilege ' + privilege + ' password ' + (n === 18 ? 'sshadmin' : n === 17 ? 'tech123' : 'admin123'),
      );
      add(username, { type: 'localUser', device: d, username, privilege });
    }
    if (n === 18) {
      lines.push(
        'ip domain-name ccna.lab',
        'crypto key generate rsa modulus 2048',
        'ip ssh version 2',
        'int vlan 1',
        'ip address 192.168.1.1 ' + mask,
        'no shut',
        'exit',
      );
      add('VLAN 1 · 192.168.1.1/24', { type: 'interfaceIp', device: d, interface: 'Vlan1', address: '192.168.1.1', prefix: 24 });
      add('SSH · admin', {
        type: 'remoteLogin',
        from: 'PC-A',
        to: '192.168.1.1',
        username: 'admin',
        password: 'sshadmin',
        protocol: 'ssh',
        expect: 'success',
      });
    }
    if (n >= 14 && n <= 18) {
      lines.push('line vty 0 4', n === 14 ? 'password Remote123\nlogin' : 'login local', n === 18 ? 'transport input ssh' : '', 'exit');
      if (n === 14) includes(d, 'password Remote123');
      add('VTY · ' + (n === 14 ? 'login' : 'login local'), {
        type: 'vtyAccess',
        device: d,
        login: n === 14 ? 'line' : 'local',
        transport: n === 18 ? ['ssh'] : undefined,
      });
    }
    if (n === 20)
      for (const [i, name] of ['Sales-PC', 'File-Server'].entries()) {
        lines.push('int g0/' + (i + 1), 'description ' + name, 'exit');
        includes(d, 'description ' + name);
      }
    if (n === 21 || n === 22) {
      lines.push('int g0/2', 'no shut', 'exit');
      up(d, 2);
    }
    if (n === 21 || n === 23)
      for (const i of n === 21 ? [3] : [4, 5, 6]) {
        lines.push('int g0/' + i, 'shutdown', 'exit');
        add('Gi0/' + i + ' shutdown', { type: 'interfaceShutdown', device: d, interface: 'Gi0/' + i });
      }
    if ([22, 30, 38].includes(n)) ping('192.168.10.20');
    if (n === 30) ping('192.168.20.30', 'fail');
    if (n >= 32 && n <= 35)
      for (const [j, name] of ['SALES', 'HR', 'IT'].slice(0, n === 32 ? 1 : 3).entries()) {
        const id = (j + 1) * 10;
        lines.push('vlan ' + id, 'name ' + name, 'exit');
        vlan(d, id, name);
      }
    const ports: Record<number, number[]> = { 36: [1], 37: [2, 3, 4], 38: [1, 2], 39: [3], 41: [1, 2, 3] };
    for (const i of ports[n] ?? []) {
      const v = n === 41 && i === 3 ? 20 : 10;
      lines.push(access(i, v));
      assign(d, i, v);
    }
    if (n === 39) ping('192.168.10.30');
    if (n === 54 || n === 55)
      for (let i = 1; i <= (n === 54 ? 3 : 2); i++) {
        lines.push('int g0/' + i, 'spanning-tree portfast', n === 55 ? 'spanning-tree bpduguard enable' : '', 'exit');
        add('Gi0/' + i + ' PortFast', { type: 'portfast', device: d, interface: 'Gi0/' + i });
        if (n === 55) add('Gi0/' + i + ' BPDU Guard', { type: 'bpduGuard', device: d, interface: 'Gi0/' + i });
      }
    if (lines.length) config(d, ...lines);
    if (n === 16) solution[d] = solution[d]!.replace('enable\n', 'enable\nnetadmin\n');
    if ([5, 9, 10, 17].includes(n)) {
      solution[d] = (solution[d] ?? 'enable') + '\nwrite memory';
      add('startup-config', { type: 'startupConfig', device: d, contains: n === 10 ? 'Branch-SW1' : n === 17 ? 'Floor1-SW1' : undefined });
    }
  } else if (n <= 62) {
    const channel = n >= 56;
    const links = channel ? [1, 2] : n >= 50 ? [23, 24] : [24];
    for (const p of links) topology.links.push(['SW1 Gi0/' + p, 'SW2 Gi0/' + p]);
    for (const [j, d] of ['SW1', 'SW2'].entries()) {
      const first = channel ? 3 : 1;
      const lines: string[] = [];
      let seed = n === 62 ? '' : vlans + access(first, 10) + access(first + 1, 20);
      for (const p of links) {
        if (n !== 43 && n !== 62)
          seed +=
            trunk(p) +
            (n === 45 || n === 48 ? 'switchport trunk allowed vlan ' + (n === 48 && !j ? '10,20' : '10') + '\n' : '') +
            (n === 47 && j ? 'switchport trunk native vlan 99\n' : '') +
            (n === 60 ? 'channel-group 1 mode active\n' : n === 59 && j ? 'channel-group 1 mode on\n' : '') +
            'exit\n';
      }
      dev(d, 'switch', 115 + j * 340, 60, seed, 24);
      for (const k of [0, 1])
        pc(
          'PC-' + String.fromCharCode(65 + j * 2 + k),
          [30 + j * 340 + k * 170, 260],
          '192.168.' + (k ? 20 : 10) + '.' + (j ? 20 : 10) + '/24',
          undefined,
          d + ' Gi0/' + (first + k),
        );
      if (n === 43 || (n >= 45 && n <= 49)) {
        const nativeVlan = [46, 49].includes(n) ? 99 : 1;
        const allowed = [45, 48, 49].includes(n) ? [10, 20] : undefined;
        if (nativeVlan === 99) {
          lines.push('vlan 99', 'exit');
          vlan(d, 99);
        }
        lines.push(trunk(24), 'switchport trunk native vlan ' + nativeVlan, allowed ? 'switchport trunk allowed vlan 10,20' : '', 'exit');
        add(d + ' Gi0/24 trunk · native ' + nativeVlan + (allowed ? ' · 10,20' : ''), {
          type: 'trunk',
          device: d,
          interface: 'Gi0/24',
          nativeVlan,
          allowed,
        });
      }
      if (n === 52) {
        lines.push('spanning-tree mode rapid-pvst');
        add(d + ' Rapid PVST+', { type: 'stpMode', device: d, mode: 'rapid-pvst' });
      }
      if (n === 62) {
        for (const [k, name] of ['SALES', 'IT'].entries()) {
          const v = (k + 1) * 10,
            p = 3 + k;
          lines.push('vlan ' + v, 'name ' + name, 'exit', access(p, v), 'int g0/' + p, 'spanning-tree portfast', 'exit');
          vlan(d, v, name);
          assign(d, p, v);
          add(d + ' Gi0/' + p + ' PortFast', { type: 'portfast', device: d, interface: 'Gi0/' + p });
        }
      }
      if (channel && n !== 56 && n !== 60) {
        if (n === 59 && j) for (const p of links) lines.push('int g0/' + p, 'no channel-group', 'exit');
        for (const p of links) lines.push(trunk(p), 'channel-group 1 mode ' + (n === 58 && j ? 'passive' : 'active'), 'exit');
        add(d + ' LACP × 2', { type: 'etherchannel', device: d, group: 1, bundled: 2, protocol: 'lacp' });
      }
      if (n === 53 || (n >= 61 && !j)) {
        lines.push('spanning-tree vlan 10 root ' + (j ? 'secondary' : 'primary'));
        includes(d, 'spanning-tree vlan 10 priority ' + (j ? 28672 : 24576));
        if (!j) add('SW1 root VLAN 10', { type: 'stpRoot', device: d, vlan: 10 });
      }
      if (lines.length) config(d, ...lines);
    }
  } else if (n <= 65) {
    const subnet = '192.168.' + (n === 64 ? 10 : 1) + '.';
    const gateway = subnet + (n === 65 ? 65 : 1),
      address = subnet + (n === 63 ? 10 : n === 64 ? 130 : 67),
      peer = subnet + (n === 65 ? 66 : 20);
    dev('SW1', 'switch', 200, 60);
    pc('PC-A', [40, 245], n === 64 ? address + '/25' : '169.254.1.2/16', gateway, 'SW1 Gi0/1');
    pc('PC-B', [370, 245], peer + (n === 65 ? '/27' : '/24'), gateway, 'SW1 Gi0/2');
    solution['PC-A'] = 'ipconfig ' + address + ' ' + (n === 65 ? '255.255.255.224' : mask) + ' ' + gateway;
    add(address, { type: 'interfaceIp', device: 'PC-A', interface: 'Eth0', address, prefix: n === 65 ? 27 : 24 });
    add(gateway, { type: 'defaultGateway', device: 'PC-A', address: gateway });
    ping(peer);
  } else {
    const ip = (v: number) => '192.168.' + v + '.';
    if (n === 66) {
      dev('ASW', 'switch', 215, 165, vlans + access(1, 10) + access(2, 20) + trunk(8));
      dev('DSW', 'switch', 215, 0, vlans + trunk(8));
      topology.links.push(['ASW Gi0/8', 'DSW Gi0/8']);
      config('DSW', 'ip routing', ...[10, 20].map((v) => 'int vlan ' + v + '\nip address ' + ip(v) + '1 ' + mask + '\nno shut'));
      add('DSW · ip routing', { type: 'ipRouting', device: 'DSW' });
      for (const v of [10, 20])
        add('VLAN ' + v + ' · ' + ip(v) + '1/24', {
          type: 'interfaceIp',
          device: 'DSW',
          interface: 'Vlan' + v,
          address: ip(v) + '1',
          prefix: 24,
        });
    } else {
      const count = n === 69 ? 3 : 2;
      for (let i = 1; i <= count; i++) {
        const d = 'R' + i;
        const port = (p: number, addr: string, m = mask) => 'int g0/' + p + '\nip address ' + addr + ' ' + m + '\nno shut\nexit\n';
        const transit = '255.255.255.252';
        let seed =
          i === 1
            ? port(0, ip(10) + '1') + port(1, '10.0.0.1', transit)
            : i === count
              ? port(0, ip(20) + '1') + port(1, '10.0.' + (i - 2) + '.2', transit)
              : port(0, '10.0.0.2', transit) + port(1, '10.0.1.1', transit);
        if (i < count) topology.links.push([d + ' Gi0/1', 'R' + (i + 1) + ' Gi0/' + (i + 1 === count ? 1 : 0)]);
        const lines: string[] = [];
        for (const v of [10, 20]) {
          if ((v === 10 && i === 1) || (v === 20 && i === count)) continue;
          const nextHop = '10.0.' + (v === 10 ? i - 2 + '.1' : i - 1 + '.2');
          const def = n === 67 && i === 1;
          const network = def ? '0.0.0.0' : ip(v) + '0';
          const cmd = 'ip route ' + network + ' ' + (def ? '0.0.0.0' : mask) + ' ' + nextHop;
          if ((n === 67 && i === 2) || (n === 70 && i === 1)) seed += cmd;
          else {
            lines.push(cmd);
            add(d + ' · ' + network + ' → ' + nextHop, { type: 'staticRoute', device: d, network, prefix: def ? 0 : 24, nextHop });
          }
        }
        dev(d, 'router', 50 + ((i - 1) * 410) / (count - 1), 55, seed);
        if (lines.length) config(d, ...lines);
      }
    }
    pc('PC-A', [50, 320], ip(10) + '10/24', ip(10) + '1', n === 66 ? 'ASW Gi0/1' : 'R1 Gi0/0');
    pc('PC-B', [460, 320], ip(20) + '20/24', ip(20) + '1', n === 66 ? 'ASW Gi0/2' : n === 69 ? 'R3 Gi0/0' : 'R2 Gi0/0');
    ping(ip(20) + '20');
  }
  return {
    id: 'sl-' + row.id,
    title: vi ? row.titleVi : row.title,
    summary: vi ? row.summaryVi : (localSummary[n] ?? row.summary),
    briefing: steps[row.id as keyof typeof steps].map((pair, i) => i + 1 + '. ' + pair[vi ? 0 : 1]).join('\n'),
    blueprint: [],
    domain: n <= 18 ? '1.0' : n <= 62 ? '2.0' : '3.0',
    kind: [3, 8, 22, 34, 39, 47, 48, 59, 64, 70].includes(n) ? 'troubleshoot' : /EXAM|TEST|FINAL/i.test(row.title) ? 'challenge' : 'guided',
    difficulty: n <= 18 ? 1 : n <= 49 ? 2 : 3,
    objectives,
    topology,
    solution,
  };
}
export const pathLabs = { vi: data.lessons.map((row) => build(row, true)), en: data.lessons.map((row) => build(row, false)) };
