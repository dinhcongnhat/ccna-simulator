/**
 * Forms for what an enterprise network adds to the basics: policy routing, DMVPN, NetFlow, change tracking, 802.1X,
 * MST, private VLANs and so on. `EXTRAS` puts settings into forms that exist already; `ENTERPRISE_SECTIONS` are new ones.
 */
import { IFACE, IFACE_PATTERN, IP, MASK, NAME, NAME_IF, NET, PRIO, V6, VLANS, flag, list, p, pick, value } from './fields';
import type { Item, Label, Param } from './model';
import type { DeviceClass, Section } from './schema';

const SEC: Label = ['Giây', 'Seconds'];
const ACL_NAME: Label = ['ACL', 'ACL'];
const DIR = pick('dir', ['Chiều', 'Direction'], ['in', 'out']);
const PEER_IP = p('ip', ['Láng giềng hoặc nhóm', 'Neighbor or group'], 'text', '10.99.0.2');
const PORT = (example = 'GigabitEthernet0/0'): Param => p('iface', IFACE, 'interface', example, { pattern: IFACE_PATTERN });
const V6_ADDR = (example: string): Param => p('ip', ['Địa chỉ IPv6', 'IPv6 address'], 'text', example, { pattern: V6 });
const GROUP6 = p('group', ['Nhóm multicast IPv6', 'IPv6 multicast group'], 'text', 'FF0E::1', { pattern: V6 });
const TRACK = p('track', ['Số track', 'Track'], 'number', '1');
const METHODS = p('methods', ['Cách, theo thứ tự', 'Methods, in order'], 'rest', 'group tacacs+ local');
const optional = (key: string, label: Label, on: string, off: Label, yes: Label): Param => ({ key, label, kind: 'select', options: [['', off], [on, yes]], example: '' });

/** Settings of every Layer 3 interface. */
const L3_IF: Item[] = [
  value('pbr', ['Định tuyến theo chính sách (route map)', 'Policy routing (route map)'], 'ip policy route-map {map}', [p('map', ['Route map', 'Route map'], 'text', 'CHIA-DUONG')], { hint: ['Gói vào cổng này đi theo route map thay vì bảng định tuyến.', 'Packets that come in here follow the route map, not the routing table.'] }),
  value('urpf', ['Chặn địa chỉ nguồn giả (uRPF)', 'Drop forged sources (uRPF)'], 'ip verify unicast source reachable-via {how}', [pick('how', ['Kiểu', 'Mode'], [['rx', ['Chặt: đường về phải qua chính cổng này', 'Strict: the way back is this interface']], ['any', ['Lỏng: chỉ cần có đường về', 'Loose: any way back']]])], { clear: 'no ip verify unicast source' }),
  value('bfd', ['BFD: phát hiện đứt đường nhanh', 'BFD: fast failure detection'], 'bfd interval {tx} min_rx {rx} multiplier {n}', [p('tx', ['Gửi mỗi (ms)', 'Send every (ms)'], 'number', '300'), p('rx', ['Nhận mỗi (ms)', 'Receive every (ms)'], 'number', '300'), p('n', ['Mất mấy gói thì báo', 'Missed packets'], 'number', '3')], { clear: 'no bfd interval' }),
  value('pim6Dr', ['Multicast IPv6: ưu tiên làm DR', 'IPv6 multicast: DR priority'], 'ipv6 pim dr-priority {n}', [p('n', PRIO, 'number', '10')], { clear: 'no ipv6 pim dr-priority' }),
  flag('pim6', ['Multicast IPv6: chạy PIM trên cổng', 'IPv6 multicast: PIM on this interface'], 'no ipv6 pim', { invert: true }),
  list('mldJoin', ['MLD: thiết bị tự tham gia nhóm IPv6', 'MLD: the device itself joins'], 'ipv6 mld join-group {group}', [GROUP6]),
  list('mldStatic', ['MLD: luôn gửi nhóm ra cổng này', 'MLD: always send the group here'], 'ipv6 mld static-group {group}', [GROUP6]),
  value('mldLimit', ['MLD: số nhóm tối đa', 'MLD: most groups'], 'ipv6 mld limit {n}', [p('n', ['Số nhóm', 'Groups'], 'number', '50')], { clear: 'no ipv6 mld limit' }),
];

const FLOW_IF = list('flowMon', ['NetFlow: ghi luồng qua cổng', 'NetFlow: record traffic here'], 'ip flow monitor {mon} {way}', [p('mon', ['Flow monitor', 'Flow monitor'], 'text', 'GIAM-SAT'), pick('way', ['Chiều', 'Direction'], ['input', 'output'])]);

