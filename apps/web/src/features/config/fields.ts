/** Shorthands and fields that several configuration forms share. */
import { L3Device, type IosDevice } from '@ccna-sim/engine';
import type { FlagItem, Item, Label, ListItem, Param, ParamKind, ValueItem, Values } from './model';

export const p = (key: string, label: Label, kind: ParamKind, example: string, more: Partial<Param> = {}): Param => ({ key, label, kind, example, ...more });
export const pick = (key: string, label: Label, options: Param['options'], example?: string): Param => ({ key, label, kind: 'select', options, example: example ?? (typeof options![0] === 'string' ? options![0] : options![0]![0]) });
export const value = (id: string, label: Label, line: string, params: Param[], more: Partial<ValueItem> = {}): ValueItem => ({ type: 'value', id, label, line, params, ...more });
export const flag = (id: string, label: Label, line: string, more: Partial<FlagItem> = {}): FlagItem => ({ type: 'flag', id, label, line, ...more });
export const list = (id: string, label: Label, line: string, params: Param[], more: Partial<ListItem> = {}): ListItem => ({ type: 'list', id, label, line, params, ...more });

export const IP: Label = ['Địa chỉ IP', 'IP address'];
export const MASK: Label = ['Subnet mask', 'Subnet mask'];
export const WILD: Label = ['Wildcard mask', 'Wildcard mask'];
export const NET: Label = ['Mạng', 'Network'];
export const IFACE: Label = ['Cổng', 'Interface'];
export const PRIO: Label = ['Độ ưu tiên', 'Priority'];
export const DESC: Label = ['Mô tả', 'Description'];
export const NAME: Label = ['Tên', 'Name'];
export const GROUP: Label = ['Nhóm', 'Group'];
export const REDIST: Label = ['Phân phối lại (redistribute)', 'Redistribute'];
export const V6 = '[\\da-fA-F:]+';
export const VLANS = '[\\d,-]+';
export const IFACE_PATTERN = '[A-Za-z][A-Za-z-]*\\s?\\d[\\d/.]*';

export const DESCRIPTION = value('description', DESC, 'description {text}', [p('text', DESC, 'rest', 'Uplink')], { clear: 'no description' });
export const ENABLED = flag('enabled', ['Bật cổng', 'Enabled'], 'shutdown', { invert: true });
export const CDP = flag('cdp', ['Gửi CDP ở cổng này', 'CDP on this port'], 'no cdp enable', { invert: true });
export const LLDP_TX = flag('lldpTx', ['Gửi LLDP', 'Send LLDP'], 'no lldp transmit', { invert: true });
export const LLDP_RX = flag('lldpRx', ['Nhận LLDP', 'Receive LLDP'], 'no lldp receive', { invert: true });

export const ACL_NAME: Label = ['Danh sách', 'List'];
export const MSS = value('mss', ['Giới hạn TCP MSS (1452 cho PPPoE)', 'TCP MSS limit (1452 for PPPoE)'], 'ip tcp adjust-mss {n}', [p('n', ['Byte', 'Bytes'], 'number', '1452')], { clear: 'no ip tcp adjust-mss' });
export const MTU = value('mtu', ['MTU', 'MTU'], 'mtu {bytes}', [p('bytes', ['Byte', 'Bytes'], 'number', '1400')], { clear: 'no mtu' });
export const NAT_SIDE = value('nat', ['Vai trò NAT', 'NAT side'], 'ip nat {side}', [pick('side', ['Phía', 'Side'], ['inside', 'outside'])]);
export const timeRanges = (d: IosDevice): string[] => (d instanceof L3Device ? [...d.timeRanges.keys()] : []);

/** Address and routing settings of a layer 3 interface, on routers and on VLAN interfaces. */
export const L3_BASIC: Item[] = [
  flag('dhcp', ['Nhận IP từ DHCP', 'Get an address from DHCP'], 'ip address dhcp'),
  value('ip', ['IPv4', 'IPv4'], 'ip address {ip} {mask}', [p('ip', IP, 'ip', '10.99.0.1'), p('mask', MASK, 'mask', '255.255.255.0')], { clear: 'no ip address' }),
  list('helpers', ['Chuyển tiếp DHCP (helper)', 'DHCP relay (helper)'], 'ip helper-address {ip}', [p('ip', ['DHCP server', 'DHCP server'], 'ip', '10.99.9.9')]),
];

