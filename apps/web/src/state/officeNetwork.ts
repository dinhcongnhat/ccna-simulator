import type { Annotation, LabTopology } from '@ccna-sim/engine';

/**
 * What the Sandbox opens with: a small company that works from the first second. The office reaches the
 * internet through a firewall, a branch hangs off the edge router, and Wi-Fi and phones are up.
 */
const ZONES: [id: string, vi: string, en: string, at: [number, number], size: [number, number], color: string][] = [
  ['net', 'Internet', 'Internet', [-20, -50], [380, 200], '#0ea5e9'],
  ['edge', 'Biên mạng', 'Network edge', [400, -50], [360, 400], '#f59e0b'],
  ['servers', 'Máy chủ', 'Servers', [-20, 180], [180, 630], '#8b5cf6'],
  ['branch', 'Chi nhánh', 'Branch office', [800, -50], [380, 400], '#10b981'],
  ['office', 'Văn phòng', 'Head office', [180, 380], [1000, 430], '#2563eb'],
];

export const officeZones = (vi: boolean): Annotation[] =>
  ZONES.map(([id, nameVi, nameEn, at, size, color]) => ({ type: 'zone', id: `office-${id}`, title: vi ? nameVi : nameEn, at, size, color, opacity: 0.1, shape: 'rect', border: 'solid', locked: true }));

/** The zones in the other language, except where somebody has given one a name of their own. */
export function translateZones(annotations: Annotation[], vi: boolean): Annotation[] {
  return annotations.map((a) => {
    const zone = a.type === 'zone' && ZONES.find(([id, nameVi, nameEn]) => a.id === `office-${id}` && (a.title === nameVi || a.title === nameEn));
    return zone ? { ...a, title: vi ? zone[1] : zone[2] } as Annotation : a;
  });
}

const access = (port: number, vlan: number) => `interface g0/${port}\n switchport mode access\n switchport access vlan ${vlan}\n`;

