import { expect, it } from 'vitest';
import { commandReference } from '../src';
import { KEPT_MARK } from '../src/cli/kept';

/**
 * docs/COMMANDS.md is written from the commands themselves, so it cannot promise something else.
 * After adding a command: npx vitest run test/commands-doc.test.ts -u
 */
const FIREWALL_MODES = /^config-(network-object|service-object|url-filter|fw-pmap|ikev2|ipsec|tunnel)/;
const SECTIONS: [string, (syntax: string, modes: string[], only: boolean) => boolean][] = [
  ['show', (s) => s.startsWith('show ')],
  ['debug, clear', (s) => /^(debug|undebug|clear) /.test(s)],
  ['Tường lửa: chính sách, NAT, VPN, dự phòng', (_, m, only) => m.some((x) => FIREWALL_MODES.test(x)) || (only && m.some((x) => x === 'config'))],
  ['EXEC khác', (_, m) => m.every((x) => x === 'user' || x === 'privileged')],
  ['Định tuyến', (s, m) => m.some((x) => x.startsWith('config-router') || x === 'config-route-map') || /^(router |route-map|ip route|ip prefix-list|ipv6 route)/.test(s)],
  ['Cổng, sub-interface, SVI', (_, m) => m.some((x) => /^config-(sub)?if/.test(x))],
  ['Cấu hình chung', (_, m) => m.includes('config')],
  ['Các chế độ con khác', () => true],
];

const cell = (t: string) => t.replace(/\|/g, '\\|').replace(/\s+/g, ' ');