export const FHRP: Item[] = [
  flag('hsrpV2', ['HSRP phiên bản 2', 'HSRP version 2'], 'standby version 2'),
  list('hsrp', ['HSRP: IP ảo', 'HSRP: virtual IP'], 'standby[ {group}] ip {vip}', [p('group', GROUP, 'number', '10'), p('vip', ['IP ảo', 'Virtual IP'], 'ip', '10.99.0.254')]),
  list('hsrpPrio', ['HSRP: ưu tiên', 'HSRP: priority'], 'standby[ {group}] priority {prio}', [p('group', GROUP, 'number', '10'), p('prio', PRIO, 'number', '110')]),
  list('hsrpPre', ['HSRP: giành lại vai trò (preempt)', 'HSRP: preempt'], 'standby {group} preempt', [p('group', GROUP, 'number', '10')]),
  list('hsrpTrack', ['HSRP: theo dõi cổng', 'HSRP: track'], 'standby {group} track {iface}[ {dec}]', [p('group', GROUP, 'number', '10'), p('iface', IFACE, 'interface', 'GigabitEthernet0/1', { pattern: '\\S+' }), p('dec', ['Trừ đi', 'Decrement'], 'number', '20')]),
  list('vrrp', ['VRRP: IP ảo', 'VRRP: virtual IP'], 'vrrp {group} ip {vip}', [p('group', GROUP, 'number', '20'), p('vip', ['IP ảo', 'Virtual IP'], 'ip', '10.99.0.253')]),
  list('vrrpPrio', ['VRRP: ưu tiên', 'VRRP: priority'], 'vrrp {group} priority {prio}', [p('group', GROUP, 'number', '20'), p('prio', PRIO, 'number', '120')]),
  list('glbp', ['GLBP: IP ảo', 'GLBP: virtual IP'], 'glbp {group} ip {vip}', [p('group', GROUP, 'number', '30'), p('vip', ['IP ảo', 'Virtual IP'], 'ip', '10.99.0.252')]),
  list('glbpPrio', ['GLBP: ưu tiên', 'GLBP: priority'], 'glbp {group} priority {prio}', [p('group', GROUP, 'number', '30'), p('prio', PRIO, 'number', '130')]),
  list('glbpPre', ['GLBP: preempt', 'GLBP: preempt'], 'glbp {group} preempt', [p('group', GROUP, 'number', '30')]),
];

export const IPV6_IF: Item[] = [
  flag('v6on', ['Bật IPv6 (chỉ link-local)', 'Enable IPv6 (link-local only)'], 'ipv6 enable'),
  list('v6', ['Địa chỉ IPv6', 'IPv6 addresses'], 'ipv6 address {addr}/{len}[ {eui}]', [p('addr', ['Địa chỉ', 'Address'], 'text', '2001:DB8:99::1', { pattern: V6 }), p('len', ['Độ dài', 'Length'], 'number', '64'), { key: 'eui', label: ['EUI-64', 'EUI-64'], kind: 'select', options: [['', ['Không', 'No']], 'eui-64'], example: '' }]),
  value('v6ll', ['Link-local đặt tay', 'Link-local address'], 'ipv6 address {addr} link-local', [p('addr', ['Địa chỉ', 'Address'], 'text', 'FE80::99', { pattern: V6 })]),
];

/** How an interface gets its own IPv6 address, and what its router advertisements tell the hosts. */
export const AUTO6_IF: Item[] = [
  value('v6auto', ['Tự nhận IPv6 từ router khác (SLAAC)', 'IPv6 address from another router (SLAAC)'], 'ipv6 address autoconfig[ {route}]', [{ key: 'route', label: ['Default route', 'Default route'], kind: 'select', options: [['', ['Không', 'No']], ['default', ['Có', 'Yes']]], example: 'default' }]),
  flag('raManaged', ['Báo PC lấy địa chỉ từ DHCPv6', 'Tell hosts to use DHCPv6 for addresses'], 'ipv6 nd managed-config-flag'),
  flag('raOther', ['Báo PC lấy DNS từ DHCPv6', 'Tell hosts to use DHCPv6 for DNS'], 'ipv6 nd other-config-flag'),
  flag('raSuppress', ['Không gửi Router Advertisement', 'Send no router advertisements'], 'ipv6 nd ra suppress'),
  list('raNoAuto', ['Prefix không cho PC tự tạo địa chỉ', 'Prefixes hosts may not build an address from'], 'ipv6 nd prefix {prefix} no-autoconfig', [p('prefix', ['Prefix, hoặc default', 'Prefix, or default'], 'text', 'default', { pattern: `default|${V6}/\\d+` })]),
];

