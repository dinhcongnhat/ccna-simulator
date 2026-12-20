# 01 — Upstream integration & CLI coverage

## Snapshot thông tin đã kiểm tra

Repo `Onesayi/ccna-simulator` có license MIT (copyright 2026 Alistair), npm workspaces `packages/*` và `apps/*`, `@ccna-sim/engine` và `@ccna-sim/web`. Engine là TypeScript thuần không phụ thuộc DOM, dùng scheduler sự kiện rời rạc, topology và các device/CLI/lab/trace. App hiện dùng React, Vite, React Flow, xterm.js và Zustand. README tại thời điểm kiểm tra mô tả 71 lab, phần mô tả ngắn lại ghi 64; đếm catalog từ commit thực tế thay vì hardcode. README cũng tự báo cáo hơn 550 specs; xác minh bằng test run. Một số tính năng như `reload` được liệt kê roadmap, không coi đã có. Chưa chạy repo hoặc kiểm tra toàn bộ test suite khi soạn tài liệu này.

Đường dẫn đã thấy: `packages/engine/src/core/topology.ts`, `packages/engine/src/cli/`, `src/devices/`, `src/labs/catalog/`, `src/capture/`, `src/exam/`, `apps/web/`. Kiểm tra tên/exports thực tế bằng git và search trước khi dùng. Package engine hiện có entry TypeScript, private và build noEmit; không giả định đã publish npm hoặc có JS dist. Cho Node grader, thiết lập build/bundle riêng có kiểm thử, không import file TS từ runtime C#.

## Bắt đầu từ baseline

```sh
git remote -v
git rev-parse HEAD
npm ci
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Ghi lại hash, Node/npm version, test counts, lỗi, license, package exports, app route, store lifecycle, topology serialization. Dùng Node LTS phù hợp manifest và Vite thực tế; không giả định chỉ vì `engines >=20` là mọi dependency chạy Node 20. Nếu không có mạng hoặc browser binary, ghi rõ.

## API upstream đã thấy trong source (không phải adapter)

`Topology` có `devices: Map`, `links`, `trace`, `scheduler`, `add(device)`, `get(hostnameOrId)`, `remove(device)`, `connect(a: Interface, b: Interface, cable?: CableType): Link`, `disconnect(link: Link)`. `connect` từ chối port bận, port không physical, self-device; `disconnect` xóa liên kết và bỏ reference ở hai đầu. `transmit` kiểm tra đầu gửi và nhận đang up khi gửi; delivery được scheduler lập lịch. Audit chính xác link state sau disconnect và các sự kiện đang chờ. Nếu một frame scheduled có thể tới sau khi unplug trái với mô hình đã chọn, thêm link-generation check vào delivery, kèm regression test; không sửa bừa toàn bộ scheduler. Port LED/trunk/STP hội tụ phải đọc từ engine.

Không coi các method như `executeCli`, `snapshot`, `advanceUntilIdle` trong docs kiến trúc là tên upstream. Viết adapter theo API thực, test trước. Dùng ID stable riêng của academy và mapping sang Device/Interface instance (runtime IDs có thể sinh lại sau restore). Không dùng hostname làm primary key; không truy cập private members bằng `any` để lách type-check.

## Chiến lược mở rộng

- Giữ upstream test/CLI/packet grading; đặt academy code vào packages mới hoặc module rõ ràng trong app. Chỉ patch core khi cần behavior thiếu; dùng small patches và test.
- Runtime source of truth: engine giữ device, config và protocol state; physical domain giữ dây, rack, patch, power. Logical link là projection của physical network (legacy template được migrate thành direct virtual physical cables). Tạo đường nối từ 2D cũng phải qua domain command.
- Không dùng CLI replay để đoán output: luôn gọi parser engine. Không dùng mock ping, fake routing tables. Mỗi command extension cập nhật model, kiểm tra mode/cú pháp, formatter output, tests.
- Engine extension cho nhiều port: audit factory/router/switch interface creation, CLI interface/range, defaults, loops, mapping and test at 24/48 ports before enabling profile. Nếu engine hiện tạo 8 ports, chassis 24 ports chỉ được enable 8 cổng có mapping; phần còn lại `unsupported`.
- Power and console are separate subsystems; nếu cần engine extension thì test power-off send/receive/protocol timers, re-enable/reboot behavior. Không giả định admin shutdown là power-off.

## Ma trận coverage cần ghi bằng test

| Nhóm | Tuyên bố upstream cần audit | Kiểm chứng tối thiểu |
|---|---|---|
| CLI | modes, abbreviations, tab/help, interface range, show | syntax, invalid command, ambiguous, rollback/no, persistence |
| L2 | VLAN, trunk, MAC, SVI, STP/RSTP, EtherChannel | wrong VLAN, native mismatch, loops, convergence, blocked state |
| L3 | IPv4/v6, static, default, floating, single-area OSPF | routing tables, next-hop resolution, TTL, area mismatch, adjacency |
| Services | DHCP/relay, NAT/PAT, DNS, NTP, file copy | real engine request/reply, failure, counters |
| Security | ACL, port security, DHCP snooping/DAI, SSH/AAA | state and negative traffic tests, virtual-only shell |
| Wireless | WLC/AP/laptop | join, association and data path, clearly abstract RF |
| Automation | RESTCONF/NETCONF/Ansible/SNMP | supported subset, isolated simulation, no external requests |
| Lifecycle | save/startup, reset/reload | audit exact support; implement missing transitions with tests |
| Physical | cable types, link up/down | port compatibility, unplug, passive path, power integration |

`CAPABILITY_MATRIX.md` columns: blueprintVersion, domain, deviceProfile, command/feature, support [verified/partial/unsupported/planned], test file/case, expected limitations, last verified hash. Claims such as full CCNA must be backed by coverage vs official blueprint. Never claim full Cisco IOS command compatibility. Multi-area OSPF, hardware-specific ASIC/PoE, real RF, physical optics, advanced BGP and vendor-specific commands require separate scope/tests.
