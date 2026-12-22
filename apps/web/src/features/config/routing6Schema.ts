/** Forms for routing IPv6 (OSPFv3, EIGRP, RIPng, BGP), for EIGRP named mode, and for BGP peer groups. */
import { IFACE, IFACE_PATTERN, IP, NAME, NET, PRIO, REDIST, SECRET, V6, WILD, flag, list, p, pick, value } from './fields';
import type { BlockSpec, Item, Label, Values } from './model';

const AS: Label = ['Số AS', 'AS number'];
const AREA: Label = ['Vùng', 'Area'];
const RID: Label = ['Router ID', 'Router ID'];
const PATHS: Label = ['Số đường', 'Paths'];
const SOURCES6 = 'static|connected|rip \\S+|bgp \\d+|eigrp \\d+|ospf \\d+';
const PREFIX6 = `${V6}/\\d+`;
const HEX32 = '0123456789abcdef0123456789abcdef';

const routerId = (line = 'router-id') => value('rid', RID, `${line} {rid}`, [p('rid', RID, 'ip', '1.1.1.1')], { clear: `no ${line}` });
const passive = [
  flag('passiveDefault', ['Mọi cổng đều passive', 'Every interface passive'], 'passive-interface default'),
  list('passive', ['Cổng passive', 'Passive interfaces'], 'passive-interface {iface}', [p('iface', IFACE, 'interface', 'GigabitEthernet0/0', { pattern: IFACE_PATTERN })]),
];
const paths = value('paths', ['Số đường bằng nhau tối đa', 'Maximum equal paths'], 'maximum-paths {n}', [p('n', PATHS, 'number', '2')], { clear: 'no maximum-paths' });
const variance = value('variance', ['Variance (chia tải không đều)', 'Variance (unequal cost)'], 'variance {n}', [p('n', ['Hệ số', 'Factor'], 'number', '2')], { clear: 'no variance' });
const redistribute = (metric: Label, example: string, pattern?: string) => list('redist', REDIST, 'redistribute {proto}[ metric {metric}][ route-map {map}]', [p('proto', ['Nguồn', 'Source'], 'text', 'static', { pattern: SOURCES6 }), p('metric', metric, pattern ? 'text' : 'number', example, pattern ? { pattern } : {}), p('map', ['Route map', 'Route map'], 'text', '')], { clear: 'no redistribute {proto}' });
const EIGRP_METRIC: Label = ['Metric: BW delay tin cậy tải MTU', 'Metric: BW delay reliability load MTU'];
const eigrpRedistribute = redistribute(EIGRP_METRIC, '10000 100 255 1 1500', '\\d+ \\d+ \\d+ \\d+ \\d+');
const stub = value('stub', ['Router stub', 'Stub router'], 'eigrp stub[ {kinds}]', [p('kinds', ['Quảng bá', 'Advertise'], 'rest', 'connected summary')], { clear: 'no eigrp stub' });

/** Virtual links read the same in both versions of OSPF. */
export const VIRTUAL_LINKS = list('virtual', ['Virtual link (nối vùng xa về vùng 0)', 'Virtual links (join a far area to area 0)'], 'area {area} virtual-link {rid}', [p('area', ['Đi qua vùng', 'Through area'], 'number', '1'), p('rid', ['Router ID bên kia', 'Far router ID'], 'ip', '3.3.3.3')], { hint: ['Cấu hình ở cả hai router biên của vùng đi qua. Vùng đó không được là stub.', 'Set it on both border routers of the area crossed, which cannot be a stub.'] });