const NHRP: Item[] = [
  value('nhrpId', ['DMVPN: mã mạng NHRP', 'DMVPN: NHRP network ID'], 'ip nhrp network-id {n}', [p('n', ['Mã', 'ID'], 'number', '1')], { clear: 'no ip nhrp network-id', hint: ['Tunnel nhiều điểm: các chi nhánh tự tìm địa chỉ thật của nhau qua trụ sở.', 'Multipoint tunnel: branches find each other\'s real address through the hub.'] }),
  value('nhrpKey', ['DMVPN: khóa NHRP', 'DMVPN: NHRP key'], 'ip nhrp authentication {key}', [p('key', ['Khóa (tối đa 8 ký tự)', 'Key (8 characters at most)'], 'text', 'DMVPN1')], { clear: 'no ip nhrp authentication' }),
  list('nhrpMap', ['DMVPN: địa chỉ thật của tunnel', 'DMVPN: real address of a tunnel address'], 'ip nhrp map {ip} {real}', [p('ip', ['Địa chỉ tunnel', 'Tunnel address'], 'ip', '10.200.0.1'), p('real', ['Địa chỉ thật', 'Real address'], 'ip', '203.0.113.1')]),
  list('nhrpMcast', ['DMVPN: gửi multicast tới (cho OSPF, EIGRP)', 'DMVPN: send multicast to (for OSPF, EIGRP)'], 'ip nhrp map multicast {to}', [p('to', ['Địa chỉ thật, hoặc dynamic ở trụ sở', 'Real address, or dynamic on the hub'], 'text', 'dynamic')]),
  list('nhrpNhs', ['DMVPN: trụ sở (next-hop server)', 'DMVPN: hub (next-hop server)'], 'ip nhrp nhs {ip}', [p('ip', ['Địa chỉ tunnel', 'Tunnel address'], 'ip', '10.200.0.1')]),
  value('nhrpHold', ['DMVPN: giữ đăng ký', 'DMVPN: registration holds'], 'ip nhrp holdtime {n}', [p('n', SEC, 'number', '300')], { clear: 'no ip nhrp holdtime' }),
  flag('nhrpRedirect', ['DMVPN: trụ sở chỉ đường tắt giữa các chi nhánh (phase 3)', 'DMVPN: the hub points out shortcuts (phase 3)'], 'ip nhrp redirect'),
  flag('nhrpShortcut', ['DMVPN: chi nhánh đi đường tắt (phase 3)', 'DMVPN: the branch takes shortcuts (phase 3)'], 'ip nhrp shortcut'),
];

const SWITCH_PORT: Item[] = [
  flag('protected', ['Không nói chuyện với cổng protected khác', 'Not to other protected ports'], 'switchport protected'),
  list('block', ['Không gửi ra khung tới MAC chưa biết', 'Do not send frames for unknown addresses'], 'switchport block {what}', [pick('what', ['Loại', 'Kind'], ['unicast', 'multicast'])]),
  value('backup', ['Đường dự phòng (Flex Links)', 'Backup link (Flex Links)'], 'switchport backup interface {iface}', [PORT('GigabitEthernet0/6')], { clear: 'no switchport backup interface' }),
  value('pvHost', ['Private VLAN: máy trạm', 'Private VLAN: host'], 'switchport private-vlan host-association {main} {second}', [p('main', ['VLAN chính', 'Primary VLAN'], 'number', '100'), p('second', ['VLAN phụ', 'Secondary VLAN'], 'number', '101')], { clear: 'no switchport private-vlan host-association', hint: ['Khai báo loại VLAN ở mục VLAN trước.', 'Set the kind of each VLAN under VLANs first.'] }),
  value('pvUp', ['Private VLAN: cổng lên gateway (promiscuous)', 'Private VLAN: to the gateway (promiscuous)'], 'switchport private-vlan mapping {main} {second}', [p('main', ['VLAN chính', 'Primary VLAN'], 'number', '100'), p('second', ['VLAN phụ', 'Secondary VLANs'], 'text', '101,102', { pattern: VLANS })], { clear: 'no switchport private-vlan mapping' }),
  value('dot1x', ['802.1X: cổng phải đăng nhập', '802.1X: the port needs a login'], 'authentication port-control {how}', [pick('how', ['Cách', 'How'], [['auto', ['Đăng nhập mới vào được mạng', 'Only after a login']], ['force-unauthorized', ['Luôn đóng', 'Always closed']]])], { clear: 'no authentication port-control' }),
  flag('dot1xPae', ['802.1X: hỏi máy cắm vào', '802.1X: ask the attached device'], 'dot1x pae authenticator'),
  flag('mab', ['802.1X: máy không biết 802.1X thì xét theo MAC (MAB)', '802.1X: by MAC address when the device cannot log in (MAB)'], 'mab'),
  value('dot1xHosts', ['802.1X: số máy trên cổng', '802.1X: devices on the port'], 'authentication host-mode {mode}', [pick('mode', ['Kiểu', 'Mode'], [['multi-auth', ['Mỗi máy đăng nhập riêng', 'Each logs in']], ['multi-domain', ['Một điện thoại và một máy tính', 'A phone and a computer']], ['multi-host', ['Một máy mở cho tất cả', 'One opens it for all']]])], { clear: 'no authentication host-mode' }),
  value('dot1xFail', ['802.1X: sai mật khẩu thì vào VLAN', '802.1X: VLAN after a failed login'], 'authentication event fail action authorize vlan {vlan}', [p('vlan', ['VLAN', 'VLAN'], 'number', '30')], { clear: 'no authentication event fail' }),
  value('dot1xGuest', ['802.1X: khách không trả lời thì vào VLAN', '802.1X: VLAN for guests that do not answer'], 'authentication event no-response action authorize vlan {vlan}', [p('vlan', ['VLAN', 'VLAN'], 'number', '40')], { clear: 'no authentication event no-response' }),
  value('dot1xDead', ['802.1X: RADIUS chết thì vào VLAN', '802.1X: VLAN while RADIUS is down'], 'authentication event server dead action authorize vlan {vlan}', [p('vlan', ['VLAN', 'VLAN'], 'number', '50')], { clear: 'no authentication event server dead' }),
  flag('dot1xAgain', ['802.1X: hỏi lại định kỳ', '802.1X: ask again from time to time'], 'authentication periodic'),
  value('dot1xViolation', ['802.1X: khi có máy lạ', '802.1X: on a stranger'], 'authentication violation {how}', [pick('how', ['Xử lý', 'Action'], ['restrict', 'protect', 'replace'])], { clear: 'no authentication violation' }),
  value('udld', ['UDLD: phát hiện cáp quang chỉ thông một chiều', 'UDLD: find fiber that works one way only'], 'udld port[ {mode}]', [optional('mode', ['Kiểu', 'Mode'], 'aggressive', ['Bình thường', 'Normal'], ['aggressive', 'aggressive'])], { clear: 'no udld port' }),
  value('lacpPrio', ['LACP: ưu tiên cổng', 'LACP: port priority'], 'lacp port-priority {n}', [p('n', PRIO, 'number', '100')], { clear: 'no lacp port-priority' }),
  value('lacpRate', ['LACP: nhịp gửi', 'LACP: rate'], 'lacp rate {rate}', [pick('rate', ['Nhịp', 'Rate'], ['fast'])], { clear: 'no lacp rate' }),
  value('linkState', ['Theo nhóm trạng thái cổng', 'Link state group'], 'link state group {n} {side}', [p('n', ['Nhóm', 'Group'], 'number', '1'), pick('side', ['Phía', 'Side'], ['upstream', 'downstream'])], { clear: 'no link state group', hint: ['Mọi cổng upstream đứt thì các cổng downstream cũng tắt, để server chuyển sang cáp kia.', 'When every upstream port is down, the downstream ports go down too, so servers move to their other cable.'] }),
  flag('priorityQueue', ['QoS: hàng đợi ưu tiên chiều ra', 'QoS: priority queue out'], 'priority-queue out'),
];

