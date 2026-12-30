import type { AcademyObjective, AnnotationSpec, BasicCommand, Id, PhysicalDevice } from '@ccna-sim/contracts';
import { resolveDevicePortSpec } from './geometry';
import { fitPorts } from './workbench';

/**
 * The room the Data Center opens with: three cabinets that depend on each other, every one fed by two PDUs.
 *
 * A01 Internet edge: provider, edge router (BGP), two firewalls in failover, DMZ switch.
 * A02 Core: two core switches (HSRP, 2 x 100G), two access switches, Wi-Fi controller, voice gateway.
 * A03 Servers: a switch and five servers, one of them not plugged in yet.
 *
 * VLANs are 10.10.<vlan>.0/24. Everything is configured and saved; what is left to do is in the objectives.
 */
type Row = [id: Id, hostname: string, profileId: string, at: [x: number, y: number], rack?: [rack: 1 | 2 | 3, startU: number, rear?: true]];

const RACKS = [1, 2, 3] as const;
const rackId = (n: number) => `rack-a0${n}`;

const DEVICES: Row[] = [
  // A01, from the top down
  ['isp', 'ISP', 'generic-router-1u', [420, 0], [1, 41]],
  ['edge1', 'EDGE1', 'generic-router-10g', [420, 150], [1, 38]],
  ['cm1', 'CM1', 'cable-manager-1u', [0, 0], [1, 36]],
  ['osw', 'OSW', 'generic-switch-8', [420, 300], [1, 35]],
  ['fw1', 'FW1', 'generic-firewall-dc', [310, 450], [1, 31]],
  ['fw2', 'FW2', 'generic-firewall-dc', [530, 450], [1, 27]],
  ['cm2', 'CM2', 'cable-manager-1u', [0, 0], [1, 25]],
  ['dsw', 'DSW', 'generic-switch-8', [800, 450], [1, 24]],
  ['pdu1', 'PDU-A1', 'rack-pdu-8', [0, 0], [1, 3, true]],
  ['pdu2', 'PDU-B1', 'rack-pdu-8', [0, 0], [1, 1, true]],
  // A02
  ['pp1', 'PP1', 'passive-patch-24', [0, 0], [2, 41]],
  ['cm3', 'CM3', 'cable-manager-1u', [0, 0], [2, 40]],
  ['acc1', 'ACC1', 'generic-switch-24x', [200, 790], [2, 39]],
  ['pp2', 'PP2', 'passive-patch-24', [0, 0], [2, 37]],
  ['cm4', 'CM4', 'cable-manager-1u', [0, 0], [2, 36]],
  ['acc2', 'ACC2', 'generic-switch-24x', [640, 790], [2, 35]],
  ['core1', 'CORE1', 'generic-core-switch-fiber', [310, 620], [2, 31]],
  ['core2', 'CORE2', 'generic-core-switch-fiber', [530, 620], [2, 28]],
  ['cm5', 'CM5', 'cable-manager-1u', [0, 0], [2, 26]],
  ['wlc1', 'WLC1', 'generic-wlc-1u', [860, 790], [2, 24]],
  ['vgw1', 'VGW1', 'generic-router-1u', [0, 790], [2, 22]],
  ['pdu3', 'PDU-A2', 'rack-pdu-8', [0, 0], [2, 3, true]],
  ['pdu4', 'PDU-B2', 'rack-pdu-8', [0, 0], [2, 1, true]],
  // A03
  ['tor1', 'TOR1', 'generic-switch-24x', [860, 620], [3, 41]],
  ['cm6', 'CM6', 'cable-manager-1u', [0, 0], [3, 40]],
  ['srv-dns', 'SRV-DNS', 'generic-server-2u', [1080, 500], [3, 35]],
  ['srv-file', 'SRV-FILE', 'generic-server-2u', [1080, 620], [3, 32]],
  ['srv-mon', 'SRV-MON', 'generic-server-2u', [1080, 740], [3, 29]],
  ['srv-backup', 'SRV-BACKUP', 'generic-server-2u', [1080, 860], [3, 26]],
  ['srv-web', 'SRV-WEB', 'generic-server-2u', [1080, 300], [3, 21]],
  ['pdu5', 'PDU-A3', 'rack-pdu-8', [0, 0], [3, 3, true]],
  ['pdu6', 'PDU-B3', 'rack-pdu-8', [0, 0], [3, 1, true]],
  // On the desks and the poles
  ['pc1', 'NOC-PC1', 'generic-pc', [-80, 980]],
  ['pc2', 'NOC-PC2', 'generic-pc', [50, 980]],
  ['pc3', 'PC3', 'generic-pc', [180, 980]],
  ['laptop1', 'LAPTOP1', 'generic-laptop', [960, 980]],
  ['phone1', 'PHONE1', 'generic-ip-phone', [310, 980]],
  ['phone2', 'PHONE2', 'generic-ip-phone', [440, 980]],
  ['phone3', 'PHONE3', 'generic-ip-phone', [440, 1110]],
  ['prt1', 'PRT1', 'generic-network-printer', [50, 1110]],
  ['prt2', 'PRT2', 'generic-network-printer', [180, 1110]],
  ['scan1', 'SCAN1', 'generic-network-scanner', [310, 1110]],
  ['ap1', 'AP1', 'generic-ap', [830, 980]],
  ['ap2', 'AP2', 'generic-ap', [830, 1110]],
  ['cam1', 'CAM1', 'generic-ip-camera', [570, 980]],
  ['cam2', 'CAM2', 'generic-ip-camera', [700, 980]],
  ['cam3', 'CAM3', 'generic-ip-camera', [570, 1110]],
  ['cam4', 'CAM4', 'generic-ip-camera', [700, 1110]],
];