export const OSPF6_BLOCK: BlockSpec = {
  id: 'ospf6', label: ['Tiến trình OSPFv3 (IPv6)', 'OSPFv3 process (IPv6)'], header: 'ipv6 router ospf {pid}', keys: [p('pid', ['Process ID', 'Process ID'], 'number', '1')], editable: true,
  items: [
    routerId(),
    list('stub', ['Vùng: stub', 'Area: stub'], 'area {area} stub[ {mode}]', [p('area', AREA, 'number', '10'), { key: 'mode', label: ['Kiểu', 'Type'], kind: 'select', options: [['', ['Stub', 'Stub']], ['no-summary', ['Totally stubby', 'Totally stubby']]], example: 'no-summary' }], { clear: 'no area {area} stub' }),
    list('nssa', ['Vùng: NSSA', 'Area: NSSA'], 'area {area} nssa[ {mode}]', [p('area', AREA, 'number', '20'), { key: 'mode', label: ['Kiểu', 'Type'], kind: 'select', options: [['', ['NSSA', 'NSSA']], ['no-summary', ['Totally NSSA', 'Totally NSSA']], ['default-information-originate', ['Kèm default route', 'With a default route']]], example: '' }], { clear: 'no area {area} nssa' }),
    list('range', ['Vùng: tóm tắt route', 'Area: summary range'], 'area {area} range {prefix}[ {mode}]', [p('area', AREA, 'number', '10'), p('prefix', NET, 'text', '2001:db8:10::/48', { pattern: PREFIX6 }), { key: 'mode', label: ['Quảng bá', 'Advertise'], kind: 'select', options: [['', ['Có', 'Yes']], ['not-advertise', ['Không', 'No']]], example: '' }], { clear: 'no area {area} range {prefix}' }),
    list('areaAuth', ['Vùng: xác thực IPsec', 'Area: IPsec authentication'], 'area {area} authentication ipsec spi {spi} md5 {key}', [p('area', AREA, 'number', '0'), p('spi', ['SPI (từ 256)', 'SPI (from 256)'], 'number', '500'), p('key', ['Khóa (32 số hexa)', 'Key (32 hex digits)'], 'secret', HEX32)], { clear: 'no area {area} authentication' }),
    VIRTUAL_LINKS,
    paths,
    ...passive,
    value('default', ['Quảng bá default route', 'Advertise a default route'], 'default-information originate[ {always}]', [{ key: 'always', label: ['Khi nào', 'When'], kind: 'select', options: [['', ['Khi có default route', 'When there is one']], ['always', ['Luôn luôn', 'Always']]], example: '' }], { clear: 'no default-information originate' }),
    value('refbw', ['Reference bandwidth (Mbit/s)', 'Reference bandwidth (Mbit/s)'], 'auto-cost reference-bandwidth {mbps}', [p('mbps', ['Mbit/s', 'Mbit/s'], 'number', '1000')], { clear: 'no auto-cost reference-bandwidth' }),
    redistribute(['Metric', 'Metric'], '5'),
  ],
};

export const RIP6_BLOCK: BlockSpec = {
  id: 'rip6', label: ['RIPng (IPv6)', 'RIPng (IPv6)'], header: 'ipv6 router rip {name}', keys: [p('name', NAME, 'text', 'CONG-TY')], editable: true,
  items: [value('distance', ['Độ tin cậy (AD)', 'Administrative distance'], 'distance {n}', [p('n', ['AD', 'AD'], 'number', '130')], { clear: 'no distance' }), redistribute(['Metric (hop)', 'Metric (hops)'], '2')],
};

export const EIGRP6_BLOCK: BlockSpec = {
  id: 'eigrp6', label: ['EIGRP cho IPv6', 'EIGRP for IPv6'], header: 'ipv6 router eigrp {as}', keys: [p('as', AS, 'number', '100')], editable: true,
  items: [routerId('eigrp router-id'), flag('off', ['Đang chạy', 'Running'], 'shutdown', { invert: true }), ...passive, variance, paths, stub, eigrpRedistribute],
};

