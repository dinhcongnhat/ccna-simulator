/** Forms for IS-IS, on routers and Layer 3 switches. */
import { IFACE, IFACE_PATTERN, MASK, NET, PRIO, REDIST, flag, list, p, pick, value } from './fields';
import type { Item, Label, Param } from './model';
import type { Section } from './schema';

const TAG = p('tag', ['Tên tiến trình (có thể bỏ trống)', 'Process name (may be empty)'], 'text', '', { pattern: '[\\w.-]+' });
const LEVEL: Label = ['Mức', 'Level'];
const CIRCUIT: Param['options'] = [['level-1', ['Chỉ mức 1 (trong vùng)', 'Level 1 only (inside the area)']], ['level-2-only', ['Chỉ mức 2 (giữa các vùng)', 'Level 2 only (between areas)']]];
const BOTH: Param = { key: 'level', label: LEVEL, kind: 'select', options: [['', ['Cả hai mức', 'Both levels']], ['level-1', ['Mức 1', 'Level 1']], ['level-2', ['Mức 2', 'Level 2']]], example: '' };
const INTO: Param = { ...BOTH, options: [['', ['Mức 2 (mặc định)', 'Level 2 (default)']], ['level-1', ['Mức 1', 'Level 1']], ['level-1-2', ['Cả hai mức', 'Both levels']]] };
const CHAIN = p('chain', ['Chuỗi khóa', 'Key chain'], 'text', 'WAN-KEYS');
const MODE = pick('mode', ['Kiểu', 'Mode'], [['md5', ['MD5', 'MD5']], ['text', ['Chữ thường', 'Clear text']]]);
const SOURCES = 'static|connected|rip|bgp \\d+|eigrp \\d+|ospf \\d+';
const redistribute = (example: string): Item => list('redist', REDIST, 'redistribute {proto}[ metric {metric}][ route-map {map}][ {level}]', [p('proto', ['Nguồn', 'Source'], 'text', example, { pattern: SOURCES }), p('metric', ['Metric', 'Metric'], 'number', '20'), p('map', ['Route map', 'Route map'], 'text', ''), INTO], { clear: 'no redistribute {proto}' });
const DISTANCE = value('distance', ['Khoảng cách quản trị (AD)', 'Administrative distance'], 'distance {n}', [p('n', ['AD', 'AD'], 'number', '110')], { clear: 'no distance' });
const DEFAULT = flag('default', ['Quảng bá default route vào mức 2', 'Advertise a default route in level 2'], 'default-information originate');

export const ISIS_IF: Item[] = [
  value('isis', ['IS-IS cho IPv4', 'IS-IS for IPv4'], 'ip router isis[ {tag}]', [TAG], { clear: 'no ip router isis' }),
  value('isis6', ['IS-IS cho IPv6', 'IS-IS for IPv6'], 'ipv6 router isis[ {tag}]', [TAG], { clear: 'no ipv6 router isis' }),
  value('isisCircuit', ['IS-IS: mức trên cổng này', 'IS-IS: levels here'], 'isis circuit-type {type}', [pick('type', LEVEL, CIRCUIT)], { clear: 'no isis circuit-type' }),
  flag('isisP2p', ['IS-IS: đường nối thẳng hai router', 'IS-IS: point-to-point link'], 'isis network point-to-point', { hint: ['Phải đặt giống nhau ở hai đầu.', 'Both ends must agree.'] }),
  list('isisMetric', ['IS-IS: metric', 'IS-IS: metric'], 'isis metric {n}[ {level}]', [p('n', ['Metric', 'Metric'], 'number', '20'), BOTH]),
  list('isisPrio', ['IS-IS: ưu tiên làm DIS', 'IS-IS: DIS priority'], 'isis priority {n}[ {level}]', [p('n', PRIO, 'number', '100'), BOTH]),
  value('isisHello', ['IS-IS: chu kỳ hello (giây)', 'IS-IS: hello interval (seconds)'], 'isis hello-interval {n}', [p('n', ['Giây', 'Seconds'], 'number', '5')], { clear: 'no isis hello-interval' }),
  value('isisAuthMode', ['IS-IS: kiểu xác thực', 'IS-IS: authentication mode'], 'isis authentication mode {mode}', [MODE], { clear: 'no isis authentication mode' }),
  value('isisAuthKey', ['IS-IS: chuỗi khóa', 'IS-IS: key chain'], 'isis authentication key-chain {chain}', [CHAIN], { clear: 'no isis authentication key-chain' }),
];