/** Everything on the desks goes through a patch panel: device, panel, place on the panel, port of its access switch. */
const PATCHED: [id: Id, panel: 'pp1' | 'pp2', n: number][] = [
  ['pc1', 'pp1', 1], ['pc2', 'pp1', 2], ['pc3', 'pp1', 3], ['phone1', 'pp1', 5], ['phone2', 'pp1', 6], ['phone3', 'pp1', 7], ['prt1', 'pp1', 9], ['prt2', 'pp1', 10], ['scan1', 'pp1', 11],
  ['cam1', 'pp2', 1], ['cam2', 'pp2', 2], ['cam3', 'pp2', 3], ['cam4', 'pp2', 4], ['ap1', 'pp2', 9], ['ap2', 'pp2', 10],
];
const pad = (n: number) => String(n).padStart(2, '0');

const CABLES: [a: string, b: string][] = [
  ['isp:eth0', 'edge1:eth0'],
  ['edge1:eth1', 'osw:eth0'],
  ['fw1:eth0', 'osw:eth1'],
  ['fw2:eth0', 'osw:eth2'],
  ['fw1:eth2', 'dsw:eth0'],
  ['fw2:eth2', 'dsw:eth1'],
  ['fw1:eth7', 'fw2:eth7'],
  // Between the cabinets
  ['fw1:sfp1', 'core1:sfp1'],
  ['fw2:sfp1', 'core2:sfp1'],
  ['tor1:sfp1', 'core1:sfp4'],
  ['tor1:sfp2', 'core2:sfp4'],
  ['srv-web:eth0', 'dsw:eth2'],
  // Inside A02
  ['core1:sfp25', 'core2:sfp25'],
  ['core1:sfp26', 'core2:sfp26'],
  ['acc1:sfp1', 'core1:sfp2'],
  ['acc1:sfp2', 'core2:sfp2'],
  ['acc2:sfp1', 'core1:sfp3'],
  ['acc2:sfp2', 'core2:sfp3'],
  ['wlc1:eth0', 'acc2:eth22'],
  ['vgw1:eth0', 'acc1:eth22'],
  // Inside A03
  ['srv-dns:eth0', 'tor1:eth0'],
  ['srv-file:eth0', 'tor1:eth1'],
  ['srv-mon:eth0', 'tor1:eth2'],
  ['srv-backup:eth0', 'tor1:eth3'],
  ...PATCHED.flatMap(([id, panel, n]): [string, string][] => [
    [`${id}:eth0`, `${panel}:rear${pad(n)}`],
    [`${panel}:front${pad(n)}`, `${panel === 'pp1' ? 'acc1' : 'acc2'}:eth${n - 1}`],
  ]),
];

