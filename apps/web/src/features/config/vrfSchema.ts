/** Forms for VRFs, label switching (MPLS with LDP) and the VPNs a provider builds from the two. */
import { L3Device } from '@ccna-sim/engine';
import { DESC, IFACE, IFACE_PATTERN, MASK, NAME, NET, REDIST, REDIST_IGP, WILD, flag, list, p, value } from './fields';
import type { Item, Param } from './model';
import type { Section } from './schema';

const VRF = (example = 'KHACH-A'): Param => p('vrf', ['VRF', 'VRF'], 'text', example, { suggest: (d) => (d instanceof L3Device ? [...d.vrfs.keys()] : []) });
const TARGET = p('rt', ['Route target', 'Route target'], 'text', '65000:1', { pattern: '[\\d.]+:\\d+' });
const NEIGHBOR = p('ip', ['Láng giềng', 'Neighbor'], 'ip', '10.99.0.2');

/** Moving an interface takes its addresses away, so the form types them again. */
export const VRF_IF = value('vrf', ['Thuộc VRF', 'Member of VRF'], 'vrf forwarding {vrf}', [VRF()], {
  clear: 'no vrf forwarding', wipes: ['ip', 'v6', 'v6ll', 'v6on', 'hsrp', 'hsrpPrio', 'hsrpPre', 'hsrpTrack', 'vrrp', 'vrrpPrio', 'glbp', 'glbpPrio', 'glbpPre'],
  hint: ['Bảng định tuyến riêng của một khách hàng hoặc phòng ban. Tạo VRF ở mục VRF trước.', 'A routing table of its own for a customer or department. Create the VRF under VRFs first.'],
});
export const MPLS_IF = flag('mpls', ['MPLS: đổi nhãn với láng giềng (LDP)', 'MPLS: labels with the neighbor (LDP)'], 'mpls ip');

export const BGP_VPN: Item[] = [
  {
    type: 'nested', id: 'vpnv4', label: ['VPNv4 (giữa các router PE)', 'VPNv4 (between PE routers)'],
    block: {
      id: 'vpnv4', label: ['Nhóm địa chỉ VPNv4', 'VPNv4 address family'], header: 'address-family vpnv4', editable: true,
      items: [
        list('active', ['Trao đổi VPNv4 với', 'Exchange VPNv4 with'], 'neighbor {ip} activate', [NEIGHBOR]),
        list('community', ['Gửi community (route target)', 'Send communities (route targets)'], 'neighbor {ip} send-community {kind}', [NEIGHBOR, { key: 'kind', label: ['Loại', 'Kind'], kind: 'select', options: ['extended', 'both'], example: 'both' }], { clear: 'no neighbor {ip} send-community' }),
        list('clients', ['Route reflector: client', 'Route reflector: clients'], 'neighbor {ip} route-reflector-client', [NEIGHBOR]),
      ],
    },
  },
  {
    type: 'nested', id: 'vrfs', label: ['BGP trong từng VRF (với router khách hàng)', 'BGP in each VRF (with customer routers)'],
    block: {
      id: 'vrfs', label: ['VRF', 'VRF'], header: 'address-family ipv4 vrf {vrf}', keys: [VRF()], editable: true,
      items: [
        list('neighbors', ['Láng giềng', 'Neighbors'], 'neighbor {ip} remote-as {as}', [NEIGHBOR, p('as', ['AS', 'AS'], 'number', '65100')], { clear: 'no neighbor {ip}' }),
        list('override', ['Thay AS của khách bằng AS nhà mạng (as-override)', 'Our AS in place of the customer\'s (as-override)'], 'neighbor {ip} as-override', [NEIGHBOR], { hint: ['Cần khi các chi nhánh dùng chung một số AS.', 'Needed when the sites share one AS number.'] }),
        list('networks', ['Mạng quảng bá', 'Networks'], 'network {net}[ mask {mask}]', [p('net', NET, 'ip', '172.31.99.0'), p('mask', MASK, 'mask', '255.255.255.0')]),
        list('redist', REDIST, 'redistribute {proto}[ metric {metric}][ route-map {map}]', [p('proto', ['Nguồn', 'Source'], 'text', 'connected', { pattern: REDIST_IGP }), p('metric', ['MED', 'MED'], 'number', '5'), p('map', ['Route map', 'Route map'], 'text', '')], { clear: 'no redistribute {proto}' }),
      ],
    },
  },
];