it('docs/COMMANDS.md lists every command', async () => {
  const rows = new Map(SECTIONS.map(([name]) => [name, new Map<string, { on: string; help: string; no: boolean }>()]));
  const all = commandReference();
  for (const c of all) {
    const negated = c.syntax.startsWith('no ');
    const syntax = c.syntax.replace(/^no /, '');
    const name = SECTIONS.find(([, is]) => is(syntax, c.modes, c.firewall && !c.router && !c.switch))![0];
    const table = rows.get(name)!;
    const had = table.get(syntax);
    const on = [c.router && 'R', c.switch && 'S', c.firewall && 'F'].filter(Boolean).join(', ');
    if (had) {
      had.no ||= negated;
      if (!negated) had.help = c.help;
      had.on = [...new Set([...had.on.split(', '), ...on.split(', ')])].filter(Boolean).sort((a, b) => 'RSF'.indexOf(a) - 'RSF'.indexOf(b)).join(', ');
    }
    else table.set(syntax, { on, help: c.choices ? `${c.help}: ${c.choices.join(', ')}` : c.help, no: negated });
  }
  const count = [...rows.values()].reduce((n, t) => n + t.size, 0);
  const stored = [...rows.values()].reduce((n, t) => n + [...t.values()].filter((r) => r.help.includes(KEPT_MARK)).length, 0);
  const body = [...rows].map(([name, table]) => {
    const lines = [...table].sort(([a], [b]) => (a < b ? -1 : 1)).map(([syntax, r]) => `| \`${cell(syntax)}\` | ${r.on} | ${r.no ? 'có' : ''} | ${cell(r.help)} |`);
    return `## ${name}\n\n| Lệnh | Thiết bị | \`no\` | Tác dụng |\n|---|---|---|---|\n${lines.join('\n')}\n`;
  });
  const intro = `# Lệnh IOS được hỗ trợ

<!-- Tạo từ mã nguồn bởi packages/engine/test/commands-doc.test.ts. Đừng sửa tay. -->

OneNetLab có ${count} lệnh cho router, switch và tường lửa. Lệnh trong bảng tác động lên mạng mô phỏng hoặc đọc trạng thái thật của nó. Hai ngoại lệ: các phần ghi ở mục Mô phỏng một phần, và ${stored} lệnh có ghi chú *(stored in the configuration; no effect in the simulation)*: máy kiểm tra cú pháp, lưu vào cấu hình và cho hiện lại, nhưng mạng mô phỏng không thay đổi vì chúng nói về phần cứng hoặc bộ đếm thời gian mà mô phỏng không có. Lệnh không có trong bảng bị từ chối với dấu \`^\` dưới từ sai, giống thiết bị thật.

- **Thiết bị**: R là router, S là switch, F là tường lửa.
- **\`no\`**: có dạng \`no\` để gỡ cấu hình.
- Gõ tắt, \`?\`, Tab, \`do\` và \`| include\`, \`| exclude\`, \`| begin\`, \`| section\`, \`| count\` dùng được như trên IOS.
- PC có lệnh kiểu Windows và thêm nhóm \`show\` (\`show arp\`, \`show ip route\`, \`show interfaces\`…). Gõ \`help\` để xem.

## Mô phỏng một phần

| Phần | Chưa có hoặc khác thiết bị thật |
|---|---|
| OSPF | OSPFv2 nhiều vùng: ABR, \`O IA\`, stub, NSSA, \`area range\`, xác thực. virtual link. OSPFv3 cho IPv6 làm được như vậy, xác thực bằng IPsec (chỉ MD5) |
| EIGRP | Metric cổ điển 32 bit; named mode dùng metric rộng 64 bit. Có \`summary-address\`, \`auto-summary\`, stub, xác thực MD5, EIGRP cho IPv6 |
| BGP | Có multipath, route reflector, community, \`aggregate-address\`, mật khẩu, peer-group, IPv6. Chính sách mới có hiệu lực ngay, không cần chờ \`clear ip bgp … soft\` |
| RIP | RIPv1, RIPv2 và RIPng (IPv6). Xác thực chỉ với phiên bản 2 |
| Tunnel và IPsec trên router | GRE, IP trong IP, VTI, keepalive, khóa tunnel; OSPF, EIGRP và IPv6 chạy qua GRE. IPsec dùng IKEv1 (main mode) hoặc IKEv2, khóa chung hoặc chứng chỉ, PFS, DPD, crypto map và \`tunnel protection\`, nối được với tường lửa. DES và GCM bị từ chối |
| Tường lửa theo vùng trên router (ZBF) | Zone, zone-pair (kể cả \`self\`), class-map và policy-map \`type inspect\`, \`parameter-map\`, IPv4 và IPv6. Kiểm tra đến lớp 4: giao thức nhận biết theo cổng, không đọc nội dung như tường lửa chuyên dụng |
| StackWise | Cụm 2 đến 8 switch (thư viện có sẵn 2, 3 và 4). Bầu active và standby theo ưu tiên rồi MAC, chuyển quyền không gián đoạn, đổi số, khai báo trước, vòng cáp stack, nguồn riêng từng thành viên. Cụm bị đứt đôi thì mỗi nửa tự chạy tiếp với cùng địa chỉ IP và MAC, như máy thật; vào console của nửa kia bằng \`session switch <số>\`. Nối lại thì nửa thua bầu cử khởi động lại |
| QoS theo lớp | \`class-map\`, \`policy-map\`, \`service-policy\` trên router và switch, cả hai chiều. Trên port-channel thì gắn vào từng cổng thành viên |
| MTU của đường đi | TCP đặt bit cấm phân mảnh. Router báo gói quá lớn thì bên gửi chia nhỏ hơn; ICMP bị chặn (\`no ip unreachables\`) thì trang dài treo còn ping vẫn chạy, sửa bằng \`ip tcp adjust-mss\` |
| IS-IS | Hai mức, metric narrow và wide, DIS và pseudonode trên mạng LAN, IPv4 và IPv6 (một hoặc hai topology), tóm tắt, route leaking, xác thực, qua GRE và trong VRF. Mỗi router một mảnh LSP. Tường lửa không chạy IS-IS |
| Multicast | IGMPv2 và IGMPv3, IGMP snooping (có querier), PIM sparse (RP tĩnh hoặc BSR, chuyển sang đường ngắn nhất), SSM, PIM dense, assert, qua GRE và trong VRF. Có Auto-RP, BSR và MSDP. IPv6: MLDv1 và MLDv2, MLD snooping, PIM sparse, SSM, BSR và embedded RP. |
| VRF và MPLS | VRF cho định tuyến tĩnh, RIP, EIGRP, OSPF, BGP, DHCP, HSRP/VRRP/GLBP, chuyển route giữa các VRF. MPLS dùng LDP, gỡ nhãn ở chặng áp chót, VPN lớp 3 qua BGP VPNv4 với \`as-override\` và \`allowas-in\`. VPN qua MPLS chở IPv4 và IPv6 (6VPE); route OSPF từ PE sang CE là \`O E2\` |
| Switch | \`ip routing\` bật định tuyến trên SVI và cổng \`no switchport\`. Mọi mẫu switch trong mô phỏng đều làm được, dù thiết bị thật dòng thấp thì không. NAT làm được khi bật định tuyến, như các dòng switch lớp 3 cao cấp |
| Tường lửa | Trạng thái kết nối, NAT (IPv4, IPv6, NAT64), chính sách, kiểm tra ứng dụng, lọc web theo tên miền và đường dẫn, IPS, port-channel, cặp active/standby (dùng được với PPPoE). HTTPS được giải mã theo khóa máy chủ hoặc ký lại bằng CA của tường lửa. Quy tắc và định tuyến tĩnh cho IPv6. OSPFv3. Sandbox mở tệp trên một máy ảo mô phỏng: chạy lệnh cmd, PowerShell và shell trong tệp, ghi lại từng bước rồi chấm điểm. Tệp trong mô phỏng là văn bản nên không có mã máy |
| VPN | IKEv2 site-to-site và người dùng từ xa (TLS hoặc IKEv2/IPsec), IPv4 và IPv6, khóa chia sẻ trước hoặc chứng chỉ, CA nhiều cấp có thu hồi, địa chỉ dự phòng và NAT-T. Gói tin được mã hóa thật bằng khóa của phiên. Mỗi mục crypto map có một child SA |
| \`duplex\` | Lệch duplex làm mất gói theo một mô hình: 10% khung khi đường dây rảnh, nhiều hơn khi bận |
| \`show processes cpu\` | Tính từ số khung thiết bị đã xử lý so với 20.000 gói mỗi giây |
| \`show environment\` | Nhiệt độ theo mô hình: phòng 23 °C cộng tải CPU và số cổng đang hoạt động |
| VTP | Tên miền đã đặt không xóa được, giống IOS |

## Không hỗ trợ

Lệnh không có trong bảng bị từ chối, không in kết quả giả.
`;
  await expect([intro, ...body].join('\n')).toMatchFileSnapshot('../../../docs/COMMANDS.md');
});