/** Per cabinet its two PDUs, and who hangs on them. With two supplies there is one cord to each PDU. */
const POWER: [a: Id, b: Id, both: Id[], onA: Id[], onB: Id[]][] = [
  ['pdu1', 'pdu2', ['fw1', 'fw2'], ['isp', 'osw'], ['edge1', 'dsw']],
  ['pdu3', 'pdu4', ['core1', 'core2', 'acc1', 'acc2'], ['wlc1'], ['vgw1']],
  // SRV-BACKUP is left for the learner to plug in.
  ['pdu5', 'pdu6', ['tor1', 'srv-dns', 'srv-file', 'srv-mon', 'srv-web'], [], []],
];

const MASK = '255.255.255.0';
const VLANS: [id: number, name: string][] = [[10, 'STAFF'], [20, 'VOICE'], [30, 'CAMERA'], [40, 'SERVERS'], [50, 'WIFI'], [60, 'PRINTERS'], [99, 'MGMT'], [100, 'FIREWALL']];
const ALL = VLANS.map(([id]) => id).join(',');
const cfg = (...parts: string[]) => `configure terminal\n${parts.join('\n').trim()}\nend`;
const vlans = (...ids: number[]) => VLANS.filter(([id]) => !ids.length || ids.includes(id)).map(([id, name]) => `vlan ${id}\n name ${name}\n exit`).join('\n');
const access = (port: string, vlan: number, text: string) => `interface ${port}\n description ${text}\n switchport mode access\n switchport access vlan ${vlan}\n spanning-tree portfast\n exit`;
const trunk = (port: string, allowed: string, text: string) => `interface ${port}\n description ${text}\n switchport mode trunk\n switchport trunk allowed vlan ${allowed}\n exit`;
const routed = (port: string, ip: string, mask: string, text: string) => `interface ${port}\n description ${text}\n ip address ${ip} ${mask}\n no shutdown\n exit`;
/** Where the clock comes from and where messages go. */
const CARE = 'ntp server 10.10.99.2\nlogging host 10.10.40.30';
const mgmt = (n: number) => `interface vlan 99\n description MGMT\n ip address 10.10.99.${n} ${MASK}\n no shutdown\n exit\nip default-gateway 10.10.99.1\n${CARE}`;

function core(n: 1 | 2): string {
  const svi = ([id, name]: [number, string]) =>
    `interface vlan ${id}\n description ${name}\n ip address 10.10.${id}.${id === 100 ? n + 3 : n + 1} ${MASK}\n standby ${id} ip 10.10.${id}.${id === 100 ? 10 : 1}\n standby ${id} priority ${n === 1 ? 120 : 100}\n standby ${id} preempt\n no shutdown\n exit`;
  /** Each core hands out its own half, so the addresses go on when the other one is down. */
  const pool = (id: number, name: string, more = '') =>
    `ip dhcp excluded-address 10.10.${id}.1 10.10.${id}.${n === 1 ? 99 : 149}\nip dhcp excluded-address 10.10.${id}.${n === 1 ? 150 : 200} 10.10.${id}.254\nip dhcp pool ${name}\n network 10.10.${id}.0 ${MASK}\n default-router 10.10.${id}.1\n dns-server 10.10.40.10${more}\n exit`;
  return cfg(
    vlans(),
    `ip routing\nspanning-tree vlan ${ALL} priority ${n === 1 ? 4096 : 8192}`,
    `interface range Hu0/25 - 26\n description CORE${3 - n}\n switchport mode trunk\n switchport trunk allowed vlan ${ALL}\n channel-group 1 mode active\n exit`,
    access('Te0/1', 100, `FW${n}`),
    trunk('Te0/2', '10,20,60,99', 'ACC1'),
    trunk('Te0/3', '30,50,99', 'ACC2'),
    trunk('Te0/4', '40,99', 'TOR1'),
    ...VLANS.map(svi),
    pool(10, 'STAFF'),
    pool(20, 'VOICE', '\n option 150 ip 10.10.20.5'),
    pool(50, 'WIFI'),
    pool(99, 'MGMT'),
    'ip route 0.0.0.0 0.0.0.0 10.10.100.1',
    n === 1 ? 'ntp master 3\nlogging host 10.10.40.30' : CARE,
  );
}