export const ISIS_SECTION: Section = {
  id: 'isis', group: 'routing', label: ['IS-IS', 'IS-IS'],
  intro: ['Giao thức trạng thái đường của nhà mạng. Mỗi router có một NET: vùng, ID 6 byte, rồi 00. Mức 1 chạy trong vùng, mức 2 nối các vùng. Bật trên từng cổng ở mục Cổng.', 'The link state protocol of service providers. Every router has a NET: area, 6-byte ID, then 00. Level 1 runs inside an area, level 2 joins the areas. Turn it on per interface, under the interfaces.'],
  blocks: [{
    id: 'isis', label: ['Tiến trình IS-IS', 'IS-IS process'], header: 'router isis[ {tag}]', keys: [TAG], editable: true,
    items: [
      list('net', ['NET (vùng.ID.00)', 'NET (area.ID.00)'], 'net {net}', [p('net', ['NET', 'NET'], 'text', '49.0001.0000.0000.0001.00', { pattern: '[\\da-fA-F.]+' })]),
      value('type', ['Mức của router', 'Router type'], 'is-type {type}', [pick('type', LEVEL, CIRCUIT, 'level-2-only')], { clear: 'no is-type', hint: ['Bỏ trống là chạy cả hai mức.', 'Leave empty for both levels.'] }),
      value('style', ['Kiểu metric', 'Metric style'], 'metric-style {style}', [pick('style', ['Kiểu', 'Style'], [['wide', ['wide (đến 16 triệu)', 'wide (up to 16 million)']], ['transition', ['transition (hiểu cả hai)', 'transition (both)']]])], { clear: 'no metric-style', hint: ['Mặc định là narrow, tối đa 63 mỗi đường. Các router phải dùng kiểu hiểu được nhau.', 'Narrow by default, 63 at most per link. The routers must understand each other.'] }),
      value('metric', ['Metric mặc định của cổng', 'Default interface metric'], 'metric {n}', [p('n', ['Metric', 'Metric'], 'number', '30')], { clear: 'no metric' }),
      flag('overload', ['Báo quá tải: không cho đi xuyên qua', 'Overload: no transit through here'], 'set-overload-bit'),
      flag('log', ['Ghi log khi láng giềng lên xuống', 'Log neighbor changes'], 'no log-adjacency-changes', { invert: true }),
      flag('passiveDefault', ['Mọi cổng đều passive', 'Every interface passive'], 'passive-interface default'),
      list('passive', ['Cổng passive (chỉ quảng bá mạng)', 'Passive interfaces (advertised only)'], 'passive-interface {iface}', [p('iface', IFACE, 'interface', 'GigabitEthernet0/0', { pattern: IFACE_PATTERN })]),
      list('summaries', ['Tóm tắt mạng', 'Summary addresses'], 'summary-address {net} {mask}[ {level}]', [p('net', NET, 'ip', '10.96.0.0'), p('mask', MASK, 'mask', '255.255.0.0'), INTO], { clear: 'no summary-address {net} {mask}' }),
      redistribute('static'),
      value('leak', ['Đưa route mức 2 vào mức 1', 'Leak level 2 routes into level 1'], 'redistribute isis ip level-2 into level-1[ distribute-list {list}]', [p('list', ['Danh sách mạng (bỏ trống: tất cả)', 'Access list (empty: all)'], 'text', '')], { clear: 'no redistribute isis ip level-2 into level-1' }),
      DEFAULT,
      DISTANCE,
      value('paths', ['Số đường song song', 'Parallel paths'], 'maximum-paths {n}', [p('n', ['Số đường', 'Paths'], 'number', '8')], { clear: 'no maximum-paths' }),
      value('areaPass', ['Mật khẩu mức 1', 'Level 1 password'], 'area-password {pass}', [p('pass', ['Mật khẩu', 'Password'], 'text', 'Lab-Vung')], { clear: 'no area-password' }),
      value('domainPass', ['Mật khẩu mức 2', 'Level 2 password'], 'domain-password {pass}', [p('pass', ['Mật khẩu', 'Password'], 'text', 'Lab-Mien')], { clear: 'no domain-password' }),
      list('authMode', ['Kiểu xác thực', 'Authentication mode'], 'authentication mode {mode}[ {level}]', [MODE, BOTH]),
      list('authKey', ['Chuỗi khóa xác thực', 'Authentication key chain'], 'authentication key-chain {chain}[ {level}]', [CHAIN, BOTH]),
      {
        type: 'nested', id: 'six', label: ['Phần riêng của IPv6', 'IPv6 only'],
        block: {
          id: 'six', label: ['IPv6', 'IPv6'], header: 'address-family ipv6', editable: true,
          items: [
            DEFAULT, redistribute('connected'), DISTANCE,
            flag('mt', ['Tính đường IPv6 riêng (cần metric wide)', 'Separate IPv6 topology (needs wide metrics)'], 'multi-topology'),
            list('summaries6', ['Tóm tắt mạng IPv6', 'IPv6 summaries'], 'summary-prefix {prefix}[ {level}]', [p('prefix', ['Prefix', 'Prefix'], 'text', '2001:db8:90::/48', { pattern: '[\\da-fA-F:]+/\\d+' }), INTO], { clear: 'no summary-prefix {prefix}' }),
          ],
        },
      },
    ],
  }],
};
