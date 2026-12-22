/** Forms for tunnel interfaces and for IPsec on routers. */
import { Router } from '@ccna-sim/engine';
import { ACL_IF, DESCRIPTION, ENABLED, IFACE_PATTERN, IP, IPV6_IF, L3_BASIC, MASK, MSS, MTU, NAME, NAME_IF, OSPF_IF, list, p, pick, value } from './fields';
import type { Item, Param } from './model';
import type { Section } from './schema';
import { VRF_IF } from './vrfSchema';
import { ISIS_IF } from './isisSchema';
import { MULTICAST_IF } from './multicastSchema';
import { ZONE_IF } from './zoneSchema';

const names = (of: (d: Router) => Iterable<string>) => (d: unknown): string[] => (d instanceof Router ? [...of(d)] : []);
const PEER = (example = '203.0.113.2') => p('ip', ['Địa chỉ đầu kia', 'Address of the far end'], 'ip', example);
const DH = ['14', '15', '16', '19', '20', '21', '5', '2', '1'] as const;
const TRANSFORMS = (key: string): Param => p(key, ['Transform set', 'Transform sets'], 'rest', 'AES256', { suggest: names((d) => d.ipsec.transforms.keys()) });
const KEY: readonly [string, string] = ['Khóa chung (pre-shared key)', 'Pre-shared key'];

/** What a crypto map entry and an IPsec profile share. */
const PROTECT: Item[] = [
  value('transform', ['Transform set', 'Transform sets'], 'set transform-set {names}', [TRANSFORMS('names')], { clear: 'no set transform-set' }),
  value('pfs', ['PFS: trao đổi khóa lần nữa (IKEv1)', 'PFS: a second key exchange (IKEv1)'], 'set pfs group{n}', [pick('n', ['Nhóm DH', 'DH group'], DH)], { clear: 'no set pfs' }),
  value('ikev2', ['Dùng IKEv2 với profile', 'Use IKEv2 with profile'], 'set ikev2-profile {name}', [p('name', NAME, 'text', 'DOI-TAC', { suggest: names((d) => d.ipsec.v2profiles.keys()) })], { clear: 'no set ikev2-profile', hint: ['Để trống là dùng IKEv1.', 'Leave empty for IKEv1.'] }),
];

export const CRYPTO_IF = value('crypto', ['IPsec: crypto map', 'IPsec: crypto map'], 'crypto map {map}', [p('map', ['Crypto map', 'Crypto map'], 'text', 'VPN-MAP', { suggest: names((d) => new Set(d.ipsec.maps.map((e) => e.map))) })], { clear: 'no crypto map', hint: ['Tạo crypto map ở mục IPsec trước.', 'Create the crypto map under IPsec first.'] });

