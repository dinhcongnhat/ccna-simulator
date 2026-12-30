/** The configuration forms only a firewall has: zones, objects, policies, NAT, inspection, VPN and failover. */
import { SIGNATURES, type Firewall, type IosDevice } from '@ccna-sim/engine';
import { ROUTING6_IF } from './routing6Schema';
import { ACL_NAME, AUTO6_IF, DESCRIPTION, IPV6_IF, DUPLEX, ENABLED, IFACE, IFACE_PATTERN, IP, MASK, METRICS, NAME, NAME_IF, NET, OSPF_IF, SECRET, SPEED, flag, isSub, timeRanges, list, p, pick, value } from './fields';
import type { Item, Label, Param } from './model';
import { FIREWALL_OPS_SECTIONS, inFirewallWords, ZONE_EXTRAS } from './firewallOpsSchema';
import type { Section } from './schema';
import { pkiSection } from './pkiSchema';
import { trackSection } from './wanSchema';

const ZONE: Label = ['Vùng', 'Zone'];

const trustpoints = (d: IosDevice): string[] => [...d.pki.trustpoints.keys()];
const zones = (d: IosDevice): string[] => d.interfaces.flatMap((i) => (i.nameif ? [i.nameif] : []));
const policy = (d: IosDevice) => (d as Firewall).engine.policy;
const networkGroups = (d: IosDevice) => [...policy(d).groups.values()].filter((g) => g.kind === 'network').map((g) => `object-group ${g.name}`);
const serviceGroups = (d: IosDevice) => [...policy(d).groups.values()].filter((g) => g.kind === 'service').map((g) => `object-group ${g.name}`);
const addresses = (d: IosDevice): string[] => ['any', 'any4', 'any6', ...[...policy(d).networks.keys()].map((n) => `object ${n}`), ...networkGroups(d)];
const netNames = (d: IosDevice): string[] => [...policy(d).networks.keys(), ...networkGroups(d).map((g) => g.slice(13))];

const zone = (key = 'zone', label: Label = ZONE, example = 'inside', more: Partial<Param> = {}): Param => p(key, label, 'text', example, { pattern: '[\\w.-]+', suggest: zones, ...more });

/** An address of either version of IP, and an IPv6 network. */
const ANY_IP = '(?:\\d+\\.\\d+\\.\\d+\\.\\d+|[\\da-fA-F]*:[\\da-fA-F:.]*)';
const NET6 = '[\\da-fA-F]*:[\\da-fA-F:.]*/\\d+';
const ADDR = `(?:any[46]?|${NET6}|` + 'host \\S+|object \\S+|object-group \\S+|interface \\S+|\\d[\\d.]* \\d[\\d.]*)';
const PORT = '(?:(?:eq|gt|lt|neq) \\S+|range \\S+ \\S+|object-group \\S+|echo-reply|echo|unreachable|time-exceeded)';
const SERVICE = '(?:ip|icmp6?|ospf|eigrp|esp|(?:tcp|udp)(?: source (?:range \\S+ \\S+|\\w+ \\S+))?(?: destination (?:range \\S+ \\S+|\\w+ \\S+))?|icmp6? \\S+)';

/** One access rule, as `access-list NAME ` is followed by. */
export const RULE = 'extended {action} {proto} {src}[ {sport}] {dst}[ {dport}][ {log}][ time-range {range}][ {inactive}]';
export const RULE_PARAMS: Param[] = [
  pick('action', ['Xử lý', 'Action'], [['permit', ['Cho phép', 'Allow']], ['deny', ['Chặn', 'Deny']]]),
  p('proto', ['Dịch vụ', 'Service'], 'text', 'tcp', { pattern: '(?:ip|tcp|udp|icmp6?|ospf|eigrp|esp|object \\S+|object-group \\S+)', suggest: (d) => ['ip', 'tcp', 'udp', 'icmp', 'icmp6', 'esp', 'ospf', 'eigrp', ...[...policy(d).services.keys()].map((n) => `object ${n}`), ...serviceGroups(d)] }),
  p('src', ['Nguồn', 'Source'], 'text', 'any', { pattern: ADDR, suggest: addresses }),
  p('sport', ['Cổng nguồn', 'Source port'], 'text', '', { pattern: PORT }),
  p('dst', ['Đích', 'Destination'], 'text', 'any', { pattern: ADDR, suggest: addresses }),
  p('dport', ['Cổng đích', 'Port'], 'text', 'eq 443', { pattern: PORT, suggest: (d) => ['eq 443', 'eq www', 'eq ssh', 'eq domain', 'echo', ...serviceGroups(d)] }),
  { key: 'log', label: ['Ghi log', 'Log'], kind: 'select', options: [['', ['Không', 'No']], ['log', ['Có', 'Yes']]], example: 'log' },
  p('range', ['Giờ áp dụng', 'Time range'], 'text', '', { suggest: timeRanges }),
  { key: 'inactive', label: ['Trạng thái', 'State'], kind: 'select', options: [['', ['Bật', 'On']], ['inactive', ['Tắt', 'Off']]], example: '' },
];

const ZONE_ITEMS: Item[] = [
  value('nameif', ['Tên vùng (nameif)', 'Zone name (nameif)'], 'nameif {zone}', [zone('zone', NAME, 'inside')], { clear: 'no nameif', hint: ['Cổng chưa có tên thì không cho gói nào đi qua.', 'Nothing passes a port without a name.'] }),
  value('level', ['Mức tin cậy (0 = Internet, 100 = nội bộ)', 'Trust level (0 = Internet, 100 = inside)'], 'security-level {n}', [p('n', ['Mức', 'Level'], 'number', '70')], { clear: 'security-level 0' }),
];
const ADDRESS_ITEMS: Item[] = [
  value('ip', ['IPv4', 'IPv4'], 'ip address {ip} {mask}[ standby {stby}]', [p('ip', IP, 'ip', '10.99.0.1'), p('mask', MASK, 'mask', '255.255.255.0'), p('stby', ['IP của máy dự phòng', 'Standby unit'], 'ip', '10.99.0.2')], { clear: 'no ip address' }),
  value('vpdn', ['PPPoE: nhà cung cấp', 'PPPoE: provider group'], 'pppoe client vpdn group {group}', [p('group', ['Nhóm vpdn', 'vpdn group'], 'text', 'ISP', { suggest: (d) => [...(d as Firewall).vpdnGroups.keys()] })], { clear: 'no pppoe client vpdn group' }),
  value('pppoe', ['PPPoE: quay số ở cổng này', 'PPPoE: dial on this port'], 'ip address pppoe[ {route}]', [{ key: 'route', label: ['Default route', 'Default route'], kind: 'select', options: [['', ['Không lấy', 'Not taken']], ['setroute', ['Lấy từ nhà cung cấp', 'From the provider']]], example: 'setroute' }], { hint: ['Khai báo tài khoản ở mục Quay PPPoE.', 'Enter the account under PPPoE dial-up.'] }),
  ...IPV6_IF, ...AUTO6_IF,
  flag('mgmtOnly', ['Chỉ dùng để quản trị', 'Management only'], 'management-only'),
  ...METRICS,
  ...inFirewallWords(OSPF_IF),
  ...ZONE_EXTRAS,
  ...ROUTING6_IF.slice(0, 7),
];