export const VRF_SECTIONS: Section[] = [
  {
    id: 'vrf', group: 'routing', label: ['VRF', 'VRFs'],
    intro: ['Mỗi VRF là một bảng định tuyến riêng trên cùng thiết bị, nên hai khách hàng có thể dùng trùng địa chỉ. Gán cổng vào VRF ở mục cổng.', 'Each VRF is a routing table of its own on the same device, so two customers may use the same addresses. Put interfaces in a VRF in the interface forms.'],
    blocks: [
      {
        id: 'vrf', label: ['VRF', 'VRF'], header: 'vrf definition {vrf}', keys: [VRF()], editable: true,
        items: [
          value('note', DESC, 'description {text}', [p('text', DESC, 'rest', 'Khach hang A')], { clear: 'no description' }),
          value('rd', ['Route distinguisher (RD)', 'Route distinguisher (RD)'], 'rd {rt}', [{ ...TARGET, label: ['RD', 'RD'] }]),
          list('export', ['Route target: xuất', 'Route targets: export'], 'route-target export {rt}', [TARGET]),
          list('import', ['Route target: nhập', 'Route targets: import'], 'route-target import {rt}', [TARGET], { hint: ['Nhập target của VRF khác để hai bên thấy route của nhau.', 'Import the target of another VRF to see its routes.'] }),
          { type: 'nested', id: 'v4', label: ['Dùng IPv4', 'Uses IPv4'], block: { id: 'v4', label: ['IPv4', 'IPv4'], header: 'address-family ipv4', editable: true, items: [] } },
          { type: 'nested', id: 'v6', label: ['Dùng IPv6', 'Uses IPv6'], block: { id: 'v6', label: ['IPv6', 'IPv6'], header: 'address-family ipv6', editable: true, items: [] } },
        ],
      },
      {
        id: 'routes', label: ['Route tĩnh trong VRF', 'Static routes in VRFs'],
        items: [list('routes', ['IPv4', 'IPv4'], 'ip route vrf {vrf} {net} {mask}[ {iface}][ {hop}][ {ad}][ {global}]', [
          VRF(), p('net', NET, 'ip', '10.98.0.0'), p('mask', MASK, 'mask', '255.255.0.0'), p('iface', ['Cổng ra', 'Exit interface'], 'interface', '', { pattern: IFACE_PATTERN }), p('hop', ['Next hop', 'Next hop'], 'ip', '10.99.0.2'), p('ad', ['AD', 'AD'], 'number', '200'),
          { key: 'global', label: ['Next hop ở', 'Next hop in'], kind: 'select', options: [['', ['Chính VRF', 'The VRF']], ['global', ['Bảng chung', 'Global table']]], example: '' },
        ])],
      },
      {
        id: 'ospf', label: ['OSPF trong VRF', 'OSPF in a VRF'], header: 'router ospf {pid} vrf {vrf}', keys: [p('pid', ['Process ID', 'Process ID'], 'number', '10'), VRF()], editable: true,
        items: [
          value('rid', ['Router ID', 'Router ID'], 'router-id {rid}', [p('rid', ['Router ID', 'Router ID'], 'ip', '1.1.1.1')], { clear: 'no router-id' }),
          list('networks', ['Mạng quảng bá', 'Networks'], 'network {net} {wild} area {area}', [p('net', NET, 'ip', '10.99.0.0'), p('wild', WILD, 'wildcard', '0.0.0.255'), p('area', ['Vùng', 'Area'], 'number', '0')]),
          list('redist', REDIST, 'redistribute {proto}[ metric {metric}][ metric-type {type}][ subnets]', [p('proto', ['Nguồn', 'Source'], 'text', 'static', { pattern: REDIST_IGP }), p('metric', ['Metric', 'Metric'], 'number', '50'), { key: 'type', label: ['Kiểu', 'Type'], kind: 'select', options: [['', ['E2', 'E2']], ['1', ['E1', 'E1']]], example: '' }], { clear: 'no redistribute {proto}' }),
        ],
      },
    ],
  },
  {
    id: 'mpls', group: 'routing', only: 'router', label: ['MPLS', 'MPLS'],
    intro: ['Lõi nhà mạng chuyển gói theo nhãn thay vì tra bảng định tuyến. Bật MPLS ở từng cổng nối giữa các router lõi (mục Cổng vật lý), chạy OSPF để mọi router biết loopback của nhau, rồi dùng BGP VPNv4 cho VPN của khách.', 'The core of a provider forwards by label instead of by routing table. Turn MPLS on at each port between core routers (Physical ports), run OSPF so that every router knows the loopbacks, then use BGP VPNv4 for the customers\' VPNs.'],
    blocks: [{
      id: 'mpls', label: ['MPLS', 'MPLS'],
      items: [
        flag('on', ['Chuyển mạch nhãn trên router', 'Label switching on this router'], 'no mpls ip', { invert: true }),
        value('rid', ['LDP router ID lấy từ cổng', 'LDP router ID from interface'], 'mpls ldp router-id {iface}', [p('iface', IFACE, 'interface', 'Loopback0', { pattern: IFACE_PATTERN })], { clear: 'no mpls ldp router-id', hint: ['Địa chỉ này phải có trong bảng định tuyến của các router lân cận.', 'The neighbors must have a route to this address.'] }),
      ],
    }],
  },
];