export const IPSEC_SECTIONS: Section[] = [
  {
    id: 'tunnels', group: 'interfaces', only: 'router', label: ['Tunnel (GRE, IPsec)', 'Tunnels (GRE, IPsec)'],
    intro: ['Đường nối ảo giữa hai router qua Internet. GRE chở được OSPF, EIGRP và IPv6 nhưng không mã hóa; muốn mã hóa thì gắn IPsec profile ở mục IPsec.', 'A virtual link between two routers across the Internet. GRE carries OSPF, EIGRP and IPv6 but does not encrypt; for that, attach an IPsec profile.'],
    blocks: [{
      id: 'tunnel', label: ['Tunnel', 'Tunnel'], header: 'interface {name}', keys: [NAME_IF('Tunnel0', 'Tunnel\\d+')], editable: true,
      items: [
        ENABLED, DESCRIPTION, VRF_IF,
        ...L3_BASIC.slice(1, 2),
        value('source', ['Nguồn (cổng hoặc địa chỉ)', 'Source (interface or address)'], 'tunnel source {source}', [p('source', ['Nguồn', 'Source'], 'text', 'GigabitEthernet0/0', { pattern: `${IFACE_PATTERN}|\\d+\\.\\d+\\.\\d+\\.\\d+`, suggest: (d) => d.interfaces.filter((i) => i.ip && i.kind !== 'tunnel').map((i) => i.name) })], { clear: 'no tunnel source' }),
        value('mode', ['Kiểu (mặc định là GRE)', 'Mode (GRE by default)'], 'tunnel mode {mode}', [{ key: 'mode', label: ['Kiểu', 'Mode'], kind: 'select', options: [['ipsec ipv4', ['IPsec, không có GRE (VTI)', 'IPsec without GRE (VTI)']], ['ipip', ['IP trong IP', 'IP in IP']]], example: 'ipip' }], { clear: 'no tunnel mode' }),
        value('destination', ['Địa chỉ đầu kia', 'Address of the far end'], 'tunnel destination {ip}', [PEER()], { clear: 'no tunnel destination' }),
        value('key', ['Số khóa (hai đầu giống nhau)', 'Key number (the same at both ends)'], 'tunnel key {n}', [p('n', ['Số', 'Number'], 'number', '7')], { clear: 'no tunnel key' }),
        value('keepalive', ['Keepalive: phát hiện đầu kia mất', 'Keepalive: notice a dead far end'], 'keepalive {period} {retries}', [p('period', ['Giây', 'Seconds'], 'number', '10'), p('retries', ['Số lần', 'Retries'], 'number', '3')], { clear: 'no keepalive' }),
        value('protect', ['Mã hóa bằng IPsec profile', 'Encrypt with IPsec profile'], 'tunnel protection ipsec profile {name}', [p('name', NAME, 'text', 'BAO-VE', { suggest: names((d) => d.ipsec.profiles.keys()) })], { clear: 'no tunnel protection' }),
        MSS, MTU, ZONE_IF, ...ACL_IF, ...OSPF_IF, ...IPV6_IF.slice(1, 2), ...ISIS_IF, ...MULTICAST_IF,
      ],
    }],
  },
  {
    id: 'ipsec', group: 'security', only: 'router', label: ['IPsec (VPN giữa các chi nhánh)', 'IPsec (site-to-site VPN)'],
    intro: ['Hai đầu phải khớp nhau: thuật toán, khóa chung, và danh sách mạng được bảo vệ (đầu này viết ngược với đầu kia). Đường hầm lên khi có gói tin cần mã hóa.', 'Both ends must match: algorithms, pre-shared key, and the protected networks (each side writes them the other way round). The tunnel comes up when there is traffic to encrypt.'],
    blocks: [
      {
        id: 'v2proposal', label: ['IKEv2: đề xuất thuật toán', 'IKEv2 proposals'], header: 'crypto ikev2 proposal {name}', keys: [p('name', NAME, 'text', 'MANH')], editable: true,
        items: [
          value('encryption', ['Mã hóa', 'Encryption'], 'encryption {list}', [p('list', ['Thuật toán', 'Algorithms'], 'rest', 'aes-cbc-256')]),
          value('integrity', ['Toàn vẹn', 'Integrity'], 'integrity {list}', [p('list', ['Thuật toán', 'Algorithms'], 'rest', 'sha256')]),
          value('group', ['Nhóm DH', 'DH groups'], 'group {list}', [p('list', ['Nhóm', 'Groups'], 'rest', '19')]),
        ],
      },
      { id: 'v2policy', label: ['IKEv2: chính sách', 'IKEv2 policies'], header: 'crypto ikev2 policy {name}', keys: [p('name', NAME, 'text', 'CHINH')], editable: true, items: [list('proposals', ['Đề xuất dùng', 'Proposals used'], 'proposal {name}', [p('name', NAME, 'text', 'MANH', { suggest: names((d) => d.ipsec.v2proposals.keys()) })])] },
      {
        id: 'ring', label: ['IKEv2: chùm khóa', 'IKEv2 keyrings'], header: 'crypto ikev2 keyring {name}', keys: [p('name', NAME, 'text', 'KHOA')], editable: true,
        items: [{ type: 'nested', id: 'peers', label: ['Đối tác', 'Peers'], block: { id: 'peer', label: ['Đối tác', 'Peer'], header: 'peer {name}', keys: [p('name', NAME, 'text', 'HN')], editable: true, items: [
          value('address', IP, 'address {ip}[ {mask}]', [PEER(), p('mask', MASK, 'mask', '')], { clear: 'no address' }),
          value('key', KEY, 'pre-shared-key {key}', [p('key', KEY, 'secret', 'Lab-Key1', { pattern: '(?!(?:local|remote) ).+' })], { clear: 'no pre-shared-key' }),
        ] } }],
      },
      {
        id: 'v2profile', label: ['IKEv2: profile', 'IKEv2 profiles'], header: 'crypto ikev2 profile {name}', keys: [p('name', NAME, 'text', 'DOI-TAC')], editable: true,
        items: [
          list('remotes', ['Dành cho đối tác', 'For these peers'], 'match identity remote address {ip} {mask}', [PEER(), p('mask', MASK, 'mask', '255.255.255.255')]),
          value('remote', ['Đối tác chứng minh bằng', 'The peer proves itself by'], 'authentication remote {how}', [{ key: 'how', label: ['Cách', 'Method'], kind: 'select', options: [['pre-share', ['Khóa chung', 'Pre-shared key']], ['rsa-sig', ['Chứng chỉ', 'Certificate']]], example: 'pre-share' }], { clear: 'no authentication remote' }),
          value('local', ['Router này chứng minh bằng', 'This router proves itself by'], 'authentication local {how}', [{ key: 'how', label: ['Cách', 'Method'], kind: 'select', options: [['pre-share', ['Khóa chung', 'Pre-shared key']], ['rsa-sig', ['Chứng chỉ', 'Certificate']]], example: 'pre-share' }], { clear: 'no authentication local' }),
          value('ring', ['Lấy khóa từ', 'Keys from'], 'keyring local {name}', [p('name', NAME, 'text', 'KHOA', { suggest: names((d) => d.ipsec.keyrings.keys()) })], { clear: 'no keyring local' }),
          value('point', ['Chứng chỉ (trustpoint)', 'Certificate (trustpoint)'], 'pki trustpoint {name}', [p('name', NAME, 'text', 'CONG-TY', { suggest: names((d) => d.pki.trustpoints.keys()) })], { clear: 'no pki trustpoint' }),
          value('lifetime', ['Thời hạn (giây)', 'Lifetime (seconds)'], 'lifetime {n}', [p('n', ['Giây', 'Seconds'], 'number', '3600')], { clear: 'no lifetime' }),
          value('dpd', ['Phát hiện đối tác mất (DPD)', 'Dead peer detection'], 'dpd {interval} {retry} {mode}', [p('interval', ['Chu kỳ', 'Interval'], 'number', '10'), p('retry', ['Thử lại', 'Retry'], 'number', '3'), pick('mode', ['Kiểu', 'Mode'], ['periodic', 'on-demand'])], { clear: 'no dpd' }),
        ],
      },
      {
        id: 'isakmp', label: ['IKEv1: chính sách pha 1', 'IKEv1 phase 1 policies'], header: 'crypto isakmp policy {n}', keys: [p('n', ['Số thứ tự', 'Number'], 'number', '10')], editable: true,
        items: [
          value('encryption', ['Mã hóa', 'Encryption'], 'encryption {name}', [{ key: 'name', label: ['Thuật toán', 'Algorithm'], kind: 'select', options: ['aes 256', 'aes 192', 'aes', '3des'], example: 'aes 256' }]),
          value('hash', ['Toàn vẹn', 'Hash'], 'hash {name}', [pick('name', ['Thuật toán', 'Algorithm'], ['sha256', 'sha384', 'sha512', 'sha'])]),
          value('auth', ['Chứng minh bằng', 'Authentication'], 'authentication {how}', [{ key: 'how', label: ['Cách', 'Method'], kind: 'select', options: [['pre-share', ['Khóa chung', 'Pre-shared key']], ['rsa-sig', ['Chứng chỉ', 'Certificate']]], example: 'pre-share' }]),
          value('group', ['Nhóm DH', 'DH group'], 'group {n}', [pick('n', ['Nhóm', 'Group'], DH, '19')]),
          value('lifetime', ['Thời hạn (giây)', 'Lifetime (seconds)'], 'lifetime {n}', [p('n', ['Giây', 'Seconds'], 'number', '3600')], { clear: 'no lifetime' }),
        ],
      },
      {
        id: 'global', label: ['IKEv1: khóa và cài đặt chung', 'IKEv1 keys and global settings'],
        items: [
          list('keys', ['Khóa chung theo đối tác', 'Pre-shared keys by peer'], 'crypto isakmp key {key} address {ip}[ {mask}]', [p('key', KEY, 'text', 'Lab-Key1'), PEER(), p('mask', MASK, 'mask', '')]),
          value('keepalive', ['Phát hiện đối tác mất (DPD)', 'Dead peer detection'], 'crypto isakmp keepalive {period}[ {retry}]', [p('period', ['Chu kỳ', 'Interval'], 'number', '10'), p('retry', ['Thử lại', 'Retry'], 'number', '3')], { clear: 'no crypto isakmp keepalive' }),
          value('sa', ['Thời hạn khóa của đường hầm (giây)', 'Lifetime of the tunnel keys (seconds)'], 'crypto ipsec security-association lifetime seconds {n}', [p('n', ['Giây', 'Seconds'], 'number', '1800')], { clear: 'no crypto ipsec security-association lifetime seconds' }),
        ],
      },
      {
        id: 'transform', label: ['Pha 2: transform set', 'Phase 2 transform sets'], header: 'crypto ipsec transform-set {name} {algorithms}', editable: true,
        keys: [p('name', NAME, 'text', 'AES256'), { key: 'algorithms', label: ['Thuật toán', 'Algorithms'], kind: 'select', options: ['esp-aes 256 esp-sha256-hmac', 'esp-aes 256 esp-sha512-hmac', 'esp-aes 192 esp-sha256-hmac', 'esp-aes esp-sha256-hmac', 'esp-aes 256 esp-sha-hmac', 'esp-aes esp-sha-hmac', 'esp-3des esp-sha-hmac'], example: 'esp-aes 256 esp-sha256-hmac' }],
        items: [value('mode', ['Chế độ', 'Mode'], 'mode {mode}', [{ key: 'mode', label: ['Chế độ', 'Mode'], kind: 'select', options: [['tunnel', ['Tunnel', 'Tunnel']], ['transport', ['Transport (GRE giữa hai router)', 'Transport (GRE between the two routers)']]], example: 'transport' }])],
      },
      { id: 'profile', label: ['IPsec profile (cho tunnel)', 'IPsec profiles (for tunnels)'], header: 'crypto ipsec profile {name}', keys: [p('name', NAME, 'text', 'BAO-VE')], editable: true, items: PROTECT },
      {
        id: 'map', label: ['Crypto map (cho cổng ra Internet)', 'Crypto maps (for the Internet port)'], header: 'crypto map {map} {seq} ipsec-isakmp', keys: [p('map', ['Tên', 'Name'], 'text', 'VPN-MAP'), p('seq', ['Số thứ tự', 'Number'], 'number', '10')], editable: true,
        items: [
          list('peers', ['Đối tác (cái sau là dự phòng)', 'Peers (later ones are backups)'], 'set peer {ip}', [PEER()]),
          ...PROTECT,
          value('acl', ['Mạng cần bảo vệ (ACL mở rộng)', 'Protected networks (extended ACL)'], 'match address {acl}', [p('acl', ['ACL', 'ACL'], 'text', 'VPN-TRAFFIC', { suggest: names((d) => d.acls.keys()) })], { clear: 'no match address' }),
        ],
      },
    ],
  },
];