/** Object NAT, found with the objects and again with the rest of NAT. */
const OBJECT_NAT = value('nat', ['NAT của đối tượng', 'Translation of this object'], 'nat ({real},{mapped}) {kind} {to}[ service {proto} {rport} {mport}]', [
  zone('real', ['Từ vùng', 'From zone'], 'inside', { suggest: (d) => ['any', ...zones(d)] }),
  zone('mapped', ['Ra vùng', 'To zone'], 'outside', { suggest: (d) => ['any', ...zones(d)] }),
  pick('kind', ['Kiểu', 'Type'], [['static', ['Tĩnh (publish máy chủ)', 'Static (publish a server)']], ['dynamic', ['Động (ra Internet)', 'Dynamic (to the Internet)']]]),
  p('to', ['Đổi thành', 'Translated to'], 'text', '203.0.113.10', { pattern: '(?:interface ipv6|\\S+)', suggest: (d) => ['interface', 'interface ipv6', ...netNames(d)] }),
  { key: 'proto', label: ['Chuyển tiếp cổng', 'Port forwarding'], kind: 'select', options: [['', ['Không', 'No']], 'tcp', 'udp'], example: 'tcp' },
  p('rport', ['Cổng thật', 'Real port'], 'text', '80'), p('mport', ['Cổng bên ngoài', 'Outside port'], 'text', '8080'),
], { clear: 'no nat' });