const isName = (k: Values) => !/^\d+$/.test(k.name ?? '');
const seconds = (id: string, label: Label, line: string, n: string) => value(id, label, `${line} {sec}`, [p('sec', ['Giây', 'Seconds'], 'number', n)], { clear: `no ${line}` });
const family = (v: '4' | '6'): BlockSpec => ({
  id: `af${v}`, label: v === '4' ? ['Nhóm địa chỉ IPv4', 'IPv4 address family'] : ['Nhóm địa chỉ IPv6', 'IPv6 address family'],
  header: `address-family ipv${v} unicast autonomous-system {as}`, keys: [p('as', AS, 'number', '100')], editable: true,
  items: [
    ...(v === '4' ? [list('networks', ['Mạng', 'Networks'], 'network {net}[ {wild}]', [p('net', NET, 'ip', '10.99.0.0'), p('wild', WILD, 'wildcard', '0.0.0.255')])] : []),
    routerId('eigrp router-id'),
    stub,
    {
      type: 'nested', id: 'ports', label: ['Cổng (af-interface)', 'Interfaces (af-interface)'],
      block: {
        id: 'port', label: ['Cổng', 'Interface'], header: 'af-interface {iface}', keys: [p('iface', ['Cổng, hoặc default cho mọi cổng', 'Interface, or default for all'], 'text', 'GigabitEthernet0/1', { pattern: `default|${IFACE_PATTERN}` })], editable: true,
        items: [
          seconds('hello', ['Hello (giây)', 'Hello (seconds)'], 'hello-interval', '3'),
          seconds('hold', ['Hold (giây)', 'Hold (seconds)'], 'hold-time', '9'),
          flag('passive', ['Passive', 'Passive'], 'passive-interface'),
          ...(v === '6' ? [flag('off', ['Không chạy EIGRP ở cổng này', 'Leave this interface out'], 'shutdown')] : []),
          value('auth', ['Xác thực', 'Authentication'], 'authentication mode {mode}', [pick('mode', ['Kiểu', 'Mode'], ['md5'])], { clear: 'no authentication mode' }),
          value('chain', ['Key chain', 'Key chain'], 'authentication key-chain {chain}', [p('chain', ['Key chain', 'Key chain'], 'text', 'WAN-KEYS')], { clear: 'no authentication key-chain' }),
          v === '4'
            ? list('summary', ['Tóm tắt route', 'Summary routes'], 'summary-address {net} {mask}', [p('net', NET, 'ip', '10.96.0.0'), p('mask', ['Subnet mask', 'Subnet mask'], 'mask', '255.252.0.0')])
            : list('summary', ['Tóm tắt route', 'Summary routes'], 'summary-address {prefix}', [p('prefix', NET, 'text', '2001:db8:10::/48', { pattern: PREFIX6 })]),
        ],
      },
    },
    { type: 'nested', id: 'topology', label: ['Chia tải, phân phối lại', 'Load sharing, redistribution'], block: { id: 'base', label: ['Bảng gốc', 'Base topology'], header: 'topology base', items: [variance, paths, eigrpRedistribute] } },
  ],
});

export const NAMED_EIGRP_BLOCK: BlockSpec = {
  id: 'named', label: ['EIGRP named mode (IPv4 và IPv6)', 'EIGRP named mode (IPv4 and IPv6)'], header: 'router eigrp {name}', keys: [p('name', NAME, 'text', 'CONG-TY', { pattern: '[A-Za-z][\\w-]*' })], match: isName, editable: true,
  items: [{ type: 'nested', id: 'af4', label: ['IPv4', 'IPv4'], block: family('4') }, { type: 'nested', id: 'af6', label: ['IPv6', 'IPv6'], block: family('6') }],
};

export const PEER = `[\\da-fA-F:.]+|[A-Za-z][\\w-]*`;
const WHO: Label = ['Láng giềng hoặc nhóm', 'Neighbor or group'];
const who = (example = '10.99.0.2') => p('ip', WHO, 'text', example, { pattern: PEER });

export const BGP_GROUPS: Item[] = [
  list('groups', ['Nhóm láng giềng (peer-group)', 'Peer groups'], 'neighbor {name} peer-group', [p('name', NAME, 'text', 'KHACH-HANG', { pattern: '[A-Za-z][\\w-]*' })], { hint: ['Đặt AS, route map… cho nhóm một lần; mọi láng giềng trong nhóm dùng chung.', 'Give the group an AS, route maps and so on once; all its members share them.'] }),
  list('members', ['Láng giềng thuộc nhóm', 'Group members'], 'neighbor {ip} peer-group {name}', [p('ip', IP, 'text', '10.99.0.2', { pattern: '[\\da-fA-F:.]+' }), p('name', ['Nhóm', 'Group'], 'text', 'KHACH-HANG')]),
];