const NEIGHBOR = (id: string, label: Label, rest: string, params: Param[] = [], clear?: string): Item => list(id, label, `neighbor {ip} ${rest}`, [PEER_IP, ...params], clear ? { clear: `no neighbor {ip} ${clear}` } : {});

const BGP: Item[] = [
  NEIGHBOR('prefixIn', ['Lọc bằng prefix list', 'Prefix list filters'], 'prefix-list {name} {dir}', [p('name', ['Prefix list', 'Prefix list'], 'text', 'KHACH'), DIR]),
  NEIGHBOR('pathFilter', ['Lọc theo đường AS', 'AS path filters'], 'filter-list {n} {dir}', [p('n', ['Số as-path list', 'AS path list'], 'number', '1'), DIR]),
  NEIGHBOR('maxPrefix', ['Số route tối đa nhận từ láng giềng', 'Most prefixes from a neighbor'], 'maximum-prefix {n}', [p('n', ['Số route', 'Prefixes'], 'number', '100')], 'maximum-prefix'),
  NEIGHBOR('softIn', ['Giữ route gốc nhận được (soft reconfiguration)', 'Keep the routes as received (soft reconfiguration)'], 'soft-reconfiguration inbound'),
  NEIGHBOR('defOrig', ['Gửi default route cho láng giềng', 'Send a default route'], 'default-originate'),
  NEIGHBOR('allowas', ['Nhận route có AS của mình', 'Accept our own AS in the path'], 'allowas-in {n}', [p('n', ['Số lần', 'Times'], 'number', '2')], 'allowas-in'),
  NEIGHBOR('localAs', ['Giả làm AS khác', 'Pose as another AS'], 'local-as {as}', [p('as', ['AS', 'AS'], 'number', '65009')], 'local-as'),
  NEIGHBOR('privateAs', ['Bỏ AS riêng khi gửi ra', 'Remove private AS numbers'], 'remove-private-as'),
  NEIGHBOR('bfdPeer', ['BFD: đứt đường là bỏ láng giềng ngay', 'BFD: drop the neighbor at once'], 'fall-over bfd'),
  NEIGHBOR('ttl', ['Chỉ nhận từ láng giềng cách mấy chặng (TTL security)', 'TTL security: hops away'], 'ttl-security hops {n}', [p('n', ['Số chặng', 'Hops'], 'number', '2')], 'ttl-security'),
  NEIGHBOR('timers', ['Keepalive và hold', 'Keepalive and hold'], 'timers {ka} {hold}', [p('ka', ['Keepalive', 'Keepalive'], 'number', '10'), p('hold', ['Hold', 'Hold'], 'number', '30')], 'timers'),
  flag('med', ['So MED cả khi khác AS', 'Compare MED between different AS'], 'bgp always-compare-med'),
  flag('relax', ['Chia tải qua các AS khác nhau', 'Share load across different AS paths'], 'bgp bestpath as-path multipath-relax'),
  flag('dampening', ['Phạt route chập chờn (dampening)', 'Hold back flapping routes (dampening)'], 'bgp dampening'),
  {
    type: 'nested', id: 'vpnv6', label: ['VPNv6: IPv6 của khách qua MPLS (6VPE)', 'VPNv6: customer IPv6 over MPLS (6VPE)'],
    block: {
      id: 'vpnv6', label: ['Nhóm địa chỉ VPNv6', 'VPNv6 address family'], header: 'address-family vpnv6', editable: true,
      items: [
        list('active', ['Trao đổi VPNv6 với', 'Exchange VPNv6 with'], 'neighbor {ip} activate', [PEER_IP]),
        list('community', ['Gửi community (route target)', 'Send communities (route targets)'], 'neighbor {ip} send-community {kind}', [PEER_IP, pick('kind', ['Loại', 'Kind'], ['extended', 'both'])], { clear: 'no neighbor {ip} send-community' }),
        list('clients', ['Route reflector: client', 'Route reflector: clients'], 'neighbor {ip} route-reflector-client', [PEER_IP]),
      ],
    },
  },
];

