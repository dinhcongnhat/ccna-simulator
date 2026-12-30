/** Every configuration form for routers and switches. See `model.ts` for what the templates mean. */
import { ACL6_IF, ACL_IF, AUTO6_IF, DHCP6_IF, CDP, DESC, DESCRIPTION, DUPLEX, ENABLED, FHRP, IFACE, IFACE_PATTERN, IP, IPV6_IF, L3_BASIC, LLDP_RX, LLDP_TX, MASK, METRICS, MSS, MTU, NAME, NAME_IF, QOS_IF, NET, OSPF_IF, PRIO, REDIST, REDIST_IGP, ROUTER_L3, SECRET, SPEED, V6, VLANS, WILD, flag, isSub, list, p, pick, value } from './fields';
import { ENTERPRISE_SECTIONS, withExtras } from './enterpriseSchema';
import { inFirewallWords } from './firewallOpsSchema';
import { FIREWALL_SECTIONS, SHARED_WITH_FIREWALL } from './firewallSchema';
import type { BlockSpec, Item, Label, ListItem } from './model';
import { pkiSection } from './pkiSchema';
import { BGP_GROUPS, BGP_IPV6, EIGRP6_BLOCK, NAMED_EIGRP_BLOCK, OSPF6_BLOCK, PEER, RIP6_BLOCK, ROUTING6_IF, VIRTUAL_LINKS } from './routing6Schema';
import { CRYPTO_IF, IPSEC_SECTIONS } from './ipsecSchema';
import { ISIS_IF, ISIS_SECTION } from './isisSchema';
import { MULTICAST_IF, MULTICAST_SECTIONS } from './multicastSchema';
import { ZONE_IF, ZONE_SECTIONS } from './zoneSchema';
import { BGP_VPN, MPLS_IF, VRF_IF, VRF_SECTIONS } from './vrfSchema';
import { PPPOE_PORT, WAN_SECTIONS, trackSection } from './wanSchema';
import type { WizardId } from './Wizards';

export type DeviceClass = 'router' | 'switch' | 'firewall';

export interface Section {
  id: string;
  label: Label;
  group: 'interfaces' | 'policy' | 'routing' | 'switching' | 'services' | 'security' | 'system';
  /** Which devices have it; routers and switches when absent. */
  only?: DeviceClass;
  intro?: Label;
  blocks: BlockSpec[];
  /** Helpers above the form that type several settings at once. */
  wizard?: WizardId | readonly WizardId[];
}

export const GROUPS: Record<Section['group'], Label> = {
  interfaces: ['Cổng', 'Interfaces'],
  policy: ['Tường lửa', 'Firewall'],
  routing: ['Định tuyến', 'Routing'],
  switching: ['Chuyển mạch', 'Switching'],
  services: ['Dịch vụ', 'Services'],
  security: ['Bảo mật', 'Security'],
  system: ['Hệ thống', 'System'],
};

// ---------------------------------------------------------------- the sections

/** A BGP neighbor by address, or a peer group by name. */
const WHO = p('ip', ['Láng giềng hoặc nhóm', 'Neighbor or group'], 'text', '10.99.0.2', { pattern: PEER });
const WHO6 = `any|host ${V6}|${V6}/\\d+`;
const PORT_OP = 'eq|neq|lt|gt|range';
const PORT_NO = '[a-z\\d]+(?: [a-z\\d]+)?';
const MOMENT = '\\d{1,2}:\\d\\d \\d{1,2} [A-Za-z]+ \\d{4}';

