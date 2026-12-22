/** Forms for multicast: PIM and IGMP on routers and Layer 3 switches, IGMP snooping on switches. */
import { IP, IFACE, IFACE_PATTERN, MASK, NET, PRIO, flag, list, p, pick, value } from './fields';
import type { Item, Label } from './model';
import type { Section } from './schema';

const MCAST: Label = ['Nhóm multicast', 'Multicast group'];
const ACL = p('acl', ['Danh sách nhóm (ACL chuẩn)', 'Groups (standard access list)'], 'text', '10', { pattern: '(?!override)[\\w-]+' });
const RPF: Label = ['Khi có nhiều đường, gói multicast phải vào từ cổng này.', 'With several paths, multicast from these sources must come in this way.'];

export const MULTICAST_IF: Item[] = [
  value('pim', ['Multicast: chế độ PIM', 'Multicast: PIM mode'], 'ip pim {mode}', [pick('mode', ['Chế độ', 'Mode'], [
    ['sparse-mode', ['sparse: chỉ gửi nơi có người xin', 'sparse: only where somebody asked']],
    ['dense-mode', ['dense: gửi khắp nơi rồi cắt bớt', 'dense: everywhere, then cut back']],
    ['sparse-dense-mode', ['sparse-dense: tùy nhóm có RP hay không', 'sparse-dense: depends on whether the group has an RP']],
  ])], { clear: 'no ip pim sparse-mode', hint: ['Cần bật định tuyến multicast ở mục Multicast.', 'Needs multicast routing, under Multicast.'] }),
  value('pimDr', ['Multicast: ưu tiên làm DR', 'Multicast: DR priority'], 'ip pim dr-priority {n}', [p('n', PRIO, 'number', '10')], { clear: 'no ip pim dr-priority' }),
  flag('pimPassive', ['Multicast: chỉ có máy trạm, không có router láng giềng', 'Multicast: hosts only, no PIM neighbors'], 'ip pim passive'),
  value('mcastBoundary', ['Multicast: ranh giới nhóm', 'Multicast: group boundary'], 'ip multicast boundary {acl}', [ACL], { clear: 'no ip multicast boundary' }),
  value('igmpVersion', ['IGMP: phiên bản', 'IGMP: version'], 'ip igmp version {n}', [pick('n', ['Phiên bản', 'Version'], [['3', ['3 (chọn được nguồn phát)', '3 (can pick the sender)']], ['2', ['2', '2']]])], { clear: 'no ip igmp version' }),
  value('igmpAcl', ['IGMP: nhóm được phép tham gia', 'IGMP: groups hosts may join'], 'ip igmp access-group {acl}', [ACL], { clear: 'no ip igmp access-group' }),
  value('igmpLimit', ['IGMP: số nhóm tối đa', 'IGMP: most groups'], 'ip igmp limit {n}', [p('n', ['Số nhóm', 'Groups'], 'number', '50')], { clear: 'no ip igmp limit' }),
  list('igmpJoin', ['IGMP: thiết bị tự tham gia nhóm (trả lời ping)', 'IGMP: the device itself joins (and answers pings)'], 'ip igmp join-group {group}[ source {source}]', [p('group', MCAST, 'ip', '239.1.1.1'), p('source', ['Chỉ từ nguồn (IGMPv3)', 'Only from (IGMPv3)'], 'ip', '')]),
  list('igmpStatic', ['IGMP: luôn gửi nhóm ra cổng này', 'IGMP: always send the group here'], 'ip igmp static-group {group}', [p('group', MCAST, 'ip', '239.1.1.1')]),
];

const PORT = p('port', IFACE, 'interface', 'GigabitEthernet0/0', { pattern: IFACE_PATTERN });
const VLAN = p('vlan', ['VLAN', 'VLAN'], 'number', '1');

