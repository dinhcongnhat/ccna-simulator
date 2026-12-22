/** Forms for how a site reaches the Internet: PPPoE as a customer and as a provider, and lines that are watched. */
import { Router } from '@ccna-sim/engine';
import { ACL_IF, DESCRIPTION, ENABLED, IFACE, IFACE_PATTERN, IP, MSS, MTU, NAME, NAME_IF, NAT_SIDE, flag, list, p, pick, value } from './fields';
import { CRYPTO_IF } from './ipsecSchema';
import { ZONE_IF } from './zoneSchema';
import type { Item } from './model';
import type { DeviceClass, Section } from './schema';

/** On the Ethernet port the line is plugged into. */
export const PPPOE_PORT: Item[] = [
  value('dial', ['PPPoE: quay số cho dialer pool', 'PPPoE: dial for dialer pool'], 'pppoe-client dial-pool-number {n}', [p('n', ['Pool', 'Pool'], 'number', '1')], { clear: 'no pppoe-client dial-pool-number' }),
  value('serve', ['PPPoE: phục vụ thuê bao (nhà mạng)', 'PPPoE: serve subscribers (provider)'], 'pppoe enable group {name}', [p('name', ['BBA group', 'BBA group'], 'text', 'ISP', { suggest: (d) => (d instanceof Router ? [...d.bbaGroups.keys()] : []) })], { clear: 'no pppoe enable' }),
];

const PPP: Item[] = [
  flag('ppp', ['Đóng gói PPP', 'PPP encapsulation'], 'encapsulation ppp'),
  value('auth', ['Xác thực bên kia', 'Authenticate the far end'], 'ppp authentication {methods}', [pick('methods', ['Kiểu', 'Methods'], [['chap', ['CHAP', 'CHAP']], ['pap', ['PAP', 'PAP']], ['chap pap', ['CHAP, rồi PAP', 'CHAP, then PAP']], ['pap chap', ['PAP, rồi CHAP', 'PAP, then CHAP']], ['chap callin', ['CHAP, chỉ khi bên kia gọi vào', 'CHAP, incoming calls only']], ['pap callin', ['PAP, chỉ khi bên kia gọi vào', 'PAP, incoming calls only']], ['chap pap callin', ['CHAP và PAP, chỉ khi bên kia gọi vào', 'CHAP and PAP, incoming calls only']]])], { clear: 'no ppp authentication' }),
];

