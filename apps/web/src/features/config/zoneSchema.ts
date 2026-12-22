/** Forms for the zone-based policy firewall of a router. */
import { INSPECT_PROTOCOLS, L3Device, Router } from '@ccna-sim/engine';
import { DESC, NAME, flag, list, p, pick, value } from './fields';
import type { Item, Param } from './model';
import type { Section } from './schema';

const known = (of: (d: Router) => Iterable<string>) => (d: unknown): string[] => (d instanceof Router ? [...of(d)] : []);
const ZONE = (key: string, label: Param['label'], example: string, self = false): Param => p(key, label, 'text', example, { suggest: known((d) => [...d.zones.zones.keys(), ...(self ? ['self'] : [])]) });
const NOTE = value('note', DESC, 'description {text}', [p('text', DESC, 'rest', 'Mang noi bo')], { clear: 'no description' });
const seconds = (id: string, label: Param['label'], words: string, example: string): Item => value(id, label, `${words} {n}`, [p('n', ['Giây', 'Seconds'], 'number', example)], { clear: `no ${words}` });

export const ZONE_IF = value('zone', ['Thuộc vùng bảo mật (zone)', 'Security zone'], 'zone-member security {zone}', [ZONE('zone', ['Vùng', 'Zone'], 'TRONG')], {
  clear: 'no zone-member security', hint: ['Khi đã dùng vùng, cổng có vùng và cổng không có vùng không nói chuyện được với nhau.', 'Once zones are used, an interface in a zone and one in none cannot talk to each other.'],
});