const FILTER_LIST = list('filters', ['Lọc route (prefix list)', 'Route filters (prefix list)'], 'distribute-list prefix {name} {dir}', [p('name', ['Prefix list', 'Prefix list'], 'text', 'KHACH'), DIR]);
const BFD_ALL = flag('bfd', ['BFD trên mọi cổng', 'BFD on every interface'], 'bfd all-interfaces');

/** Settings added to forms that exist: `section/block`, for one kind of device or both. */
const EXTRAS: [where: string, items: Item[], only?: DeviceClass][] = [
  ['interfaces/if', [...L3_IF, FLOW_IF]],
  ['subinterfaces/sub', [...L3_IF, FLOW_IF]],
  ['svi/svi', L3_IF],
  ['tunnels/tunnel', NHRP],
  ['ports/port', SWITCH_PORT],
  ['bgp/bgp', BGP],
  ['ospf/ospf', [
    FILTER_LIST, BFD_ALL,
    list('external', ['Tóm tắt route ngoài', 'Summarize external routes'], 'summary-address {net} {mask}', [p('net', NET, 'ip', '10.96.0.0'), p('mask', MASK, 'mask', '255.255.0.0')]),
    list('areaFilter', ['Lọc route giữa các vùng', 'Filter routes between areas'], 'area {area} filter-list prefix {name} {dir}', [p('area', ['Vùng', 'Area'], 'number', '1'), p('name', ['Prefix list', 'Prefix list'], 'text', 'KHACH'), DIR]),
    value('spf', ['Nhịp tính lại đường (ms)', 'How soon paths are worked out again (ms)'], 'timers throttle spf {first} {wait} {most}', [p('first', ['Đầu tiên', 'First'], 'number', '10'), p('wait', ['Kế tiếp', 'Next'], 'number', '100'), p('most', ['Dài nhất', 'Longest'], 'number', '5000')], { clear: 'no timers throttle spf' }),
    flag('maxMetric', ['Tạm né router này khi bảo trì', 'Steer traffic around this router (maintenance)'], 'max-metric router-lsa'),
    flag('hidePrefixes', ['Không quảng bá mạng nối giữa các router', 'Hide the links between routers'], 'prefix-suppression'),
  ]],
  ['eigrp/eigrp', [
    FILTER_LIST, BFD_ALL,
    list('offset', ['Cộng thêm metric', 'Add to the metric'], 'offset-list {acl} {dir} {n}[ {iface}]', [p('acl', ACL_NAME, 'text', '10'), DIR, p('n', ['Cộng thêm', 'Add'], 'number', '100'), { ...PORT(), example: '' }]),
    list('unicast', ['Láng giềng chỉ định (unicast)', 'Named neighbors (unicast)'], 'neighbor {ip} {iface}', [p('ip', IP, 'ip', '10.99.0.9'), PORT()]),
  ]],
  ['policy/map', [
    list('pbrTrack', ['PBR: next hop còn sống (track)', 'PBR: next hop that is alive (track)'], 'set ip next-hop verify-availability {ip} {seq} track {track}', [p('ip', IP, 'ip', '10.99.0.9'), p('seq', ['Thứ tự', 'Order'], 'number', '10'), TRACK]),
    value('pbrIface', ['PBR: gửi ra cổng (Null0 là bỏ gói)', 'PBR: send out of (Null0 drops)'], 'set interface {iface}', [PORT('Null0')], { clear: 'no set interface' }),
    value('pbrDefault', ['PBR: next hop khi không có route', 'PBR: next hop when there is no route'], 'set ip default next-hop {ip}', [p('ip', IP, 'ip', '10.99.0.9')], { clear: 'no set ip default next-hop' }),
    value('pbrDscp', ['Đánh dấu DSCP', 'Mark DSCP'], 'set ip dscp {dscp}', [p('dscp', ['DSCP', 'DSCP'], 'text', 'ef')], { clear: 'no set ip dscp' }),
  ]],
  ['nat/nat', [
    list('ports', ['Mở cổng vào trong (port forwarding)', 'Port forwarding'], 'ip nat inside source static {proto} {local} {lport} {global} {gport}[ {more}]', [pick('proto', ['Giao thức', 'Protocol'], ['tcp', 'udp']), p('local', ['Máy trong', 'Inside host'], 'ip', '10.99.0.10'), p('lport', ['Cổng trong', 'Inside port'], 'number', '443'), p('global', ['Địa chỉ ngoài, hoặc interface và tên cổng', 'Outside address, or interface and its name'], 'text', '203.0.113.10', { pattern: 'interface \\S+|\\d+\\.\\d+\\.\\d+\\.\\d+' }), p('gport', ['Cổng ngoài', 'Outside port'], 'number', '8443'), optional('more', ['Nhiều dòng cho một máy', 'Several lines for one host'], 'extendable', ['Không', 'No'], ['Có (extendable)', 'Yes (extendable)'])]),
    list('nets', ['Đổi cả mạng, giữ phần máy', 'Whole networks, same host part'], 'ip nat inside source static network {local} {global} /{len}', [p('local', ['Mạng trong', 'Inside network'], 'ip', '10.98.0.0'), p('global', ['Mạng ngoài', 'Outside network'], 'ip', '198.51.100.0'), p('len', ['Độ dài', 'Length'], 'number', '24')]),
    list('outside', ['Đổi địa chỉ máy bên ngoài', 'Translate outside hosts'], 'ip nat outside source static {global} {local}', [p('global', ['Địa chỉ thật', 'Real address'], 'ip', '198.51.100.99'), p('local', ['Trong mạng thấy là', 'Seen inside as'], 'ip', '10.97.0.99')]),
    value('timeout', ['Giữ bản dịch rảnh', 'Idle translations last'], 'ip nat translation timeout {n}', [p('n', SEC, 'number', '600')], { clear: 'no ip nat translation timeout' }),
    value('most', ['Số bản dịch tối đa', 'Most translations'], 'ip nat translation max-entries {n}', [p('n', ['Số', 'Number'], 'number', '1000')], { clear: 'no ip nat translation max-entries' }),
  ]],
  ['vlans/vtp', [flag('pruning', ['Không gửi VLAN tới switch không dùng (pruning)', 'Keep VLANs off trunks that do not need them (pruning)'], 'vtp pruning')]],
  ['vlans/vlan', [
    value('pvKind', ['Private VLAN: loại', 'Private VLAN: kind'], 'private-vlan {kind}', [pick('kind', ['Loại', 'Kind'], [['primary', ['Chính', 'Primary']], ['isolated', ['Cách ly: không thấy nhau', 'Isolated: hosts do not see each other']], ['community', ['Nhóm: thấy nhau trong nhóm', 'Community: hosts see their group']]])]),
    value('pvWith', ['Private VLAN: các VLAN phụ', 'Private VLAN: secondary VLANs'], 'private-vlan association {vlans}', [p('vlans', ['VLAN phụ', 'Secondary VLANs'], 'text', '101,102', { pattern: VLANS })], { clear: 'no private-vlan association' }),
    flag('rspan', ['Dành cho RSPAN', 'For RSPAN'], 'remote-span'),
  ]],
  ['span/span', [
    list('sourceVlan', ['Nguồn: cả VLAN', 'Source VLANs'], 'monitor session {id} source vlan {vlan}[ {dir}]', [p('id', ['Phiên', 'Session'], 'number', '2'), p('vlan', ['VLAN', 'VLAN'], 'number', '10'), { key: 'dir', label: ['Chiều', 'Direction'], kind: 'select', options: [['', ['Cả hai', 'Both']], 'rx', 'tx'], example: '' }]),
    list('remote', ['Đích: VLAN RSPAN', 'Destination: RSPAN VLAN'], 'monitor session {id} destination remote vlan {vlan}', [p('id', ['Phiên', 'Session'], 'number', '2'), p('vlan', ['VLAN', 'VLAN'], 'number', '200')]),
  ]],
  ['aaa/aaa', [
    list('cmdAuthor', ['Hỏi quyền từng lệnh', 'Command authorization'], 'aaa authorization commands {level} {list} {methods}', [p('level', ['Mức', 'Level'], 'number', '15'), p('list', ['Danh sách', 'List'], 'text', 'default'), METHODS], { clear: 'no aaa authorization commands {level} {list}' }),
    list('acctExec', ['Ghi lại ai vào, ra lúc nào', 'Log who comes and goes'], 'aaa accounting exec {list} start-stop {methods}', [p('list', ['Danh sách', 'List'], 'text', 'default'), { ...METHODS, example: 'group tacacs+' }], { clear: 'no aaa accounting exec {list}' }),
    list('acctCmd', ['Ghi lại từng lệnh đã gõ', 'Log every command'], 'aaa accounting commands {level} {list} start-stop {methods}', [p('level', ['Mức', 'Level'], 'number', '15'), p('list', ['Danh sách', 'List'], 'text', 'default'), { ...METHODS, example: 'group tacacs+' }], { clear: 'no aaa accounting commands {level} {list}' }),
    list('dot1x', ['Đăng nhập 802.1X', '802.1X login'], 'aaa authentication dot1x {list} {methods}', [p('list', ['Danh sách', 'List'], 'text', 'default'), { ...METHODS, example: 'group radius' }], { clear: 'no aaa authentication dot1x {list}' }),
  ]],
];

