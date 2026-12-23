/** More forms only a firewall has: addresses for the office, application policies, administrators, logging, IKEv1 and route-based VPN. */
import { IP, MASK, NAME, NAME_IF, PRIO, SECRET, flag, list, p, pick, value } from './fields';
import type { IosDevice } from '@ccna-sim/engine';
import type { Item, Label, Param } from './model';
import type { Section } from './schema';

const zones = (d: IosDevice): string[] => d.interfaces.flatMap((i) => (i.nameif ? [i.nameif] : []));
const ZONE = (example = 'inside'): Param => p('zone', ['Vùng', 'Zone'], 'text', example, { pattern: '[\\w.-]+', suggest: zones });
const N = (label: Label, example: string): Param => p('n', label, 'number', example);
const SEC: Label = ['Giây', 'Seconds'];
const LEVELS = ['emergencies', 'alerts', 'critical', 'errors', 'warnings', 'notifications', 'informational', 'debugging'];
const CMAP: Param[] = [p('map', ['Crypto map', 'Crypto map'], 'text', 'VPN-MAP'), p('seq', ['Số', 'Number'], 'number', '10')];

/** OSPF and EIGRP on an interface, in the words of a firewall. */
export const inFirewallWords = (items: Item[]): Item[] =>
  items.map((i) => {
    if (i.type === 'nested') return i;
    const say = (line: string) => line.replace(/^(no )?ip (ospf|hello-interval|hold-time|summary-address|prefix-list|domain-name|community-list)\b/, '$1$2');
    return { ...i, line: say(i.line), ...('clear' in i && i.clear ? { clear: say(i.clear) } : {}) } as Item;
  });

export const ZONE_EXTRAS: Item[] = [
  value('pbr', ['Định tuyến theo chính sách (route map)', 'Policy routing (route map)'], 'policy-route route-map {map}', [p('map', ['Route map', 'Route map'], 'text', 'CHIA-DUONG')], { clear: 'no policy-route route-map' }),
];