export const WAN_SECTIONS: Section[] = [
  {
    id: 'dialer', group: 'interfaces', only: 'router', label: ['Quay PPPoE (khách hàng)', 'PPPoE dial-up (customer)'], wizard: 'dial',
    intro: ['Cổng Dialer giữ tài khoản và nhận IP. Cổng vật lý cắm vào modem hoặc ONT chỉ quay số cho dialer pool.', 'The Dialer interface holds the account and gets the address. The physical port at the modem or ONT only dials for its pool.'],
    blocks: [{
      id: 'dialer', label: ['Dialer', 'Dialer'], header: 'interface {name}', keys: [NAME_IF('Dialer1', 'Dialer\\d+')], editable: true,
      items: [
        ENABLED, DESCRIPTION,
        flag('negotiated', ['Nhận IP từ nhà cung cấp', 'Address from the provider'], 'ip address negotiated'),
        ...PPP,
        value('pool', ['Dialer pool', 'Dialer pool'], 'dialer pool {n}', [p('n', ['Pool', 'Pool'], 'number', '1')], { clear: 'no dialer pool' }),
        value('v6auto', ['Nhận IPv6 từ nhà mạng', 'IPv6 from the provider'], 'ipv6 address autoconfig[ {route}]', [{ key: 'route', label: ['Default route', 'Default route'], kind: 'select', options: [['', ['Không', 'No']], ['default', ['Có', 'Yes']]], example: 'default' }]),
        value('dhcp6Pd', ['Xin prefix IPv6, đặt tên là', 'Ask for an IPv6 prefix, named'], 'ipv6 dhcp client pd {name}', [p('name', NAME, 'text', 'NHA-MANG')], { clear: 'no ipv6 dhcp client pd' }),
        value('group', ['Dialer group', 'Dialer group'], 'dialer-group {n}', [p('n', ['Nhóm', 'Group'], 'number', '1')], { clear: 'no dialer-group' }),
        value('chapName', ['CHAP: tên đăng nhập', 'CHAP user name'], 'ppp chap hostname {name}', [p('name', NAME, 'text', 'congty@isp')], { clear: 'no ppp chap hostname' }),
        value('chapPass', ['CHAP: mật khẩu', 'CHAP password'], 'ppp chap password 0 {password}', [p('password', ['Mật khẩu', 'Password'], 'secret', 'Lab-Pass1')], { clear: 'no ppp chap password' }),
        value('pap', ['PAP: tên và mật khẩu', 'PAP name and password'], 'ppp pap sent-username {name} password 0 {password}', [p('name', NAME, 'text', 'congty@isp'), p('password', ['Mật khẩu', 'Password'], 'secret', 'Lab-Pass1')], { clear: 'no ppp pap sent-username' }),
        flag('dns', ['Xin DNS của nhà cung cấp', 'Ask for DNS servers'], 'ppp ipcp dns request'),
        flag('route', ['Lấy default route', 'Take a default route'], 'ppp ipcp route default'),
        NAT_SIDE, MTU, MSS, ...ACL_IF, ZONE_IF, CRYPTO_IF,
      ],
    }],
  },
  {
    id: 'bras', group: 'interfaces', only: 'router', label: ['PPPoE server (nhà mạng)', 'PPPoE server (provider)'], wizard: 'bras',
    intro: ['Đóng vai nhà mạng: nhận cuộc gọi PPPoE, kiểm tra tài khoản, cấp IP và DNS cho thuê bao. Mật khẩu của thuê bao khai bằng "password" ở mục người dùng, vì CHAP cần bản gốc.', 'Play the provider: answer PPPoE calls, check the account, and hand out addresses and DNS. Subscriber accounts use "password" under users, because CHAP needs the original.'],
    blocks: [
      { id: 'pools', label: ['Địa chỉ cho thuê bao', 'Subscriber addresses'], items: [list('pools', ['Pool', 'Pools'], 'ip local pool {name} {low} {high}', [p('name', NAME, 'text', 'SUBSCRIBERS'), p('low', ['Từ', 'From'], 'ip', '100.64.0.10'), p('high', ['Đến', 'To'], 'ip', '100.64.0.50')], { replaces: true, clear: 'no ip local pool {name}' })] },
      {
        id: 'template', label: ['Khuôn cho mỗi thuê bao', 'Template for each subscriber'], header: 'interface {name}', keys: [NAME_IF('Virtual-Template1', 'Virtual-Template\\d+')], editable: true,
        items: [
          value('unnumbered', ['Mượn IP của cổng', 'Borrow the address of'], 'ip unnumbered {iface}', [p('iface', IFACE, 'interface', 'Loopback0', { pattern: IFACE_PATTERN })], { clear: 'no ip unnumbered' }),
          value('pool', ['Cấp IP từ pool', 'Addresses from pool'], 'peer default ip address pool {name}', [p('name', NAME, 'text', 'SUBSCRIBERS')], { clear: 'no peer default ip address' }),
          flag('v6on', ['Bật IPv6 cho thuê bao', 'IPv6 for subscribers'], 'ipv6 enable'),
          value('pool6', ['Cấp prefix IPv6 từ kho', 'IPv6 prefixes from pool'], 'peer default ipv6 pool {name}', [p('name', NAME, 'text', 'KHACH')], { clear: 'no peer default ipv6 pool' }),
          PPP[1]!,
          value('dns', ['DNS cấp cho thuê bao', 'DNS servers handed out'], 'ppp ipcp dns {a}[ {b}]', [p('a', ['Chính', 'First'], 'ip', '8.8.8.8'), p('b', ['Phụ', 'Second'], 'ip', '')], { clear: 'no ppp ipcp dns' }),
          MTU, MSS,
        ],
      },
      {
        id: 'bba', label: ['BBA group', 'BBA group'], header: 'bba-group pppoe {name}', keys: [p('name', NAME, 'text', 'ISP')], editable: true,
        items: [
          value('template', ['Dùng khuôn số', 'Template number'], 'virtual-template {n}', [p('n', ['Số', 'Number'], 'number', '1')], { clear: 'no virtual-template' }),
          value('perMac', ['Số phiên tối đa mỗi MAC', 'Sessions per MAC address'], 'sessions per-mac limit {n}', [p('n', ['Phiên', 'Sessions'], 'number', '1')], { clear: 'no sessions per-mac limit' }),
          value('ac', ['Tên bộ tập trung (AC)', 'Concentrator name (AC)'], 'ac name {name}', [p('name', NAME, 'text', 'BRAS-HCM')], { clear: 'no ac name' }),
          value('service', ['Tên dịch vụ', 'Service name'], 'service name {name}', [p('name', NAME, 'text', 'FIBER')], { clear: 'no service name' }),
        ],
      },
    ],
  },
];