/** DHCPv6 on an interface: server, relay, client, and prefixes from the provider. */
export const DHCP6_IF: Item[] = [
  flag('v6dhcp', ['Nhận IPv6 từ DHCPv6', 'Get an IPv6 address from DHCPv6'], 'ipv6 address dhcp'),
  value('dhcp6Server', ['Cấp DHCPv6 từ pool', 'Serve DHCPv6 from pool'], 'ipv6 dhcp server {name}', [p('name', NAME, 'text', 'LAN6')], { clear: 'no ipv6 dhcp server' }),
  list('dhcp6Relay', ['Chuyển tiếp DHCPv6 tới', 'Relay DHCPv6 to'], 'ipv6 dhcp relay destination {ip}', [p('ip', ['DHCPv6 server', 'DHCPv6 server'], 'text', '2001:DB8:9::2', { pattern: V6 })]),
  value('dhcp6Pd', ['Xin prefix từ nhà mạng, đặt tên là', 'Ask the provider for a prefix, named'], 'ipv6 dhcp client pd {name}', [p('name', NAME, 'text', 'NHA-MANG')], { clear: 'no ipv6 dhcp client pd' }),
  list('v6pd', ['Địa chỉ lấy từ prefix nhà mạng', 'Addresses from the provider prefix'], 'ipv6 address {name} {rest}', [p('name', ['Tên prefix', 'Prefix name'], 'text', 'NHA-MANG', { pattern: '[^\\s:]+' }), p('rest', ['Phần còn lại', 'The rest'], 'text', '::1:0:0:0:1/64', { pattern: `${V6}/\\d+` })]),
];

export const SECRET: Label = ['Khóa', 'Key'];
export const DUPLEX = value('duplex', ['Duplex', 'Duplex'], 'duplex {mode}', [pick('mode', ['Chế độ', 'Mode'], ['auto', 'full', 'half'], 'half')], { clear: 'no duplex' });
export const SPEED = value('speed', ['Tốc độ (Mbit/s)', 'Speed (Mbit/s)'], 'speed {mbps}', [pick('mbps', ['Mbit/s', 'Mbit/s'], ['auto', '10', '100', '1000'], '100')], { clear: 'no speed' });

export const OSPF_IF: Item[] = [
  value('ospfArea', ['OSPF: tham gia vùng', 'OSPF: join area'], 'ip ospf {pid} area {area}', [p('pid', ['Tiến trình', 'Process'], 'number', '1'), p('area', ['Vùng', 'Area'], 'number', '0')]),
  value('ospfCost', ['OSPF: cost', 'OSPF: cost'], 'ip ospf cost {cost}', [p('cost', ['Cost', 'Cost'], 'number', '25')], { clear: 'no ip ospf cost' }),
  value('ospfPrio', ['OSPF: ưu tiên bầu DR', 'OSPF: DR priority'], 'ip ospf priority {prio}', [p('prio', PRIO, 'number', '50')], { clear: 'no ip ospf priority' }),
  value('ospfNet', ['OSPF: kiểu mạng', 'OSPF: network type'], 'ip ospf network {type}', [pick('type', ['Kiểu', 'Type'], ['point-to-point', 'broadcast'])], { clear: 'no ip ospf network' }),
  value('ospfHello', ['OSPF: hello (giây)', 'OSPF: hello (seconds)'], 'ip ospf hello-interval {sec}', [p('sec', ['Giây', 'Seconds'], 'number', '5')], { clear: 'no ip ospf hello-interval' }),
  value('ospfDead', ['OSPF: dead (giây)', 'OSPF: dead (seconds)'], 'ip ospf dead-interval {sec}', [p('sec', ['Giây', 'Seconds'], 'number', '20')], { clear: 'no ip ospf dead-interval' }),
  value('ospfAuth', ['OSPF: xác thực', 'OSPF: authentication'], 'ip ospf authentication[ {type}]', [{ key: 'type', label: ['Kiểu', 'Type'], kind: 'select', options: [['', ['Mật khẩu', 'Password']], ['message-digest', ['MD5', 'MD5']], ['null', ['Tắt', 'None']]], example: 'message-digest' }], { clear: 'no ip ospf authentication' }),
  value('ospfKey', ['OSPF: mật khẩu', 'OSPF: password'], 'ip ospf authentication-key {key}', [p('key', SECRET, 'secret', 'Area0key')], { clear: 'no ip ospf authentication-key' }),
  list('ospfMd5', ['OSPF: khóa MD5', 'OSPF: MD5 keys'], 'ip ospf message-digest-key {id} md5 {key}', [p('id', ['Số khóa', 'Key ID'], 'number', '1'), p('key', SECRET, 'secret', 'Area0key')], { clear: 'no ip ospf message-digest-key {id}' }),
  list('eigrpHello', ['EIGRP: hello (giây)', 'EIGRP: hello (seconds)'], 'ip hello-interval eigrp {as} {sec}', [p('as', ['AS', 'AS'], 'number', '100'), p('sec', ['Giây', 'Seconds'], 'number', '10')], { clear: 'no ip hello-interval eigrp {as}' }),
  list('eigrpHold', ['EIGRP: hold (giây)', 'EIGRP: hold (seconds)'], 'ip hold-time eigrp {as} {sec}', [p('as', ['AS', 'AS'], 'number', '100'), p('sec', ['Giây', 'Seconds'], 'number', '30')], { clear: 'no ip hold-time eigrp {as}' }),
  list('eigrpSummary', ['EIGRP: tóm tắt route', 'EIGRP: summary route'], 'ip summary-address eigrp {as} {net} {mask}[ {ad}]', [p('as', ['AS', 'AS'], 'number', '100'), p('net', NET, 'ip', '10.96.0.0'), p('mask', MASK, 'mask', '255.252.0.0'), p('ad', ['AD', 'AD'], 'number', '')], { clear: 'no ip summary-address eigrp {as} {net} {mask}' }),
  list('eigrpAuthMode', ['EIGRP: xác thực', 'EIGRP: authentication'], 'ip authentication mode eigrp {as} {mode}', [p('as', ['AS', 'AS'], 'number', '100'), pick('mode', ['Kiểu', 'Mode'], ['md5'])]),
  list('eigrpAuthKey', ['EIGRP: chuỗi khóa', 'EIGRP: key chain'], 'ip authentication key-chain eigrp {as} {chain}', [p('as', ['AS', 'AS'], 'number', '100'), p('chain', ['Key chain', 'Key chain'], 'text', 'WAN-KEYS')]),
];