export const FIREWALL_OPS_SECTIONS: Section[] = [
  {
    id: 'fw-dhcp', group: 'services', only: 'firewall', label: ['DHCP cho từng vùng', 'DHCP per zone'],
    intro: ['Tường lửa cấp địa chỉ cho máy trong một vùng, hoặc chuyển câu hỏi tới DHCP server ở vùng khác. Mỗi máy chỉ làm một trong hai.', 'The firewall hands out addresses in a zone, or passes the question on to a server in another zone. It does one or the other.'],
    blocks: [{
      id: 'dhcp', label: ['DHCP', 'DHCP'], items: [
        list('ranges', ['Dải địa chỉ', 'Address ranges'], 'dhcpd address {range} {zone}', [p('range', ['Từ-đến', 'From-to'], 'text', '10.99.0.100-10.99.0.200'), ZONE()], { clear: 'no dhcpd address {range} {zone}' }),
        list('on', ['Cấp địa chỉ ở vùng', 'Serve these zones'], 'dhcpd enable {zone}', [ZONE()]),
        value('dns', ['DNS', 'DNS'], 'dhcpd dns {a}[ {b}]', [p('a', ['Chính', 'First'], 'ip', '8.8.8.8'), p('b', ['Phụ', 'Second'], 'ip', '1.1.1.1')], { clear: 'no dhcpd dns' }),
        value('domain', ['Tên miền', 'Domain'], 'dhcpd domain {name}', [p('name', NAME, 'text', 'office.lab')], { clear: 'no dhcpd domain' }),
        value('lease', ['Thời gian thuê', 'Lease'], 'dhcpd lease {n}', [N(SEC, '7200')], { clear: 'no dhcpd lease' }),
        list('servers', ['Chuyển tới DHCP server', 'Relay to servers'], 'dhcprelay server {ip} {zone}', [p('ip', IP, 'ip', '10.98.0.5'), ZONE('outside')]),
        list('relay', ['Chuyển câu hỏi từ vùng', 'Relay from zones'], 'dhcprelay enable {zone}', [ZONE()]),
      ],
    }],
  },
  {
    id: 'fw-mpf', group: 'policy', only: 'firewall', label: ['Chính sách theo ứng dụng (MPF)', 'Service policies (MPF)'],
    intro: ['Chọn lưu lượng bằng class map, rồi ưu tiên, giới hạn tốc độ hoặc giới hạn kết nối trong policy map, rồi áp vào vùng.', 'Pick traffic with a class map, then prioritize, police or limit it in a policy map, then apply that to a zone.'],
    blocks: [
      {
        id: 'class', label: ['Class map', 'Class map'], header: 'class-map {name}', keys: [p('name', NAME, 'text', 'THOAI', { pattern: '(?!type )\\S+' })], editable: true, items: [
          value('what', ['Lưu lượng', 'Traffic'], 'match {what}', [p('what', ['Khớp', 'Match'], 'rest', 'port tcp eq www')], { hint: ['Ví dụ: port tcp eq 443, access-list THOAI, any, dscp ef.', 'For example: port tcp eq 443, access-list VOICE, any, dscp ef.'] }),
        ],
      },
      {
        id: 'policy', label: ['Policy map', 'Policy map'], header: 'policy-map {name}', keys: [p('name', NAME, 'text', 'RA-NGOAI', { pattern: '(?!type |global_policy$)\\S+' })], editable: true, items: [{
          type: 'nested', id: 'rules', label: ['Xử lý từng loại', 'Per class'],
          block: {
            id: 'rules', label: ['Class', 'Class'], header: 'class {name}', keys: [p('name', ['Class map', 'Class map'], 'text', 'THOAI')], editable: true, items: [
              flag('priority', ['Đi trước (hàng đợi ưu tiên)', 'Goes first (priority queue)'], 'priority'),
              value('connMax', ['Số kết nối tối đa', 'Most connections'], 'set connection conn-max {n}', [N(['Kết nối', 'Connections'], '1000')], { clear: 'no set connection conn-max' }),
              value('half', ['Kết nối nửa mở tối đa', 'Most half-open connections'], 'set connection embryonic-conn-max {n}', [N(['Kết nối', 'Connections'], '100')], { clear: 'no set connection embryonic-conn-max' }),
              value('perHost', ['Kết nối tối đa mỗi máy', 'Most per host'], 'set connection per-client-max {n}', [N(['Kết nối', 'Connections'], '50')], { clear: 'no set connection per-client-max' }),
              value('police', ['Giới hạn tốc độ (bit/s)', 'Rate limit (bit/s)'], 'police {dir} {rate}[ {burst}]', [pick('dir', ['Chiều', 'Direction'], ['output', 'input']), p('rate', ['bit/s', 'bit/s'], 'number', '5000000'), p('burst', ['Dồn (byte)', 'Burst (bytes)'], 'number', '156250')], { clear: 'no police output' }),
              flag('bypass', ['Không theo dõi trạng thái TCP (đường đi và về khác nhau)', 'No TCP state (paths differ each way)'], 'set connection advanced-options tcp-state-bypass'),
            ],
          },
        }],
      },
      {
        id: 'use', label: ['Áp dụng', 'Apply'], items: [
          list('zones', ['Áp vào vùng', 'On zones'], 'service-policy {name} interface {zone}', [p('name', ['Policy map', 'Policy map'], 'text', 'RA-NGOAI'), ZONE('outside')]),
          list('queues', ['Có hàng đợi ưu tiên', 'Priority queue on'], 'priority-queue {zone}', [ZONE('outside')]),
        ],
      },
    ],
  },
  {
    id: 'fw-protect', group: 'policy', only: 'firewall', label: ['Chống giả mạo và đi vòng', 'Anti-spoofing and hairpins'],
    blocks: [{
      id: 'all', label: ['Cả tường lửa', 'Whole firewall'], items: [
        list('rpf', ['Chặn địa chỉ nguồn giả ở vùng (uRPF)', 'Drop forged sources on zones (uRPF)'], 'ip verify reverse-path interface {zone}', [ZONE('outside')]),
        flag('inter', ['Cho hai vùng cùng mức tin cậy nói chuyện', 'Zones of equal trust may talk'], 'same-security-traffic permit inter-interface'),
        flag('intra', ['Cho gói ra lại đúng cổng đã vào (hairpin)', 'Traffic may leave where it came in (hairpin)'], 'same-security-traffic permit intra-interface'),
        list('arp', ['ARP tĩnh', 'Static ARP'], 'arp {zone} {ip} {mac}', [ZONE(), p('ip', IP, 'ip', '10.99.0.50'), p('mac', ['MAC', 'MAC'], 'text', '0011.2233.4455')]),
        list('mtu', ['MTU', 'MTU'], 'mtu {zone} {n}', [ZONE(), N(['Byte', 'Bytes'], '1400')], { clear: 'no mtu {zone}' }),
      ],
    }],
  },
  {
    id: 'fw-ikev1', group: 'policy', only: 'firewall', label: ['VPN với thiết bị cũ (IKEv1)', 'VPN with older devices (IKEv1)'],
    intro: ['Dùng khi bên kia chưa có IKEv2. Đường hầm, danh sách lưu lượng và khóa IKEv1 khai báo ở mục VPN site-to-site.', 'For peers without IKEv2. The tunnel, its traffic and its IKEv1 key are under Site-to-site VPN.'],
    blocks: [
      {
        id: 'phase1', label: ['Pha 1', 'Phase 1'], header: 'crypto ikev1 policy {n}', keys: [N(PRIO, '10')], editable: true, items: [
          value('enc', ['Mã hóa', 'Encryption'], 'encryption {alg}', [pick('alg', ['Mã hóa', 'Encryption'], ['aes-256', 'aes-192', 'aes', '3des'], 'aes')], { clear: 'encryption aes-256' }),
          value('group', ['Nhóm Diffie-Hellman', 'Diffie-Hellman group'], 'group {n}', [pick('n', ['Nhóm', 'Group'], ['14', '5', '2'], '5')], { clear: 'group 14' }),
          value('life', ['Thời hạn (giây)', 'Lifetime (seconds)'], 'lifetime {n}', [N(SEC, '3600')], { clear: 'lifetime 86400' }),
        ],
      },
      {
        id: 'rest', label: ['Pha 2 và nơi dùng', 'Phase 2 and where it is used'], items: [
          list('sets', ['Transform set', 'Transform sets'], 'crypto ipsec ikev1 transform-set {name} {enc} {hash}', [p('name', NAME, 'text', 'CU'), pick('enc', ['Mã hóa', 'Encryption'], ['esp-aes-256', 'esp-aes-192', 'esp-aes', 'esp-3des']), pick('hash', ['Toàn vẹn', 'Integrity'], ['esp-sha-hmac', 'esp-md5-hmac'])], { clear: 'no crypto ipsec ikev1 transform-set {name}' }),
          list('use', ['Dùng trong crypto map', 'Used in crypto maps'], 'crypto map {map} {seq} set ikev1 transform-set {names}', [...CMAP, p('names', ['Transform set', 'Transform sets'], 'rest', 'CU')], { clear: 'no crypto map {map} {seq} set ikev1 transform-set' }),
          list('enable', ['Bật IKEv1 ở vùng', 'IKEv1 on zones'], 'crypto ikev1 enable {zone}', [ZONE('outside')]),
        ],
      },
    ],
  },
  {
    id: 'fw-vti', group: 'policy', only: 'firewall', label: ['VPN theo định tuyến (VTI)', 'Route-based VPN (VTI)'],
    intro: ['Đường hầm là một cổng có địa chỉ, nên route tĩnh hoặc BGP quyết định gói nào đi vào. Không cần danh sách lưu lượng.', 'The tunnel is an interface with an address, so static routes or BGP decide what goes in. No traffic list is needed.'],
    blocks: [
      {
        id: 'profile', label: ['IPsec profile', 'IPsec profile'], header: 'crypto ipsec profile {name}', keys: [p('name', NAME, 'text', 'DUONG-HAM')], editable: true, items: [
          value('v2', ['Gói mã hóa IKEv2', 'IKEv2 proposal'], 'set ikev2 ipsec-proposal {name}', [p('name', NAME, 'text', 'AES256')], { clear: 'no set ikev2 ipsec-proposal' }),
          value('v1', ['Transform set IKEv1', 'IKEv1 transform set'], 'set ikev1 transform-set {name}', [p('name', NAME, 'text', 'CU')], { clear: 'no set ikev1 transform-set' }),
        ],
      },
      {
        id: 'tunnel', label: ['Cổng tunnel', 'Tunnel interface'], header: 'interface {name}', keys: [NAME_IF('Tunnel1', 'Tunnel\\d+')], editable: true, items: [
          value('nameif', ['Tên vùng', 'Zone name'], 'nameif {zone}', [ZONE('chi-nhanh')], { clear: 'no nameif' }),
          value('ip', ['Địa chỉ trong đường hầm', 'Address in the tunnel'], 'ip address {ip} {mask}', [p('ip', IP, 'ip', '10.200.0.1'), p('mask', MASK, 'mask', '255.255.255.252')], { clear: 'no ip address' }),
          value('source', ['Đi ra từ vùng', 'Leaves from zone'], 'tunnel source interface {zone}', [ZONE('outside')], { clear: 'no tunnel source' }),
          value('to', ['Đầu bên kia', 'Far end'], 'tunnel destination {ip}', [p('ip', IP, 'ip', '198.51.100.9')], { clear: 'no tunnel destination' }),
          flag('mode', ['Chế độ IPsec', 'IPsec mode'], 'tunnel mode ipsec ipv4'),
          value('profile', ['IPsec profile', 'IPsec profile'], 'tunnel protection ipsec profile {name}', [p('name', NAME, 'text', 'DUONG-HAM')], { clear: 'no tunnel protection ipsec profile' }),
        ],
      },
    ],
  },
  {
    id: 'fw-aaa', group: 'security', only: 'firewall', label: ['Đăng nhập quản trị (AAA)', 'Administrator login (AAA)'],
    intro: ['Kiểm tra người quản trị bằng TACACS+ hoặc RADIUS. Luôn để LOCAL ở cuối để còn vào được khi server hỏng.', 'Check administrators with TACACS+ or RADIUS. Keep LOCAL last, so that you still get in when the server is down.'],
    blocks: [
      { id: 'groups', label: ['Nhóm server', 'Server groups'], items: [list('groups', ['Nhóm', 'Groups'], 'aaa-server {name} protocol {proto}', [p('name', NAME, 'text', 'QUAN-TRI'), pick('proto', ['Giao thức', 'Protocol'], ['tacacs+', 'radius'])], { clear: 'no aaa-server {name} protocol {proto}' })] },
      {
        id: 'server', label: ['Server', 'Server'], header: 'aaa-server {name} ({zone}) host {ip}', keys: [p('name', ['Nhóm', 'Group'], 'text', 'QUAN-TRI'), p('zone', ['Vùng', 'Zone'], 'text', 'inside', { pattern: '[\\w.-]+', suggest: zones }), p('ip', IP, 'ip', '10.99.0.6')], editable: true, items: [
          value('key', ['Khóa chung với server', 'Key shared with the server'], 'key {key}', [p('key', SECRET, 'secret', 'Lab-Key-1')], { clear: 'no key' }),
        ],
      },
      {
        id: 'use', label: ['Dùng cho', 'Used for'], items: [
          list('login', ['Đăng nhập', 'Logins'], 'aaa authentication {how} console {servers}', [pick('how', ['Đường vào', 'Access'], [['ssh', ['SSH', 'SSH']], ['http', ['Trang web', 'Web page']], ['telnet', ['Telnet', 'Telnet']], ['serial', ['Cổng console', 'Console port']], ['enable', ['Lệnh enable', 'The enable command']]]), p('servers', ['Nhóm, rồi LOCAL', 'Group, then LOCAL'], 'rest', 'LOCAL')], { clear: 'no aaa authentication {how} console' }),
          list('account', ['Ghi lại phiên', 'Log sessions'], 'aaa accounting {how} console {group}', [pick('how', ['Đường vào', 'Access'], ['ssh', 'telnet', 'serial', 'enable']), p('group', ['Nhóm', 'Group'], 'text', 'QUAN-TRI')]),
          value('lock', ['Khóa tài khoản sau số lần sai', 'Lock an account after wrong tries'], 'aaa local authentication attempts max-fail {n}', [N(['Lần', 'Tries'], '5')], { clear: 'no aaa local authentication attempts max-fail' }),
        ],
      },
    ],
  },
  {
    id: 'fw-log', group: 'services', only: 'firewall', label: ['Nhật ký gửi đi, NetFlow', 'Log export, NetFlow'],
    blocks: [{
      id: 'log', label: ['Nhật ký', 'Log'], items: [
        flag('on', ['Ghi nhật ký', 'Logging'], 'logging enable'),
        flag('time', ['Ghi giờ trước mỗi dòng', 'Time before each message'], 'logging timestamp'),
        value('trap', ['Gửi syslog từ mức', 'Send syslog from level'], 'logging trap {level}', [pick('level', ['Mức', 'Level'], LEVELS, 'warnings')], { clear: 'no logging trap' }),
        list('hosts', ['Syslog server', 'Syslog servers'], 'logging host {zone} {ip}', [ZONE(), p('ip', IP, 'ip', '10.99.0.9')]),
        list('mute', ['Bỏ thông báo số', 'Leave out messages'], 'no logging message {id}', [p('id', ['Số', 'Number'], 'number', '302013')], { clear: 'logging message {id}' }),
        list('flow', ['Gửi NetFlow tới', 'Send NetFlow to'], 'flow-export destination {zone} {ip} {port}', [ZONE(), p('ip', IP, 'ip', '10.99.0.9'), p('port', ['Cổng UDP', 'UDP port'], 'number', '2055')]),
        flag('web', ['Trang web quản trị (HTTPS)', 'Management web page (HTTPS)'], 'http server enable'),
      ],
    }],
  },
];