export const ZONE_SECTIONS: Section[] = [{
  id: 'zones', group: 'security', only: 'router', label: ['Tường lửa theo vùng', 'Zone-based firewall'],
  intro: ['Gom cổng vào các vùng, rồi cho phép từng chiều giữa hai vùng. Mặc định các vùng không nói chuyện được với nhau. Làm lần lượt từ trên xuống: vùng, loại lưu lượng, chính sách, cặp vùng.', 'Put interfaces in zones, then allow each direction between two zones. By default nothing passes between zones. Work from the top: zones, traffic classes, policies, zone pairs.'],
  blocks: [
    { id: 'zone', label: ['Vùng', 'Zones'], header: 'zone security {name}', keys: [p('name', NAME, 'text', 'TRONG')], editable: true, items: [NOTE] },
    {
      id: 'class', label: ['Loại lưu lượng', 'Traffic classes'], header: 'class-map type inspect match-{how} {name}', editable: true,
      keys: [pick('how', ['Khớp', 'Match'], [['any', ['Một điều kiện', 'Any line']], ['all', ['Mọi điều kiện', 'All lines']]]), p('name', NAME, 'text', 'WEB')],
      items: [
        list('protocols', ['Giao thức', 'Protocols'], 'match protocol {proto}', [pick('proto', ['Giao thức', 'Protocol'], INSPECT_PROTOCOLS)]),
        list('acls', ['Danh sách truy cập có tên', 'Named access lists'], 'match access-group name {acl}', [p('acl', ['ACL', 'ACL'], 'text', 'VAO-DMZ', { suggest: (d) => (d instanceof L3Device ? [...d.acls.keys()].filter((x) => !/^\d+$/.test(x)) : []) })]),
        list('numbered', ['Danh sách truy cập đánh số', 'Numbered access lists'], 'match access-group {acl}', [p('acl', ['ACL', 'ACL'], 'number', '101')]),
        list('classes', ['Loại lưu lượng khác', 'Other traffic classes'], 'match class-map {name}', [p('name', NAME, 'text', 'KHAC', { suggest: known((d) => d.zones.classMaps.keys()) })]),
      ],
    },
    {
      id: 'params', label: ['Thời gian chờ và giới hạn', 'Timeouts and limits'], header: 'parameter-map type inspect {name}', keys: [p('name', NAME, 'text', 'GIOI-HAN')], editable: true,
      items: [
        flag('audit', ['Ghi log mỗi phiên', 'Log every session'], 'audit-trail on'),
        seconds('tcp', ['Phiên TCP im lặng tối đa', 'Silent TCP session'], 'tcp idle-time', '1800'),
        seconds('syn', ['Chờ TCP kết nối xong', 'TCP session opening'], 'tcp synwait-time', '20'),
        seconds('fin', ['Giữ TCP sau khi đóng', 'TCP session closing'], 'tcp finwait-time', '10'),
        seconds('udp', ['Phiên UDP im lặng tối đa', 'Silent UDP session'], 'udp idle-time', '60'),
        seconds('icmp', ['Phiên ping im lặng tối đa', 'Silent ping session'], 'icmp idle-time', '5'),
        value('max', ['Số phiên tối đa', 'Most sessions'], 'sessions maximum {n}', [p('n', ['Số phiên', 'Sessions'], 'number', '1000')], { clear: 'no sessions maximum' }),
      ],
    },
    {
      id: 'policy', label: ['Chính sách', 'Policies'], header: 'policy-map type inspect {name}', keys: [p('name', NAME, 'text', 'RA-INTERNET')], editable: true,
      items: [
        {
          type: 'nested', id: 'classes', label: ['Xử lý từng loại lưu lượng', 'What to do with each class'],
          block: {
            id: 'class', label: ['Loại lưu lượng', 'Traffic class'], header: 'class type inspect {name}', keys: [p('name', NAME, 'text', 'WEB', { suggest: known((d) => d.zones.classMaps.keys()) })], editable: true,
            items: [value('action', ['Hành động', 'Action'], '{action}', [{ key: 'action', label: ['Hành động', 'Action'], kind: 'select', pattern: 'inspect(?: \\S+)?|pass|drop(?: log)?', options: [['inspect', ['Cho qua, nhớ phiên để trả lời về được', 'Allow, and remember the session for the answers']], ['pass', ['Cho qua một chiều', 'Allow this direction only']], ['drop', ['Chặn', 'Drop']], ['drop log', ['Chặn và ghi log', 'Drop and log']]], example: 'inspect' }], { clear: 'no inspect' })],
          },
        },
        {
          type: 'nested', id: 'rest', label: ['Lưu lượng còn lại', 'Everything else'],
          block: {
            id: 'rest', label: ['class-default', 'class-default'], header: 'class class-default', editable: true,
            items: [value('action', ['Hành động', 'Action'], '{action}', [{ key: 'action', label: ['Hành động', 'Action'], kind: 'select', pattern: 'pass|drop(?: log)?', options: [['drop', ['Chặn', 'Drop']], ['drop log', ['Chặn và ghi log', 'Drop and log']], ['pass', ['Cho qua một chiều', 'Allow this direction only']]], example: 'drop log' }], { clear: 'no drop' })],
          },
        },
      ],
    },
    {
      id: 'pair', label: ['Cặp vùng', 'Zone pairs'], header: 'zone-pair security {name} source {from} destination {to}', editable: true,
      keys: [p('name', NAME, 'text', 'TRONG-NGOAI'), ZONE('from', ['Từ vùng', 'From zone'], 'TRONG', true), ZONE('to', ['Đến vùng (self là chính router)', 'To zone (self is the router)'], 'NGOAI', true)],
      items: [NOTE, value('policy', ['Chính sách', 'Policy'], 'service-policy type inspect {name}', [p('name', ['Chính sách', 'Policy'], 'text', 'RA-INTERNET', { suggest: known((d) => d.zones.policies.keys()) })], { clear: 'no service-policy type inspect', hint: ['Chưa gắn chính sách thì chiều này bị chặn hết.', 'Without a policy this direction is blocked.'] })],
    },
    { id: 'log', label: ['Ghi log', 'Logging'], items: [flag('drops', ['Ghi log mọi gói bị chặn', 'Log every dropped packet'], 'ip inspect log drop-pkt')] },
  ],
}];
