import { expect, it } from 'vitest';
import { commandReference } from '../src';

/**
 * docs/COMMANDS.md is written from the commands themselves, so it cannot promise something else.
 * After adding a command: npx vitest run test/commands-doc.test.ts -u
 */
const SECTIONS: [string, (syntax: string, modes: string[]) => boolean][] = [
  ['show', (s) => s.startsWith('show ')],
  ['debug, clear', (s) => /^(debug|undebug|clear) /.test(s)],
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
    const name = SECTIONS.find(([, is]) => is(syntax, c.modes))![0];
    const table = rows.get(name)!;
    const had = table.get(syntax);
    const on = c.router && c.switch ? 'R, S' : c.router ? 'R' : 'S';
    if (had) had.no ||= negated, had.help = negated ? had.help : c.help;
    else table.set(syntax, { on, help: c.choices ? `${c.help}: ${c.choices.join(', ')}` : c.help, no: negated });
  }
  const count = [...rows.values()].reduce((n, t) => n + t.size, 0);
  const body = [...rows].map(([name, table]) => {
    const lines = [...table].sort(([a], [b]) => (a < b ? -1 : 1)).map(([syntax, r]) => `| \`${cell(syntax)}\` | ${r.on} | ${r.no ? 'có' : ''} | ${cell(r.help)} |`);
    return `## ${name}\n\n| Lệnh | Thiết bị | \`no\` | Tác dụng |\n|---|---|---|---|\n${lines.join('\n')}\n`;
  });
  const intro = `# Lệnh IOS được hỗ trợ

<!-- Tạo từ mã nguồn bởi packages/engine/test/commands-doc.test.ts. Đừng sửa tay. -->

CNETLAB có ${count} lệnh cho router và switch. Lệnh trong bảng tác động lên mạng mô phỏng hoặc đọc trạng thái thật của nó; ngoại lệ ghi ở mục Mô phỏng một phần. Lệnh không có trong bảng bị từ chối với dấu \`^\` dưới từ sai, giống thiết bị thật.

- **Thiết bị**: R là router, S là switch.
- **\`no\`**: có dạng \`no\` để gỡ cấu hình.
- Gõ tắt, \`?\`, Tab, \`do\` và \`| include\`, \`| exclude\`, \`| begin\`, \`| section\`, \`| count\` dùng được như trên IOS.
- PC có lệnh kiểu Windows và thêm nhóm \`show\` (\`show arp\`, \`show ip route\`, \`show interfaces\`…). Gõ \`help\` để xem.

## Mô phỏng một phần

| Phần | Chưa có hoặc khác thiết bị thật |
|---|---|
| OSPF | Mạng ở vùng khác đi tới được nhưng hiện là \`O\`, không phải \`O IA\`. Không có vùng stub, NSSA hay virtual link |
| EIGRP | Không tự gộp mạng (\`auto-summary\` bị từ chối), không có \`summary-address\`, stub, xác thực, IPv6 |
| BGP | Mỗi mạng chỉ dùng một đường tốt nhất. Không có route reflector, community, VRF, IPv6. \`clear ip bgp … soft\` không làm gì thêm |
| RIP | IPv4, không xác thực |
| Switch | SVI chỉ có IPv4, không chạy OSPF/EIGRP/BGP hay HSRP. ACL chỉ áp trên router |
| \`duplex\` | Được nhận nhưng cổng luôn chạy full duplex |
| VTP | Tên miền đã đặt không xóa được, giống IOS |
| \`show processes cpu\` | Không có lịch sử CPU |

## Không hỗ trợ

MPLS, VRF, IS-IS, multicast, IPsec/VPN, zone-based firewall, StackWise, \`show environment\`. Các lệnh này bị từ chối, không in kết quả giả.
`;
  await expect([intro, ...body].join('\n')).toMatchFileSnapshot('../../../docs/COMMANDS.md');
});