export const SECTIONS: Section[] = [
  // ---- interfaces
  {
    id: 'interfaces', group: 'interfaces', only: 'router', label: ['Cổng vật lý', 'Physical ports'],
    blocks: [{
      id: 'if', label: ['Cổng', 'Interface'], header: 'interface {name}', keys: [NAME_IF('GigabitEthernet0/0', '[A-Za-z]*(?:Ethernet|GigE)[\\d/]+')],
      items: [ENABLED, DESCRIPTION, VRF_IF, ...ROUTER_L3, ...ROUTING6_IF, MPLS_IF, ...ISIS_IF, ...MULTICAST_IF, ZONE_IF, CRYPTO_IF, MSS, ...PPPOE_PORT, SPEED, DUPLEX, CDP, LLDP_TX, LLDP_RX, MTU],
    }],
  },
  {
    id: 'subinterfaces', group: 'interfaces', only: 'router', label: ['Sub-interface (VLAN)', 'Subinterfaces (VLAN)'],
    intro: ['Mỗi sub-interface là gateway của một VLAN (router-on-a-stick). Cổng cha phải được bật.', 'Each subinterface is the gateway of one VLAN (router on a stick). The parent port must be enabled.'],
    blocks: [{
      id: 'sub', label: ['Sub-interface', 'Subinterface'], header: 'interface {name}', keys: [NAME_IF('GigabitEthernet0/0.10', '[A-Za-z]*(?:Ethernet|GigE)[\\d/]+\\.\\d+')], match: isSub, editable: true,
      items: [value('encap', ['VLAN (802.1Q)', 'VLAN (802.1Q)'], 'encapsulation dot1Q {vlan}[ {native}]', [p('vlan', ['VLAN', 'VLAN'], 'number', '10'), { key: 'native', label: ['Native', 'Native'], kind: 'select', options: [['', ['Không', 'No']], 'native'], example: '' }]), ENABLED, DESCRIPTION, VRF_IF, ...ROUTER_L3, ...ROUTING6_IF, MPLS_IF, ...ISIS_IF, ...MULTICAST_IF],
    }],
  },
  ...WAN_SECTIONS,
  ...ZONE_SECTIONS,
  ...IPSEC_SECTIONS,
  ...MULTICAST_SECTIONS,
  {
    id: 'loopbacks', group: 'interfaces', label: ['Loopback', 'Loopbacks'],
    blocks: [{ id: 'lo', label: ['Loopback', 'Loopback'], header: 'interface {name}', keys: [NAME_IF('Loopback0', 'Loopback\\d+')], editable: true, items: [ENABLED, DESCRIPTION, VRF_IF, ...L3_BASIC.slice(1, 2), ...IPV6_IF.slice(1, 2), ...OSPF_IF.slice(0, 1), ...ROUTING6_IF.slice(0, 1), ...ROUTING6_IF.slice(7, 9), ...ISIS_IF.slice(0, 3), ISIS_IF[4]!, ...MULTICAST_IF.slice(0, 1), MULTICAST_IF[7]!] }],
  },
  {
    id: 'ports', group: 'interfaces', only: 'switch', label: ['Cổng switch', 'Switch ports'],
    intro: ['Chọn nhiều cổng để đổi cùng lúc: chỉ những ô bạn sửa được áp dụng cho tất cả.', 'Select several ports to change them together: only the fields you edit are applied to all of them.'],
    blocks: [{
      id: 'port', label: ['Cổng', 'Port'], header: 'interface {name}', keys: [NAME_IF('GigabitEthernet0/1', '(?:[A-Za-z]*(?:Ethernet|GigE)|Port-channel)[\\d/]+')], multi: true,
      items: [
        ENABLED,
        DESCRIPTION,
        flag('routed', ['Lớp 3: cổng định tuyến (no switchport)', 'Layer 3: routed port (no switchport)'], 'no switchport'),
        value('ip', ['Lớp 3: IPv4 (cổng định tuyến)', 'Layer 3: IPv4 (routed port)'], 'ip address {ip} {mask}', [p('ip', IP, 'ip', '10.99.0.1'), p('mask', MASK, 'mask', '255.255.255.0')], { clear: 'no ip address' }),
        ...ACL_IF,
        ...ACL6_IF,
        value('mode', ['Chế độ', 'Mode'], 'switchport mode {mode}', [pick('mode', ['Chế độ', 'Mode'], [['access', ['Access (thiết bị cuối)', 'Access (end device)']], ['trunk', ['Trunk (nhiều VLAN)', 'Trunk (many VLANs)']]], 'trunk')], {}),
        value('access', ['VLAN access', 'Access VLAN'], 'switchport access vlan {vlan}', [p('vlan', ['VLAN', 'VLAN'], 'number', '10')], { clear: 'no switchport access vlan' }),
        value('voice', ['Voice VLAN', 'Voice VLAN'], 'switchport voice vlan {vlan}', [p('vlan', ['VLAN', 'VLAN'], 'number', '20')], { clear: 'no switchport voice vlan' }),
        value('native', ['Native VLAN (trunk)', 'Native VLAN (trunk)'], 'switchport trunk native vlan {vlan}', [p('vlan', ['VLAN', 'VLAN'], 'number', '99')], { clear: 'no switchport trunk native vlan' }),
        value('allowed', ['VLAN được phép (trunk)', 'Allowed VLANs (trunk)'], 'switchport trunk allowed vlan {vlans}', [p('vlans', ['VLAN', 'VLANs'], 'text', '10,20', { pattern: `${VLANS}|none` })], { clear: 'no switchport trunk allowed vlan' }),
        flag('nonegotiate', ['Tắt thương lượng DTP', 'Do not negotiate (DTP)'], 'switchport nonegotiate'),
        value('channel', ['EtherChannel', 'EtherChannel'], 'channel-group {id} mode {mode}', [p('id', ['Nhóm', 'Group'], 'number', '1'), pick('mode', ['Chế độ', 'Mode'], [['active', ['active (LACP)', 'active (LACP)']], ['passive', ['passive (LACP)', 'passive (LACP)']], ['desirable', ['desirable (PAgP)', 'desirable (PAgP)']], ['auto', ['auto (PAgP)', 'auto (PAgP)']], ['on', ['on (không thương lượng)', 'on (static)']]])], { clear: 'no channel-group' }),
        flag('portfast', ['STP PortFast', 'STP PortFast'], 'spanning-tree portfast'),
        value('bpduguard', ['BPDU Guard', 'BPDU Guard'], 'spanning-tree bpduguard {state}', [pick('state', ['Trạng thái', 'State'], ['enable', 'disable'])], { clear: 'no spanning-tree bpduguard' }),
        flag('rootguard', ['Root Guard', 'Root Guard'], 'spanning-tree guard root', {}),
        value('stpCost', ['STP cost', 'STP cost'], 'spanning-tree cost {cost}', [p('cost', ['Cost', 'Cost'], 'number', '10')], { clear: 'no spanning-tree cost' }),
        value('stpPrio', ['STP: ưu tiên cổng', 'STP port priority'], 'spanning-tree port-priority {prio}', [p('prio', PRIO, 'number', '64')], { clear: 'no spanning-tree port-priority' }),
        flag('ps', ['Port-security', 'Port security'], 'switchport port-security', { hint: ['Cần đặt chế độ access trước.', 'Needs access mode first.'] }),
        value('psMax', ['Port-security: số MAC tối đa', 'Port security: maximum MACs'], 'switchport port-security maximum {n}', [p('n', ['Số MAC', 'MACs'], 'number', '3')], { clear: 'no switchport port-security maximum' }),
        value('psViolation', ['Port-security: khi vi phạm', 'Port security: on violation'], 'switchport port-security violation {mode}', [pick('mode', ['Xử lý', 'Action'], ['shutdown', 'restrict', 'protect'], 'restrict')], { clear: 'no switchport port-security violation' }),
        flag('psSticky', ['Port-security: học MAC sticky', 'Port security: sticky MACs'], 'switchport port-security mac-address sticky'),
        flag('snoopTrust', ['DHCP snooping: tin cậy', 'DHCP snooping: trust'], 'ip dhcp snooping trust'),
        value('snoopRate', ['DHCP snooping: giới hạn gói/giây', 'DHCP snooping: packets per second'], 'ip dhcp snooping limit rate {pps}', [p('pps', ['Gói/giây', 'Packets/s'], 'number', '15')], { clear: 'no ip dhcp snooping limit rate' }),
        flag('daiTrust', ['ARP inspection: tin cậy', 'ARP inspection: trust'], 'ip arp inspection trust'),
        value('sourceGuard', ['IP source guard', 'IP source guard'], 'ip verify source[ {mac}]', [{ key: 'mac', label: ['Kiểm tra', 'Check'], kind: 'select', options: [['', ['Chỉ IP', 'IP only']], ['port-security', ['IP và MAC', 'IP and MAC']]], example: '' }], { clear: 'no ip verify source' }),
        list('storm', ['Storm control', 'Storm control'], 'storm-control {cls} level {level}', [pick('cls', ['Loại', 'Class'], ['broadcast', 'multicast', 'unicast']), p('level', ['Ngưỡng (%)', 'Level (%)'], 'rest', '20.00')], { clear: 'no storm-control {cls} level' }),
        value('stormAction', ['Storm control: xử lý', 'Storm control: action'], 'storm-control action {action}', [pick('action', ['Xử lý', 'Action'], ['shutdown', 'trap'])]),
        value('poe', ['PoE', 'PoE'], 'power inline {mode}', [pick('mode', ['Chế độ', 'Mode'], [['never', ['Không cấp nguồn', 'Never']]])], { clear: 'power inline auto' }),
        value('qosTrust', ['QoS: tin nhãn', 'QoS trust'], 'mls qos trust {what}', [pick('what', ['Nhãn', 'Marking'], ['dscp', 'cos'])], { clear: 'no mls qos trust' }),
        ...QOS_IF,
        SPEED, DUPLEX, CDP, LLDP_TX, LLDP_RX,
      ],
    }],
  },
  {
    id: 'svi', group: 'interfaces', only: 'switch', label: ['Interface VLAN (SVI)', 'VLAN interfaces (SVI)'],
    intro: ['Dùng để quản trị switch, hoặc làm gateway khi bật định tuyến.', 'For managing the switch, or as a gateway once routing is on.'],
    blocks: [
      { id: 'l3', label: ['Lớp 3', 'Layer 3'], items: [flag('routing', ['Bật định tuyến (ip routing)', 'Routing between VLANs (ip routing)'], 'ip routing'), value('gateway', ['Default gateway của switch', 'Default gateway of the switch'], 'ip default-gateway {ip}', [p('ip', IP, 'ip', '10.99.0.254')], { clear: 'no ip default-gateway' })] },
      { id: 'svi', label: ['Interface VLAN', 'VLAN interface'], header: 'interface {name}', keys: [NAME_IF('Vlan10', 'Vlan\\d+')], editable: true, items: [ENABLED, DESCRIPTION, VRF_IF, ...L3_BASIC.slice(1), ...ACL_IF, ...ACL6_IF, ...METRICS, ...OSPF_IF, ...FHRP, ...IPV6_IF, ...AUTO6_IF, ...DHCP6_IF, ...ROUTING6_IF, ...ISIS_IF, ...MULTICAST_IF] },
    ],
  },
  // ---- switching
  {
    id: 'vlans', group: 'switching', only: 'switch', label: ['VLAN', 'VLANs'],
    intro: ['VLAN 1 luôn có sẵn nên không liệt kê.', 'VLAN 1 always exists, so it is not listed.'],
    blocks: [
      { id: 'vlan', label: ['VLAN', 'VLAN'], header: 'vlan {id}', keys: [p('id', ['VLAN ID', 'VLAN ID'], 'number', '30')], editable: true, items: [value('name', NAME, 'name {name}', [p('name', NAME, 'text', 'SALES')], { clear: 'no name' })] },
      { id: 'vtp', label: ['VTP', 'VTP'], items: [value('mode', ['Chế độ VTP', 'VTP mode'], 'vtp mode {mode}', [pick('mode', ['Chế độ', 'Mode'], ['transparent', 'client', 'off'])], { clear: 'vtp mode server' }), value('domain', ['Tên miền VTP', 'VTP domain'], 'vtp domain {name}', [p('name', NAME, 'text', 'CAMPUS')], { hint: ['Không thể xóa tên miền VTP sau khi đặt, giống IOS.', 'Like on IOS, a VTP domain cannot be removed once set.'] }), value('version', ['Phiên bản VTP', 'VTP version'], 'vtp version {n}', [pick('n', ['Phiên bản', 'Version'], ['2', '3'])], { clear: 'vtp version 1' })] },
    ],
  },
  {
    id: 'stp', group: 'switching', only: 'switch', label: ['Spanning Tree', 'Spanning tree'],
    blocks: [{
      id: 'stp', label: ['Spanning Tree', 'Spanning tree'],
      items: [
        value('mode', ['Chế độ', 'Mode'], 'spanning-tree mode {mode}', [pick('mode', ['Chế độ', 'Mode'], ['pvst', 'rapid-pvst'], 'rapid-pvst')]),
        flag('pfDefault', ['PortFast cho mọi cổng access', 'PortFast on every access port'], 'spanning-tree portfast default'),
        flag('bgDefault', ['BPDU Guard cho mọi cổng PortFast', 'BPDU Guard on every PortFast port'], 'spanning-tree portfast bpduguard default'),
        list('prio', ['Độ ưu tiên bridge theo VLAN', 'Bridge priority per VLAN'], 'spanning-tree vlan {vlans} priority {prio}', [p('vlans', ['VLAN', 'VLANs'], 'text', '1', { pattern: VLANS }), pick('prio', PRIO, Array.from({ length: 16 }, (_, k) => String(k * 4096)), '4096')], { clear: 'no spanning-tree vlan {vlans} priority', hint: ['Số nhỏ nhất trở thành root bridge.', 'The lowest value becomes the root bridge.'] }),
      ],
    }],
  },
  {
    id: 'l2security', group: 'switching', only: 'switch', label: ['DHCP snooping, ARP inspection', 'DHCP snooping, ARP inspection'],
    blocks: [{
      id: 'l2', label: ['Bảo vệ lớp 2', 'Layer 2 protection'],
      items: [
        value('snoopVlans', ['DHCP snooping trên VLAN', 'DHCP snooping in VLANs'], 'ip dhcp snooping vlan {vlans}', [p('vlans', ['VLAN', 'VLANs'], 'text', '10,20', { pattern: VLANS })]),
        flag('snooping', ['Bật DHCP snooping', 'Enable DHCP snooping'], 'ip dhcp snooping'),
        flag('option82', ['Chèn option 82', 'Insert option 82'], 'no ip dhcp snooping information option', { invert: true }),
        value('daiVlans', ['ARP inspection trên VLAN', 'ARP inspection in VLANs'], 'ip arp inspection vlan {vlans}', [p('vlans', ['VLAN', 'VLANs'], 'text', '10,20', { pattern: VLANS })]),
        list('errdisable', ['Tự mở lại cổng err-disabled', 'Recover err-disabled ports'], 'errdisable recovery cause {cause}', [pick('cause', ['Nguyên nhân', 'Cause'], ['bpduguard', 'psecure-violation', 'arp-inspection', 'dhcp-rate-limit', 'storm-control'])]),
        value('errInterval', ['Thời gian chờ mở lại (giây)', 'Recovery interval (seconds)'], 'errdisable recovery interval {sec}', [p('sec', ['Giây', 'Seconds'], 'number', '60')], { clear: 'no errdisable recovery interval' }),
        flag('mlsQos', ['Bật QoS (mls qos)', 'Enable QoS (mls qos)'], 'mls qos'),
      ],
    }],
  },
  {
    id: 'span', group: 'switching', only: 'switch', label: ['SPAN, MAC tĩnh', 'SPAN, static MACs'],
    blocks: [{
      id: 'span', label: ['Sao chép lưu lượng (SPAN)', 'Port mirroring (SPAN)'],
      items: [
        list('source', ['Cổng nguồn', 'Source ports'], 'monitor session {id} source interface {iface}[ {dir}]', [p('id', ['Phiên', 'Session'], 'number', '1'), p('iface', IFACE, 'interface', 'GigabitEthernet0/1', { pattern: IFACE_PATTERN }), { key: 'dir', label: ['Chiều', 'Direction'], kind: 'select', options: [['', ['Cả hai', 'Both']], 'rx', 'tx'], example: '' }]),
        list('destination', ['Cổng đích', 'Destination port'], 'monitor session {id} destination interface {iface}', [p('id', ['Phiên', 'Session'], 'number', '1'), p('iface', IFACE, 'interface', 'GigabitEthernet0/2', { pattern: IFACE_PATTERN })]),
        list('mac', ['MAC tĩnh', 'Static MAC addresses'], 'mac address-table static {mac} vlan {vlan} interface {iface}', [p('mac', ['MAC', 'MAC'], 'text', '0200.0000.0001'), p('vlan', ['VLAN', 'VLAN'], 'number', '1'), p('iface', IFACE, 'interface', 'GigabitEthernet0/3', { pattern: IFACE_PATTERN })], { clear: 'no mac address-table static {mac} vlan {vlan}' }),
      ],
    }],
  },
  // ---- routing
  {
    id: 'static', group: 'routing', label: ['Route tĩnh', 'Static routes'],
    blocks: [{
      id: 'static', label: ['Route tĩnh', 'Static routes'],
      items: [list('routes', ['IPv4', 'IPv4'], 'ip route {net} {mask}[ {iface}][ {hop}][ {ad}][ track {track}]', [p('net', NET, 'ip', '10.98.0.0'), p('mask', MASK, 'mask', '255.255.0.0'), p('iface', ['Cổng ra', 'Exit interface'], 'interface', '', { pattern: IFACE_PATTERN }), p('hop', ['Next hop', 'Next hop'], 'ip', '10.99.0.2'), p('ad', ['AD', 'AD'], 'number', '200'), p('track', ['Theo dõi', 'Track'], 'number', '')], { hint: ['Mạng 0.0.0.0 mask 0.0.0.0 là default route. AD lớn hơn 1 tạo route dự phòng.', 'Network 0.0.0.0 mask 0.0.0.0 is the default route. An AD above 1 makes a backup route.'] })],
    }],
  },
  trackSection('track', undefined, 'ip sla', 'ip sla'),
  pkiSection('pki', 'router'),
  {
    id: 'ipv6', group: 'routing', label: ['IPv6', 'IPv6'],
    blocks: [{
      id: 'v6', label: ['IPv6', 'IPv6'],
      items: [
        flag('routing', ['Bật định tuyến IPv6', 'IPv6 routing'], 'ipv6 unicast-routing'),
        list('routes', ['Route tĩnh IPv6', 'IPv6 static routes'], 'ipv6 route {prefix}[ {iface}][ {hop}][ {ad}]', [p('prefix', ['Prefix', 'Prefix'], 'text', '2001:DB8:98::/48', { pattern: `${V6}/\\d+` }), p('iface', ['Cổng ra', 'Exit interface'], 'interface', '', { pattern: IFACE_PATTERN }), p('hop', ['Next hop', 'Next hop'], 'text', '2001:DB8:99::2', { pattern: '[\\da-fA-F]*:[\\da-fA-F:]*' }), p('ad', ['AD', 'AD'], 'number', '')]),
      ],
    }],
  },
  {
    id: 'ospf', group: 'routing', label: ['OSPF', 'OSPF'],
    blocks: [{
      id: 'ospf', label: ['Tiến trình OSPF', 'OSPF process'], header: 'router ospf {pid}', keys: [p('pid', ['Process ID', 'Process ID'], 'number', '1')], editable: true,
      items: [
        value('rid', ['Router ID', 'Router ID'], 'router-id {rid}', [p('rid', ['Router ID', 'Router ID'], 'ip', '1.1.1.1')], { clear: 'no router-id' }),
        list('networks', ['Mạng quảng bá', 'Networks'], 'network {net} {wild} area {area}', [p('net', NET, 'ip', '10.99.0.0'), p('wild', WILD, 'wildcard', '0.0.0.255'), p('area', ['Vùng', 'Area'], 'number', '0')]),
        list('stub', ['Vùng: stub', 'Area: stub'], 'area {area} stub[ {mode}]', [p('area', ['Vùng', 'Area'], 'number', '10'), { key: 'mode', label: ['Kiểu', 'Type'], kind: 'select', options: [['', ['Stub', 'Stub']], ['no-summary', ['Totally stubby', 'Totally stubby']]], example: 'no-summary' }], { clear: 'no area {area} stub' }),
        list('nssa', ['Vùng: NSSA', 'Area: NSSA'], 'area {area} nssa[ {mode}]', [p('area', ['Vùng', 'Area'], 'number', '20'), { key: 'mode', label: ['Kiểu', 'Type'], kind: 'select', options: [['', ['NSSA', 'NSSA']], ['no-summary', ['Totally NSSA', 'Totally NSSA']], ['default-information-originate', ['Kèm default route', 'With a default route']]], example: '' }], { clear: 'no area {area} nssa' }),
        list('range', ['Vùng: tóm tắt route', 'Area: summary range'], 'area {area} range {net} {mask}[ {mode}]', [p('area', ['Vùng', 'Area'], 'number', '10'), p('net', NET, 'ip', '10.10.0.0'), p('mask', MASK, 'mask', '255.255.0.0'), { key: 'mode', label: ['Quảng bá', 'Advertise'], kind: 'select', options: [['', ['Có', 'Yes']], ['not-advertise', ['Không', 'No']]], example: '' }], { clear: 'no area {area} range {net} {mask}' }),
        list('areaAuth', ['Vùng: xác thực', 'Area: authentication'], 'area {area} authentication[ {type}]', [p('area', ['Vùng', 'Area'], 'number', '0'), { key: 'type', label: ['Kiểu', 'Type'], kind: 'select', options: [['', ['Mật khẩu', 'Password']], ['message-digest', ['MD5', 'MD5']]], example: 'message-digest' }], { clear: 'no area {area} authentication' }),
        VIRTUAL_LINKS,
        value('paths', ['Số đường bằng nhau tối đa', 'Maximum equal paths'], 'maximum-paths {n}', [p('n', ['Số đường', 'Paths'], 'number', '2')], { clear: 'no maximum-paths' }),
        flag('passiveDefault', ['Mọi cổng đều passive', 'Every interface passive'], 'passive-interface default'),
        list('passive', ['Cổng passive', 'Passive interfaces'], 'passive-interface {iface}', [p('iface', IFACE, 'interface', 'GigabitEthernet0/0', { pattern: IFACE_PATTERN })]),
        list('active', ['Cổng không passive (khi mặc định là passive)', 'Active interfaces (when passive by default)'], 'no passive-interface {iface}', [p('iface', IFACE, 'interface', 'GigabitEthernet0/1', { pattern: IFACE_PATTERN })]),
        value('default', ['Quảng bá default route', 'Advertise a default route'], 'default-information originate[ {always}]', [{ key: 'always', label: ['Khi nào', 'When'], kind: 'select', options: [['', ['Khi có default route', 'When there is one']], ['always', ['Luôn luôn', 'Always']]], example: '' }], { clear: 'no default-information originate' }),
        value('refbw', ['Reference bandwidth (Mbit/s)', 'Reference bandwidth (Mbit/s)'], 'auto-cost reference-bandwidth {mbps}', [p('mbps', ['Mbit/s', 'Mbit/s'], 'number', '1000')], { clear: 'no auto-cost reference-bandwidth' }),
        list('redist', REDIST, 'redistribute {proto}[ metric {metric}][ metric-type {type}][ subnets][ route-map {map}]', [p('proto', ['Nguồn', 'Source'], 'text', 'static', { pattern: REDIST_IGP }), p('metric', ['Metric', 'Metric'], 'number', '20'), p('type', ['Loại E', 'E type'], 'number', '1'), p('map', ['Route map', 'Route map'], 'text', '')], { clear: 'no redistribute {proto}' }),
      ],
    }, OSPF6_BLOCK],
  },
  {
    id: 'eigrp', group: 'routing', label: ['EIGRP', 'EIGRP'],
    blocks: [{
      id: 'eigrp', label: ['Tiến trình EIGRP', 'EIGRP process'], header: 'router eigrp {as}', keys: [p('as', ['Số AS', 'AS number'], 'number', '100')], editable: true,
      items: [
        list('networks', ['Mạng', 'Networks'], 'network {net}[ {wild}]', [p('net', NET, 'ip', '10.99.0.0'), p('wild', WILD, 'wildcard', '0.0.0.255')]),
        value('rid', ['Router ID', 'Router ID'], 'eigrp router-id {rid}', [p('rid', ['Router ID', 'Router ID'], 'ip', '1.1.1.1')], { clear: 'no eigrp router-id' }),
        flag('passiveDefault', ['Mọi cổng đều passive', 'Every interface passive'], 'passive-interface default'),
        list('passive', ['Cổng passive', 'Passive interfaces'], 'passive-interface {iface}', [p('iface', IFACE, 'interface', 'GigabitEthernet0/0', { pattern: IFACE_PATTERN })]),
        flag('autoSummary', ['Tự tóm tắt mạng (auto-summary)', 'Automatic summarization'], 'auto-summary'),
        value('stub', ['Router stub', 'Stub router'], 'eigrp stub[ {kinds}]', [p('kinds', ['Quảng bá', 'Advertise'], 'rest', 'connected summary')], { clear: 'no eigrp stub', hint: ['connected, static, summary, redistributed hoặc receive-only.', 'connected, static, summary, redistributed or receive-only.'] }),
        value('variance', ['Variance (chia tải không đều)', 'Variance (unequal cost)'], 'variance {n}', [p('n', ['Hệ số', 'Factor'], 'number', '2')], { clear: 'no variance' }),
        value('paths', ['Số đường tối đa', 'Maximum paths'], 'maximum-paths {n}', [p('n', ['Số đường', 'Paths'], 'number', '2')], { clear: 'no maximum-paths' }),
        list('redist', REDIST, 'redistribute {proto}[ metric {metric}][ route-map {map}]', [p('proto', ['Nguồn', 'Source'], 'text', 'static', { pattern: REDIST_IGP }), p('metric', ['Metric: BW delay tin cậy tải MTU', 'Metric: BW delay reliability load MTU'], 'text', '10000 100 255 1 1500', { pattern: '\\d+ \\d+ \\d+ \\d+ \\d+' }), p('map', ['Route map', 'Route map'], 'text', '')], { clear: 'no redistribute {proto}' }),
      ],
    }, NAMED_EIGRP_BLOCK, EIGRP6_BLOCK],
  },
  {
    id: 'rip', group: 'routing', label: ['RIP', 'RIP'],
    blocks: [{
      id: 'rip', label: ['RIP', 'RIP'], header: 'router rip', editable: true,
      items: [
        value('version', ['Phiên bản', 'Version'], 'version {n}', [pick('n', ['Phiên bản', 'Version'], ['1', '2'], '2')], { clear: 'no version' }),
        flag('autoSummary', ['Tự tóm tắt mạng (auto-summary)', 'Automatic summarization'], 'no auto-summary', { invert: true }),
        list('networks', ['Mạng (classful)', 'Networks (classful)'], 'network {net}', [p('net', NET, 'ip', '10.0.0.0')]),
        flag('passiveDefault', ['Mọi cổng đều passive', 'Every interface passive'], 'passive-interface default'),
        list('passive', ['Cổng passive', 'Passive interfaces'], 'passive-interface {iface}', [p('iface', IFACE, 'interface', 'GigabitEthernet0/0', { pattern: IFACE_PATTERN })]),
        flag('default', ['Quảng bá default route', 'Advertise a default route'], 'default-information originate'),
        list('redist', REDIST, 'redistribute {proto}[ metric {metric}][ route-map {map}]', [p('proto', ['Nguồn', 'Source'], 'text', 'static', { pattern: REDIST_IGP }), p('metric', ['Metric (hop)', 'Metric (hops)'], 'number', '2'), p('map', ['Route map', 'Route map'], 'text', '')], { clear: 'no redistribute {proto}' }),
      ],
    }, RIP6_BLOCK],
  },
  ISIS_SECTION,
  {
    id: 'bgp', group: 'routing', label: ['BGP', 'BGP'],
    blocks: [{
      id: 'bgp', label: ['BGP', 'BGP'], header: 'router bgp {as}', keys: [p('as', ['AS của bạn', 'Your AS'], 'number', '65001')], editable: true,
      items: [
        value('rid', ['Router ID', 'Router ID'], 'bgp router-id {rid}', [p('rid', ['Router ID', 'Router ID'], 'ip', '1.1.1.1')], { clear: 'no bgp router-id' }),
        ...BGP_GROUPS,
        list('neighbors', ['Láng giềng', 'Neighbors'], 'neighbor {ip} remote-as {as}', [WHO, p('as', ['AS', 'AS'], 'number', '65002')], { clear: 'no neighbor {ip}' }),
        list('descriptions', ['Mô tả láng giềng', 'Neighbor descriptions'], 'neighbor {ip} description {text}', [WHO, p('text', DESC, 'rest', 'ISP1')], { clear: 'no neighbor {ip} description' }),
        list('source', ['Cổng nguồn của phiên', 'Session source interface'], 'neighbor {ip} update-source {iface}', [WHO, p('iface', IFACE, 'interface', 'GigabitEthernet0/0', { pattern: IFACE_PATTERN })], { clear: 'no neighbor {ip} update-source' }),
        list('multihop', ['eBGP multihop', 'eBGP multihop'], 'neighbor {ip} ebgp-multihop {hops}', [WHO, p('hops', ['Số chặng', 'Hops'], 'number', '2')], { clear: 'no neighbor {ip} ebgp-multihop' }),
        list('nhs', ['Next-hop-self', 'Next-hop-self'], 'neighbor {ip} next-hop-self', [WHO]),
        list('weight', ['Weight', 'Weight'], 'neighbor {ip} weight {n}', [WHO, p('n', ['Weight', 'Weight'], 'number', '100')], { clear: 'no neighbor {ip} weight' }),
        list('maps', ['Route map theo láng giềng', 'Neighbor route maps'], 'neighbor {ip} route-map {map} {dir}', [WHO, p('map', ['Route map', 'Route map'], 'text', 'POLICY'), pick('dir', ['Chiều', 'Direction'], ['in', 'out'])]),
        list('networks', ['Mạng quảng bá', 'Networks'], 'network {net}[ mask {mask}]', [p('net', NET, 'ip', '172.31.99.0'), p('mask', MASK, 'mask', '255.255.255.0')], { hint: ['Mạng phải có đúng như vậy trong bảng định tuyến.', 'The exact network must be in the routing table.'] }),
        list('aggregates', ['Gộp mạng (aggregate)', 'Aggregates'], 'aggregate-address {net} {mask}[ {mode}]', [p('net', NET, 'ip', '172.31.0.0'), p('mask', MASK, 'mask', '255.255.0.0'), { key: 'mode', label: ['Quảng bá', 'Advertise'], kind: 'select', options: [['', ['Cả mạng con', 'Also the parts']], ['summary-only', ['Chỉ mạng gộp', 'Summary only']]], example: 'summary-only' }], { clear: 'no aggregate-address {net} {mask}' }),
        value('paths', ['Số đường eBGP song song', 'Parallel eBGP paths'], 'maximum-paths {n}', [p('n', ['Số đường', 'Paths'], 'number', '2')], { clear: 'no maximum-paths' }),
        value('pathsIbgp', ['Số đường iBGP song song', 'Parallel iBGP paths'], 'maximum-paths ibgp {n}', [p('n', ['Số đường', 'Paths'], 'number', '2')], { clear: 'no maximum-paths ibgp' }),
        list('clients', ['Route reflector: client', 'Route reflector: clients'], 'neighbor {ip} route-reflector-client', [WHO], { hint: ['Láng giềng phải cùng AS (iBGP).', 'The neighbor must be in the same AS (iBGP).'] }),
        value('cluster', ['Route reflector: cluster ID', 'Route reflector: cluster ID'], 'bgp cluster-id {id}', [p('id', ['Cluster ID', 'Cluster ID'], 'ip', '1.1.1.1')], { clear: 'no bgp cluster-id' }),
        list('community', ['Gửi community', 'Send communities'], 'neighbor {ip} send-community', [WHO]),
        list('passwords', ['Mật khẩu phiên (MD5)', 'Session password (MD5)'], 'neighbor {ip} password {key}', [WHO, p('key', SECRET, 'secret', 'PeerKey1')], { clear: 'no neighbor {ip} password' }),
        value('localpref', ['Local preference mặc định', 'Default local preference'], 'bgp default local-preference {n}', [p('n', ['Giá trị', 'Value'], 'number', '150')], { clear: 'no bgp default local-preference' }),
        list('redist', REDIST, 'redistribute {proto}[ metric {metric}][ route-map {map}]', [p('proto', ['Nguồn', 'Source'], 'text', 'static', { pattern: REDIST_IGP }), p('metric', ['MED', 'MED'], 'number', '5'), p('map', ['Route map', 'Route map'], 'text', '')], { clear: 'no redistribute {proto}' }),
        BGP_IPV6,
        ...BGP_VPN,
      ],
    }],
  },
  ...VRF_SECTIONS,
  ...ENTERPRISE_SECTIONS,
  {
    id: 'policy', group: 'routing', label: ['Route map, prefix list', 'Route maps, prefix lists'],
    blocks: [
      { id: 'prefix', label: ['Prefix list', 'Prefix lists'], items: [list('entries', ['Mục', 'Entries'], 'ip prefix-list {name} seq {seq} {action} {prefix}[ ge {ge}][ le {le}]', [p('name', NAME, 'text', 'LAN'), p('seq', ['Thứ tự', 'Sequence'], 'number', '5'), pick('action', ['Xử lý', 'Action'], ['permit', 'deny']), p('prefix', ['Prefix', 'Prefix'], 'text', '10.0.0.0/8'), p('ge', ['ge', 'ge'], 'number', '16'), p('le', ['le', 'le'], 'number', '24')], { clear: 'no ip prefix-list {name} seq {seq}' })] },
      { id: 'community', label: ['Community list', 'Community lists'], items: [list('entries', ['Mục', 'Entries'], 'ip community-list standard {name} {action} {values}', [p('name', NAME, 'text', 'CUSTOMERS'), pick('action', ['Xử lý', 'Action'], ['permit', 'deny']), p('values', ['Community', 'Communities'], 'rest', '65001:100')])] },
      {
        id: 'chain', label: ['Key chain', 'Key chain'], header: 'key chain {name}', keys: [p('name', NAME, 'text', 'WAN-KEYS')], editable: true,
        items: [{ type: 'nested', id: 'keys', label: ['Khóa', 'Keys'], block: { id: 'key', label: ['Khóa', 'Key'], header: 'key {id}', keys: [p('id', ['Số khóa', 'Key ID'], 'number', '1')], editable: true, items: [value('text', SECRET, 'key-string {text}', [p('text', SECRET, 'secret', 'WanKey1')], { clear: 'no key-string' })] } }],
      },
      {
        id: 'map', label: ['Route map', 'Route map'], header: 'route-map {name} {action} {seq}', keys: [p('name', NAME, 'text', 'POLICY'), pick('action', ['Xử lý', 'Action'], ['permit', 'deny']), p('seq', ['Thứ tự', 'Sequence'], 'number', '10')], editable: true,
        items: [
          list('matchPrefix', ['Khớp prefix list', 'Match prefix list'], 'match ip address prefix-list {name}', [p('name', NAME, 'text', 'LAN')]),
          list('matchAcl', ['Khớp ACL', 'Match ACL'], 'match ip address {acl}', [p('acl', ['ACL', 'ACL'], 'text', '10')]),
          value('matchCommunity', ['Khớp community list', 'Match community list'], 'match community {name}', [p('name', NAME, 'text', 'CUSTOMERS')]),
          value('setCommunity', ['Gắn community', 'Set communities'], 'set community {values}', [p('values', ['Community', 'Communities'], 'rest', '65001:100')], { clear: 'no set community' }),
          value('localpref', ['Local preference', 'Local preference'], 'set local-preference {n}', [p('n', ['Giá trị', 'Value'], 'number', '200')], { clear: 'no set local-preference' }),
          value('metric', ['Metric / MED', 'Metric / MED'], 'set metric {n}', [p('n', ['Giá trị', 'Value'], 'number', '50')], { clear: 'no set metric' }),
          value('weight', ['Weight', 'Weight'], 'set weight {n}', [p('n', ['Giá trị', 'Value'], 'number', '100')], { clear: 'no set weight' }),
          value('prepend', ['Kéo dài AS path (prepend)', 'Prepend to the AS path'], 'set as-path prepend {as}', [p('as', ['Danh sách AS', 'AS numbers'], 'rest', '65001 65001')], { clear: 'no set as-path prepend' }),
          value('nexthop', ['Next hop', 'Next hop'], 'set ip next-hop {ip}', [p('ip', IP, 'ip', '10.99.0.9')], { clear: 'no set ip next-hop' }),
        ],
      },
    ],
  },
  // ---- services
  {
    id: 'dhcp', group: 'services', label: ['DHCP server', 'DHCP server'],
    blocks: [
      { id: 'excluded', label: ['Địa chỉ không cấp', 'Excluded addresses'], items: [list('ranges', ['Dải', 'Ranges'], 'ip dhcp excluded-address {low}[ {high}]', [p('low', ['Từ', 'From'], 'ip', '10.99.0.1'), p('high', ['Đến', 'To'], 'ip', '10.99.0.20')])] },
      {
        id: 'pool', label: ['Pool', 'Pool'], header: 'ip dhcp pool {name}', keys: [p('name', NAME, 'text', 'LAN')], editable: true,
        items: [
          value('network', NET, 'network {net} {mask}', [p('net', NET, 'ip', '10.99.0.0'), p('mask', MASK, 'mask', '255.255.255.0')], { clear: 'no network' }),
          value('router', ['Default gateway', 'Default gateway'], 'default-router {ip}', [p('ip', IP, 'ip', '10.99.0.1')], { clear: 'no default-router' }),
          value('dns', ['DNS server', 'DNS server'], 'dns-server {ip}', [p('ip', IP, 'ip', '10.99.0.53')], { clear: 'no dns-server' }),
          value('domain', ['Tên miền', 'Domain name'], 'domain-name {name}', [p('name', NAME, 'text', 'office.lab')], { clear: 'no domain-name' }),
          value('lease', ['Thời gian thuê (ngày)', 'Lease (days)'], 'lease {days}', [p('days', ['Ngày', 'Days'], 'number', '3')], { clear: 'no lease' }),
          value('tftp', ['Option 150 (tổng đài IP phone)', 'Option 150 (IP phones)'], 'option 150 ip {ip}', [p('ip', IP, 'ip', '10.99.0.5')], { clear: 'no option 150' }),
          value('wlc', ['Option 43 (WLC cho AP, hex)', 'Option 43 (WLC for APs, hex)'], 'option 43 hex {hex}', [p('hex', ['Hex', 'Hex'], 'text', 'f1040a630005')], { clear: 'no option 43' }),
        ],
      },
    ],
  },
  {
    id: 'dhcp6', group: 'services', label: ['DHCPv6 server', 'DHCPv6 server'],
    intro: ['Tạo pool ở đây, rồi chọn pool ở cổng (mục IPv6 của cổng). PC chỉ hỏi DHCPv6 khi cổng báo như vậy trong Router Advertisement.', 'Make the pool here, then choose it on the interface. Hosts only ask DHCPv6 when the router advertisements of the interface say so.'],
    blocks: [
      { id: 'prefixes', label: ['Kho prefix để cấp cho router khách', 'Prefixes to give to customer routers'], items: [list('pools', ['Kho prefix', 'Prefix pools'], 'ipv6 local pool {name} {prefix} {len}', [p('name', NAME, 'text', 'KHACH'), p('prefix', NET, 'text', '2001:DB8:4000::/40', { pattern: `${V6}/\\d+` }), p('len', ['Độ dài cấp cho mỗi khách', 'Length for each customer'], 'number', '56')])] },
      {
        id: 'pool6', label: ['Pool DHCPv6', 'DHCPv6 pool'], header: 'ipv6 dhcp pool {name}', keys: [p('name', NAME, 'text', 'LAN6')], editable: true,
        items: [
          value('address', ['Cấp địa chỉ trong prefix', 'Addresses from prefix'], 'address prefix {prefix}', [p('prefix', NET, 'text', '2001:DB8:99::/64', { pattern: `${V6}/\\d+` })], { clear: 'no address prefix' }),
          value('pd', ['Cấp prefix từ kho', 'Delegate prefixes from'], 'prefix-delegation pool {name}', [p('name', NAME, 'text', 'KHACH')], { clear: 'no prefix-delegation pool' }),
          list('dns', ['DNS server', 'DNS servers'], 'dns-server {ip}', [p('ip', ['Địa chỉ', 'Address'], 'text', '2001:DB8:99::53', { pattern: V6 })]),
          value('domain', ['Tên miền', 'Domain name'], 'domain-name {name}', [p('name', NAME, 'text', 'office.lab')], { clear: 'no domain-name' }),
        ],
      },
    ],
  },
  {
    id: 'nat', group: 'services', only: 'router', label: ['NAT / PAT', 'NAT / PAT'],
    intro: ['Đánh dấu cổng inside và outside ở mục Cổng, rồi thêm quy tắc ở đây.', 'Mark the inside and outside ports under Physical ports, then add the rules here.'],
    blocks: [{
      id: 'nat', label: ['NAT', 'NAT'],
      items: [
        list('pools', ['Pool địa chỉ', 'Address pools'], 'ip nat pool {name} {start} {end} netmask {mask}', [p('name', NAME, 'text', 'PUBLIC'), p('start', ['Từ', 'From'], 'ip', '203.0.113.10'), p('end', ['Đến', 'To'], 'ip', '203.0.113.20'), p('mask', MASK, 'mask', '255.255.255.0')], { clear: 'no ip nat pool {name}' }),
        list('rules', ['NAT động / PAT', 'Dynamic NAT / PAT'], 'ip nat inside source list {acl} {via} {target}[ {overload}]', [p('acl', ['ACL', 'ACL'], 'text', '10'), pick('via', ['Dùng', 'Using'], [['interface', ['IP của cổng', 'Interface address']], ['pool', ['Pool', 'Pool']]]), p('target', ['Cổng hoặc tên pool', 'Interface or pool name'], 'text', 'GigabitEthernet0/1'), { key: 'overload', label: ['PAT', 'PAT'], kind: 'select', options: [['', ['Không', 'No']], ['overload', ['Có (overload)', 'Yes (overload)']]], example: 'overload' }]),
        list('statics', ['NAT tĩnh', 'Static NAT'], 'ip nat inside source static {local} {global}', [p('local', ['IP bên trong', 'Inside local'], 'ip', '10.99.0.10'), p('global', ['IP bên ngoài', 'Inside global'], 'ip', '203.0.113.5')]),
      ],
    }],
  },
  {
    id: 'qos', group: 'services', label: ['QoS', 'QoS'],
    intro: ['Tạo class map, gộp vào policy map, rồi gắn policy vào cổng.', 'Create class maps, use them in a policy map, then attach the policy to a port.'],
    blocks: [
      { id: 'class', label: ['Class map', 'Class map'], header: 'class-map match-{how} {name}', keys: [pick('how', ['Khớp', 'Match'], [['all', ['Mọi điều kiện', 'All lines']], ['any', ['Một điều kiện', 'Any line']]]), p('name', NAME, 'text', 'VOICE')], editable: true, items: [list('match', ['Điều kiện', 'Match'], 'match {what}', [p('what', ['Điều kiện', 'Condition'], 'rest', 'dscp ef')], { hint: ['Ví dụ: dscp ef, access-group 100, protocol http, ip precedence 5', 'For example: dscp ef, access-group 100, protocol http, ip precedence 5'] })] },
      {
        id: 'policy', label: ['Policy map', 'Policy map'], header: 'policy-map {name}', keys: [p('name', NAME, 'text', 'WAN')], editable: true,
        items: [{ type: 'nested', id: 'classes', label: ['Lớp', 'Classes'], block: { id: 'class', label: ['Lớp', 'Class'], header: 'class {name}', keys: [p('name', NAME, 'text', 'class-default')], editable: true, items: [
          value('priority', ['Hàng đợi ưu tiên', 'Priority queue'], 'priority {rate}', [p('rate', ['kbit/s hoặc percent n', 'kbit/s or percent n'], 'rest', 'percent 20')], { clear: 'no priority' }),
          value('bandwidth', ['Băng thông đảm bảo', 'Guaranteed bandwidth'], 'bandwidth {rate}', [p('rate', ['kbit/s hoặc percent n', 'kbit/s or percent n'], 'rest', 'percent 30')], { clear: 'no bandwidth' }),
          value('shape', ['Shape (bit/s)', 'Shape (bit/s)'], 'shape average {bps}', [p('bps', ['bit/s', 'bit/s'], 'number', '1000000')], { clear: 'no shape' }),
          value('mark', ['Đánh dấu DSCP', 'Mark DSCP'], 'set dscp {dscp}', [p('dscp', ['DSCP', 'DSCP'], 'text', 'af31')], { clear: 'no set dscp' }),
        ] } }],
      },
    ],
  },
  {
    id: 'dns', group: 'services', label: ['DNS', 'DNS'],
    blocks: [{
      id: 'dns', label: ['DNS', 'DNS'],
      items: [
        flag('lookup', ['Tra tên miền khi gõ lệnh', 'Resolve names'], 'no ip domain lookup', { invert: true }),
        value('servers', ['DNS server', 'DNS servers'], 'ip name-server {ips}', [p('ips', ['Địa chỉ, cách nhau bằng dấu cách', 'Addresses, separated by spaces'], 'rest', '10.99.0.53')], { clear: 'no ip name-server {ips}' }),
        list('hosts', ['Tên đặt tay', 'Static hosts'], 'ip host {name} {ip}', [p('name', NAME, 'text', 'srv1'), p('ip', IP, 'ip', '10.99.0.10')], { clear: 'no ip host {name}' }),
        flag('server', ['Làm DNS server cho mạng', 'Act as a DNS server'], 'ip dns server'),
      ],
    }],
  },
  {
    id: 'ntp', group: 'services', label: ['Đồng hồ và NTP', 'Clock and NTP'],
    blocks: [{
      id: 'ntp', label: ['NTP', 'NTP'],
      items: [
        value('tz', ['Múi giờ', 'Time zone'], 'clock timezone {name} {hours}[ {minutes}]', [p('name', NAME, 'text', 'ICT'), p('hours', ['Giờ lệch UTC', 'Hours from UTC'], 'text', '7', { pattern: '-?\\d+' }), p('minutes', ['Phút', 'Minutes'], 'number', '0')], { clear: 'no clock timezone' }),
        list('servers', ['NTP server', 'NTP servers'], 'ntp server {ip}', [p('ip', IP, 'ip', '10.99.0.123')]),
        value('master', ['Làm nguồn giờ (stratum)', 'Act as time source (stratum)'], 'ntp master[ {stratum}]', [p('stratum', ['Stratum', 'Stratum'], 'number', '3')], { clear: 'no ntp master' }),
      ],
    }],
  },
  {
    id: 'logging', group: 'services', label: ['Ghi log (Syslog)', 'Logging (syslog)'],
    blocks: [{
      id: 'logging', label: ['Ghi log', 'Logging'],
      items: [
        list('hosts', ['Syslog server', 'Syslog servers'], 'logging host {ip}', [p('ip', IP, 'ip', '10.99.0.14')]),
        value('trap', ['Mức gửi tới server', 'Level sent to servers'], 'logging trap {level}', [pick('level', ['Mức', 'Level'], ['emergencies', 'alerts', 'critical', 'errors', 'warnings', 'notifications', 'informational', 'debugging'], 'warnings')], { clear: 'no logging trap' }),
        value('buffer', ['Bộ đệm log', 'Log buffer'], 'logging buffered {size}[ {level}]', [p('size', ['Byte', 'Bytes'], 'number', '16384'), { key: 'level', label: ['Mức', 'Level'], kind: 'select', options: [['', ['Mọi mức', 'Everything']], 'errors', 'warnings', 'notifications', 'informational', 'debugging'], example: 'informational' }], { clear: 'logging buffered 4096' }),
        value('source', ['Cổng nguồn', 'Source interface'], 'logging source-interface {iface}', [p('iface', IFACE, 'interface', 'GigabitEthernet0/0', { pattern: IFACE_PATTERN })], { clear: 'no logging source-interface' }),
        flag('console', ['Hiện log ở cổng console', 'Show messages on the console'], 'no logging console', { invert: true }),
        flag('sequence', ['Đánh số thứ tự', 'Sequence numbers'], 'service sequence-numbers'),
        flag('loginOk', ['Ghi đăng nhập thành công', 'Log successful logins'], 'login on-success log'),
        flag('loginFail', ['Ghi đăng nhập thất bại', 'Log failed logins'], 'login on-failure log'),
      ],
    }],
  },
  {
    id: 'snmp', group: 'services', label: ['SNMP', 'SNMP'],
    blocks: [{
      id: 'snmp', label: ['SNMP', 'SNMP'],
      items: [
        list('communities', ['Community (v2c)', 'Communities (v2c)'], 'snmp-server community {name} {access}[ {acl}]', [p('name', NAME, 'text', 'MONITOR'), pick('access', ['Quyền', 'Access'], ['RO', 'RW']), p('acl', ['ACL', 'ACL'], 'text', '')], { clear: 'no snmp-server community {name}' }),
        value('location', ['Vị trí', 'Location'], 'snmp-server location {text}', [p('text', ['Vị trí', 'Location'], 'rest', 'Rack 1')], { clear: 'no snmp-server location' }),
        value('contact', ['Liên hệ', 'Contact'], 'snmp-server contact {text}', [p('text', ['Liên hệ', 'Contact'], 'rest', 'NOC')], { clear: 'no snmp-server contact' }),
        list('groups', ['Nhóm v3', 'v3 groups'], 'snmp-server group {name} v3 {level}', [p('name', NAME, 'text', 'ADMINS'), pick('level', ['Mức', 'Level'], ['noauth', 'auth', 'priv'], 'priv')], { clear: 'no snmp-server group {name} v3' }),
        list('hosts', ['Nơi nhận trap', 'Trap receivers'], 'snmp-server host {ip} version {version} {name}', [p('ip', IP, 'ip', '10.99.0.14'), p('version', ['Phiên bản', 'Version'], 'text', '2c', { pattern: '1|2c|3 noauth|3 auth|3 priv' }), p('name', ['Community / user', 'Community / user'], 'text', 'MONITOR')], { clear: 'no snmp-server host {ip}' }),
        flag('traps', ['Gửi trap khi link đổi trạng thái', 'Send link up/down traps'], 'snmp-server enable traps snmp linkdown linkup', {}),
      ],
    }],
  },
  {
    id: 'discovery', group: 'services', label: ['CDP và LLDP', 'CDP and LLDP'],
    blocks: [{ id: 'discovery', label: ['Dò láng giềng', 'Discovery'], items: [flag('cdp', ['CDP', 'CDP'], 'no cdp run', { invert: true }), flag('lldp', ['LLDP', 'LLDP'], 'lldp run')] }],
  },
  // ---- security
  {
    id: 'acl', group: 'security', label: ['Danh sách truy cập (ACL)', 'Access lists (ACL)'],
    intro: ['Các dòng được xét từ trên xuống, và cuối danh sách luôn có deny any ngầm. Gắn ACL vào cổng ở mục Cổng.', 'Lines are checked from the top, and every list ends with an implicit deny any. Attach a list to a port under Physical ports.'],
    blocks: [
      {
        id: 'std', label: ['ACL chuẩn (đánh số)', 'Standard ACL (numbered)'], header: 'access-list {id}', keys: [p('id', ['Số (1-99)', 'Number (1-99)'], 'number', '10')], match: (k) => Number(k.id) < 100 || (Number(k.id) >= 1300 && Number(k.id) < 2000), editable: true, ordered: true,
        items: [list('entries', ['Dòng', 'Entries'], '{action} {src}[ {log}]', [pick('action', ['Xử lý', 'Action'], ['permit', 'deny']), p('src', ['Nguồn', 'Source'], 'text', '10.99.0.0 0.0.0.255', { pattern: 'any|host \\S+|\\d[\\d.]+(?: \\d[\\d.]+)?' }), { key: 'log', label: ['Log', 'Log'], kind: 'select', options: [['', ['Không', 'No']], 'log'], example: '' }])],
      },
      {
        id: 'ext', label: ['ACL mở rộng (đánh số)', 'Extended ACL (numbered)'], header: 'access-list {id}', keys: [p('id', ['Số (100-199)', 'Number (100-199)'], 'number', '100')], match: (k) => (Number(k.id) >= 100 && Number(k.id) < 200) || Number(k.id) >= 2000, editable: true, ordered: true,
        items: [extendedEntries(false)],
      },
      { id: 'named', label: ['ACL mở rộng (đặt tên)', 'Extended ACL (named)'], header: 'ip access-list extended {name}', keys: [p('name', NAME, 'text', 'WEB-ONLY')], editable: true, ordered: true, items: [extendedEntries(true)] },
      { id: 'namedStd', label: ['ACL chuẩn (đặt tên)', 'Standard ACL (named)'], header: 'ip access-list standard {name}', keys: [p('name', NAME, 'text', 'ADMINS')], editable: true, ordered: true, items: [list('entries', ['Dòng', 'Entries'], '[{seq} ]{action} {src}', [p('seq', ['Thứ tự', 'Seq'], 'number', '10'), pick('action', ['Xử lý', 'Action'], ['permit', 'deny']), p('src', ['Nguồn', 'Source'], 'text', '10.99.0.0 0.0.0.255', { pattern: 'any|host \\S+|\\d[\\d.]+(?: \\d[\\d.]+)?' })])] },
      {
        id: 'v6', label: ['ACL IPv6', 'IPv6 ACL'], header: 'ipv6 access-list {name}', keys: [p('name', NAME, 'text', 'WEB6-ONLY')], editable: true, ordered: true,
        items: [list('entries', ['Dòng', 'Entries'], '[sequence {seq} ]{action} {proto} {src}[ {sop} {sport}] {dst}[ {dop} {dport}][ {flag}]', [p('seq', ['Thứ tự', 'Seq'], 'number', '10'), pick('action', ['Xử lý', 'Action'], ['permit', 'deny']), pick('proto', ['Giao thức', 'Protocol'], ['ipv6', 'tcp', 'udp', 'icmp', 'ospf', 'eigrp', 'esp'], 'tcp'), p('src', ['Nguồn', 'Source'], 'text', 'any', { pattern: WHO6 }), p('sop', ['Cổng nguồn', 'Source port'], 'text', '', { pattern: PORT_OP }), p('sport', ['Số cổng', 'Port'], 'text', '', { pattern: PORT_NO }), p('dst', ['Đích', 'Destination'], 'text', '2001:DB8:99::/64', { pattern: WHO6 }), p('dop', ['Cổng đích', 'Destination port'], 'text', 'eq', { pattern: PORT_OP }), p('dport', ['Số cổng', 'Port'], 'text', '443', { pattern: PORT_NO }), p('flag', ['Thêm', 'Extra'], 'text', '', { pattern: '[a-z][a-z-]*(?: log)?' })])],
      },
    ],
  },
  {
    id: 'hours', group: 'security', label: ['Khung giờ', 'Time ranges'],
    intro: ['Đặt tên cho một khung giờ (giờ làm việc, cuối tuần) rồi ghi tên đó vào quy tắc truy cập. Thiết bị xét theo đồng hồ của chính nó.', 'Name a span of time (office hours, weekends) and put the name in an access rule. The device goes by its own clock.'],
    blocks: [{
      id: 'range', label: ['Khung giờ', 'Time range'], header: 'time-range {name}', keys: [p('name', NAME, 'text', 'OFFICE-HOURS')], editable: true,
      items: [
        list('periodic', ['Lặp lại', 'Repeats'], 'periodic {days} {from} to {to}', [p('days', ['Ngày (daily, weekdays, weekend, Monday...)', 'Days (daily, weekdays, weekend, Monday...)'], 'text', 'weekdays', { pattern: '[A-Za-z]+(?: [A-Za-z]+)*' }), p('from', ['Từ', 'From'], 'text', '8:00', { pattern: '\\d{1,2}:\\d\\d' }), p('to', ['Đến', 'To'], 'text', '17:00', { pattern: '\\d{1,2}:\\d\\d' })]),
        value('absolute', ['Chỉ trong khoảng', 'Only between'], 'absolute[ start {start}][ end {end}]', [p('start', ['Bắt đầu', 'Start'], 'text', '8:00 1 January 2027', { pattern: MOMENT }), p('end', ['Kết thúc', 'End'], 'text', '17:00 31 January 2027', { pattern: MOMENT })], { clear: 'no absolute' }),
      ],
    }],
  },
  {
    id: 'users', group: 'security', label: ['Mật khẩu và người dùng', 'Passwords and users'],
    blocks: [{
      id: 'users', label: ['Tài khoản', 'Accounts'],
      items: [
        value('enableSecret', ['Mật khẩu enable', 'Enable secret'], 'enable secret {secret}', [p('secret', ['Mật khẩu', 'Secret'], 'secret', 'Lab-Pass1')], { clear: 'no enable secret' }),
        list('users', ['Người dùng', 'Users'], 'username {name}[ privilege {priv}] {kind} {secret}', [p('name', NAME, 'text', 'admin'), p('priv', ['Quyền (1-15)', 'Privilege (1-15)'], 'number', '15'), pick('kind', ['Lưu dạng', 'Stored as'], ['secret', 'password']), p('secret', ['Mật khẩu', 'Password'], 'secret', 'Lab-Pass1')], { clear: 'no username {name}' }),
        flag('encrypt', ['Che mật khẩu trong cấu hình', 'Encrypt passwords in the configuration'], 'service password-encryption'),
        value('minLength', ['Độ dài mật khẩu tối thiểu', 'Minimum password length'], 'security passwords min-length {n}', [p('n', ['Ký tự', 'Characters'], 'number', '8')], { clear: 'no security passwords min-length' }),
        value('block', ['Khóa đăng nhập khi sai nhiều lần', 'Block repeated login failures'], 'login block-for {sec} attempts {tries} within {within}', [p('sec', ['Khóa (giây)', 'Block (s)'], 'number', '120'), p('tries', ['Số lần sai', 'Attempts'], 'number', '3'), p('within', ['Trong (giây)', 'Within (s)'], 'number', '60')], { clear: 'no login block-for' }),
      ],
    }],
  },
  {
    id: 'access', group: 'security', label: ['SSH, console và VTY', 'SSH, console and VTY'],
    intro: ['SSH cần hostname, tên miền và khóa RSA (nút Tạo khóa RSA ở mục Tổng quan).', 'SSH needs a hostname, a domain name and RSA keys (the Generate RSA keys button under Overview).'],
    blocks: [
      { id: 'ssh', label: ['SSH', 'SSH'], items: [value('domain', ['Tên miền', 'Domain name'], 'ip domain-name {name}', [p('name', NAME, 'text', 'office.lab')], { clear: 'no ip domain-name' }), value('version', ['Phiên bản SSH', 'SSH version'], 'ip ssh version {n}', [pick('n', ['Phiên bản', 'Version'], ['2', '1'])], { clear: 'no ip ssh version' })] },
      ...(['console', 'vty'] as const).map((kind): BlockSpec => ({
        id: kind, label: kind === 'console' ? ['Cổng console', 'Console port'] : ['Truy cập từ xa (VTY)', 'Remote access (VTY)'], header: kind === 'console' ? 'line con 0' : 'line vty 0 {last}', keys: kind === 'console' ? [] : [p('last', ['VTY cuối', 'Last VTY'], 'number', '4')],
        items: [
          value('password', ['Mật khẩu line', 'Line password'], 'password {secret}', [p('secret', ['Mật khẩu', 'Password'], 'secret', 'Lab-Pass1')], { clear: 'no password' }),
          value('login', ['Cách đăng nhập', 'Login'], '{how}', [pick('how', ['Cách', 'Method'], [['login', ['Mật khẩu line', 'Line password']], ['login local', ['Tài khoản người dùng', 'User account']]], 'login local')], { clear: 'no login' }),
          value('timeout', ['Tự thoát sau', 'Idle timeout'], 'exec-timeout {min} {sec}', [p('min', ['Phút', 'Minutes'], 'number', '5'), p('sec', ['Giây', 'Seconds'], 'number', '0')], { clear: 'no exec-timeout' }),
          flag('sync', ['Log không chen vào lệnh đang gõ', 'Messages do not break up typing'], 'logging synchronous'),
          ...(kind === 'vty' ? [
            value('transport', ['Giao thức cho phép', 'Allowed protocols'], 'transport input {what}', [pick('what', ['Giao thức', 'Protocol'], [['ssh', ['Chỉ SSH', 'SSH only']], ['telnet', ['Chỉ Telnet', 'Telnet only']], ['none', ['Không cho phép', 'None']]])], { clear: 'transport input all' }),
            value('acl6', ['Giới hạn IPv6 bằng ACL', 'Restrict IPv6 with an ACL'], 'ipv6 access-class {acl} in', [p('acl', ['ACL IPv6', 'IPv6 ACL'], 'text', 'WEB6-ONLY')], { clear: 'no ipv6 access-class {acl} in' }),
            value('acl', ['Giới hạn bằng ACL', 'Restrict with an ACL'], 'access-class {acl} in', [p('acl', ['ACL', 'ACL'], 'text', '10')], { clear: 'no access-class {acl} in' }),
          ] : []),
        ],
      })),
    ],
  },
  {
    id: 'aaa', group: 'security', label: ['AAA', 'AAA'],
    blocks: [
      { id: 'aaa', label: ['AAA', 'AAA'], items: [
        flag('model', ['Bật AAA (aaa new-model)', 'Enable AAA (aaa new-model)'], 'aaa new-model'),
        list('login', ['Xác thực đăng nhập', 'Login authentication'], 'aaa authentication login {list} {methods}', [p('list', ['Danh sách', 'List'], 'text', 'default'), p('methods', ['Phương thức', 'Methods'], 'rest', 'group tacacs+ local')], { clear: 'no aaa authentication login {list}' }),
        list('ppp', ['Xác thực thuê bao PPPoE', 'PPPoE subscriber login'], 'aaa authentication ppp {list} {methods}', [p('list', ['Danh sách', 'List'], 'text', 'default'), p('methods', ['Phương thức', 'Methods'], 'rest', 'group radius local')], { clear: 'no aaa authentication ppp {list}' }),
        list('exec', ['Phân quyền exec', 'Exec authorization'], 'aaa authorization exec {list} {methods}', [p('list', ['Danh sách', 'List'], 'text', 'default'), p('methods', ['Phương thức', 'Methods'], 'rest', 'group tacacs+ local')], { clear: 'no aaa authorization exec {list}' }),
      ] },
      { id: 'radius', label: ['RADIUS server', 'RADIUS server'], header: 'radius server {name}', keys: [p('name', NAME, 'text', 'RAD1')], editable: true, items: [value('address', IP, 'address ipv4 {ip}[ auth-port {auth} acct-port {acct}]', [p('ip', IP, 'ip', '10.99.0.12'), p('auth', ['Cổng auth', 'Auth port'], 'number', '1812'), p('acct', ['Cổng acct', 'Acct port'], 'number', '1813')], { clear: 'no address ipv4' }), value('key', ['Khóa chung', 'Shared key'], 'key {secret}', [p('secret', ['Khóa', 'Key'], 'secret', 'Lab-Key1')], { clear: 'no key' })] },
      { id: 'tacacs', label: ['TACACS+ server', 'TACACS+ server'], header: 'tacacs server {name}', keys: [p('name', NAME, 'text', 'TAC1')], editable: true, items: [value('address', IP, 'address ipv4 {ip}', [p('ip', IP, 'ip', '10.99.0.13')], { clear: 'no address ipv4' }), value('key', ['Khóa chung', 'Shared key'], 'key {secret}', [p('secret', ['Khóa', 'Key'], 'secret', 'Lab-Key1')], { clear: 'no key' })] },
    ],
  },
  // ---- system
  {
    id: 'system', group: 'system', label: ['Tên và thông báo', 'Name and banners'],
    blocks: [{
      id: 'system', label: ['Hệ thống', 'System'],
      items: [
        value('hostname', ['Hostname', 'Hostname'], 'hostname {name}', [p('name', NAME, 'text', 'R1-HQ')], { clear: 'no hostname' }),
        value('motd', ['Banner MOTD', 'MOTD banner'], 'banner motd ^C{text}^C', [p('text', ['Nội dung', 'Text'], 'rest', 'Authorized access only')], { clear: 'no banner motd' }),
        value('bannerLogin', ['Banner đăng nhập', 'Login banner'], 'banner login ^C{text}^C', [p('text', ['Nội dung', 'Text'], 'rest', 'Log in with your own account')], { clear: 'no banner login' }),
        flag('http', ['Web server (HTTP)', 'Web server (HTTP)'], 'ip http server'),
        flag('https', ['Web server (HTTPS)', 'Web server (HTTPS)'], 'ip http secure-server'),
        flag('restconf', ['RESTCONF', 'RESTCONF'], 'restconf'),
        flag('netconf', ['NETCONF', 'NETCONF'], 'netconf-yang'),
      ],
    }],
  },
];