const zone = (port: string, name: string, level: number, ip: string, standby: string) => `interface ${port}\n nameif ${name}\n security-level ${level}\n ip address ${ip} ${MASK} standby ${standby}\n no shutdown\n exit`;
const failover = (unit: string) =>
  `failover lan unit ${unit}\nfailover lan interface FO Gi0/7\nfailover interface ip FO 169.254.1.1 255.255.255.252 standby 169.254.1.2\ninterface Gi0/7\n description FAILOVER\n no shutdown\n exit\nfailover`;

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const server = (n: number, more: Record<string, unknown> = {}) => ({ ip: `10.10.40.${n}/24`, gateway: '10.10.40.1', dns: '10.10.40.10', ...more });
const desk = (vlan: number, n: number) => ({ ip: `10.10.${vlan}.${n}/24`, gateway: `10.10.${vlan}.1`, dns: '10.10.40.10' });

const SPECS: Record<Id, Record<string, unknown>> = {
  isp: {
    // Loopback0 stands for a host on the Internet, to have something to reach out there.
    config: cfg(
      routed('Gi0/0', '198.51.100.1', '255.255.255.252', 'EDGE1'),
      'interface Loopback0\n description INTERNET\n ip address 192.0.2.1 255.255.255.255\n exit',
      'router bgp 64500\n neighbor 198.51.100.2 remote-as 65010\n network 192.0.2.1 mask 255.255.255.255\n exit',
    ),
  },
  edge1: {
    config: cfg(
      routed('Gi0/0', '198.51.100.2', '255.255.255.252', 'ISP'),
      routed('Gi0/1', '203.0.113.1', MASK, 'FIREWALLS'),
      `router bgp 65010\n neighbor 198.51.100.1 remote-as 64500\n network 203.0.113.0 mask ${MASK}\n exit`,
      'ip route 0.0.0.0 0.0.0.0 198.51.100.1',
    ),
  },
  osw: { config: cfg('vlan 200\n name OUTSIDE\n exit', access('Gi0/1', 200, 'EDGE1'), access('Gi0/2', 200, 'FW1'), access('Gi0/3', 200, 'FW2')) },
  dsw: { config: cfg('vlan 210\n name DMZ\n exit', access('Gi0/1', 210, 'FW1'), access('Gi0/2', 210, 'FW2'), access('Gi0/3', 210, 'SRV-WEB')) },
  fw1: {
    config: cfg(
      zone('Gi0/0', 'outside', 0, '203.0.113.2', '203.0.113.3'),
      zone('Te0/8', 'inside', 100, '10.10.100.1', '10.10.100.2'),
      zone('Gi0/2', 'dmz', 50, '10.10.200.1', '10.10.200.2'),
      'route outside 0 0 203.0.113.1\nroute inside 10.10.0.0 255.255.0.0 10.10.100.10',
      'object network INSIDE-NET\n subnet 10.10.0.0 255.255.0.0\n nat (inside,outside) dynamic interface\n exit',
      'object network WEB\n host 10.10.200.10\n nat (dmz,outside) static 203.0.113.10\n exit',
      'object-group service WEB-PORTS tcp\n port-object eq 80\n port-object eq 443\n exit',
      'access-list OUTSIDE-IN extended permit tcp any object WEB object-group WEB-PORTS\naccess-list OUTSIDE-IN extended deny ip any any log\naccess-group OUTSIDE-IN in interface outside',
      'policy-map global_policy\n class inspection_default\n  inspect icmp\n  exit\n exit',
      'icmp deny any outside',
      failover('primary'),
    ),
  },
  fw2: { config: cfg(failover('secondary')) },
  core1: { config: core(1) },
  core2: { config: core(2) },
  acc1: {
    config: cfg(
      vlans(10, 20, 60, 99),
      ...range(1, 4).map((n) => access(`Gi0/${n}`, 10, `STAFF-${n}`)),
      // A phone hears about its own VLAN from the switch; a computer behind it would be in the one of the staff.
      ...range(5, 8).map((n) => `${access(`Gi0/${n}`, 10, `PHONE-${n - 4}`)}\ninterface Gi0/${n}\n switchport voice vlan 20\n exit`),
      ...range(9, 12).map((n) => access(`Gi0/${n}`, 60, `PRINTER-${n - 8}`)),
      access('Gi0/23', 20, 'VGW1'),
      trunk('Te0/25', '10,20,60,99', 'CORE1'),
      trunk('Te0/26', '10,20,60,99', 'CORE2'),
      mgmt(11),
    ),
  },
  acc2: {
    config: cfg(
      vlans(30, 50, 99),
      ...range(1, 8).map((n) => access(`Gi0/${n}`, 30, `CAMERA-${n}`)),
      ...range(9, 12).map((n) => access(`Gi0/${n}`, 99, `AP-${n - 8}`)),
      trunk('Gi0/23', '50,99', 'WLC1'),
      trunk('Te0/25', '30,50,99', 'CORE1'),
      trunk('Te0/26', '30,50,99', 'CORE2'),
      mgmt(12),
    ),
  },
  tor1: {
    config: cfg(vlans(40, 99), ...range(1, 8).map((n) => access(`Gi0/${n}`, 40, `SERVER-${n}`)), trunk('Te0/25', '40,99', 'CORE1'), trunk('Te0/26', '40,99', 'CORE2'), mgmt(13)),
  },
  wlc1: {
    config: [
      'config interface address management 10.10.99.5 255.255.255.0 10.10.99.1',
      'config interface vlan management 99',
      'config interface create staff 50',
      'config interface address dynamic-interface staff 10.10.50.5 255.255.255.0 10.10.50.1',
      'config wlan create 2 Office Office',
      'config wlan interface 2 staff',
      'config wlan security wpa akm 802.1x disable 2',
      'config wlan security wpa akm psk enable 2',
      'config wlan security wpa akm psk set-key ascii Office-2026 2',
      'config wlan enable 2',
    ].join('\n'),
  },
  vgw1: {
    config: cfg(
      routed('Gi0/0', '10.10.20.5', MASK, 'VOICE'),
      'ip route 0.0.0.0 0.0.0.0 10.10.20.1',
      'telephony-service\n max-ephones 6\n max-dn 6\n ip source-address 10.10.20.5 port 2000\n auto assign 1 to 3',
      ...range(1, 3).map((n) => `ephone-dn ${n}\n number 100${n}`),
      'telephony-service\n create cnf-files\n exit',
      CARE,
    ),
  },
  'srv-dns': server(10, {
    dnsEnabled: true,
    files: {
      'onenet.lab.zone':
        '$TTL 300\n@ IN SOA ns.onenet.lab. admin.onenet.lab. 1 3600 600 86400 300\n@ IN NS ns.onenet.lab.\nns IN A 10.10.40.10\nfile IN A 10.10.40.20\nmon IN A 10.10.40.30\nwww IN A 10.10.200.10\nprinter IN A 10.10.60.11',
    },
  }),
  'srv-file': server(20),
  'srv-mon': server(30),
  'srv-backup': server(40),
  'srv-web': { ip: '10.10.200.10/24', gateway: '10.10.200.1' },
  pc1: { ip: 'dhcp', officeAddress: '10.10.60.11', cameras: ['10.10.30.11', '10.10.30.12', '10.10.30.13', '10.10.30.14'] },
  pc2: { ip: 'dhcp', officeAddress: '10.10.60.12' },
  pc3: { ip: 'dhcp' },
  laptop1: { ip: 'dhcp', wifi: { ssid: 'Office', key: 'Office-2026' } },
  phone1: { ip: 'dhcp' },
  phone2: { ip: 'dhcp' },
  phone3: { ip: 'dhcp' },
  prt1: desk(60, 11),
  prt2: desk(60, 12),
  scan1: desk(60, 13),
  cam1: desk(30, 11),
  cam2: desk(30, 12),
  cam3: desk(30, 13),
  cam4: desk(30, 14),
  ap1: { ip: 'dhcp' },
  ap2: { ip: 'dhcp' },
};