export const OFFICE: LabTopology = {
  devices: [
    { hostname: 'WEB1', kind: 'server', at: [0, 0], ip: '198.51.100.10/24', gateway: '198.51.100.1' },
    {
      hostname: 'ISP', kind: 'router', at: [210, 0],
      config: `configure terminal
interface g0/0
 description Internet
 ip address 198.51.100.1 255.255.255.0
 no shutdown
interface g0/1
 description Customer line
 ip address 203.0.113.1 255.255.255.252
 no shutdown
end`,
    },
    {
      hostname: 'FW1', kind: 'firewall', at: [520, 0],
      config: `configure terminal
interface g0/0
 nameif outside
 security-level 0
 ip address 203.0.113.2 255.255.255.252
 no shutdown
 exit
interface g0/1
 nameif inside
 security-level 100
 ip address 10.0.1.1 255.255.255.252
 no shutdown
 exit
route outside 0.0.0.0 0.0.0.0 203.0.113.1
route inside 192.168.0.0 255.255.0.0 10.0.1.2
route inside 10.0.12.0 255.255.255.252 10.0.1.2
object network INSIDE
 subnet 0.0.0.0 0.0.0.0
 nat (inside,outside) dynamic interface
 exit
policy-map global_policy
 class inspection_default
  inspect icmp
 exit
 exit
end`,
    },
    {
      hostname: 'R1', kind: 'router', at: [520, 200],
      config: `configure terminal
interface g0/0
 no shutdown
interface g0/0.10
 encapsulation dot1q 10
 ip address 192.168.10.1 255.255.255.0
interface g0/0.20
 encapsulation dot1q 20
 ip address 192.168.20.1 255.255.255.0
interface g0/0.40
 encapsulation dot1q 40
 ip address 192.168.40.1 255.255.255.0
interface g0/0.50
 encapsulation dot1q 50
 ip address 192.168.50.1 255.255.255.0
interface g0/0.60
 encapsulation dot1q 60
 ip address 192.168.60.1 255.255.255.0
interface g0/1
 description Link to R2
 ip address 10.0.12.1 255.255.255.252
 no shutdown
interface g0/2
 description Link to FW1
 ip address 10.0.1.2 255.255.255.252
 no shutdown
 exit
ip route 0.0.0.0 0.0.0.0 10.0.1.1
ip route 192.168.30.0 255.255.255.0 10.0.12.2
ip dhcp excluded-address 192.168.40.1 192.168.40.20
ip dhcp excluded-address 192.168.50.1 192.168.50.9
ip dhcp excluded-address 192.168.60.1 192.168.60.9
ip dhcp pool SERVERS
 network 192.168.40.0 255.255.255.0
 default-router 192.168.40.1
ip dhcp pool WIFI
 network 192.168.50.0 255.255.255.0
 default-router 192.168.50.1
 dns-server 192.168.40.10
ip dhcp pool VOICE
 network 192.168.60.0 255.255.255.0
 default-router 192.168.60.1
 option 150 ip 192.168.60.1
 exit
telephony-service
 max-ephones 2
 max-dn 2
 ip source-address 192.168.60.1 port 2000
 auto assign 1 to 2
ephone-dn 1
 number 1001
ephone-dn 2
 number 1002
telephony-service
 create cnf-files
end`,
    },
    {
      hostname: 'SRV1', kind: 'server', at: [0, 240], ip: '192.168.40.10/24', gateway: '192.168.40.1', dns: '192.168.40.10', dnsEnabled: true,
      files: { 'onenet.lab.zone': '$TTL 300\n@ IN SOA ns.onenet.lab. admin.onenet.lab. 1 3600 600 86400 300\n@ IN NS ns.onenet.lab.\nns IN A 192.168.40.10\nwww IN A 198.51.100.10' },
    },
    {
      hostname: 'WLC1', kind: 'wlc', at: [0, 430],
      config: `config interface address management 192.168.40.5 255.255.255.0 192.168.40.1
config interface vlan management 40
config interface create staff 50
config interface address dynamic-interface staff 192.168.50.5 255.255.255.0 192.168.50.1
config wlan create 2 Office Office
config wlan interface 2 staff
config wlan security wpa akm 802.1x disable 2
config wlan security wpa akm psk enable 2
config wlan security wpa akm psk set-key ascii Office-2026 2
config wlan enable 2`,
    },
    {
      hostname: 'R2', kind: 'router', at: [830, 200],
      config: `configure terminal
interface g0/0
 ip address 192.168.30.1 255.255.255.0
 no shutdown
interface g0/1
 description Link to R1
 ip address 10.0.12.2 255.255.255.252
 no shutdown
 exit
ip route 0.0.0.0 0.0.0.0 10.0.12.1
end`,
    },
    { hostname: 'SW2', kind: 'switch', at: [1030, 200] },
    {
      hostname: 'SW1', kind: 'switch', ports: 16, at: [520, 430],
      config: `configure terminal
vlan 10
 name SALES
vlan 20
 name ENG
vlan 40
 name SERVERS
vlan 50
 name WIFI
vlan 60
 name VOICE
${access(1, 10)}${access(2, 20)}${access(3, 20)}interface range g0/4 - 5
 switchport mode access
 switchport voice vlan 60
 power inline auto
${access(6, 40)}${access(7, 40)}interface g0/8
 description Link to R1
 switchport mode trunk
interface g0/9
 description Link to WLC1
 switchport mode trunk
end`,
    },
    { hostname: 'PC1', kind: 'pc', at: [197, 670], ip: '192.168.10.10/24', gateway: '192.168.10.1', dns: '192.168.40.10' },
    { hostname: 'PC2', kind: 'pc', at: [347, 670], ip: '192.168.20.10/24', gateway: '192.168.20.1', dns: '192.168.40.10' },
    { hostname: 'PC3', kind: 'pc', at: [830, 0], ip: '192.168.30.10/24', gateway: '192.168.30.1', dns: '192.168.40.10' },
    { hostname: 'CAM1', kind: 'pc', camera: true, at: [1030, 0], ip: '192.168.30.20/24', gateway: '192.168.30.1' },
    { hostname: 'PRT1', kind: 'pc', printer: true, at: [497, 670], ip: '192.168.20.60/24', gateway: '192.168.20.1' },
    { hostname: 'PHONE1', kind: 'pc', voip: true, at: [647, 670], ip: 'dhcp' },
    { hostname: 'PHONE2', kind: 'pc', voip: true, at: [797, 670], ip: 'dhcp' },
    { hostname: 'AP1', kind: 'ap', at: [800, 430] },
    { hostname: 'LAPTOP1', kind: 'pc', wireless: true, at: [1015, 430], ip: 'dhcp', wifi: { ssid: 'Office', key: 'Office-2026' } },
  ],
  links: [
    ['WEB1 Eth0', 'ISP Gi0/0'],
    ['ISP Gi0/1', 'FW1 Gi0/0'],
    ['FW1 Gi0/1', 'R1 Gi0/2'],
    ['R1 Gi0/1', 'R2 Gi0/1'],
    ['R1 Gi0/0', 'SW1 Gi0/8'],
    ['R2 Gi0/0', 'SW2 Gi0/8'],
    ['PC3 Eth0', 'SW2 Gi0/1'],
    ['CAM1 Eth0', 'SW2 Gi0/2'],
    ['PC1 Eth0', 'SW1 Gi0/1'],
    ['PC2 Eth0', 'SW1 Gi0/2'],
    ['PRT1 Eth0', 'SW1 Gi0/3'],
    ['PHONE1 Eth0', 'SW1 Gi0/4'],
    ['PHONE2 Eth0', 'SW1 Gi0/5'],
    ['SRV1 Eth0', 'SW1 Gi0/6'],
    ['AP1 Gi0', 'SW1 Gi0/7'],
    ['WLC1 Gi1', 'SW1 Gi0/9'],
  ],
};