function extendedEntries(named: boolean): ListItem {
  const addr = '(?:any|host \\S+|\\d[\\d.]+ \\d[\\d.]+)';
  const port = '(?:(?:eq|gt|lt|neq) \\S+|range \\S+ \\S+)';
  return list('entries', ['Dòng', 'Entries'], `${named ? '[{seq} ]' : ''}{action} {proto} {src}[ {sport}] {dst}[ {dport}][ {opt}]`, [
    ...(named ? [p('seq', ['Thứ tự', 'Seq'], 'number', '10')] : []),
    pick('action', ['Xử lý', 'Action'], ['permit', 'deny']),
    pick('proto', ['Giao thức', 'Protocol'], ['ip', 'tcp', 'udp', 'icmp', 'ospf', 'eigrp'], 'tcp'),
    p('src', ['Nguồn', 'Source'], 'text', '10.99.0.0 0.0.0.255', { pattern: addr }),
    p('sport', ['Cổng nguồn', 'Source port'], 'text', '', { pattern: port }),
    p('dst', ['Đích', 'Destination'], 'text', 'any', { pattern: addr }),
    p('dport', ['Cổng đích', 'Destination port'], 'text', 'eq 443', { pattern: port }),
    p('opt', ['Tùy chọn', 'Options'], 'rest', '', { pattern: '(?!(?:eq|gt|lt|neq|range) ).+' }),
  ]);
}