export const BGP_IPV6: Item = {
  type: 'nested', id: 'af6', label: ['IPv6 (address-family ipv6)', 'IPv6 (address-family ipv6)'],
  block: {
    id: 'af6', label: ['Nhóm địa chỉ IPv6', 'IPv6 address family'], header: 'address-family ipv6', editable: true,
    items: [
      list('networks', ['Mạng quảng bá', 'Networks'], 'network {prefix}', [p('prefix', NET, 'text', '2001:db8:99::/48', { pattern: PREFIX6 })], { hint: ['Mạng phải có đúng như vậy trong bảng định tuyến IPv6.', 'The exact network must be in the IPv6 routing table.'] }),
      list('active', ['Trao đổi IPv6 với', 'Exchange IPv6 with'], 'neighbor {ip} activate', [who()]),
      list('nhs', ['Next-hop-self', 'Next-hop-self'], 'neighbor {ip} next-hop-self', [who()]),
      list('maps', ['Route map theo láng giềng', 'Neighbor route maps'], 'neighbor {ip} route-map {map} {dir}', [who(), p('map', ['Route map', 'Route map'], 'text', 'POLICY'), pick('dir', ['Chiều', 'Direction'], ['in', 'out'])]),
      list('clients', ['Route reflector: client', 'Route reflector: clients'], 'neighbor {ip} route-reflector-client', [who()]),
      list('default', ['Gửi default route', 'Send a default route'], 'neighbor {ip} default-originate', [who()]),
      paths,
      redistribute(['MED', 'MED'], '5'),
    ],
  },
};

/** What an interface says about routing IPv6. */
export const ROUTING6_IF: Item[] = [
  value('ospf6Area', ['OSPFv3: tham gia vùng', 'OSPFv3: join area'], 'ipv6 ospf {pid} area {area}', [p('pid', ['Tiến trình', 'Process'], 'number', '1'), p('area', AREA, 'number', '0')]),
  value('ospf6Cost', ['OSPFv3: cost', 'OSPFv3: cost'], 'ipv6 ospf cost {cost}', [p('cost', ['Cost', 'Cost'], 'number', '25')], { clear: 'no ipv6 ospf cost' }),
  value('ospf6Prio', ['OSPFv3: ưu tiên bầu DR', 'OSPFv3: DR priority'], 'ipv6 ospf priority {prio}', [p('prio', PRIO, 'number', '50')], { clear: 'no ipv6 ospf priority' }),
  value('ospf6Net', ['OSPFv3: kiểu mạng', 'OSPFv3: network type'], 'ipv6 ospf network {type}', [pick('type', ['Kiểu', 'Type'], ['point-to-point', 'broadcast'])], { clear: 'no ipv6 ospf network' }),
  value('ospf6Hello', ['OSPFv3: hello (giây)', 'OSPFv3: hello (seconds)'], 'ipv6 ospf hello-interval {sec}', [p('sec', ['Giây', 'Seconds'], 'number', '5')], { clear: 'no ipv6 ospf hello-interval' }),
  value('ospf6Dead', ['OSPFv3: dead (giây)', 'OSPFv3: dead (seconds)'], 'ipv6 ospf dead-interval {sec}', [p('sec', ['Giây', 'Seconds'], 'number', '20')], { clear: 'no ipv6 ospf dead-interval' }),
  value('ospf6Auth', ['OSPFv3: xác thực IPsec', 'OSPFv3: IPsec authentication'], 'ipv6 ospf authentication ipsec spi {spi} md5 {key}', [p('spi', ['SPI (từ 256)', 'SPI (from 256)'], 'number', '500'), p('key', SECRET, 'secret', HEX32)], { clear: 'no ipv6 ospf authentication' }),
  list('rip6', ['RIPng: bật', 'RIPng: enable'], 'ipv6 rip {name} enable', [p('name', ['Tiến trình', 'Process'], 'text', 'CONG-TY')]),
  list('eigrp6', ['EIGRP IPv6: bật', 'EIGRP for IPv6: enable'], 'ipv6 eigrp {as}', [p('as', AS, 'number', '100')]),
  list('eigrp6Summary', ['EIGRP IPv6: tóm tắt route', 'EIGRP for IPv6: summary route'], 'ipv6 summary-address eigrp {as} {prefix}', [p('as', AS, 'number', '100'), p('prefix', NET, 'text', '2001:db8:10::/48', { pattern: PREFIX6 })]),
];
