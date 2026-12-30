/**
 * Helpers that set several things up at once: a VPN to a branch, a VPN for users, a PPPoE line, a PPPoE
 * provider, and two Internet lines. Each one only writes the commands a person would type; the device
 * takes or refuses them, and the forms below then show the result.
 */
import { useState } from 'react';
import { Firewall, L3Device, Router, isValidIp, networkAddress, parsePrefix, prefixToMask, type Interface, type IosDevice } from '@ccna-sim/engine';
import { applyCommands, type ApplyError, type Label, type Values } from './model';

export type WizardId = 'nat-out' | 'nat-publish' | 'nat-exempt' | 'fw-setup' | 'vpn' | 'access' | 'tls' | 'fw-dial' | 'dial' | 'bras' | 'two-lines';

interface Field {
  key: string;
  label: Label;
  example?: string;
  secret?: boolean;
  options?: readonly (string | readonly [value: string, label: Label])[];
  /** What it starts with. */
  value?: string;
  check: (v: string) => boolean;
}

export interface Wizard {
  open: Label;
  create: Label;
  done: Label;
  /** What has to be there first. */
  needs?: (d: IosDevice) => Label | undefined;
  fields: (d: IosDevice) => Field[];
  /** What is wrong with the values taken together. */
  conflict?: (v: Values) => boolean;
  commands: (d: IosDevice, v: Values) => string[];
}

// ---------------------------------------------------------------- what may be typed