export const FIREWALL_SECTIONS: Section[] = [
  {
    id: 'fw-zones', group: 'interfaces', only: 'firewall', label: ['Cổng và vùng', 'Ports and zones'], wizard: 'fw-setup',
    intro: ['Mỗi cổng thuộc một vùng có tên. Khi chưa có chính sách, vùng tin cậy cao được đi sang vùng thấp hơn, chiều ngược lại bị chặn.', 'Every port belongs to a named zone. Without policies, a zone may reach zones of lower trust, and not the other way round.'],
    blocks: [{ id: 'if', label: ['Cổng', 'Interface'], header: 'interface {name}', keys: [NAME_IF('GigabitEthernet0/1', '[A-Za-z]*(?:Ethernet|GigE)[\\d/]+')], items: [ENABLED, DESCRIPTION, ...ZONE_ITEMS, ...ADDRESS_ITEMS, SPEED, DUPLEX,
      value('channel', ['Gộp vào port-channel', 'Member of a port-channel'], 'channel-group {id} mode {mode}', [p('id', ['Số', 'Number'], 'number', '1'), pick('mode', ['Chế độ', 'Mode'], [['active', ['active (LACP)', 'active (LACP)']], ['passive', ['passive (LACP)', 'passive (LACP)']], ['on', ['on (không LACP)', 'on (no LACP)']]])], { clear: 'no channel-group', hint: ['Cổng thành viên không có vùng và IP riêng: đặt ở mục Port-channel.', 'A member has no zone or address of its own: set them under Port-channels.'] })] }],
  },
  {
    id: 'fw-channel', group: 'interfaces', only: 'firewall', label: ['Port-channel', 'Port-channels'],
    intro: ['Nhiều dây chạy như một: đứt một dây thì các dây còn lại vẫn mang lưu lượng. Tạo port-channel ở đây, rồi gộp cổng ở mục Cổng và vùng.', 'Several cables that work as one: when one breaks, the others carry the traffic. Create the port-channel here, then add ports under Ports and zones.'],
    blocks: [{ id: 'if', label: ['Port-channel', 'Port-channel'], header: 'interface {name}', keys: [NAME_IF('Port-channel1', 'Port-channel\\d+')], editable: true, items: [ENABLED, DESCRIPTION, ...ZONE_ITEMS, ...ADDRESS_ITEMS.filter((i) => i.id !== 'pppoe' && i.id !== 'vpdn')] }],
  },
  {
    id: 'fw-subs', group: 'interfaces', only: 'firewall', label: ['Vùng theo VLAN', 'Zones on VLANs'],
    intro: ['Nhiều vùng trên một dây trunk: mỗi sub-interface là một VLAN và một vùng. Cổng cha phải được bật.', 'Several zones on one trunk: each subinterface is a VLAN and a zone. The parent port must be enabled.'],
    blocks: [{
      id: 'sub', label: ['Sub-interface', 'Subinterface'], header: 'interface {name}', keys: [NAME_IF('GigabitEthernet0/2.20', '[A-Za-z]*(?:Ethernet|GigE)[\\d/]+\\.\\d+')], match: isSub, editable: true,
      items: [value('encap', ['VLAN (802.1Q)', 'VLAN (802.1Q)'], 'encapsulation dot1Q {vlan}', [p('vlan', ['VLAN', 'VLAN'], 'number', '20')]), ENABLED, DESCRIPTION, ...ZONE_ITEMS, ...ADDRESS_ITEMS],
    }],
  },
  {
    id: 'fw-pppoe', group: 'interfaces', only: 'firewall', label: ['Quay PPPoE', 'PPPoE dial-up'], wizard: 'fw-dial',
    intro: ['Đường cáp quang doanh nghiệp thường quay PPPoE: nhà cung cấp cấp một tài khoản, tường lửa đăng nhập rồi mới nhận IP và default route.', 'Business fibre often uses PPPoE: the provider hands out an account, and the firewall logs in before it gets an address and a default route.'],
    blocks: [{
      id: 'vpdn', label: ['Tài khoản quay số', 'Dial-up account'],
      items: [
        list('groups', ['Nhà cung cấp (nhóm vpdn)', 'Providers (vpdn groups)'], 'vpdn group {name} request dialout pppoe', [p('name', NAME, 'text', 'ISP')]),
        list('names', ['Tên thuê bao', 'Subscriber names'], 'vpdn group {name} localname {user}', [p('name', ['Nhóm', 'Group'], 'text', 'ISP'), p('user', ['Tên đăng nhập', 'User name'], 'text', 'congty@isp')], { replaces: true, clear: 'no vpdn group {name} localname x' }),
        list('auth', ['Kiểu xác thực', 'Authentication'], 'vpdn group {name} ppp authentication {method}', [p('name', ['Nhóm', 'Group'], 'text', 'ISP'), pick('method', ['Kiểu', 'Method'], ['chap', 'pap'])], { replaces: true, clear: 'no vpdn group {name} ppp authentication chap' }),
        list('users', ['Mật khẩu của tên thuê bao', 'Passwords'], 'vpdn username {user} password {password}', [p('user', ['Tên đăng nhập', 'User name'], 'text', 'congty@isp'), p('password', ['Mật khẩu', 'Password'], 'secret', 'Lab-Pass1')], { replaces: true, clear: 'no vpdn username {user}' }),
        value('mss', ['Giới hạn TCP MSS qua tường lửa', 'TCP MSS limit through the firewall'], 'sysopt connection tcpmss {n}', [p('n', ['Byte', 'Bytes'], 'number', '1452')], { clear: 'no sysopt connection tcpmss', hint: ['PPPoE tốn 8 byte mỗi gói, nên MSS tối đa còn 1452.', 'PPPoE takes 8 bytes of every packet, which leaves an MSS of 1452.'] }),
      ],
    }],
  },
  {
    id: 'fw-policy', group: 'policy', only: 'firewall', label: ['Chính sách truy cập', 'Access policies'],
    intro: ['Quy tắc được xét từ trên xuống; khớp dòng nào thì dừng ở dòng đó. Một danh sách chỉ có hiệu lực khi được gắn vào một vùng ở bên dưới.', 'Rules are checked from the top and the first match decides. A list works only once it is attached to a zone below.'],
    blocks: [
      { id: 'acl', label: ['Danh sách', 'List'], header: 'access-list {name}', keys: [p('name', NAME, 'text', 'INSIDE-IN', { pattern: '[A-Za-z][\\w-]*' })], editable: true, flat: true, items: [list('rules', ['Quy tắc', 'Rules'], RULE, RULE_PARAMS)] },
      {
        id: 'bind', label: ['Áp dụng', 'Attach'],
        items: [
          list('zones', ['Gắn vào vùng', 'Attach to a zone'], 'access-group {acl} {dir} interface {zone}', [p('acl', ['Danh sách', 'List'], 'text', 'INSIDE-IN', { suggest: (d) => [...policy(d).acls.keys()] }), pick('dir', ['Chiều', 'Direction'], [['in', ['Đi vào firewall', 'Entering the firewall']], ['out', ['Đi ra khỏi firewall', 'Leaving the firewall']]]), zone()]),
          value('global', ['Danh sách cho mọi vùng (global)', 'List for every zone (global)'], 'access-group {acl} global', [p('acl', ['Danh sách', 'List'], 'text', 'INSIDE-IN', { suggest: (d) => [...policy(d).acls.keys()] })]),
          flag('sameInter', ['Cho phép giữa các vùng cùng mức tin cậy', 'Allow traffic between zones of equal trust'], 'same-security-traffic permit inter-interface'),
          flag('sameIntra', ['Cho phép vào và ra cùng một cổng', 'Allow traffic in and out of the same port'], 'same-security-traffic permit intra-interface'),
        ],
      },
    ],
  },
  {
    id: 'fw-nat', group: 'policy', only: 'firewall', label: ['NAT', 'NAT'], wizard: ['nat-out', 'nat-publish', 'nat-exempt'],
    intro: ['Đổi địa chỉ khi đi qua tường lửa: cho mạng nội bộ ra Internet, đưa máy chủ ra ngoài, hoặc giữ nguyên địa chỉ vào VPN. Bảng dưới xếp theo đúng thứ tự tường lửa xét.', 'Changes addresses on the way through: lets a network out, publishes a server, or keeps addresses unchanged into a VPN. The table shows the rules in the order they are tried.'],
    blocks: [{
      id: 'natObject', label: ['NAT của từng máy hoặc mạng', 'NAT of one host or network'], header: 'object network {name}', keys: [p('name', NAME, 'text', 'WEB-SERVER')], editable: true,
      items: [
        value('host', ['Một máy (IPv4 hoặc IPv6)', 'One host (IPv4 or IPv6)'], 'host {ip}', [p('ip', IP, 'text', '10.99.0.10', { pattern: ANY_IP })]),
        value('subnet', ['Một mạng', 'A network'], 'subnet {net} {mask}', [p('net', NET, 'ip', '10.99.0.0'), p('mask', MASK, 'mask', '255.255.255.0')]),
        OBJECT_NAT,
      ],
    }, {
      id: 'nat', label: ['NAT theo chính sách, xét trước', 'Policy NAT, tried first'],
      items: [list('rules', ['Quy tắc', 'Rules'], 'nat ({real},{mapped}) source {kind} {src} {to}[ destination static {dmap} {dreal}]', [
        zone('real', ['Từ vùng', 'From zone']), zone('mapped', ['Ra vùng', 'To zone'], 'outside'),
        pick('kind', ['Kiểu', 'Type'], [['static', ['Tĩnh', 'Static']], ['dynamic', ['Động', 'Dynamic']]]),
        p('src', ['Nguồn', 'Source'], 'text', 'LAN', { suggest: (d) => ['any', ...netNames(d)] }), p('to', ['Đổi thành', 'Translated to'], 'text', 'LAN', { pattern: '(?:interface ipv6|\\S+)', suggest: (d) => ['interface', 'interface ipv6', ...netNames(d)] }),
        p('dmap', ['Đích (như bên trong thấy)', 'Destination (as seen inside)'], 'text', 'BRANCH', { suggest: netNames }), p('dreal', ['Đích thật', 'Real destination'], 'text', 'BRANCH', { suggest: netNames }),
      ])],
    }],
  },
  {
    id: 'fw-objects', group: 'policy', only: 'firewall', label: ['Đối tượng và nhóm', 'Objects and groups'],
    intro: ['Đặt tên cho máy, mạng và dịch vụ rồi dùng trong chính sách. Đổi đối tượng là đổi mọi quy tắc dùng nó.', 'Name hosts, networks and services and use them in policies. Changing an object changes every rule that uses it.'],
    blocks: [
      {
        id: 'net', label: ['Địa chỉ', 'Address object'], header: 'object network {name}', keys: [p('name', NAME, 'text', 'WEB-SERVER')], editable: true,
        items: [
          value('host', ['Một máy (IPv4 hoặc IPv6)', 'One host (IPv4 or IPv6)'], 'host {ip}', [p('ip', IP, 'text', '10.99.0.10', { pattern: ANY_IP })]),
          value('subnet', ['Một mạng', 'A network'], 'subnet {net} {mask}', [p('net', NET, 'ip', '10.99.0.0'), p('mask', MASK, 'mask', '255.255.255.0')]),
          value('subnet6', ['Một mạng IPv6', 'An IPv6 network'], 'subnet {net}', [p('net', NET, 'text', '2001:db8:99::/64', { pattern: NET6 })]),
          value('range', ['Một dải', 'A range'], 'range {from} {to}', [p('from', ['Từ', 'From'], 'text', '10.99.0.20', { pattern: ANY_IP }), p('to', ['Đến', 'To'], 'text', '10.99.0.30', { pattern: ANY_IP })], { hint: ['Mỗi đối tượng chỉ giữ một trong các kiểu trên.', 'An object holds only one of these.'] }),
          DESCRIPTION,
          OBJECT_NAT,
        ],
      },
      { id: 'svc', label: ['Dịch vụ', 'Service object'], header: 'object service {name}', keys: [p('name', NAME, 'text', 'APP-PORTS')], editable: true, items: [value('service', ['Dịch vụ', 'Service'], 'service {svc}', [p('svc', ['Giao thức và cổng', 'Protocol and ports'], 'rest', 'tcp destination range 8000 8010', { pattern: SERVICE })]), DESCRIPTION] },
      {
        id: 'netGroup', label: ['Nhóm địa chỉ', 'Address group'], header: 'object-group network {name}', keys: [p('name', NAME, 'text', 'SERVERS')], editable: true,
        items: [DESCRIPTION, list('members', ['Thành viên', 'Members'], 'network-object {addr}', [p('addr', ['Địa chỉ', 'Address'], 'text', 'host 10.99.0.10', { pattern: ADDR, suggest: (d) => addresses(d).filter((a) => a.startsWith('object ')) })]), list('groups', ['Nhóm con', 'Nested groups'], 'group-object {name}', [p('name', NAME, 'text', 'OTHERS')])],
      },
      {
        id: 'svcGroup', label: ['Nhóm dịch vụ', 'Service group'], header: 'object-group service {name}[ {proto}]', keys: [p('name', NAME, 'text', 'WEB-PORTS'), { key: 'proto', label: ['Giao thức', 'Protocol'], kind: 'select', options: [['', ['Hỗn hợp', 'Mixed']], 'tcp', 'udp', 'tcp-udp'], example: 'tcp' }], editable: true,
        items: [DESCRIPTION, list('ports', ['Cổng (nhóm tcp hoặc udp)', 'Ports (tcp or udp groups)'], 'port-object {ports}', [p('ports', ['Cổng', 'Ports'], 'text', 'eq 8443', { pattern: '(?:eq \\S+|range \\S+ \\S+)' })]), list('members', ['Dịch vụ', 'Services'], 'service-object {svc}', [p('svc', ['Dịch vụ', 'Service'], 'rest', 'tcp destination eq 8443', { pattern: `(?:${SERVICE}|object \\S+)`, suggest: (d) => [...policy(d).services.keys()].map((n) => `object ${n}`) })]), list('groups', ['Nhóm con', 'Nested groups'], 'group-object {name}', [p('name', NAME, 'text', 'OTHERS')])],
      },
    ],
  },
  {
    id: 'fw-inspect', group: 'policy', only: 'firewall', label: ['Kiểm tra gói và giới hạn', 'Inspection and limits'],
    blocks: [
      {
        id: 'map', label: ['Chính sách chung', 'Global policy'], header: 'policy-map global_policy',
        items: [{
          type: 'nested', id: 'class', label: ['Kiểm tra', 'Inspection'],
          block: {
            id: 'class', label: ['Kiểm tra giao thức', 'Protocol inspection'], header: 'class inspection_default',
            items: [
              flag('icmp', ['ICMP (cho ping có trả lời)', 'ICMP (lets ping answers back in)'], 'inspect icmp'),
              flag('dns', ['DNS', 'DNS'], 'inspect dns'), flag('ftp', ['FTP (mở kênh dữ liệu)', 'FTP (opens the data channel)'], 'inspect ftp'), flag('tftp', ['TFTP', 'TFTP'], 'inspect tftp'), flag('snmp', ['SNMP', 'SNMP'], 'inspect snmp'),
              value('http', ['Lọc web theo danh sách', 'Filter web sites with'], 'inspect http {filter}', [p('filter', ['Bộ lọc', 'Filter'], 'text', 'STAFF', { suggest: (d) => [...(d as Firewall).engine.filters.keys()] })]),
              value('connMax', ['Giới hạn: tổng số kết nối', 'Limits: all connections'], 'set connection conn-max {n}', [p('n', ['Số kết nối', 'Connections'], 'number', '5000')]),
              value('embryonic', ['Giới hạn: kết nối nửa mở (chống SYN flood)', 'Limits: half-open connections (SYN flood)'], 'set connection embryonic-conn-max {n}', [p('n', ['Số kết nối', 'Connections'], 'number', '100')]),
              value('perClient', ['Giới hạn: kết nối mỗi máy', 'Limits: connections per host'], 'set connection per-client-max {n}', [p('n', ['Số kết nối', 'Connections'], 'number', '200')]),
              value('ips', ['Chống xâm nhập (IPS)', 'Intrusion prevention (IPS)'], 'ips {mode} fail-open', [pick('mode', ['Chế độ', 'Mode'], [['inline', ['Chặn tấn công', 'Block attacks']], ['promiscuous', ['Chỉ ghi nhận', 'Report only']]])], { clear: 'no ips', hint: ['Muốn xem được cả bên trong HTTPS, chọn một chính sách giải mã ở dòng dưới.', 'To look inside HTTPS as well, choose a decryption policy below.'] }),
              value('file', ['Kiểm tra tệp bằng sandbox', 'Check files in the sandbox'], 'inspect file {mode}', [pick('mode', ['Chế độ', 'Mode'], [['block', ['Chặn mã độc đã biết', 'Block known malware']], ['hold', ['Giữ tệp lạ tới khi có kết luận', 'Hold unknown files until the verdict']], ['monitor', ['Chỉ ghi nhận', 'Report only']]])], { clear: 'no inspect file', hint: ['Áp dụng cho tệp tải qua HTTP, FTP và HTTPS đã giải mã. Phân tích mất một phút.', 'For files over HTTP, FTP and decrypted HTTPS. The analysis takes a minute.'] }),
              value('tls', ['Giải mã HTTPS theo', 'Decrypt HTTPS with'], 'inspect tls {policy}', [p('policy', ['Chính sách', 'Policy'], 'text', 'TLS-OUT', { suggest: (d) => [...(d as Firewall).engine.sslPolicies.keys()] })], { clear: 'no inspect tls' }),
              flag('ttl', ['Giảm TTL (hiện trong traceroute)', 'Decrement TTL (show in traceroute)'], 'set connection decrement-ttl'),
            ],
          },
        }],
      },
      {
        id: 'timeouts', label: ['Thời gian chờ', 'Timeouts'],
        items: ([['conn', ['TCP đang mở', 'Open TCP'], '2:00:00'], ['half-closed', ['TCP đóng một nửa', 'Half-closed TCP'], '0:05:00'], ['embryonic', ['TCP đang bắt tay', 'TCP handshake'], '0:00:20'], ['udp', ['UDP', 'UDP'], '0:01:00'], ['icmp', ['ICMP', 'ICMP'], '0:00:05']] as const).map(([k, label, example]) => value(k, label, `timeout ${k} {time}`, [p('time', ['giờ:phút:giây', 'h:mm:ss'], 'text', example, { pattern: '\\d+:\\d{1,2}:\\d{1,2}' })], { clear: `no timeout ${k}` })),
      },
    ],
  },
  {
    id: 'fw-threat', group: 'policy', only: 'firewall', label: ['IPS và chống quét cổng', 'IPS and scan detection'],
    intro: ['Một máy bị từ chối ở 20 địa chỉ hoặc cổng khác nhau trong một phút được coi là đang quét. Bật IPS ở mục Kiểm tra gói và giới hạn.', 'A host refused at 20 different addresses or ports within a minute counts as a scanner. Turn IPS on under Inspection and limits.'],
    blocks: [{
      id: 'threat', label: ['Phát hiện quét', 'Scan detection'],
      items: [
        value('scan', ['Phát hiện máy quét cổng', 'Detect scanners'], 'threat-detection scanning-threat[ {shun}]', [{ key: 'shun', label: ['Xử lý', 'Action'], kind: 'select', options: [['', ['Chỉ ghi nhận', 'Report only']], ['shun', ['Chặn máy đó', 'Shut the host out']]], example: 'shun' }], { clear: 'no threat-detection scanning-threat' }),
        value('time', ['Chặn trong (giây)', 'Shut out for (seconds)'], 'threat-detection scanning-threat shun duration {n}', [p('n', ['Giây', 'Seconds'], 'number', '600')], { clear: 'no threat-detection scanning-threat shun duration' }),
        list('except', ['Không bao giờ chặn', 'Never shut out'], 'threat-detection scanning-threat shun except ip-address {net} {mask}', [p('net', NET, 'ip', '10.99.0.0'), p('mask', MASK, 'mask', '255.255.255.0')]),
        list('signatures', ['Mẫu IPS bỏ qua', 'IPS signatures to ignore'], 'ips signature {id} disable', [pick('id', ['Mẫu', 'Signature'], SIGNATURES.map((s) => [String(s.id), [`${s.id} ${s.name}`, `${s.id} ${s.name}`]] as const))]),
      ],
    }],
  },
  {
    id: 'fw-web', group: 'policy', only: 'firewall', label: ['Lọc web', 'Web filter'],
    intro: ['Tên miền gồm cả tên miền con; dòng khớp đầu tiên quyết định. Bật bộ lọc ở mục Kiểm tra gói và giới hạn.', 'A domain includes everything under it, and the first match decides. Turn a filter on under Inspection and limits.'],
    blocks: [{
      id: 'filter', label: ['Bộ lọc', 'Filter'], header: 'url-filter {name}', keys: [p('name', NAME, 'text', 'STAFF')], editable: true,
      items: [list('domains', ['Trang web', 'Sites'], '{action} domain {domain}', [pick('action', ['Xử lý', 'Action'], [['deny', ['Chặn', 'Block']], ['permit', ['Cho phép', 'Allow']]]), p('domain', ['Tên miền', 'Domain'], 'text', 'games.lab')]), list('urls', ['Từng trang (đường dẫn)', 'Single pages (paths)'], '{action} url {url}', [pick('action', ['Xử lý', 'Action'], [['deny', ['Chặn', 'Block']], ['permit', ['Cho phép', 'Allow']]]), p('url', ['Trang và mọi thứ bên dưới', 'Page and everything under it'], 'text', 'news.lab/games', { pattern: '[\\w.-]+/\\S*' })], { hint: ['Với HTTPS, tường lửa chỉ thấy đường dẫn khi có giải mã.', 'With HTTPS the firewall sees paths only when it decrypts.'] }), flag('deny', ['Chặn mọi trang không có trong danh sách', 'Block every site that is not listed'], 'default deny')],
    }],
  },
  {
    id: 'fw-tls', group: 'policy', only: 'firewall', label: ['Giải mã HTTPS', 'HTTPS decryption'], wizard: 'tls',
    intro: ['IPS chỉ đọc được HTTPS khi tường lửa giải mã nó. Với trang bên ngoài, tường lửa ký lại chứng chỉ bằng CA của công ty, nên máy nhân viên phải tin cậy CA đó. Với máy chủ của mình, tường lửa giữ khóa của máy chủ và người truy cập không thấy gì khác.', 'IPS reads HTTPS only when the firewall decrypts it. For sites outside, the firewall signs the certificate again with a company CA, which staff computers have to trust. For your own servers it holds their key, and visitors notice nothing.'],
    blocks: [
{ id: 'show', label: ['Chứng chỉ cho ứng dụng VPN', 'Certificate for VPN clients'], items: [value('ssl', ['Chứng chỉ đưa ra cho người dùng VPN', 'Certificate shown to VPN users'], 'ssl trust-point {name}', [p('name', NAME, 'text', 'CONG-TY', { suggest: trustpoints })], { clear: 'no ssl trust-point', hint: ['Lấy chứng chỉ ở mục Chứng chỉ (PKI).', 'Get a certificate under Certificates (PKI).'] })] },
      {
        id: 'policy', label: ['Chính sách giải mã', 'Decryption policy'], header: 'ssl-policy {name}', keys: [p('name', NAME, 'text', 'TLS-OUT')], editable: true,
        items: [
          list('known', ['Máy chủ của mình (tường lửa giữ khóa)', 'Our own servers (the firewall holds the key)'], 'decrypt known-key {server}', [p('server', ['Máy chủ', 'Server'], 'text', 'host 10.99.0.10', { pattern: '(?:host \\S+|object \\S+|object-group \\S+)', suggest: (d) => addresses(d).filter((a) => a.startsWith('object')) })]),
          list('bypass', ['Không bao giờ giải mã (ngân hàng, y tế)', 'Never decrypt (banks, health)'], 'bypass domain {domain}', [p('domain', ['Tên miền', 'Domain'], 'text', 'bank.lab')]),
          value('resign', ['Trang bên ngoài thì ký lại bằng CA', 'Sites outside are signed again with'], 'decrypt resign {ca}', [p('ca', ['CA', 'CA'], 'text', 'CONG-TY', { suggest: (d) => [...(d as Firewall).engine.cas.keys()] })], { clear: 'no decrypt resign' }),
        ],
      },
    ],
  },
  {
    id: 'fw-vpn', group: 'policy', only: 'firewall', label: ['VPN site-to-site', 'Site-to-site VPN'], wizard: 'vpn',
    intro: ['Đường hầm IPsec tới tường lửa ở chi nhánh khác. Hai bên dùng cùng kiểu mã hóa, và nhận ra nhau bằng khóa chung hoặc chứng chỉ. Cả hai đầu và các mạng bên trong có thể là IPv4 hoặc IPv6.', 'An IPsec tunnel to the firewall of another site. Both sides need the same encryption, and know each other by a shared key or a certificate. The ends and the networks inside may be IPv4 or IPv6.'],
    blocks: [
      {
        id: 'ike', label: ['Chính sách IKEv2', 'IKEv2 policy'], header: 'crypto ikev2 policy {n}', keys: [p('n', ['Số', 'Number'], 'number', '10')], editable: true,
        items: [
          value('enc', ['Mã hóa', 'Encryption'], 'encryption {alg}', [pick('alg', ['Mã hóa', 'Encryption'], ['aes-256', 'aes-192', 'aes', '3des'], 'aes')], { clear: 'encryption aes-256' }),
          value('int', ['Toàn vẹn', 'Integrity'], 'integrity {alg}', [pick('alg', ['Toàn vẹn', 'Integrity'], ['sha256', 'sha384', 'sha512', 'sha'], 'sha512')], { clear: 'integrity sha256' }),
          value('group', ['Nhóm Diffie-Hellman', 'Diffie-Hellman group'], 'group {n}', [pick('n', ['Nhóm', 'Group'], ['14', '19', '20', '21'], '19')], { clear: 'group 14' }),
          value('life', ['Thời hạn (giây)', 'Lifetime (seconds)'], 'lifetime seconds {n}', [p('n', ['Giây', 'Seconds'], 'number', '3600')], { clear: 'lifetime seconds 86400' }),
        ],
      },
      {
        id: 'esp', label: ['Gói mã hóa IPsec', 'IPsec proposal'], header: 'crypto ipsec ikev2 ipsec-proposal {name}', keys: [p('name', NAME, 'text', 'AES256')], editable: true,
        items: [
          value('enc', ['Mã hóa', 'Encryption'], 'protocol esp encryption {alg}', [pick('alg', ['Mã hóa', 'Encryption'], ['aes-256', 'aes-192', 'aes', '3des'], 'aes')], { clear: 'protocol esp encryption aes-256' }),
          value('int', ['Toàn vẹn', 'Integrity'], 'protocol esp integrity {alg}', [pick('alg', ['Toàn vẹn', 'Integrity'], ['sha256', 'sha384', 'sha512', 'sha'], 'sha256')], { clear: 'protocol esp integrity sha' }),
        ],
      },
      {
        id: 'peers', label: ['Đường hầm', 'Tunnels'],
        items: [
          list('groups', ['Tường lửa bên kia', 'Peers'], 'tunnel-group {peer} type ipsec-l2l', [p('peer', IP, 'text', '198.51.100.9', { pattern: ANY_IP })]),
          list('match', ['Lưu lượng đi vào đường hầm', 'Traffic for the tunnel'], 'crypto map {map} {seq} match address {acl}', [p('map', ['Crypto map', 'Crypto map'], 'text', 'VPN-MAP'), p('seq', ['Số', 'Number'], 'number', '10'), p('acl', ['Danh sách', 'List'], 'text', 'VPN-TRAFFIC', { suggest: (d) => [...policy(d).acls.keys()] })]),
          list('peer', ['Đầu bên kia', 'Far end'], 'crypto map {map} {seq} set peer {peers}', [p('map', ['Crypto map', 'Crypto map'], 'text', 'VPN-MAP'), p('seq', ['Số', 'Number'], 'number', '10'), p('peers', ['IP, rồi các IP dự phòng (cách nhau dấu cách)', 'Address, then backup addresses (separated by spaces)'], 'rest', '198.51.100.9 203.0.113.9', { pattern: `${ANY_IP}(?: ${ANY_IP})*` })], { replaces: true }),
          list('proposal', ['Gói mã hóa', 'Proposals'], 'crypto map {map} {seq} set ikev2 ipsec-proposal {names}', [p('map', ['Crypto map', 'Crypto map'], 'text', 'VPN-MAP'), p('seq', ['Số', 'Number'], 'number', '10'), p('names', ['Gói', 'Proposals'], 'rest', 'AES256')]),
          list('on', ['Dùng ở vùng', 'Used on zone'], 'crypto map {map} interface {zone}', [p('map', ['Crypto map', 'Crypto map'], 'text', 'VPN-MAP'), zone('zone', ZONE, 'outside')]),
          list('enable', ['Bật IKEv2 ở vùng', 'IKEv2 on zone'], 'crypto ikev2 enable {zone}', [zone('zone', ZONE, 'outside')]),
          flag('bypass', ['Lưu lượng VPN không cần chính sách riêng', 'VPN traffic skips the access policies'], 'no sysopt connection permit-vpn', { invert: true }),
        ],
      },
      {
        id: 'key', label: ['Xác thực với bên kia', 'Authentication with the peer'], header: 'tunnel-group {peer} ipsec-attributes', keys: [p('peer', IP, 'text', '198.51.100.9', { pattern: ANY_IP })], editable: true,
        items: [
          value('psk', ['Khóa chung (giống nhau ở hai bên)', 'Shared key (the same on both sides)'], 'ikev2 pre-shared-key {key}', [p('key', SECRET, 'secret', 'Branch-Key-1')], { clear: 'no ikev2 pre-shared-key' }),
          value('mine', ['Khóa riêng của bên này', 'Key of this side'], 'ikev2 local-authentication pre-shared-key {key}', [p('key', SECRET, 'secret', 'Branch-Key-A')], { clear: 'no ikev2 local-authentication pre-shared-key', hint: ['Dùng khi mỗi bên có khóa khác nhau.', 'For when each side has its own key.'] }),
          value('theirs', ['Khóa riêng của bên kia', 'Key of the other side'], 'ikev2 remote-authentication pre-shared-key {key}', [p('key', SECRET, 'secret', 'Branch-Key-B')], { clear: 'no ikev2 remote-authentication pre-shared-key' }),
          value('v1', ['Khóa IKEv1 (bên kia chưa có IKEv2)', 'IKEv1 key (peers without IKEv2)'], 'ikev1 pre-shared-key {key}', [p('key', SECRET, 'secret', 'Branch-Key-1')], { clear: 'no ikev1 pre-shared-key' }),
          value('cert', ['Chứng chỉ của bên này', 'Certificate of this side'], 'ikev2 local-authentication certificate {name}', [p('name', NAME, 'text', 'CONG-TY', { suggest: trustpoints })], { clear: 'no ikev2 local-authentication certificate' }),
          flag('certs', ['Bên kia phải đưa ra chứng chỉ do CA của mình ký', 'The other side must show a certificate signed by our authority'], 'ikev2 remote-authentication certificate'),
        ],
      },
    ],
  },
  {
    id: 'fw-access', group: 'policy', only: 'firewall', label: ['VPN cho nhân viên', 'VPN for users'], wizard: 'access',
    intro: ['Nhân viên ở nhà mở ứng dụng VPN trên PC, đăng nhập, và dùng mạng công ty qua TLS hoặc IKEv2/IPsec. Tài khoản nằm ở mục Mật khẩu và người dùng, hoặc trên RADIUS server.', 'People at home open the VPN app on a PC, log in, and use the company network over TLS or IKEv2/IPsec. Accounts are under Passwords and users, or on a RADIUS server.'],
    blocks: [
      {
        id: 'base', label: ['Dùng chung', 'Common'],
        items: [
          list('pools', ['Địa chỉ cấp cho người dùng', 'Addresses for the users'], 'ip local pool {name} {range} mask {mask}', [p('name', NAME, 'text', 'VPN-POOL'), p('range', ['Từ-đến', 'First-last'], 'text', '10.97.0.10-10.97.0.50', { pattern: '[\\d.]+-[\\d.]+' }), p('mask', MASK, 'mask', '255.255.255.0')], { replaces: true, clear: 'no ip local pool {name}' }),
          list('pools6', ['Địa chỉ IPv6 cấp cho người dùng', 'IPv6 addresses for the users'], 'ipv6 local pool {name} {first} {count}', [p('name', NAME, 'text', 'VPN-POOL6'), p('first', ['Địa chỉ đầu/độ dài', 'First address/length'], 'text', '2001:db8:97::10/64', { pattern: NET6 }), p('count', ['Số địa chỉ', 'How many'], 'number', '50')], { replaces: true, clear: 'no ipv6 local pool {name}' }),
          list('split', ['Mạng đi qua VPN (split tunnel)', 'Networks reached through the VPN (split tunnel)'], 'access-list {name} standard permit {net} {mask}', [p('name', ACL_NAME, 'text', 'SPLIT'), p('net', NET, 'ip', '10.99.0.0'), p('mask', MASK, 'mask', '255.255.255.0')]),
          list('policies', ['Chính sách nhóm', 'Group policies'], 'group-policy {name} internal', [p('name', NAME, 'text', 'STAFF')], { clear: 'no group-policy {name}' }),
          list('profiles', ['Hồ sơ kết nối', 'Connection profiles'], 'tunnel-group {name} type remote-access', [p('name', NAME, 'text', 'STAFF-VPN')], { clear: 'no tunnel-group {name}' }),
          list('dynamic', ['IKEv2: mã hóa cho máy nhân viên', 'IKEv2: encryption for user computers'], 'crypto dynamic-map {map} {seq} set ikev2 ipsec-proposal {names}', [p('map', ['Dynamic map', 'Dynamic map'], 'text', 'USERS'), p('seq', ['Số', 'Number'], 'number', '10'), p('names', ['Gói mã hóa', 'Proposals'], 'rest', 'AES256')], { replaces: true, clear: 'no crypto dynamic-map {map} {seq}' }),
          list('dynamicUse', ['IKEv2: gắn vào crypto map', 'IKEv2: attached to a crypto map'], 'crypto map {map} {seq} ipsec-isakmp dynamic {dyn}', [p('map', ['Crypto map', 'Crypto map'], 'text', 'VPN-MAP'), p('seq', ['Số', 'Number'], 'number', '65000'), p('dyn', ['Dynamic map', 'Dynamic map'], 'text', 'USERS', { suggest: (d) => [...(d as Firewall).vpn.dynamic.keys()] })]),
        ],
      },
      {
        id: 'web', label: ['Cổng VPN', 'VPN gateway'], header: 'webvpn', editable: true,
        items: [
          flag('on', ['Cho phép ứng dụng VPN kết nối', 'Let VPN clients connect'], 'anyconnect enable'),
          list('zones', ['Nhận kết nối ở vùng', 'Listen on zones'], 'enable {zone}', [zone('zone', ZONE, 'outside')]),
        ],
      },
      {
        id: 'policy', label: ['Chính sách của nhóm', 'Group policy'], header: 'group-policy {name} attributes', keys: [p('name', NAME, 'text', 'STAFF')], editable: true,
        items: [
          value('protocols', ['Kiểu kết nối được dùng', 'Allowed connections'], 'vpn-tunnel-protocol {names}', [pick('names', ['Kiểu', 'Type'], [['ikev2 ssl-client', ['TLS và IKEv2', 'TLS and IKEv2']], ['ikev2', ['Chỉ IKEv2/IPsec', 'Only IKEv2/IPsec']]])], { clear: 'no vpn-tunnel-protocol', hint: ['Để trống: chỉ TLS.', 'Empty: only TLS.'] }),
          value('splitMode', ['Lưu lượng nào đi qua VPN', 'What goes through the VPN'], 'split-tunnel-policy {mode}', [pick('mode', ['Chế độ', 'Mode'], [['tunnelspecified', ['Chỉ mạng công ty (split tunnel)', 'Only the company networks (split tunnel)']], ['tunnelall', ['Tất cả, kể cả Internet', 'Everything, Internet too']]])], { clear: 'split-tunnel-policy tunnelall' }),
          value('splitList', ['Danh sách mạng công ty', 'List of company networks'], 'split-tunnel-network-list value {acl}', [p('acl', ACL_NAME, 'text', 'SPLIT', { suggest: (d) => [...policy(d).acls.keys()] })], { clear: 'no split-tunnel-network-list' }),
          value('dns', ['DNS server', 'DNS servers'], 'dns-server value {a}[ {b}]', [p('a', ['Chính', 'First'], 'ip', '10.99.0.53'), p('b', ['Phụ', 'Second'], 'ip', '')], { clear: 'no dns-server' }),
          value('domain', ['Tên miền', 'Domain'], 'default-domain value {name}', [p('name', NAME, 'text', 'office.lab')], { clear: 'no default-domain' }),
          value('filter', ['Giới hạn truy cập theo danh sách', 'Limit access with'], 'vpn-filter value {acl}', [p('acl', ACL_NAME, 'text', 'INSIDE-IN', { suggest: (d) => [...policy(d).acls.keys()] })], { clear: 'no vpn-filter' }),
          value('logins', ['Số kết nối cùng lúc mỗi người', 'Connections per user'], 'vpn-simultaneous-logins {n}', [p('n', ['Kết nối', 'Connections'], 'number', '1')], { clear: 'vpn-simultaneous-logins 3' }),
          value('idle', ['Ngắt khi rảnh (phút, hoặc none)', 'Disconnect when idle (minutes, or none)'], 'vpn-idle-timeout {n}', [p('n', ['Phút', 'Minutes'], 'text', '60', { pattern: '\\d+|none' })], { clear: 'vpn-idle-timeout 30' }),
          value('banner', ['Lời chào khi vào', 'Welcome text'], 'banner value {text}', [p('text', ['Nội dung', 'Text'], 'rest', 'Company network. Activity is logged.')], { clear: 'no banner' }),
        ],
      },
      {
        id: 'general', label: ['Cài đặt hồ sơ', 'Profile settings'], header: 'tunnel-group {name} general-attributes', keys: [p('name', NAME, 'text', 'STAFF-VPN')], editable: true,
        items: [
          value('pool', ['Pool địa chỉ', 'Address pool'], 'address-pool {name}', [p('name', NAME, 'text', 'VPN-POOL', { suggest: (d) => [...(d as Firewall).pools.values()].filter((x) => !x.six).map((x) => x.name) })], { clear: 'no address-pool' }),
          value('pool6', ['Pool địa chỉ IPv6', 'IPv6 address pool'], 'ipv6-address-pool {name}', [p('name', NAME, 'text', 'VPN-POOL6', { suggest: (d) => [...(d as Firewall).pools.values()].filter((x) => x.six).map((x) => x.name) })], { clear: 'no ipv6-address-pool' }),
          value('policy', ['Chính sách nhóm', 'Group policy'], 'default-group-policy {name}', [p('name', NAME, 'text', 'STAFF', { suggest: (d) => [...(d as Firewall).users.policies.keys()] })], { clear: 'no default-group-policy' }),
          value('servers', ['Xác thực bằng nhóm server (RADIUS)', 'Log in with a server group (RADIUS)'], 'authentication-server-group {name}[ {fallback}]', [p('name', NAME, 'text', 'radius'), { key: 'fallback', label: ['Khi server không trả lời', 'When it does not answer'], kind: 'select', options: [['', ['Từ chối', 'Refuse']], ['LOCAL', ['Dùng tài khoản trên tường lửa', 'Use local accounts']]], example: 'LOCAL' }], { clear: 'no authentication-server-group' }),
        ],
      },
      {
        id: 'ike', label: ['IKEv2 của hồ sơ', 'IKEv2 of the profile'], header: 'tunnel-group {name} ipsec-attributes', keys: [p('name', NAME, 'text', 'STAFF-VPN', { pattern: '(?!\\d+\\.\\d+\\.)\\S+' })], editable: true,
        items: [
          flag('eap', ['Người dùng đăng nhập bằng tên và mật khẩu (EAP)', 'Users log in with a name and password (EAP)'], 'ikev2 remote-authentication eap query-identity'),
          value('key', ['Khóa chung của nhóm (nhập trên PC)', 'Pre-shared key of the group (entered on the PC)'], 'ikev2 local-authentication pre-shared-key {key}', [p('key', SECRET, 'secret', 'Group-Key-1')], { clear: 'no ikev2 local-authentication pre-shared-key' }),
          value('cert', ['Hoặc chứng chỉ của tường lửa', 'Or the certificate of the firewall'], 'ikev2 local-authentication certificate {name}', [p('name', NAME, 'text', 'CONG-TY', { suggest: trustpoints })], { clear: 'no ikev2 local-authentication certificate' }),
        ],
      },
      {
        id: 'portal', label: ['Tên nhóm người dùng chọn', 'Names users pick'], header: 'tunnel-group {name} webvpn-attributes', keys: [p('name', NAME, 'text', 'STAFF-VPN')], editable: true,
        items: [
          list('aliases', ['Tên hiển thị', 'Displayed names'], 'group-alias {name} enable', [p('name', NAME, 'text', 'Staff')]),
          value('proof', ['Người dùng chứng minh bằng', 'Users prove who they are with'], 'authentication {how}', [pick('how', ['Cách', 'How'], [['certificate', ['Chứng chỉ trên máy', 'A certificate on the computer']], ['aaa certificate', ['Cả mật khẩu lẫn chứng chỉ', 'Password and certificate']]])], { clear: 'no authentication', hint: ['Để trống: tên và mật khẩu.', 'Empty: name and password.'] }),
        ],
      },
    ],
  },
  {
    id: 'fw-failover', group: 'policy', only: 'firewall', label: ['Cặp dự phòng (HA)', 'High availability'],
    intro: ['Hai tường lửa nối với nhau bằng một dây riêng. Máy chính chạy, máy phụ chép cấu hình và kết nối, và thay thế khi máy chính hỏng.', 'Two firewalls joined by a cable of their own. One is active; the other copies its configuration and connections and takes over when it fails.'],
    blocks: [{
      id: 'ha', label: ['Dự phòng', 'Failover'],
      items: [
        value('unit', ['Vai trò của máy này', 'This unit'], 'failover lan unit {unit}', [pick('unit', ['Vai trò', 'Role'], [['primary', ['Chính (primary)', 'Primary']], ['secondary', ['Phụ (secondary)', 'Secondary']]])]),
        value('link', ['Dây nối giữa hai máy', 'Link between the units'], 'failover lan interface {name} {iface}', [p('name', NAME, 'text', 'HA'), p('iface', IFACE, 'interface', 'GigabitEthernet0/7', { pattern: IFACE_PATTERN })]),
        value('ip', ['Địa chỉ trên dây nối', 'Addresses on the link'], 'failover interface ip {name} {ip} {mask} standby {stby}', [p('name', NAME, 'text', 'HA'), p('ip', ['Máy đang chạy', 'Active'], 'ip', '169.254.1.1'), p('mask', MASK, 'mask', '255.255.255.252'), p('stby', ['Máy dự phòng', 'Standby'], 'ip', '169.254.1.2')]),
        list('ignore', ['Vùng không dùng để xét hỏng', 'Zones that do not count as a failure'], 'no monitor-interface {zone}', [zone()]),
        flag('on', ['Bật dự phòng', 'Failover on'], 'failover'),
      ],
    }],
  },
  {
    id: 'fw-static', group: 'routing', only: 'firewall', label: ['Route tĩnh', 'Static routes'],
    intro: ['Route có số theo dõi (track) chỉ dùng khi đường đó còn sống. Xem mục Theo dõi đường truyền.', 'A route with a track number is used only while its line is alive. See Line monitoring.'],
    blocks: [{ id: 'static', label: ['Route tĩnh', 'Static routes'], items: [list('routes', ['IPv4', 'IPv4'], 'route {zone} {net} {mask} {hop} {ad}[ track {track}]', [zone('zone', ZONE, 'outside'), p('net', NET, 'ip', '0.0.0.0'), p('mask', MASK, 'mask', '0.0.0.0'), p('hop', ['Next hop', 'Next hop'], 'ip', '10.99.0.9'), p('ad', ['AD', 'AD'], 'number', '1'), p('track', ['Theo dõi', 'Track'], 'number', '')]),
      list('routes6', ['IPv6', 'IPv6'], 'ipv6 route {zone} {net} {hop} {ad}', [zone('zone', ZONE, 'outside'), p('net', NET, 'text', '::/0', { pattern: NET6 }), p('hop', ['Next hop', 'Next hop'], 'text', '2001:db8:99::9', { pattern: ANY_IP }), p('ad', ['AD', 'AD'], 'number', '1')])] }],
  },
  pkiSection('ca', 'firewall'),
  trackSection('fw-track', 'firewall', 'sla monitor', 'rtr'),
  {
    id: 'fw-mgmt', group: 'security', only: 'firewall', label: ['Ai được quản trị', 'Management access'],
    intro: ['Chỉ những địa chỉ ở đây mới vào được CLI hoặc trang web của tường lửa. Không có quy tắc ping thì mọi máy cùng vùng ping được.', 'Only these addresses reach the CLI or the web page of the firewall. Without ping rules, every host in the zone may ping it.'],
    blocks: [{
      id: 'mgmt', label: ['Quản trị', 'Management'],
      items: [
        list('hosts', ['Được đăng nhập', 'May log in'], '{service} {net} {mask} {zone}', [pick('service', ['Dịch vụ', 'Service'], ['ssh', 'http', 'telnet']), p('net', NET, 'ip', '10.99.0.0'), p('mask', MASK, 'mask', '255.255.255.0'), zone()]),
        list('icmp', ['Được ping tường lửa', 'May ping the firewall'], 'icmp {action} {src} {zone}', [pick('action', ['Xử lý', 'Action'], ['permit', 'deny']), p('src', ['Nguồn', 'Source'], 'text', 'any', { pattern: '(?:any|host \\S+|\\d[\\d.]* \\d[\\d.]*)' }), zone()]),
        list('hosts6', ['Được đăng nhập qua IPv6', 'May log in over IPv6'], '{service} {net} {zone}', [pick('service', ['Dịch vụ', 'Service'], ['ssh', 'http', 'telnet']), p('net', NET, 'text', '2001:db8:99::/64', { pattern: NET6 }), zone()]),
        list('icmp6', ['Được ping tường lửa qua IPv6', 'May ping the firewall over IPv6'], 'ipv6 icmp {action} {src} {zone}', [pick('action', ['Xử lý', 'Action'], ['permit', 'deny']), p('src', ['Nguồn', 'Source'], 'text', 'any', { pattern: `(?:any|host \\S+|${NET6})` }), zone()]),
      ],
    }],
  },
  ...FIREWALL_OPS_SECTIONS,
];

/** Forms a firewall shares with routers, and the fields it does not have. */
export const SHARED_WITH_FIREWALL: Record<string, string[]> = {
  hours: [],
  ospf: ['networks'], eigrp: [], rip: [], bgp: ['vpnv4', 'vrfs'], policy: ['matchAcl'], dhcp: [], dns: [], ntp: [], logging: [], snmp: [], users: [], access: ['acl', 'acl6'], aaa: ['ppp'], system: ['restconf', 'netconf', 'http', 'https'],
};