/** Probes and what follows them. Routers write `ip sla`, firewalls `sla monitor`. */
export function trackSection(id: string, only: DeviceClass | undefined, word: string, follows: string): Section {
  const firewall = only === 'firewall';
  const target = firewall
    ? value('target', ['Ping tới', 'Ping'], 'type echo protocol ipIcmpEcho {ip} interface {zone}', [p('ip', IP, 'ip', '8.8.8.8'), p('zone', ['Ra vùng', 'Out of zone'], 'text', 'outside', { suggest: (d) => d.interfaces.flatMap((i) => (i.nameif ? [i.nameif] : [])) })])
    : value('target', ['Ping tới', 'Ping'], 'icmp-echo {ip}[ source-interface {iface}]', [p('ip', IP, 'ip', '8.8.8.8'), p('iface', ['Từ cổng', 'From interface'], 'interface', '', { pattern: IFACE_PATTERN })]);
  return {
    id, group: 'routing', only, label: ['Theo dõi đường truyền', 'Line monitoring'], wizard: 'two-lines',
    intro: ['Cáp còn sáng chưa chắc Internet còn chạy. Thiết bị ping một địa chỉ bên ngoài; khi mất trả lời, route gắn với số theo dõi bị rút và đường dự phòng thay thế.', 'A cable that is up does not prove the Internet works. The device pings an outside address; when the answers stop, routes tied to the track number are withdrawn and the backup takes over.'],
    blocks: [
      {
        id: 'probe', label: ['Phép đo', 'Probe'], header: `${word} {id}`, keys: [p('id', ['Số', 'Number'], 'number', '1')], editable: true,
        items: [
          target,
          value('every', ['Mỗi (giây)', 'Every (seconds)'], 'frequency {n}', [p('n', ['Giây', 'Seconds'], 'number', '10')], { clear: 'frequency 60' }),
          value('timeout', ['Chờ trả lời (ms)', 'Wait for an answer (ms)'], 'timeout {n}', [p('n', ['ms', 'ms'], 'number', '1000')], { clear: 'timeout 5000' }),
        ],
      },
      {
        id: 'use', label: ['Chạy và theo dõi', 'Run and follow'],
        items: [
          list('run', ['Phép đo đang chạy', 'Running probes'], `${word} schedule {id} life forever start-time now`, [p('id', ['Số', 'Number'], 'number', '1')], { clear: `no ${word} schedule {id}` }),
          list('tracks', ['Số theo dõi theo phép đo', 'Track numbers that follow a probe'], `track {id} ${follows} {probe} reachability`, [p('id', ['Theo dõi', 'Track'], 'number', '1'), p('probe', ['Phép đo', 'Probe'], 'number', '1')], { replaces: true, clear: 'no track {id}' }),
          list('ifaces', ['Số theo dõi theo cổng', 'Track numbers that follow a port'], 'track {id} interface {iface} line-protocol', [p('id', ['Theo dõi', 'Track'], 'number', '2'), p('iface', IFACE, 'interface', 'GigabitEthernet0/0', { pattern: IFACE_PATTERN })], { replaces: true, clear: 'no track {id}' }),
        ],
      },
    ],
  };
}