const NAME = (v: string) => /^[A-Za-z][\w-]{0,30}$/.test(v);
const USER = (v: string) => /^[^\s"?]{1,64}$/.test(v);
const SECRET = (v: string) => /^[^\s?]{4,}$/.test(v);
const IP = isValidIp;
const MASK = (v: string) => { try { return isValidIp(v) && parsePrefix(v) > 0; } catch { return false; } };
const ANY = () => true;
const optional = (check: (v: string) => boolean) => (v: string) => !v || check(v);

const YES_NO: Field['options'] = [['yes', ['Có', 'Yes']], ['no', ['Không', 'No']]];
const zoned = (d: IosDevice): Interface[] => d.interfaces.filter((i) => i.nameif).sort((a, b) => (a.securityLevel ?? 0) - (b.securityLevel ?? 0));
const zoneNames = (d: IosDevice): string[] => zoned(d).map((i) => i.nameif!);
const ethernet = (d: IosDevice): Interface[] => d.interfaces.filter((i) => i.kind === 'physical');
const wildcard = (prefix: number): string => prefixToMask(prefix).split('.').map((o) => 255 - Number(o)).join('.');
const net = (a: string, mask: string) => `${networkAddress(a, parsePrefix(mask))} ${mask}`;
const lan = (i: Interface | undefined) => ({ net: i?.ip ? networkAddress(i.ip.address, i.ip.prefix) : '', mask: i?.ip ? prefixToMask(i.ip.prefix) : '255.255.255.0' });
const twoZones = (d: IosDevice): Label | undefined => (zoned(d).length < 2 ? ['Đặt tên cho ít nhất hai cổng (ví dụ inside và outside) trước đã.', 'Name at least two ports (inside and outside, for example) first.'] : undefined);
/** The lowest number not taken yet. */
const free = (used: Iterable<number>, from: number, step = 1): number => {
  const all = new Set(used);
  let n = from;
  while (all.has(n)) n += step;
  return n;
};

// ---------------------------------------------------------------- the helpers

const siteToSite: Wizard = {
  open: ['Tạo VPN tới chi nhánh', 'Add a VPN to a branch'],
  create: ['Tạo VPN', 'Create VPN'],
  done: ['Đã tạo VPN. Đường hầm lên khi có gói đầu tiên đi qua.', 'VPN added. The tunnel comes up with the first packet.'],
  needs: twoZones,
  fields: (d) => {
    const zones = zoneNames(d);
    const here = lan(zoned(d).at(-1));
    return [
      { key: 'name', label: ['Tên', 'Name'], value: 'BRANCH', check: NAME },
      { key: 'peer', label: ['IP ngoài của tường lửa bên kia', 'Outside address of the far firewall'], example: '198.51.100.9', check: IP },
      { key: 'backup', label: ['IP dự phòng bên kia (có thể bỏ trống)', 'Backup address over there (optional)'], example: '203.0.113.9', check: optional(IP) },
      { key: 'key', label: ['Khóa chung (từ 4 ký tự)', 'Pre-shared key (4 or more characters)'], secret: true, check: SECRET },
      { key: 'zone', label: ['Vùng ra Internet', 'Internet zone'], options: zones, value: zones[0], check: ANY },
      { key: 'zone2', label: ['Đường Internet dự phòng ở đây', 'Backup Internet line here'], options: [['', ['Không có', 'None']], ...zones.map((z) => [z, [z, z]] as const)], value: '', check: ANY },
      { key: 'inside', label: ['Vùng cần bảo vệ', 'Protected zone'], options: zones, value: zones.at(-1), check: ANY },
      { key: 'local', label: ['Mạng ở đây', 'Network here'], example: '10.0.0.0', value: here.net, check: IP },
      { key: 'localMask', label: ['Mask', 'Mask'], value: here.mask, check: MASK },
      { key: 'remote', label: ['Mạng bên kia', 'Network over there'], example: '10.2.0.0', check: IP },
      { key: 'remoteMask', label: ['Mask bên kia', 'Mask over there'], value: '255.255.255.0', check: MASK },
      { key: 'encryption', label: ['Mã hóa', 'Encryption'], options: ['aes-256', 'aes-192', 'aes'], value: 'aes-256', check: ANY },
    ];
  },
  conflict: (v) => v.zone === v.inside || v.zone2 === v.zone || v.zone2 === v.inside || (Boolean(v.backup) && v.backup === v.peer),
  commands: (device, raw) => {
    const d = device as Firewall;
    const v = raw as Record<'name' | 'peer' | 'backup' | 'key' | 'zone' | 'zone2' | 'inside' | 'local' | 'localMask' | 'remote' | 'remoteMask' | 'encryption', string>;
    const map = d.vpn.mapOn.get(v.zone) ?? 'VPN-MAP';
    const seqs = d.vpn.maps.filter((m) => m.map === map);
    const seq = seqs.find((m) => m.peers.includes(v.peer))?.seq ?? Math.max(0, ...seqs.map((m) => m.seq)) + 10;
    const lines = [v.zone, ...(v.zone2 ? [v.zone2] : [])];
    const peers = [v.peer, ...(v.backup ? [v.backup] : [])];
    return [
      `object network ${v.name}-LOCAL`, `subnet ${net(v.local, v.localMask)}`, 'exit',
      `object network ${v.name}-REMOTE`, `subnet ${net(v.remote, v.remoteMask)}`, 'exit',
      ...lines.map((z) => `nat (${v.inside},${z}) source static ${v.name}-LOCAL ${v.name}-LOCAL destination static ${v.name}-REMOTE ${v.name}-REMOTE`),
      `access-list ${v.name}-VPN extended permit ip object ${v.name}-LOCAL object ${v.name}-REMOTE`,
      'crypto ikev2 policy 10', `encryption ${v.encryption}`, 'integrity sha256', 'group 14', 'exit',
      `crypto ipsec ikev2 ipsec-proposal ${v.encryption.toUpperCase()}`, `protocol esp encryption ${v.encryption}`, 'protocol esp integrity sha256', 'exit',
      `crypto map ${map} ${seq} match address ${v.name}-VPN`, `crypto map ${map} ${seq} set peer ${peers.join(' ')}`, `crypto map ${map} ${seq} set ikev2 ipsec-proposal ${v.encryption.toUpperCase()}`,
      ...lines.flatMap((z) => [`crypto map ${map} interface ${z}`, `crypto ikev2 enable ${z}`]),
      ...peers.flatMap((x) => [`tunnel-group ${x} type ipsec-l2l`, `tunnel-group ${x} ipsec-attributes`, `ikev2 pre-shared-key ${v.key}`, 'exit']),
    ];
  },
};

const userAccess: Wizard = {
  open: ['Mở VPN cho nhân viên làm từ xa', 'Set up VPN for people working from home'],
  create: ['Mở VPN', 'Set up VPN'],
  done: ['Đã mở VPN. Trên PC ở nhà, mở ứng dụng VPN và nhập IP ngoài của tường lửa.', 'The VPN is ready. On a PC at home, open the VPN app and enter the outside address of this firewall.'],
  needs: twoZones,
  fields: (d) => {
    const zones = zoneNames(d);
    const here = lan(zoned(d).at(-1));
    return [
      { key: 'name', label: ['Tên nhóm', 'Group name'], value: 'STAFF', check: NAME },
      { key: 'zone', label: ['Vùng ra Internet', 'Internet zone'], options: zones, value: zones[0], check: ANY },
      { key: 'inside', label: ['Vùng nội bộ', 'Inside zone'], options: zones, value: zones.at(-1), check: ANY },
      { key: 'local', label: ['Mạng công ty', 'Company network'], example: '10.0.0.0', value: here.net, check: IP },
      { key: 'localMask', label: ['Mask', 'Mask'], value: here.mask, check: MASK },
      { key: 'first', label: ['IP cấp cho người dùng: từ', 'User addresses: first'], value: '10.99.0.10', check: IP },
      { key: 'last', label: ['đến', 'last'], value: '10.99.0.100', check: IP },
      { key: 'mask', label: ['Mask của dải này', 'Mask of that range'], value: '255.255.255.0', check: MASK },
      { key: 'dns', label: ['DNS nội bộ (có thể bỏ trống)', 'Company DNS (optional)'], example: '10.0.0.53', check: optional(IP) },
      { key: 'domain', label: ['Tên miền (có thể bỏ trống)', 'Domain (optional)'], example: 'congty.lab', check: optional((x) => /^[\w.-]+$/.test(x)) },
      { key: 'split', label: ['Đi qua VPN', 'Through the VPN'], options: [['yes', ['Chỉ mạng công ty', 'Only the company network']], ['no', ['Tất cả, kể cả Internet', 'Everything, Internet too']]], value: 'yes', check: ANY },
      { key: 'kind', label: ['Kiểu kết nối', 'Connection type'], options: [['ssl', ['TLS (cổng 443)', 'TLS (port 443)']], ['both', ['TLS và IKEv2/IPsec', 'TLS and IKEv2/IPsec']], ['ikev2', ['Chỉ IKEv2/IPsec', 'Only IKEv2/IPsec']]], value: 'ssl', check: ANY },
      { key: 'psk', label: ['Khóa của nhóm (chỉ cần cho IKEv2)', 'Group key (only for IKEv2)'], secret: true, check: optional(SECRET) },
      { key: 'user', label: ['Tài khoản đầu tiên', 'First user'], example: 'an.nguyen', check: USER },
      { key: 'password', label: ['Mật khẩu (từ 4 ký tự)', 'Password (4 or more characters)'], secret: true, check: SECRET },
    ];
  },
  conflict: (v) => v.zone === v.inside || (v.kind !== 'ssl' && !v.psk),
  commands: (d, raw) => {
    const map = (d as Firewall).vpn.mapOn.get(raw.zone ?? '') ?? 'VPN-MAP';
    const v = raw as Record<'kind' | 'psk' | 'name' | 'zone' | 'inside' | 'local' | 'localMask' | 'first' | 'last' | 'mask' | 'dns' | 'domain' | 'split' | 'user' | 'password', string>;
    const split = v.split !== 'no';
    return [
      `username ${v.user} password ${v.password}`,
      `ip local pool ${v.name}-POOL ${v.first}-${v.last} mask ${v.mask}`,
      `object network ${v.name}-LAN`, `subnet ${net(v.local, v.localMask)}`, 'exit',
      `object network ${v.name}-USERS`, `subnet ${net(v.first, v.mask)}`,
      // With everything in the tunnel, web traffic comes in and leaves again on the Internet side.
      ...(split ? [] : [`nat (${v.zone},${v.zone}) dynamic interface`]), 'exit',
      ...(split ? [`access-list ${v.name}-SPLIT standard permit ${net(v.local, v.localMask)}`] : ['same-security-traffic permit intra-interface']),
      `nat (${v.inside},${v.zone}) source static ${v.name}-LAN ${v.name}-LAN destination static ${v.name}-USERS ${v.name}-USERS`,
      ...(v.kind === 'ikev2' ? [] : ['webvpn', `enable ${v.zone}`, 'anyconnect enable', 'exit']),
      ...(v.kind === 'ssl' ? [] : [
        'crypto ikev2 policy 10', 'encryption aes-256', 'integrity sha256', 'group 14', 'exit', `crypto ikev2 enable ${v.zone}`,
        'crypto ipsec ikev2 ipsec-proposal AES-256', 'protocol esp encryption aes-256', 'protocol esp integrity sha256', 'exit',
        `crypto dynamic-map ${v.name}-PCS 10 set ikev2 ipsec-proposal AES-256`, `crypto map ${map} 65000 ipsec-isakmp dynamic ${v.name}-PCS`, `crypto map ${map} interface ${v.zone}`,
      ]),
      `group-policy ${v.name} internal`, `group-policy ${v.name} attributes`, `vpn-tunnel-protocol ${v.kind === 'both' ? 'ikev2 ssl-client' : v.kind === 'ikev2' ? 'ikev2' : 'ssl-client'}`,
      ...(split ? ['split-tunnel-policy tunnelspecified', `split-tunnel-network-list value ${v.name}-SPLIT`] : ['split-tunnel-policy tunnelall']),
      ...(v.dns ? [`dns-server value ${v.dns}`] : []), ...(v.domain ? [`default-domain value ${v.domain}`] : []), 'exit',
      `tunnel-group ${v.name}-VPN type remote-access`,
      `tunnel-group ${v.name}-VPN general-attributes`, `address-pool ${v.name}-POOL`, `default-group-policy ${v.name}`, 'exit',
      `tunnel-group ${v.name}-VPN webvpn-attributes`, `group-alias ${v.name} enable`, 'exit',
      ...(v.kind === 'ssl' ? [] : [`tunnel-group ${v.name}-VPN ipsec-attributes`, 'ikev2 remote-authentication eap query-identity', `ikev2 local-authentication pre-shared-key ${v.psk}`, 'exit']),
    ];
  },
};

const DOMAINS = (v: string) => v.split(/[\s,]+/).every((x) => /^[\w-]+(\.[\w-]+)*$/.test(x));

const readTls: Wizard = {
  open: ['Đọc nội dung HTTPS để chống tấn công', 'Read HTTPS to stop attacks'],
  create: ['Bật giải mã', 'Turn on decryption'],
  done: ['Đã bật. Trên PC nhân viên, mở một trang HTTPS rồi bấm Tin cậy CA này.', 'Turned on. On staff computers, open an HTTPS page and press Trust this CA.'],
  fields: (d) => {
    const { networks } = (d as Firewall).engine.policy;
    return [
      { key: 'ca', label: ['Tên công ty trên chứng chỉ', 'Company name on certificates'], value: 'Cong ty CA', check: (v) => /^[^"?=]{2,60}$/.test(v) },
      { key: 'outside', label: ['Đọc HTTPS nhân viên mở ra ngoài', 'Read HTTPS that staff open outside'], options: YES_NO, value: 'yes', check: ANY },
      { key: 'server', label: ['Đọc HTTPS vào máy chủ của mình', 'Read HTTPS to our own server'], options: [['', ['Không', 'No']], ...[...networks.keys()].map((n) => [n, [n, n]] as const)], value: '', check: ANY },
      { key: 'bypass', label: ['Trang không được đọc (cách nhau dấu cách)', 'Sites never read (separated by spaces)'], example: 'nganhang.vn benhvien.vn', check: optional(DOMAINS) },
      { key: 'ips', label: ['IPS', 'IPS'], options: [['inline', ['Chặn tấn công', 'Block attacks']], ['promiscuous', ['Chỉ ghi nhận', 'Report only']]], value: 'inline', check: ANY },
    ];
  },
  conflict: (v) => v.outside !== 'yes' && !v.server,
  // The policy in use is extended, so what it already reads stays read.
  commands: (d, v) => [
    ...(v.outside === 'yes' ? ['crypto ca trustpoint COMPANY-CA', 'enrollment self', `subject-name CN=${v.ca}`, 'exit'] : []),
    `ssl-policy ${(d as Firewall).engine.activeSsl ?? 'TLS-POLICY'}`,
    ...(v.server ? [`decrypt known-key object ${v.server}`] : []),
    ...(v.bypass ? v.bypass.split(/[\s,]+/).filter(Boolean).map((x) => `bypass domain ${x}`) : []),
    ...(v.outside === 'yes' ? ['decrypt resign COMPANY-CA'] : []), 'exit',
    'policy-map global_policy', 'class inspection_default', `ips ${v.ips} fail-open`, `inspect tls ${(d as Firewall).engine.activeSsl ?? 'TLS-POLICY'}`, 'exit', 'exit',
  ],
};

const DIAL_DONE: Label = ['Đang quay số. Kết quả nằm ở mục Phiên PPPoE.', 'Dialling. The result is under PPPoE sessions.'];
const ACCOUNT: Field[] = [
  { key: 'user', label: ['Tên đăng nhập nhà mạng cấp', 'User name from the provider'], example: 'congty@isp', check: USER },
  { key: 'password', label: ['Mật khẩu (từ 4 ký tự)', 'Password (4 or more characters)'], secret: true, check: SECRET },
];

const firewallDial: Wizard = {
  open: ['Quay PPPoE ra Internet', 'Dial PPPoE to the Internet'],
  create: ['Quay số', 'Dial'],
  done: DIAL_DONE,
  fields: (d) => {
    const ports = ethernet(d);
    const wan = zoned(d)[0] ?? ports[0];
    return [
      { key: 'port', label: ['Cổng cắm vào modem/ONT', 'Port at the modem or ONT'], options: ports.map((i) => i.name), value: wan?.name, check: ANY },
      { key: 'zone', label: ['Tên vùng', 'Zone name'], value: wan?.nameif ?? 'outside', check: NAME },
      ...ACCOUNT,
      { key: 'auth', label: ['Xác thực', 'Authentication'], options: ['chap', 'pap'], value: 'chap', check: ANY },
      { key: 'route', label: ['Dùng làm đường ra Internet', 'Use as the way to the Internet'], options: YES_NO, value: 'yes', check: ANY },
    ];
  },
  commands: (d, v) => {
    const group = `${v.zone!.toUpperCase()}-ISP`;
    return [
      `vpdn group ${group} request dialout pppoe`, `vpdn group ${group} localname ${v.user}`, `vpdn group ${group} ppp authentication ${v.auth}`, `vpdn username ${v.user} password ${v.password}`,
      `interface ${v.port}`,
      ...(d.findIface(v.port!)?.nameif === v.zone ? [] : [`nameif ${v.zone}`]),
      `pppoe client vpdn group ${group}`, `ip address pppoe${v.route === 'yes' ? ' setroute' : ''}`, 'no shutdown', 'exit',
      'sysopt connection tcpmss 1452',
    ];
  },
};

const routerDial: Wizard = {
  open: ['Quay PPPoE ra Internet', 'Dial PPPoE to the Internet'],
  create: ['Quay số', 'Dial'],
  done: DIAL_DONE,
  fields: (d) => {
    const ports = ethernet(d);
    const inside = ports.find((i) => i.ip);
    return [
      { key: 'port', label: ['Cổng cắm vào modem/ONT', 'Port at the modem or ONT'], options: ports.map((i) => i.name), value: (ports.find((i) => !i.ip) ?? ports[0])?.name, check: ANY },
      ...ACCOUNT,
      { key: 'inside', label: ['Chia Internet cho mạng ở cổng (NAT)', 'Share it with the network on (NAT)'], options: [['', ['Không', 'Nobody']], ...d.interfaces.filter((i) => i.ip && i.kind !== 'loopback').map((i) => i.name)], value: inside?.name ?? '', check: ANY },
    ];
  },
  conflict: (v) => v.port === v.inside,
  commands: (device, v) => {
    const d = device as Router;
    const n = free(d.interfaces.flatMap((i) => [i.pppoe?.dialPool ?? 0, Number(/^Dialer(\d+)$/.exec(i.name)?.[1] ?? 0)]), 1);
    const inside = v.inside ? d.findIface(v.inside) : undefined;
    const acl = free([...d.acls.keys()].map(Number), 1);
    return [
      `interface Dialer${n}`, 'mtu 1492', 'encapsulation ppp', 'ip address negotiated', `dialer pool ${n}`,
      `ppp chap hostname ${v.user}`, `ppp chap password 0 ${v.password}`, `ppp pap sent-username ${v.user} password 0 ${v.password}`,
      'ppp ipcp dns request', 'ppp ipcp route default', 'ip tcp adjust-mss 1452', ...(inside ? ['ip nat outside'] : []), 'exit',
      `interface ${v.port}`, `pppoe-client dial-pool-number ${n}`, 'no shutdown', 'exit',
      ...(inside?.ip ? [`interface ${inside.name}`, 'ip nat inside', 'exit', `access-list ${acl} permit ${networkAddress(inside.ip.address, inside.ip.prefix)} ${wildcard(inside.ip.prefix)}`, `ip nat inside source list ${acl} interface Dialer${n} overload`] : []),
    ];
  },
};

const provider: Wizard = {
  open: ['Biến router này thành nhà mạng PPPoE', 'Make this router a PPPoE provider'],
  create: ['Bật PPPoE server', 'Start the PPPoE server'],
  done: ['Đã bật. Thuê bao quay số vào cổng này bằng tài khoản vừa tạo.', 'Started. Subscribers dial in on this port with the account you just made.'],
  fields: (d) => {
    const ports = ethernet(d);
    return [
      { key: 'port', label: ['Cổng về phía khách hàng', 'Port towards the customers'], options: ports.map((i) => i.name), value: (ports.find((i) => !i.ip) ?? ports[0])?.name, check: ANY },
      { key: 'gateway', label: ['IP của nhà mạng', 'Address of the provider'], value: '100.64.0.1', check: IP },
      { key: 'first', label: ['IP cấp cho khách: từ', 'Customer addresses: first'], value: '100.64.0.10', check: IP },
      { key: 'last', label: ['đến', 'last'], value: '100.64.0.100', check: IP },
      { key: 'dns', label: ['DNS (có thể bỏ trống)', 'DNS (optional)'], value: '8.8.8.8', check: optional(IP) },
      { key: 'user', label: ['Tài khoản khách hàng đầu tiên', 'First customer account'], example: 'congty@isp', check: USER },
      { key: 'password', label: ['Mật khẩu (từ 4 ký tự)', 'Password (4 or more characters)'], secret: true, check: SECRET },
    ];
  },
  commands: (device, v) => {
    const d = device as Router;
    const number = (kind: string) => d.interfaces.map((i) => Number(new RegExp(`^${kind}(\\d+)$`).exec(i.name)?.[1] ?? -1));
    const [t, lo] = [free(number('Virtual-Template'), 1), free(number('Loopback'), 100)];
    return [
      `username ${v.user} password ${v.password}`,
      `interface Loopback${lo}`, `ip address ${v.gateway} 255.255.255.255`, 'exit',
      `ip local pool PPPOE-${t} ${v.first} ${v.last}`,
      `interface Virtual-Template${t}`, 'mtu 1492', `ip unnumbered Loopback${lo}`, `peer default ip address pool PPPOE-${t}`, 'ppp authentication chap pap', ...(v.dns ? [`ppp ipcp dns ${v.dns}`] : []), 'ip tcp adjust-mss 1452', 'exit',
      `bba-group pppoe ISP-${t}`, `virtual-template ${t}`, 'exit',
      `interface ${v.port}`, `pppoe enable group ISP-${t}`, 'no shutdown', 'exit',
    ];
  },
};

const twoLines: Wizard = {
  open: ['Dùng hai đường Internet, tự chuyển khi một đường hỏng', 'Use two Internet lines and switch when one fails'],
  create: ['Bật dự phòng', 'Turn on the backup'],
  done: ['Đã bật. Trạng thái nằm ở mục Đường truyền.', 'Turned on. The state is under Lines.'],
  needs: (d) => (d instanceof Firewall ? twoZones(d) : undefined),
  fields: (device) => {
    const d = device as L3Device;
    const now = d.staticRoutes.find((r) => r.prefix === 0 && r.nextHop);
    const zones = zoneNames(d);
    const sides: Field[] = d instanceof Firewall
      ? [
          { key: 'zone1', label: ['Vùng của đường chính', 'Zone of the main line'], options: zones, value: zones[0], check: ANY },
          { key: 'zone2', label: ['Vùng của đường dự phòng', 'Zone of the backup line'], options: zones, value: zones[1], check: ANY },
        ]
      : [];
    return [
      ...sides,
      { key: 'hop1', label: ['Gateway của đường chính', 'Gateway of the main line'], example: '203.0.113.1', value: now?.nextHop, check: IP },
      { key: 'hop2', label: ['Gateway của đường dự phòng', 'Gateway of the backup line'], example: '198.51.100.1', check: IP },
      { key: 'target', label: ['Địa chỉ dùng để thử đường chính', 'Address that proves the main line works'], example: '203.0.113.1', value: now?.nextHop, check: IP },
      { key: 'every', label: ['Thử mỗi (giây)', 'Try every (seconds)'], value: '10', check: (x) => /^[1-9]\d{0,4}$/.test(x) },
    ];
  },
  conflict: (v) => v.hop1 === v.hop2 || (v.zone1 !== undefined && v.zone1 === v.zone2),
  commands: (device, v) => {
    const d = device as L3Device;
    const n = free([...d.tracking.slas.keys(), ...d.tracking.tracks.keys()], 1);
    const old = d.staticRoutes.filter((r) => r.prefix === 0 && r.nextHop && (r.nextHop === v.hop1 || r.nextHop === v.hop2));
    if (d instanceof Firewall) {
      const zoneOf = (r: (typeof old)[number]) => d.findIface(r.exitInterface ?? '')?.nameif ?? (r.nextHop === v.hop1 ? v.zone1 : v.zone2);
      return [
        `sla monitor ${n}`, `type echo protocol ipIcmpEcho ${v.target} interface ${v.zone1}`, `frequency ${v.every}`, 'timeout 1000', 'exit',
        `sla monitor schedule ${n} life forever start-time now`, `track ${n} rtr ${n} reachability`,
        ...old.map((r) => `no route ${zoneOf(r)} 0.0.0.0 0.0.0.0 ${r.nextHop}`),
        `route ${v.zone1} 0.0.0.0 0.0.0.0 ${v.hop1} 1 track ${n}`, `route ${v.zone2} 0.0.0.0 0.0.0.0 ${v.hop2} 254`,
      ];
    }
    // The probe has to keep using the main line, or it would succeed over the backup and switch back at once.
    const pin = v.target === v.hop1 ? [] : [`ip route ${v.target} 255.255.255.255 ${v.hop1}`];
    return [
      ...pin,
      `ip sla ${n}`, `icmp-echo ${v.target}`, `frequency ${v.every}`, 'timeout 1000', 'exit',
      `ip sla schedule ${n} life forever start-time now`, `track ${n} ip sla ${n} reachability`,
      ...old.map((r) => `no ip route 0.0.0.0 0.0.0.0 ${r.nextHop}`),
      `ip route 0.0.0.0 0.0.0.0 ${v.hop1} track ${n}`, `ip route 0.0.0.0 0.0.0.0 ${v.hop2} 254`,
    ];
  },
};

// ---------------------------------------------------------------- NAT and the first setup of a firewall

const PORT = (v: string) => /^[1-9]\d{0,4}$/.test(v) && Number(v) < 65536;
const PUBLIC = (v: string) => v === 'interface' || IP(v);
/** An object name nobody uses for something else. */
const newName = (d: IosDevice, base: string) => {
  const taken = (d as Firewall).engine.policy.networks;
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base}-${n}`;
  return name;
};
/** The list that guards what comes in from a zone, and what is needed to attach it when there is none. */
function guard(d: IosDevice, z: string): { list: string; attach: string[] } {
  const now = (d as Firewall).engine.groups.in.get(z);
  const list = now ?? `${z.toUpperCase()}-IN`;
  return { list, attach: now ? [] : [`access-group ${list} in interface ${z}`] };
}

const natOut: Wizard = {
  open: ['Cho một mạng ra Internet (PAT)', 'Let a network out to the Internet (PAT)'],
  create: ['Tạo quy tắc', 'Add the rule'],
  done: ['Đã tạo. Mọi máy trong mạng này ra Internet bằng địa chỉ công khai đã chọn.', 'Added. Everyone in this network goes out with the public address you chose.'],
  needs: twoZones,
  fields: (d) => {
    const zones = zoneNames(d);
    const here = lan(zoned(d).at(-1));
    return [
      { key: 'inside', label: ['Từ vùng', 'From zone'], options: zones, value: zones.at(-1), check: ANY },
      { key: 'outside', label: ['Ra vùng', 'To zone'], options: zones, value: zones[0], check: ANY },
      { key: 'net', label: ['Mạng nội bộ', 'Inside network'], example: '10.0.0.0', value: here.net, check: IP },
      { key: 'mask', label: ['Mask', 'Mask'], value: here.mask, check: MASK },
      { key: 'public', label: ['Đổi thành: interface, hoặc một IP công khai', 'Translate to: interface, or a public address'], value: 'interface', check: PUBLIC },
    ];
  },
  conflict: (v) => v.inside === v.outside,
  commands: (d, v) => [`object network ${newName(d, `${v.inside!.toUpperCase()}-OUT`)}`, `subnet ${net(v.net!, v.mask!)}`, `nat (${v.inside},${v.outside}) dynamic ${v.public}`, 'exit'],
};

const natPublish: Wizard = {
  open: ['Đưa máy chủ ra Internet (mở cổng)', 'Publish a server (port forwarding)'],
  create: ['Mở cổng', 'Publish'],
  done: ['Đã mở. Người ngoài vào bằng địa chỉ và cổng công khai, tường lửa chuyển tới máy chủ.', 'Published. People outside use the public address and port, and the firewall passes them on.'],
  needs: twoZones,
  fields: (d) => {
    const zones = zoneNames(d);
    return [
      { key: 'name', label: ['Tên máy chủ', 'Server name'], value: newName(d, 'WEB-SERVER'), check: NAME },
      { key: 'inside', label: ['Máy chủ ở vùng', 'Zone of the server'], options: zones, value: zones.find((z) => /dmz/i.test(z)) ?? zones.at(-1), check: ANY },
      { key: 'server', label: ['IP thật của máy chủ', 'Real address of the server'], example: '10.0.0.10', check: IP },
      { key: 'outside', label: ['Người dùng vào từ vùng', 'People come from zone'], options: zones, value: zones[0], check: ANY },
      { key: 'public', label: ['IP công khai (hoặc interface)', 'Public address (or interface)'], value: 'interface', check: PUBLIC },
      { key: 'proto', label: ['Giao thức', 'Protocol'], options: ['tcp', 'udp'], value: 'tcp', check: ANY },
      { key: 'port', label: ['Cổng trên máy chủ', 'Port on the server'], value: '443', check: PORT },
      { key: 'mapped', label: ['Cổng công khai', 'Public port'], value: '443', check: PORT },
      { key: 'allow', label: ['Mở luôn trong chính sách', 'Allow it in the policy as well'], options: YES_NO, value: 'yes', check: ANY },
    ];
  },
  conflict: (v) => v.inside === v.outside,
  commands: (d, v) => {
    const { list, attach } = guard(d, v.outside!);
    return [
      `object network ${v.name}`, `host ${v.server}`, `nat (${v.inside},${v.outside}) static ${v.public} service ${v.proto} ${v.port} ${v.mapped}`, 'exit',
      // Above whatever closes the list. The policy sees the real address and port, after translation.
      ...(v.allow === 'yes' ? [`access-list ${list} line 1 extended permit ${v.proto} any object ${v.name} eq ${v.port}`, ...attach] : []),
    ];
  },
};

const natExempt: Wizard = {
  open: ['Giữ nguyên địa chỉ khi đi tới một mạng (cho VPN)', 'Keep addresses unchanged towards a network (for a VPN)'],
  create: ['Tạo quy tắc', 'Add the rule'],
  done: ['Đã tạo. Lưu lượng giữa hai mạng này không bị đổi địa chỉ.', 'Added. Traffic between these two networks is not translated.'],
  needs: twoZones,
  fields: (d) => {
    const zones = zoneNames(d);
    const here = lan(zoned(d).at(-1));
    return [
      { key: 'inside', label: ['Từ vùng', 'From zone'], options: zones, value: zones.at(-1), check: ANY },
      { key: 'outside', label: ['Ra vùng', 'To zone'], options: zones, value: zones[0], check: ANY },
      { key: 'local', label: ['Mạng ở đây', 'Network here'], example: '10.0.0.0', value: here.net, check: IP },
      { key: 'localMask', label: ['Mask', 'Mask'], value: here.mask, check: MASK },
      { key: 'remote', label: ['Mạng bên kia', 'Network over there'], example: '10.2.0.0', check: IP },
      { key: 'remoteMask', label: ['Mask bên kia', 'Mask over there'], value: '255.255.255.0', check: MASK },
    ];
  },
  conflict: (v) => v.inside === v.outside,
  commands: (d, v) => {
    const [here, there] = [newName(d, 'KEEP-LOCAL'), newName(d, 'KEEP-REMOTE')];
    return [
      `object network ${here}`, `subnet ${net(v.local!, v.localMask!)}`, 'exit', `object network ${there}`, `subnet ${net(v.remote!, v.remoteMask!)}`, 'exit',
      `nat (${v.inside},${v.outside}) source static ${here} ${here} destination static ${there} ${there}`,
    ];
  },
};

const firstSetup: Wizard = {
  open: ['Thiết lập nhanh: ra Internet, NAT và DHCP', 'Quick setup: Internet, NAT and DHCP'],
  create: ['Thiết lập', 'Set up'],
  done: ['Đã thiết lập. Máy trong mạng nội bộ ra được Internet.', 'Done. Computers inside can reach the Internet.'],
  fields: (d) => {
    const ports = d.interfaces.filter((i) => i.kind === 'physical').map((i) => i.name);
    const of = (z: string, k: number) => d.interfaces.find((i) => i.nameif === z)?.name ?? ports[k];
    const [out, within] = [d.interfaces.find((i) => i.nameif === 'outside'), d.interfaces.find((i) => i.nameif === 'inside')];
    return [
      { key: 'out', label: ['Cổng nối nhà mạng', 'Port to the provider'], options: ports, value: of('outside', 0), check: ANY },
      { key: 'outIp', label: ['IP công khai', 'Public address'], example: '203.0.113.2', value: out?.ip?.address, check: IP },
      { key: 'outMask', label: ['Mask', 'Mask'], value: out?.ip ? prefixToMask(out.ip.prefix) : '255.255.255.252', check: MASK },
      { key: 'gateway', label: ['Gateway nhà mạng', 'Gateway of the provider'], example: '203.0.113.1', value: (d as Firewall).staticRoutes.find((r) => r.prefix === 0)?.nextHop, check: IP },
      { key: 'in', label: ['Cổng nối mạng nội bộ', 'Port to the inside'], options: ports, value: of('inside', 1), check: ANY },
      { key: 'inIp', label: ['IP nội bộ của tường lửa', 'Inside address of the firewall'], value: within?.ip?.address ?? '192.168.1.1', check: IP },
      { key: 'inMask', label: ['Mask nội bộ', 'Inside mask'], value: within?.ip ? prefixToMask(within.ip.prefix) : '255.255.255.0', check: MASK },
      { key: 'first', label: ['DHCP: cấp từ (bỏ trống nếu không dùng)', 'DHCP: first address (empty for none)'], example: '192.168.1.50', check: optional(IP) },
      { key: 'last', label: ['DHCP: đến', 'DHCP: last address'], example: '192.168.1.150', check: optional(IP) },
      { key: 'dns', label: ['DNS cho máy con (có thể bỏ trống)', 'DNS for the computers (optional)'], example: '192.168.1.10', check: optional(IP) },
    ];
  },
  conflict: (v) => v.out === v.in || Boolean(v.first) !== Boolean(v.last),
  commands: (d, v) => {
    const old = (d as Firewall).staticRoutes.filter((r) => r.prefix === 0 && r.nextHop && r.nextHop !== v.gateway);
    const has = [...(d as Firewall).engine.nat.byObject.values()].some((r) => r.kind === 'dynamic' && r.real === 'inside' && r.mapped === 'outside');
    return [
      `interface ${v.out}`, 'nameif outside', 'security-level 0', `ip address ${v.outIp} ${v.outMask}`, 'no shutdown', 'exit',
      `interface ${v.in}`, 'nameif inside', 'security-level 100', `ip address ${v.inIp} ${v.inMask}`, 'no shutdown', 'exit',
      ...old.map((r) => `no route ${d.findIface(r.exitInterface ?? '')?.nameif ?? 'outside'} 0.0.0.0 0.0.0.0 ${r.nextHop}`),
      `route outside 0.0.0.0 0.0.0.0 ${v.gateway}`,
      ...(has ? [] : [`object network ${newName(d, 'INSIDE-OUT')}`, `subnet ${net(v.inIp!, v.inMask!)}`, 'nat (inside,outside) dynamic interface', 'exit']),
      'policy-map global_policy', 'class inspection_default', 'inspect icmp', 'exit', 'exit',
      ...(v.first ? [`dhcpd address ${v.first}-${v.last} inside`, ...(v.dns ? [`dhcpd dns ${v.dns} interface inside`] : []), 'dhcpd enable inside'] : []),
    ];
  },
};

export const WIZARDS: Record<WizardId, Wizard> = { 'nat-out': natOut, 'nat-publish': natPublish, 'nat-exempt': natExempt, 'fw-setup': firstSetup, vpn: siteToSite, access: userAccess, tls: readTls, 'fw-dial': firewallDial, dial: routerDial, bras: provider, 'two-lines': twoLines };

/** The fields as they start out. */
export const wizardValues = (id: WizardId, d: IosDevice): Values => Object.fromEntries(WIZARDS[id].fields(d).map((f) => [f.key, f.value ?? '']));

/** Test ids keep the prefix of the first helper. */
const testId = (id: WizardId) => (id === 'vpn' ? 'fw-vpn' : `wiz-${id}`);

export function WizardForm({ id, device, isVi, onDone }: { id: WizardId; device: IosDevice; isVi: boolean; onDone: (message: string) => void }) {
  const w = WIZARDS[id];
  const t = (l: Label) => (isVi ? l[0] : l[1]);
  const tid = testId(id);
  const [v, setV] = useState<Values>();
  const [errors, setErrors] = useState<ApplyError[]>([]);
  const missing = w.needs?.(device);
  if (missing) return <p className="ioscfg-note">{t(missing)}</p>;
  if (!v) return <button type="button" className="btn-sm btn-primary fw-wizard-open" data-testid={`${tid}-open`} onClick={() => setV(wizardValues(id, device))}>+ {t(w.open)}</button>;
  const fields = w.fields(device);
  const wrong = fields.filter((f) => !f.check(v[f.key] ?? ''));
  return (
    <form
      className="ioscfg-new fw-wizard"
      onSubmit={(e) => {
        e.preventDefault();
        const failed = applyCommands(device, w.commands(device, v).map((text) => ({ text })));
        device.network?.converge();
        setErrors(failed);
        onDone(failed.length ? (isVi ? `Thiết bị từ chối ${failed.length} lệnh.` : `The device refused ${failed.length} command(s).`) : t(w.done));
        if (!failed.length) setV(undefined);
      }}
    >
      {fields.map((f) => (
        <label className="ioscfg-param" key={f.key}>
          <span>{t(f.label)}</span>
          {f.options ? (
            <select value={v[f.key]} data-testid={`${tid}-${f.key}`} onChange={(e) => setV({ ...v, [f.key]: e.target.value })}>
              {f.options.map((o) => (typeof o === 'string' ? <option key={o}>{o}</option> : <option key={o[0]} value={o[0]}>{t(o[1])}</option>))}
            </select>
          ) : (
            <input
              type={f.secret ? 'password' : 'text'} autoComplete={f.secret ? 'new-password' : 'off'} spellCheck={false} placeholder={f.example ?? f.value} value={v[f.key]}
              aria-invalid={(Boolean(v[f.key]) && wrong.includes(f)) || undefined} data-testid={`${tid}-${f.key}`} onChange={(e) => setV({ ...v, [f.key]: f.key === 'ca' || f.key === 'bypass' ? e.target.value.trimStart() : e.target.value.trim() })}
            />
          )}
        </label>
      ))}
      <button type="submit" className="btn-sm btn-primary" data-testid={`${tid}-create`} disabled={wrong.length > 0 || Boolean(w.conflict?.(v))}>{t(w.create)}</button>
      <button type="button" className="btn-sm" onClick={() => { setV(undefined); setErrors([]); }}>{isVi ? 'Đóng' : 'Close'}</button>
      {errors.map((e) => <p key={e.command} className="ioscfg-error" role="alert">{e.command}: {e.message}</p>)}
    </form>
  );
}