export const METRICS: Item[] = [
  value('bandwidth', ['Bandwidth (kbit/s, để tính metric)', 'Bandwidth (kbit/s, for metrics)'], 'bandwidth {kbps}', [p('kbps', ['kbit/s', 'kbit/s'], 'number', '10000')], { clear: 'no bandwidth' }),
  value('delay', ['Delay (chục micro giây, để tính metric)', 'Delay (tens of microseconds, for metrics)'], 'delay {tens}', [p('tens', ['x10 µs', 'x10 µs'], 'number', '200')], { clear: 'no delay' }),
];

export const ACL_IF: Item[] = [
  value('aclIn', ['ACL chiều vào', 'Inbound ACL'], 'ip access-group {acl} in', [p('acl', ['ACL', 'ACL'], 'text', '10')]),
  value('aclOut', ['ACL chiều ra', 'Outbound ACL'], 'ip access-group {acl} out', [p('acl', ['ACL', 'ACL'], 'text', '20')]),
];

/** `ipv6 traffic-filter`: IPv6 access lists on an interface. */
export const ACL6_IF: Item[] = [
  value('acl6In', ['ACL IPv6 chiều vào', 'Inbound IPv6 ACL'], 'ipv6 traffic-filter {acl} in', [p('acl', ['ACL IPv6', 'IPv6 ACL'], 'text', 'WEB6-ONLY')]),
  value('acl6Out', ['ACL IPv6 chiều ra', 'Outbound IPv6 ACL'], 'ipv6 traffic-filter {acl} out', [p('acl', ['ACL IPv6', 'IPv6 ACL'], 'text', 'WEB6-ONLY')]),
];

export const QOS_IF: Item[] = [
  value('qosIn', ['QoS chiều vào', 'Inbound service policy'], 'service-policy input {policy}', [p('policy', ['Policy map', 'Policy map'], 'text', 'WAN')]),
  value('qosOut', ['QoS chiều ra', 'Outbound service policy'], 'service-policy output {policy}', [p('policy', ['Policy map', 'Policy map'], 'text', 'WAN')]),
];

export const ROUTER_L3: Item[] = [
  ...L3_BASIC,
  NAT_SIDE,
  ...ACL_IF,
  ...ACL6_IF,
  ...METRICS,
  ...OSPF_IF,
  ...FHRP,
  ...IPV6_IF, ...AUTO6_IF, ...DHCP6_IF,
  ...QOS_IF,
];

export const isSub = (k: Values) => /\.\d+$/.test(k.name ?? '');
export const NAME_IF = (example: string, pattern: string): Param => p('name', IFACE, 'interface', example, { pattern });

export const REDIST_IGP = 'static|connected|rip|bgp \\d+|eigrp \\d+|ospf \\d+|isis(?: (?!metric|route-map|subnets)\\S+){0,2}';