const ZONES: [id: string, title: string, at: [number, number], size: [number, number], color: string][] = [
  ['edge', 'RACK A01 · INTERNET EDGE', [270, -60], [420, 490], '#f59e0b'],
  ['core', 'RACK A02 · CORE', [-40, 590], [1050, 310], '#2563eb'],
  ['servers', 'RACK A03 · SERVERS', [1040, 260], [190, 720], '#0d9488'],
  ['floor', 'OFFICE', [-120, 950], [1240, 290], '#10b981'],
];

const DESKS: [id: Id, columns: number, items: Id[]][] = [
  ['desk-1', 4, ['pc1', 'pc2', 'phone1', 'prt1', 'phone2', 'ap1', 'scan1']],
  ['desk-2', 4, ['pc3', 'laptop1', 'phone3', 'prt2', 'ap2']],
];
const POLES: [id: Id, items: Id[]][] = [['pole-1', ['cam1', 'cam2']], ['pole-2', ['cam3', 'cam4']]];

const RACK_WIDE = 600;
const RACK_DEEP = 1000;
const PITCH = 680;

/** Builds the room from nothing, step by step, with the commands a person would use. */
export function planHall(): BasicCommand[] {
  const byId = new Map(DEVICES.map(([id, hostname, profileId]) => [id, { id, hostname, profileId } as PhysicalDevice]));
  const nameOf = (id: Id) => byId.get(id)!.hostname;
  const commands: BasicCommand[] = RACKS.map((n) => ({
    type: 'rack.create',
    rackId: rackId(n),
    label: `RACK A0${n}`,
    units: 42,
    widthMm: RACK_WIDE,
    depthMm: RACK_DEEP,
    positionMm: [(n - 1) * PITCH, 0, 0],
    rotationDeg: 0,
    frameType: 'closed-cabinet',
    row: 0,
    column: n - 1,
    reservedU: [],
  }));
  // The desks and poles go up while the room is empty, so everybody can be put straight onto them.
  let left = (RACKS.length - 1) * PITCH + RACK_WIDE / 2 + 460;
  const row = RACK_DEEP / 2 - 270;
  for (const [standId, columns] of DESKS) {
    commands.push({ type: 'stand.create', standId, kind: 'desk', columns, at: [left + (columns * 640) / 2, row] });
    left += columns * 640 + 400;
  }
  POLES.forEach(([standId], i) => commands.push({ type: 'stand.create', standId, kind: 'pole', at: [i ? left + 60 : -RACK_WIDE / 2 - 460, row + 500] }));
  for (const [deviceId, hostname, profileId, [x, y], rack] of DEVICES)
    commands.push({ type: 'device.create', deviceId, hostname, profileId, logicalPosition: { x, y }, placement: rack && { rackId: rackId(rack[0]), startU: rack[1], mountFace: rack[2] ? 'rear' : 'front' } });
  for (const [standId, items] of [...DESKS.map(([id, , items]) => [id, items] as const), ...POLES]) items.forEach((deviceId, place) => commands.push({ type: 'stand.put', deviceId, standId, place }));

  const plug = (cableId: Id, from: string, to: string) => {
    const [a, b] = [from, to].map((text) => {
      const [deviceId, portId] = text.split(':') as [Id, Id];
      return { ref: { deviceId, portId }, device: byId.get(deviceId)!, port: resolveDevicePortSpec(byId.get(deviceId)!, portId)! };
    }) as [End, End];
    const fit = fitPorts(a.device, a.port, b.device, b.port);
    commands.push(...(fit?.optics ?? []), { type: 'cable.connect', cableId, a: a.ref, b: b.ref, media: fit?.media ?? 'copper-straight', label: `${nameOf(a.ref.deviceId)}-${nameOf(b.ref.deviceId)}`.slice(0, 64) });
  };
  CABLES.forEach(([a, b], i) => plug(`c${i + 1}`, a, b));

  let cord = 1;
  for (const [pduA, pduB, both, onA, onB] of POWER) {
    const outlet = { [pduA]: 1, [pduB]: 1 };
    const feed = (pdu: Id, id: Id, psu: number) => plug(`pw${cord++}`, `${pdu}:out${pad(outlet[pdu]!++)}`, `${id}:psu${psu}`);
    for (const id of both) feed(pduA, id, 1), feed(pduB, id, 2);
    for (const id of onA) feed(pduA, id, 1);
    for (const id of onB) feed(pduB, id, 1);
  }
  // Cabled for power like the rest, but the cords are still in the drawer.
  commands.push({ type: 'device.setPowerMode', deviceId: 'srv-backup', powerMode: 'physical-pdu' });

  commands.push({
    type: 'annotations.set',
    annotations: ZONES.map(([id, title, at, size, color]): AnnotationSpec => ({ type: 'zone', id: `hall-${id}`, title, at, size, color, opacity: 0.1, shape: 'rect', border: 'solid', locked: true })),
  });
  for (const [deviceId, spec] of Object.entries(SPECS)) commands.push({ type: 'device.configure', deviceId, spec });
  return commands;
}
type End = { ref: { deviceId: Id; portId: Id }; device: PhysicalDevice; port: NonNullable<ReturnType<typeof resolveDevicePortSpec>> };