export const MULTICAST_SECTIONS: Section[] = [
  {
    id: 'multicast', group: 'routing', label: ['Multicast', 'Multicast'],
    intro: ['Một nguồn phát, nhiều máy nhận: camera, IPTV, hội nghị. Bật định tuyến multicast, bật PIM trên các cổng, rồi chỉ RP. Máy PC thử bằng lệnh mcast hoặc thẻ Multicast.', 'One sender, many receivers: cameras, IPTV, conferences. Turn on multicast routing, PIM on the interfaces, then name the RP. Try it from a PC with mcast or its Multicast panel.'],
    blocks: [
      {
        id: 'global', label: ['Định tuyến multicast', 'Multicast routing'], items: [
          flag('on', ['Bật định tuyến multicast', 'Multicast routing'], 'ip multicast-routing'),
          list('rp', ['RP đặt tay', 'Static rendezvous points'], 'ip pim rp-address {ip}[ {acl}][ {override}]', [p('ip', IP, 'ip', '10.99.0.1'), { ...ACL, example: '' }, { key: 'override', label: ['So với BSR', 'Against the BSR'], kind: 'select', options: [['', ['Nhường BSR', 'The BSR wins']], ['override', ['Ưu tiên RP này', 'This one wins']]], example: '' }]),
          value('ssm', ['SSM: máy nhận chọn thẳng nguồn, không cần RP', 'SSM: receivers name the sender, no RP needed'], 'ip pim ssm {range}', [{ key: 'range', label: ['Dải nhóm', 'Groups'], kind: 'text', pattern: 'default|range \\S+', example: 'default' }], { clear: 'no ip pim ssm', hint: ['default là 232.0.0.0/8, hoặc range và số ACL.', 'default is 232.0.0.0/8, or range and an access list.'] }),
          flag('shared', ['Luôn đi qua RP, không chuyển sang đường ngắn nhất', 'Always by the RP, never switch to the shortest path'], 'ip pim spt-threshold infinity'),
        ],
      },
      {
        id: 'bsr', label: ['Tự chọn RP (BSR)', 'Automatic RP (BSR)'], items: [
          value('bsr', ['Ứng cử làm BSR', 'Candidate BSR'], 'ip pim bsr-candidate {port} {hash}[ {prio}]', [PORT, p('hash', ['Độ dài hash', 'Hash length'], 'number', '30'), p('prio', PRIO, 'number', '10')], { clear: 'no ip pim bsr-candidate' }),
          list('rps', ['Ứng cử làm RP', 'Candidate RPs'], 'ip pim rp-candidate {port}[ group-list {acl}][ priority {prio}]', [PORT, { ...ACL, example: '' }, p('prio', PRIO, 'number', '5')], { clear: 'no ip pim rp-candidate {port}' }),
        ],
      },
      {
        id: 'autorp', label: ['Tự chọn RP (Auto-RP)', 'Automatic RP (Auto-RP)'], items: [
          list('announce', ['Ứng cử làm RP', 'Candidate RPs'], 'ip pim send-rp-announce {port} scope {ttl}[ group-list {acl}]', [PORT, p('ttl', ['TTL', 'TTL'], 'number', '16'), { ...ACL, example: '' }], { clear: 'no ip pim send-rp-announce {port}' }),
          value('agent', ['Làm mapping agent', 'Mapping agent'], 'ip pim send-rp-discovery {port} scope {ttl}', [PORT, p('ttl', ['TTL', 'TTL'], 'number', '16')], { clear: 'no ip pim send-rp-discovery' }),
          flag('listener', ['Chuyển Auto-RP qua cả cổng sparse', 'Pass Auto-RP on through sparse interfaces'], 'ip pim autorp listener'),
        ],
      },
      { id: 'rpf', label: ['Đường về nguồn (RPF)', 'Way back to the source (RPF)'], items: [list('mroutes', ['Route multicast tĩnh', 'Static multicast routes'], 'ip mroute {net} {mask} {hop}[ {ad}]', [p('net', NET, 'ip', '10.98.0.0'), p('mask', MASK, 'mask', '255.255.255.0'), p('hop', ['Router kế tiếp', 'Next router'], 'text', '10.99.0.2'), p('ad', ['AD', 'AD'], 'number', '')], { hint: RPF })] },
    ],
  },
  {
    id: 'snooping', group: 'switching', only: 'switch', label: ['IGMP snooping', 'IGMP snooping'],
    intro: ['Switch nghe máy nào xin nhóm nào và chỉ gửi luồng tới cổng đó. Trong VLAN không có router multicast thì cần một querier, nếu không switch quên và gửi ra mọi cổng.', 'The switch listens to who asks for which group, and sends it to those ports only. A VLAN without a multicast router needs a querier, or the switch forgets and floods.'],
    blocks: [{
      id: 'snoop', label: ['IGMP snooping', 'IGMP snooping'], items: [
        flag('on', ['Bật IGMP snooping', 'IGMP snooping'], 'no ip igmp snooping', { invert: true }),
        flag('querier', ['Switch làm querier (VLAN cần có địa chỉ IP)', 'The switch is the querier (the VLAN needs an address)'], 'ip igmp snooping querier'),
        list('off', ['VLAN không dùng snooping', 'VLANs without snooping'], 'no ip igmp snooping vlan {vlan}', [VLAN], { clear: 'ip igmp snooping vlan {vlan}' }),
        list('mrouter', ['Cổng có router multicast', 'Ports with a multicast router'], 'ip igmp snooping vlan {vlan} mrouter interface {port}', [VLAN, PORT]),
        list('static', ['Cổng luôn nhận nhóm', 'Ports that always get a group'], 'ip igmp snooping vlan {vlan} static {group} interface {port}', [VLAN, p('group', MCAST, 'ip', '239.1.1.1'), PORT]),
      ],
    }],
  },
];
