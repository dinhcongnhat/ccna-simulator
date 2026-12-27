# Giáo trình OneNetLab

Mỗi tệp `K-NN.md` là một chương (K = kỳ 1-3), bản tiếng Anh nằm ở `en/K-NN.md`. Dựng: `node tools/books/build.mjs <thư mục ra> [1-01 1-02 …]`, thêm `BOOK_LANG=en` ở trước để dựng bản tiếng Anh.
Sửa một chương thì sửa **cả hai** bản: `apps/web/test/textbooks.test.ts` so mạng, số bước và phép chấm của chúng. Tên thiết bị trong bản tiếng Anh được dịch (KETOAN → ACCOUNTING). Dựng xong cả hai, chạy `node tools/books/catalog.mjs <thư mục ra>`.
Bộ dựng gõ từng lệnh vào trình mô phỏng, in kết quả thật, giải và chấm từng lab. Lệnh lỗi, kết quả khác lời văn hoặc lab không đạt thì dừng.

## Cú pháp
- Đầu tệp: `title`, `en`, `icon`, `intro`, `goals` (danh sách).
- `## Tiêu đề` mở trang mới, tự sang trang khi dài. `### `, danh sách, bảng, `**đậm**`, `__nghiêng__`, `` `mã` ``.
- `!! ` ghi nhớ · `!w ` cẩn thận · `!t ` mẹo · `!x ` thực tế.
- `{{cols 55}}` … `{{|}}` … `{{/cols}}` hai cột. `{{page}}` ngắt trang.
- ```` ```net ten [hidden] Chú thích ```` mạng mẫu: `SW1 switch 1,0`, `PC1 pc 0,1 10.0.0.1/24 gw=10.0.0.254`, `PC1 Eth0 - SW1 Gi0/1`, `@SW1` + cấu hình ban đầu, `zone x1,y1,x2,y2 màu nhãn`.
- ```` ```cli SW1 [raw] [net=ten] ```` gõ lệnh. `raw` giữ nguyên chế độ đang đứng, không có thì về `#`.
  `lệnh => regex && !regex` bắt buộc khớp · `lệnh @@ 1-8` hoặc `@@ /regex/+3` cắt bớt · `~ lệnh` phải báo lỗi · `. lệnh` chạy ngầm · `// chú thích` · `%wait 30` · `%cut SW1 Gi0/1` · `%plug SW1 Gi0/1` (cắm lại cáp vừa rút) · `%plug SW1 Gi0/1 SW2 Gi0/2` (cáp mới). Trong `net`: `@S file=site.yml` = tệp có sẵn trên máy chủ, `rommon=true` = router dừng ở ROMMON.
- ```` ```fig loại chú thích ````: `topo fields seq layers chain bars bits tree`.
- ```` ```quiz ````: câu hỏi, `a) `, `*b) ` đáp án đúng, `= ` giải thích, cách nhau một dòng trống.
- ```` ```lab mã | Tên | mức 1-3 | phút ````: mạng `---` bối cảnh `---` các bước (`# Tên bước`, `@SW1` lệnh, `@` về lời văn) `---` mục tiêu (`* chữ :: loại k=v`) `---` nhìn lại.

## Nguyên tắc biên soạn
Tự viết: tự đặt bố cục, ví dụ, sơ đồ, địa chỉ và câu hỏi. Không chép, không dịch câu chữ hay hình của tài liệu khác. Tài liệu tham khảo chỉ dùng để đối chiếu phạm vi kiến thức.

## Đề cương 56 chương (mục tiêu ≥ 2.207 trang mỗi thứ tiếng)
Đối chiếu với đề thi: `docs/CCNA_COVERAGE.md`.

Kỳ 1 · Nền tảng mạng: 01 Mạng quanh ta · 02 Làm quen dòng lệnh · 03 Cấu hình ban đầu switch và PC · 04 Mô hình phân lớp · 05 Lớp vật lý · 06 Nhị phân và thập lục phân · 07 Khung Ethernet và địa chỉ MAC · 08 Switch chuyển tiếp thế nào · 09 Địa chỉ IPv4 · 10 ARP · 11 Chia mạng con và VLSM · 12 Router đầu tiên · 13 IPv6 · 14 ICMP, ping và traceroute · 15 TCP và UDP · 16 Dịch vụ ứng dụng · 17 Bảo mật thiết bị cơ bản và SSH · 18 Dự án mạng văn phòng nhỏ
Kỳ 2 · Chuyển mạch, định tuyến và Wi-Fi: 01 Quản trị switch từ xa · 02 Miền xung đột, quảng bá · 03 VLAN · 04 Trunk 802.1Q · 05 Định tuyến giữa các VLAN · 06 STP · 07 Rapid PVST+, PortFast, BPDU Guard · 08 EtherChannel · 09 DHCPv4 · 10 SLAAC và DHCPv6 · 11 Dự phòng gateway HSRP · 12 Tấn công lớp 2 · 13 Port security, DHCP snooping, DAI · 14 Nguyên lý Wi-Fi · 15 Cấu hình Wi-Fi với WLC · 16 Router chọn đường · 17 Định tuyến tĩnh · 18 Xử lý sự cố định tuyến tĩnh
Kỳ 3 · Mạng doanh nghiệp và tự động hóa: 01 OSPF hoạt động thế nào · 02 Cấu hình OSPF một vùng · 03 Tinh chỉnh OSPF · 04 Mối đe dọa và mật mã · 05 ACL và mặt nạ đảo · 06 Cấu hình ACL · 07 NAT · 08 WAN · 09 VPN và IPsec · 10 QoS · 11 CDP, NTP, syslog, SNMP · 12 Tệp, sao lưu, khôi phục · 13 Thiết kế mạng · 14 Phương pháp xử lý sự cố · 15 Ảo hóa, đám mây, SDN · 16 Tự động hóa · 17 OSPFv3 cho IPv6 · 18 AAA với TACACS+ và RADIUS · 19 AI trong vận hành mạng · 20 Ôn tập và chuẩn bị thi