export const withExtras = (sections: Section[], kind: DeviceClass): Section[] =>
  sections.map((s) => ({ ...s, blocks: s.blocks.map((b) => ({ ...b, items: [...b.items, ...EXTRAS.filter(([where, , only]) => where === `${s.id}/${b.id}` && (!only || only === kind)).flatMap(([, items]) => items)] })) }));

const SA = p('ip', ['Láng giềng', 'Peer'], 'ip', '10.99.0.2');

export const ENTERPRISE_SECTIONS: Section[] = [
  {
    id: 'multicast6', group: 'routing', label: ['Multicast IPv6', 'IPv6 multicast'],
    intro: ['Bật một lần là PIM chạy trên mọi cổng IPv6, máy trạm xin nhóm bằng MLD. Nhóm FF7E mang sẵn địa chỉ RP trong tên nhóm. Máy PC thử bằng lệnh mcast với nhóm IPv6.', 'One switch turns PIM on for every IPv6 interface; hosts ask for groups with MLD. FF7E groups carry their RP in the group address. Try it from a PC with mcast and an IPv6 group.'],
    blocks: [{
      id: 'global', label: ['Định tuyến multicast IPv6', 'IPv6 multicast routing'], items: [
        flag('on', ['Bật định tuyến multicast IPv6', 'IPv6 multicast routing'], 'ipv6 multicast-routing'),
        list('rp', ['RP đặt tay', 'Static rendezvous points'], 'ipv6 pim rp-address {ip}', [V6_ADDR('2001:DB8:99::1')]),
        flag('shared', ['Luôn đi qua RP, không chuyển sang đường ngắn nhất', 'Always by the RP, never switch to the shortest path'], 'ipv6 pim spt-threshold infinity'),
      ],
    }],
  },
  {
    id: 'msdp', group: 'routing', label: ['MSDP', 'MSDP'],
    intro: ['Các RP báo cho nhau nguồn phát nào đang hoạt động. Dùng khi hai mạng có RP riêng, hoặc khi hai RP chung một địa chỉ (anycast RP).', 'RPs tell each other which senders are active: between two networks with their own RP, or between two RPs that share an address (anycast RP).'],
    blocks: [{
      id: 'msdp', label: ['MSDP', 'MSDP'], items: [
        list('peers', ['Láng giềng', 'Peers'], 'ip msdp peer {ip}[ connect-source {iface}][ remote-as {as}]', [SA, { ...PORT(''), example: '' }, p('as', ['AS', 'AS'], 'number', '')], { clear: 'no ip msdp peer {ip}' }),
        list('notes', ['Mô tả', 'Descriptions'], 'ip msdp description {ip} {text}', [SA, p('text', ['Mô tả', 'Description'], 'rest', 'RP Ha Noi')], { clear: 'no ip msdp description {ip}' }),
        list('mesh', ['Nhóm nối đủ đôi (mesh group)', 'Mesh groups'], 'ip msdp mesh-group {name} {ip}', [p('name', NAME, 'text', 'RP-CHUNG'), SA]),
        value('origin', ['Địa chỉ RP gửi đi lấy từ cổng', 'RP address from interface'], 'ip msdp originator-id {iface}', [PORT()], { clear: 'no ip msdp originator-id' }),
        list('limit', ['Số nguồn tối đa nhận từ', 'Most sources from'], 'ip msdp sa-limit {ip} {n}', [SA, p('n', ['Số nguồn', 'Sources'], 'number', '100')], { clear: 'no ip msdp sa-limit {ip}' }),
        list('filter', ['Lọc nguồn', 'Source filters'], 'ip msdp sa-filter {dir} {ip} list {acl}', [DIR, SA, p('acl', ACL_NAME, 'text', '101')], { clear: 'no ip msdp sa-filter {dir} {ip}' }),
      ],
    }],
  },
  {
    id: 'mst', group: 'switching', only: 'switch', label: ['MST', 'MST'],
    intro: ['Gom nhiều VLAN vào ít cây spanning tree. Tên, số hiệu và cách gom phải giống nhau trên mọi switch trong vùng. Chọn chế độ mst ở mục Spanning Tree.', 'Many VLANs on a few spanning trees. Name, revision and mapping must match on every switch of the region. Choose the mst mode under Spanning Tree.'],
    blocks: [
      {
        id: 'region', label: ['Vùng MST', 'MST region'], header: 'spanning-tree mst configuration', editable: true, items: [
          value('name', NAME, 'name {name}', [p('name', NAME, 'text', 'CONG-TY')], { clear: 'no name' }),
          value('rev', ['Số hiệu', 'Revision'], 'revision {n}', [p('n', ['Số hiệu', 'Revision'], 'number', '1')], { clear: 'no revision' }),
          list('map', ['VLAN theo cây', 'VLANs per tree'], 'instance {n} vlan {vlans}', [p('n', ['Cây', 'Instance'], 'number', '1'), p('vlans', ['VLAN', 'VLANs'], 'text', '10,20', { pattern: VLANS })], { clear: 'no instance {n}' }),
        ],
      },
      { id: 'prio', label: ['Ưu tiên làm root', 'Root priority'], items: [list('prio', ['Ưu tiên theo cây', 'Priority per tree'], 'spanning-tree mst {n} priority {prio}', [p('n', ['Cây', 'Instance'], 'number', '1'), p('prio', PRIO, 'number', '4096')], { clear: 'no spanning-tree mst {n} priority' })] },
    ],
  },
  {
    id: 'vacl', group: 'switching', only: 'switch', label: ['Lọc trong VLAN (VACL)', 'Filters inside a VLAN (VACL)'],
    intro: ['ACL thường chỉ chặn khi đi qua gateway. VACL chặn cả giữa hai máy cùng VLAN. Mỗi map cần một dòng cuối cho phép phần còn lại.', 'An ordinary ACL only works at the gateway. A VACL also filters between two hosts of one VLAN. Each map needs a last entry that forwards the rest.'],
    blocks: [
      {
        id: 'map', label: ['Access map', 'Access map'], header: 'vlan access-map {name} {seq}', keys: [p('name', NAME, 'text', 'CHAN-TELNET'), p('seq', ['Thứ tự', 'Sequence'], 'number', '10')], editable: true, items: [
          value('match', ['Khớp ACL', 'Match ACL'], 'match ip address {acl}', [p('acl', ACL_NAME, 'text', 'TELNET')], { clear: 'no match ip address' }),
          value('action', ['Xử lý', 'Action'], 'action {what}', [pick('what', ['Xử lý', 'Action'], [['drop', ['Chặn', 'Drop']], ['forward', ['Cho qua', 'Forward']]])], { clear: 'no action' }),
        ],
      },
      { id: 'use', label: ['Áp vào VLAN', 'Apply to VLANs'], items: [list('use', ['Áp vào VLAN', 'Apply to VLANs'], 'vlan filter {name} vlan-list {vlans}', [p('name', ['Access map', 'Access map'], 'text', 'CHAN-TELNET'), p('vlans', ['VLAN', 'VLANs'], 'text', '10,20', { pattern: VLANS })])] },
    ],
  },
  {
    id: 'switch-global', group: 'switching', only: 'switch', label: ['802.1X, LACP, MLD snooping', '802.1X, LACP, MLD snooping'],
    blocks: [{
      id: 'all', label: ['Cả switch', 'Whole switch'], items: [
        flag('dot1x', ['802.1X: bật trên switch', '802.1X on the switch'], 'dot1x system-auth-control', { hint: ['Cần AAA và RADIUS server ở mục AAA, rồi bật ở từng cổng.', 'Needs AAA and a RADIUS server under AAA, then a setting on each port.'] }),
        flag('mld', ['MLD snooping: chỉ gửi multicast IPv6 tới cổng cần', 'MLD snooping: IPv6 multicast only where it is wanted'], 'ipv6 mld snooping'),
        value('balance', ['EtherChannel: chia tải theo', 'EtherChannel: share load by'], 'port-channel load-balance {how}', [pick('how', ['Theo', 'By'], ['src-dst-ip', 'src-dst-mac', 'src-ip', 'dst-ip', 'dst-mac'])], { clear: 'no port-channel load-balance' }),
        value('lacp', ['LACP: ưu tiên switch', 'LACP: system priority'], 'lacp system-priority {n}', [p('n', PRIO, 'number', '100')], { clear: 'no lacp system-priority' }),
        value('aging', ['Giữ địa chỉ MAC', 'Keep MAC addresses'], 'mac address-table aging-time {n}', [p('n', SEC, 'number', '600')], { clear: 'no mac address-table aging-time' }),
        value('udld', ['UDLD trên cổng quang', 'UDLD on fiber ports'], 'udld {mode}', [pick('mode', ['Kiểu', 'Mode'], ['aggressive', 'enable'])], { clear: 'no udld aggressive' }),
        list('linkTrack', ['Nhóm trạng thái cổng', 'Link state groups'], 'link state track {n}', [p('n', ['Nhóm', 'Group'], 'number', '1')]),
        list('recover', ['Tự mở lại cổng bị khóa vì', 'Reopen err-disabled ports after'], 'errdisable recovery cause {why}', [pick('why', ['Lý do', 'Cause'], ['bpduguard', 'psecure-violation', 'security-violation', 'storm-control', 'link-flap', 'channel-misconfig', 'arp-inspection', 'dhcp-rate-limit'])]),
      ],
    }, {
      id: 'po', label: ['Port-channel', 'Port-channel'], header: 'interface {name}', keys: [NAME_IF('Port-channel1', 'Port-channel\\d+')], editable: true, items: [
        value('min', ['Port-channel: số cáp ít nhất', 'Port-channel: fewest links'], 'port-channel min-links {n}', [p('n', ['Số cáp', 'Links'], 'number', '2')], { clear: 'no port-channel min-links' }),
        value('most', ['LACP: số cáp chạy cùng lúc nhiều nhất', 'LACP: most active links'], 'lacp max-bundle {n}', [p('n', ['Số cáp', 'Links'], 'number', '4')], { clear: 'no lacp max-bundle' }),
      ],
    }],
  },
  {
    id: 'object-groups', group: 'security', label: ['Nhóm địa chỉ và dịch vụ', 'Address and service groups'],
    intro: ['Đặt tên cho nhóm máy hoặc nhóm cổng rồi dùng trong ACL, ví dụ: permit object-group WEB any object-group MAY-CHU.', 'Name a set of hosts or ports and use it in access lists, such as: permit object-group WEB any object-group SERVERS.'],
    blocks: [
      {
        id: 'net', label: ['Nhóm địa chỉ', 'Address group'], header: 'object-group network {name}', keys: [p('name', NAME, 'text', 'MAY-CHU')], editable: true, items: [
          list('hosts', ['Máy', 'Hosts'], 'host {ip}', [p('ip', IP, 'ip', '10.99.0.10')]),
          list('nets', ['Mạng', 'Networks'], '{net} {mask}', [p('net', NET, 'ip', '10.98.0.0'), p('mask', MASK, 'mask', '255.255.0.0')]),
          list('ranges', ['Dải địa chỉ', 'Ranges'], 'range {low} {high}', [p('low', ['Từ', 'From'], 'ip', '10.99.0.20'), p('high', ['Đến', 'To'], 'ip', '10.99.0.30')]),
        ],
      },
      {
        id: 'svc', label: ['Nhóm dịch vụ', 'Service group'], header: 'object-group service {name}', keys: [p('name', NAME, 'text', 'WEB')], editable: true, items: [
          list('ports', ['Cổng dịch vụ', 'Ports'], '{proto} {ports}', [pick('proto', ['Giao thức', 'Protocol'], ['tcp', 'udp']), p('ports', ['Cổng', 'Ports'], 'text', 'eq 8443', { pattern: '(?:eq|gt|lt|neq) \\S+|range \\S+ \\S+' })]),
        ],
      },
    ],
  },
  {
    id: 'netflow', group: 'services', only: 'router', label: ['NetFlow', 'NetFlow'],
    intro: ['Ghi ai nói chuyện với ai, bao nhiêu byte, rồi gửi về máy thu thập. Tạo record, exporter, monitor theo thứ tự rồi gắn monitor vào cổng.', 'Who talks to whom and how much, sent to a collector. Make a record, an exporter and a monitor in that order, then put the monitor on an interface.'],
    blocks: [
      {
        id: 'record', label: ['Record: ghi những gì', 'Record: what to write down'], header: 'flow record {name}', keys: [p('name', NAME, 'text', 'GHI')], editable: true, items: [
          list('match', ['Phân biệt luồng theo', 'Tell flows apart by'], 'match {what}', [pick('what', ['Trường', 'Field'], ['ipv4 source address', 'ipv4 destination address', 'ipv4 protocol', 'transport source-port', 'transport destination-port'])]),
          list('collect', ['Đếm', 'Count'], 'collect {what}', [pick('what', ['Trường', 'Field'], ['counter bytes', 'counter packets'])]),
        ],
      },
      {
        id: 'exporter', label: ['Exporter: gửi về đâu', 'Exporter: where to send it'], header: 'flow exporter {name}', keys: [p('name', NAME, 'text', 'GUI-VE')], editable: true, items: [
          value('to', ['Máy thu thập', 'Collector'], 'destination {ip}', [p('ip', IP, 'ip', '10.99.0.50')], { clear: 'no destination' }),
          value('port', ['Cổng UDP', 'UDP port'], 'transport udp {n}', [p('n', ['Cổng', 'Port'], 'number', '2055')], { clear: 'no transport udp' }),
        ],
      },
      {
        id: 'monitor', label: ['Monitor: gắn vào cổng', 'Monitor: goes on interfaces'], header: 'flow monitor {name}', keys: [p('name', NAME, 'text', 'GIAM-SAT')], editable: true, items: [
          value('record', ['Record', 'Record'], 'record {name}', [p('name', ['Record', 'Record'], 'text', 'GHI')], { clear: 'no record' }),
          list('exporter', ['Exporter', 'Exporters'], 'exporter {name}', [p('name', ['Exporter', 'Exporter'], 'text', 'GUI-VE')]),
          value('active', ['Báo luồng dài mỗi', 'Report long flows every'], 'cache timeout active {n}', [p('n', SEC, 'number', '60')], { clear: 'no cache timeout active' }),
        ],
      },
    ],
  },
  {
    id: 'automation', group: 'system', only: 'router', label: ['Tự động hóa (EEM, kron, archive)', 'Automation (EEM, kron, archive)'],
    intro: ['Thiết bị tự làm việc khi có sự kiện hoặc đến giờ, và giữ lại các bản cấu hình cũ để quay lui.', 'The device acts by itself on an event or at a time, and keeps old configurations to go back to.'],
    blocks: [
      {
        id: 'applet', label: ['EEM applet', 'EEM applet'], header: 'event manager applet {name}', keys: [p('name', NAME, 'text', 'BAO-CONG')], editable: true, items: [
          value('event', ['Khi', 'When'], 'event {what}', [p('what', ['Sự kiện', 'Event'], 'rest', 'syslog pattern "LINEPROTO"')], { clear: 'no event', hint: ['Ví dụ: syslog pattern "LINEPROTO", timer watchdog time 60, cli pattern "reload" sync yes.', 'For example: syslog pattern "LINEPROTO", timer watchdog time 60, cli pattern "reload" sync yes.'] }),
          list('actions', ['Làm theo thứ tự', 'Do, in order'], 'action {n} {what}', [p('n', ['Bước', 'Step'], 'text', '1.0'), p('what', ['Việc', 'Action'], 'rest', 'syslog msg "Cong vua doi trang thai"')], { clear: 'no action {n}' }),
        ],
      },
      { id: 'kronList', label: ['Kron: việc cần làm', 'Kron: what to do'], header: 'kron policy-list {name}', keys: [p('name', NAME, 'text', 'SAO-LUU')], editable: true, items: [list('cli', ['Lệnh', 'Commands'], 'cli {line}', [p('line', ['Lệnh', 'Command'], 'rest', 'write memory')])] },
      {
        id: 'archive', label: ['Lưu các bản cấu hình (archive)', 'Keep configurations (archive)'], header: 'archive', editable: true, items: [
          value('path', ['Lưu ở', 'Keep at'], 'path {path}', [p('path', ['Đường dẫn', 'Path'], 'text', 'flash:cfg')], { clear: 'no path' }),
          value('most', ['Giữ mấy bản', 'How many'], 'maximum {n}', [p('n', ['Số bản', 'Copies'], 'number', '5')], { clear: 'no maximum' }),
          flag('onSave', ['Lưu thêm bản mỗi khi write memory', 'One more at each write memory'], 'write-memory'),
        ],
      },
    ],
  },
  {
    id: 'admins', group: 'security', label: ['Phân quyền quản trị', 'Administrator rights'],
    intro: ['Chia quyền cho nhóm trực và chặn dò mật khẩu.', 'Split rights among the operators and stop password guessing.'],
    blocks: [{
      id: 'rights', label: ['Quyền và đăng nhập', 'Rights and logins'], items: [
        list('levels', ['Đổi mức quyền của lệnh', 'Move commands to another level'], 'privilege {mode} level {n} {line}', [pick('mode', ['Chế độ', 'Mode'], ['exec', 'configure', 'interface']), p('n', ['Mức', 'Level'], 'number', '5'), p('line', ['Lệnh', 'Command'], 'rest', 'show running-config')], { clear: 'privilege {mode} reset {line}' }),
        value('guess', ['Khóa đăng nhập khi dò mật khẩu', 'Stop logins after wrong passwords'], 'login block-for {sec} attempts {n} within {span}', [p('sec', ['Khóa (giây)', 'Block (seconds)'], 'number', '60'), p('n', ['Số lần sai', 'Wrong tries'], 'number', '3'), p('span', ['Trong (giây)', 'Within (seconds)'], 'number', '30')], { clear: 'no login block-for' }),
        flag('logFail', ['Ghi log đăng nhập sai', 'Log failed logins'], 'login on-failure log'),
        flag('logGood', ['Ghi log đăng nhập đúng', 'Log good logins'], 'login on-success log'),
        list('alias', ['Lệnh tắt', 'Aliases'], 'alias exec {name} {line}', [p('name', NAME, 'text', 'sib'), p('line', ['Lệnh', 'Command'], 'rest', 'show ip interface brief')], { clear: 'no alias exec {name}' }),
      ],
    }],
  },
];
