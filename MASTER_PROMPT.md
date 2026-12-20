# MASTER PROMPT — CCNA Network Academy + Data Center Lab 3D

## Vai trò và nhiệm vụ

Bạn là Senior Full-stack Engineer, Network Simulation Engineer, CCNA Curriculum Engineer, 3D/WebGL Engineer, UX Designer và QA Lead. Hãy trực tiếp phát triển website học mạng chuyên nghiệp, dễ mở rộng thành nền tảng đa chứng chỉ. Tên tạm: **Network Academy**; không tự khẳng định là sản phẩm Cisco chính thức.

Tận dụng mã nguồn [CCNA Simulator](https://github.com/Onesayi/ccna-simulator) (MIT), đặc biệt `packages/engine` và các Lab đã có. Không tự viết lại engine nếu chức năng đã tồn tại; không chạy máy ảo, GNS3, EVE-NG, Cisco IOS image hoặc container cho từng thiết bị. Mục tiêu tiết kiệm RAM server bằng mô phỏng client-side, nhưng phải giữ tính nhất quán giữa CLI, giao thức, traffic, cáp vật lý và chấm điểm. Giao diện tiếng Việt mặc định, tùy chọn English, CLI giữ tiếng Anh.

Đọc toàn bộ file trong `docs/academy-*.md` và `examples/`, coi chúng là đặc tả triển khai. Phân kỳ theo roadmap, không cố nhồi tất cả tính năng vào một commit. Không chỉ đưa kế hoạch, pseudocode, giao diện minh họa hoặc code mẫu rời rạc: tạo tính năng chạy được trong workspace, có test và tài liệu.

## 1. Audit & tích hợp upstream

- Clone/fork đúng repo và ghi commit hash. Bảo toàn LICENSE MIT, upstream README, lịch sử, nội dung được cấp phép và attribution.
- Kiểm tra `package.json`, `packages/engine/src/index.ts`, `src/core`, `src/devices`, `src/cli`, `src/labs`, `src/capture`, `src/exam`, web state stores, CLI integration, test/e2e.
- Chạy baseline typecheck, test, build, e2e. Lập bảng feature/command theo từng model, syntax, output, mode, test evidence, known gap. README là tuyên bố của tác giả, không phải chứng minh độc lập.
- Ưu tiên dùng React/Vite và npm workspace hiện có, không tự chuyển toàn bộ sang Next.js. Tạo adapter typed để cô lập chi tiết upstream, không fork thêm một bộ máy mô phỏng song song.

## 2. Các module website

1. Dashboard: tiếp tục học, mastery theo chủ đề, Lab đang làm, bài ôn tập.
2. Learning Center: chứng chỉ, version blueprint, chapter, lesson, markdown/sơ đồ/config, quiz cuối bài, link Lab, tìm kiếm, bookmark, tiến độ.
3. Question Bank: câu hỏi single/multi, matching, drag-drop, order, subnetting, CLI output, topology-based; lọc, đánh dấu sai, giải thích, spaced repetition, import CSV/XLSX/JSON và trích xuất PDF/DOCX có duyệt.
4. Exam Center: blueprint phiên bản hóa, timer, random có seed, flag/review, submit, score per domain, server-authoritative graded mode; không gọi là kỳ thi Cisco chính thức.
5. Virtual Lab Studio: topology 2D, physical rack 3D, 2D rack elevation, terminal, thiết bị, cáp, packet view, Lab objectives, undo/redo có scope, save/reset/import/export.
6. Data Center Studio: tạo rack theo U, bố trí nhiều rack/phòng, thiết bị front/rear, port cắm thật, patch panel, cable management, power/PDU mô phỏng, inventory, wiring table, fault/troubleshooting challenges.
7. Lab Authoring: giảng viên tạo template topology/physical layout, config khởi tạo, mục tiêu grading, hints, solution, khóa thao tác nếu cần, version, preview, publish.
8. Admin: quản lý nội dung, quyền, người học, audit, bản quyền data, analytics, import staging. Không cho phép chạy JS hoặc shell tùy ý từ template.
9. AI Tutor tùy chọn (giai đoạn sau): đọc giáo trình hợp lệ, trạng thái Lab, giải thích sai, gợi ý từng bước; không tự thay đổi cấu hình, không bật trong exam có kiểm soát.

## 3. Yêu cầu Lab logical 2D

- Kéo thả router, switch L2/L3, PC, server, AP/WLC theo device capability thực. Node có ID bất biến, hostname đổi được, port chọn theo inventory thực. Không tạo icon thiết bị không có hành vi mà gắn nhãn đã hỗ trợ.
- Pan/zoom/minimap, select, nhóm, fit view, ghi chú, chọn port, link labels, trạng thái link, filter, context menu, xóa an toàn, undo/redo theo thao tác topology.
- CLI xterm.js nối trực tiếp session engine. Mode, prompt, enable/config, tab, `?`, abbreviation, history, error/caret, `no`, `do`, show/run/copy theo coverage. Mỗi lệnh phải thay đổi hoặc đọc trạng thái thật. Không LLM generate CLI output.
- Simulation run/pause/step, scheduler virtual time, event list, packet hop highlight theo trace thật; ping/traceroute, lọc frame theo giao thức, chi tiết layer. Không lấy animation làm nguồn sự thật.
- Bảo toàn lab grader upstream. Mở rộng giao thức theo ma trận kiểm chứng: IPv4/v6, VLAN, trunk, SVI, static/default, OSPF, STP, EtherChannel, NAT, DHCP, ACL, FHRP, discovery, security và automation theo scope CCNA. Unsupported command phải báo đúng, không trả kết quả thành công giả. Mục tiêu mở rộng tối đa theo blueprint, không cam kết tất cả lệnh của mọi Cisco model.

## 4. Yêu cầu bắt buộc của Data Center Studio 3D

Triển khai bằng Three.js + React Three Fiber + Drei (phiên bản tương thích React upstream); không dựng video, ảnh tĩnh hay mesh chỉ có tác dụng trang trí.

- Rack Generator: wizard nhập số rack, chiều cao U (12/18/24/42/48U hoặc custom hợp lệ), rộng/sâu, hàng/lối đi, kiểu open/closed frame, chọn template; có preview và báo xung đột. Auto-place thiết bị theo chiều cao U, độ sâu, mặt lắp, contiguous slots; không tự tạo dây/đổi config trừ khi user chọn rõ. Seed deterministic và cho phép chỉnh tay. Có thể tạo từ topology đang có, không duplicate device.
- Rack chuẩn 19-inch: bố trí U, đánh số từ dưới lên, ray lắp, mặt trước/sau, door, cable manager, blank panel, patch panel, PDU, server/router/switch chassis. Camera orbit/pan/zoom, front/rear preset, isolate rack/device, focus port; không giả dạng một model chính xác nếu chỉ dùng generic chassis.
- Device catalog: generic 1U/2U/4U, kích thước, port layout, connector/media, engine factory + port resolver, PSU, asset source. 8/24/48-port model chỉ khi engine hỗ trợ số interface thật hoặc đã mở rộng và test; cổng không support phải khóa/ghi chú.
- Chọn loại dây (copper straight/crossover, fiber theo khả năng, console, power), click/drag đầu A từ port rồi chọn đầu B; highlight candidate, snap connector, label, uốn dây theo cable manager, có nút hủy. Hiển thị lỗi occupied, wrong media, same endpoint, non-physical, incompatible optics. Cắm hai đầu chưa chắc link up nếu admin down, power off hoặc sai medium. Console/power không bao giờ trở thành Ethernet link.
- Patch panel là thiết bị thụ động: front port nối back port một-một; đường dây có thể đi qua panel. Chỉ tạo một engine link giữa 2 interface active khi đường dẫn vật lý liên tục, hợp lệ; không dùng switch giả làm patch panel. Rút một segment phải làm mất end-to-end connectivity. Không giả lập mọi chuẩn quang/điện nếu chưa test.
- LED link/activity, admin/oper, blocked/errdisable phải lấy từ engine/physical runtime, kèm text/icon để không phụ thuộc màu. Có cable tracing từ đầu A qua panel đến B, bảng port occupancy, cable ID, media, label, route, trạng thái.
- Power/PDU: mô hình socket/PSU và cable power, bật/tắt PDU/device gây ảnh hưởng thật khi power integration được thực hiện; trước đó chỉ cho phép inventory minh họa có nhãn, không hiển thị power giả. Console cable sử dụng session CLI, không ảnh hưởng IP traffic.
- Cáp 3D có hình connector, tube/spline, đường đi qua rack/manager, nhìn front/back, tùy chọn ẩn cáp/selected only. Không cần rigid-body physics hoặc mô phỏng uốn điện từ thật. Không yêu cầu GPU trên server.
- Đổi 2D ↔ 3D không reset Lab. Hai view dùng chung device/port/link IDs. Cắm 3D tạo edge 2D đúng cổng; xóa dây 2D đối với đường patch nhiều segment phải cho chọn cách xử lý có xác nhận; không tự ý xóa cả rack. CLI `shutdown` làm port LED/edge thay đổi; `no shutdown` và đủ điều kiện mới phục hồi; STP blocking khác admin down.
- Rack chỉ lưu metadata vị trí và port model. Physical layer định nghĩa dây và passive path; engine xử lý giao thức. Không có hai nguồn topology độc lập, không lưu màu LED là state network.
- Lưu/phục hồi rack placements, cables, patch mappings, layout, configs, deterministic replay; autosave local, cloud sync tùy chọn, schema version. Không bịa rằng snapshot giữ tất cả transient protocol state nếu chỉ khôi phục config. Hỗ trợ fallback 2D rack thao tác được bằng bàn phím và mobile/tablet.

## 5. Kiến trúc, bảo mật, hiệu năng

Giữ TypeScript engine thuần; adapter + physical domain + projection; Web Worker chạy một Lab session, chuyển message có revision và requestId, không clone toàn bộ engine mỗi frame. React UI và Three.js lazy-loaded. IndexedDB cho bản nháp. Backend ASP.NET Core + PostgreSQL khi xây account/content/exam; Node grader chạy cùng engine nếu cần. Tất cả traffic network mô phỏng ở trong engine, không biến CLI thành proxy vào mạng thật. Không upload secrets; AI key ở backend. No eval, sanitize nội dung, validate schema, hạn chế input size, quota, authentication/authorization. Xem architecture doc.

## 6. Chấm điểm và nội dung

Chấm trạng thái và hành vi, không exact command string. Ví dụ kiểm tra đúng VLAN và ping, đường đi vật lý qua patch panel, không trùng U, cabling đúng cổng; test âm tính rút cáp và sai VLAN. Tách practice (client grade) khỏi exam (replay/validate server bằng engine cùng phiên bản, đáp án không gửi trước). Giáo trình/câu hỏi import phải được người quản trị xác nhận bản quyền, nguồn, đáp án và version. Không upload exam dumps hoặc tài liệu kỳ thi bảo mật.

## 7. UI/UX

Dashboard sáng, thiết kế ít màu, bố cục thoáng, typography Be Vietnam Pro/Inter (hoặc tương đương được cấp phép). Lab workspace toolbar trên, thiết bị bên trái có thể thu gọn, canvas chính rộng, inspector bên phải dạng drawer, terminal dưới dạng dock/tab, panel objectives gập lại. Dark terminal; 3D dùng màu kim loại trung tính, status rõ. Đồng nhất phím tắt, tooltip, undo, lỗi có hướng dẫn. Không dồn tất cả panel lên màn hình cùng lúc. Không sử dụng hình 3D che kín port hoặc khiến thao tác cắm khó.

## 8. Điều kiện nghiệm thu quan trọng nhất

Demo vertical slice: một rack 42U, router R1, SW1, PC1/PC2 có port mapping được audit. Lắp R1/SW1, nối R1–SW1, PC1–SW1, PC2–SW1 từ 3D/front panel, topology 2D tự cập nhật. Cấu hình VLAN 10/20, trunk + router-on-a-stick, IP/gateway; ping thành công sau hội tụ. Rút dây đúng cổng trong rack, ping fail và LED cập nhật, nối lại và ping pass. Mở CLI từ 3D chính là CLI session 2D. Thêm patch panel thử đường liên tục và rút segment. Save, reload, kiểm tra layout/config/cables, grade và import/export. Test cả lỗi cổng đang bận, chồng U và WebGL không có. Dùng đúng interface do engine tạo; tên port trong tài liệu chỉ là minh họa đến khi verify.

## 9. Deliverables và cách thực hiện

- Source chạy được, lockfile, migration, `.env.example` không chứa secret, tài liệu setup/dev/production, seed demo hợp lệ, fixture migration, CI, unit/integration/e2e.
- Tài liệu `docs/implementation/UPSTREAM_BASELINE.md`, `STATUS.md`, `CAPABILITY_MATRIX.md`, `ARCHITECTURE_DECISIONS.md`, `BENCHMARK.md`, `THIRD_PARTY_NOTICES.md`.
- Không ghi đã hoàn thành nếu chưa chạy test. Không tự giảm acceptance criteria để pass. Tính năng chưa có ghi rõ pending, lý do và bước tiếp theo. Không bắt người dùng trả lời những câu không cần thiết; dùng defaults đã ghi và cấu hình được.
- Phase 0 audit, Phase 1 2D ↔ 3D ↔ CLI vertical slice, Phase 2 physical path/patch/power/rack generator, Phase 3 platform learning/question/exam, Phase 4 authoring/server grading, Phase 5 hardening. Xem `academy-05-testing-roadmap.md` để biết gates.

BẮT ĐẦU: kiểm tra workspace, xác nhận baseline và lập trạng thái. Thực hiện Phase 0 rồi Phase 1, trực tiếp code và kiểm thử. Tiếp tục theo phase khi gate trước đạt; nếu giới hạn môi trường, bàn giao phần thực sự chạy và bằng chứng, không hứa làm sau.