/** What the room is for: it works, and three things are left to do. */
export const HALL_OBJECTIVES: AcademyObjective[] = [
  { id: 'hall-internet', title: 'NOC-PC1 reaches the Internet', titleVi: 'NOC-PC1 ra được Internet', points: 10, check: { type: 'network', check: { type: 'ping', from: 'pc1', to: '192.0.2.1', expect: 'success' } } },
  { id: 'hall-failover', title: 'The firewalls are in failover', titleVi: 'Hai tường lửa chạy dự phòng cho nhau', points: 10, check: { type: 'network', check: { type: 'failover', device: 'fw1', role: 'active' } } },
  { id: 'hall-uplink', title: 'The core switches are joined at 2 x 100G', titleVi: 'Hai core nối nhau bằng 2 đường 100G', points: 10, check: { type: 'network', check: { type: 'etherchannel', device: 'core1', group: 1, bundled: 2, protocol: 'lacp' } } },
  {
    id: 'hall-power',
    title: 'Plug SRV-BACKUP into the PDUs of cabinet A03',
    titleVi: 'Cắm nguồn cho SRV-BACKUP vào PDU của tủ A03',
    points: 20,
    hint: 'Turn cabinet A03 around and take a power cord from PSU 1 of SRV-BACKUP to a free outlet.',
    check: { type: 'devicePower', deviceId: 'srv-backup', powered: true },
  },
  { id: 'hall-guest', title: 'Create VLAN 70 GUEST on CORE1', titleVi: 'Tạo VLAN 70 tên GUEST trên CORE1', points: 20, check: { type: 'network', check: { type: 'vlan', device: 'core1', id: 70, name: 'GUEST' } } },
  {
    id: 'hall-nat',
    title: 'Publish SSH of SRV-WEB as 203.0.113.10 port 22 on FW1',
    titleVi: 'Cho Internet vào SSH của SRV-WEB qua 203.0.113.10 cổng 22 trên FW1',
    points: 30,
    hint: 'The address is translated already. The rule list OUTSIDE-IN still drops port 22.',
    check: { type: 'network', check: { type: 'firewallPolicy', device: 'fw1', zone: 'outside', protocol: 'tcp', from: '192.0.2.1', to: '203.0.113.10', port: 22, expect: 'allow' } },
  },
];