/** Forms of routers and switches that a firewall has too, without the settings it refuses. */
const forFirewall = (s: Section): Section => ({ ...s, blocks: s.blocks.map((b) => ({ ...b, items: inFirewallWords(b.items.filter((i) => !SHARED_WITH_FIREWALL[s.id]!.includes(i.id))) })).filter((b) => !ROUTER_BLOCKS.includes(b.id)) });

export const sectionsFor = (kind: DeviceClass): Section[] =>
  kind === 'firewall'
    ? [...FIREWALL_SECTIONS, ...SECTIONS.filter((s) => s.id in SHARED_WITH_FIREWALL).map(forFirewall)].sort((a, b) => ORDER.indexOf(a.group) - ORDER.indexOf(b.group))
    : withExtras(SECTIONS, kind).filter((s) => !s.only || s.only === kind).map((s) => (kind === 'switch' && s.id === 'system' ? { ...s, blocks: s.blocks.map((b) => ({ ...b, items: b.items.filter((i) => !ROUTER_APIS.includes(i.id)) })) } : s));
/** Programmable interfaces only the routers here have. */
/** Routing blocks only routers and switches have. */
const ROUTER_BLOCKS = ['named', 'eigrp6', 'rip6'];
const ROUTER_APIS = ['restconf', 'netconf'];
const ORDER = Object.keys(GROUPS);
