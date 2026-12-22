# Enterprise · Firewall, DMZ, VPN

Trong **My Lab → Lab mới**, chọn **Enterprise · Firewall, DMZ, VPN → Tạo và mở lab**. Mẫu có 34 thiết bị, 41 kết nối và 19 mục tiêu. Bấm **Mục tiêu → Kiểm tra** để chấm.

Các mật khẩu trong mẫu chỉ dùng cho bài tập.

## Các vùng của firewall

FW1 và FW2 là một cặp dự phòng dùng chung cấu hình. FW1 đang chạy, FW2 chờ.

| Vùng | Cổng | Mức tin cậy | Mạng | Địa chỉ FW1 / FW2 |
| --- | --- | --- | --- | --- |
| outside | Gi0/0 | 0 | 203.0.113.0/28 | .2 / .3 |
| guest | Gi0/3 | 20 | 10.90.60.0/24 | .1 / .2 |
| dmz | Gi0/2 | 50 | 172.20.10.0/24 | .1 / .2 |
| inside | Gi0/1 | 100 | 10.80.100.0/29 | .1 / .2 |

Gi0/7 nối hai firewall để đồng bộ trạng thái.

| Từ | Đến | Kết quả |
| --- | --- | --- |
| Internet | WEB1 qua 203.0.113.10, cổng 80 và 443 | Cho phép |
| Internet | MAIL1 qua 203.0.113.11, cổng 25 | Cho phép |
| Internet | Mọi nơi khác | Chặn, ghi log |
| DMZ | DNS trên DC1, syslog trên LOG1 | Cho phép |
| DMZ | Phần còn lại của mạng nội bộ | Chặn, ghi log |
| Khách | Internet, trang web công khai | Cho phép |
| Khách | Mạng nội bộ | Chặn, ghi log |
| Nhân viên | Internet, trừ tên miền `games.lab` | Cho phép |
| Chi nhánh | Trụ sở và DMZ | Qua VPN |

## Phần còn lại của mạng

| Khối | Thiết bị |
| --- | --- |
| Internet | ISP1 (AS 64501), ISP2 (AS 64502), máy chủ INET |
| Biên | EDGE1, EDGE2: BGP AS 65080, HSRP 203.0.113.1 |
| Lõi | CORE1, CORE2: HSRP từng VLAN, EtherChannel LACP, Rapid PVST+ |
| Máy chủ | DC1 (DHCP, DNS), AAA1 (RADIUS), LOG1 (syslog) |
| Truy cập | ASW1, ASW2, SSW1, WLC1, AP1, máy tính, điện thoại, máy in, camera |
| Chi nhánh | BFW1, BSW1, BPC1, BPRN1: mạng 10.81.10.0/24 |

VLAN tại trụ sở: 10 STAFF, 20 FINANCE, 30 VOICE, 40 SERVERS, 50 WIFI, 60 GUEST, 99 MGMT, 100 FIREWALL. Trừ VLAN 60 và 100, VLAN số *n* dùng mạng 10.80.*n*.0/24 với gateway .1.

## Các bước thử

Gói ping đầu tiên có thể mất vì thiết bị còn hỏi ARP hoặc đang dựng VPN.

1. **Lọc web.** Trên PC1, `curl http://www.internet.lab` trả về trang web. `curl http://www.games.lab` bị ngắt kết nối.
2. **Mạng khách.** Trên GUEST1, `ping 10.80.40.10` không có trả lời, còn `curl http://www.corp.lab` vẫn mở được. Trên FW1, `show access-list GUEST-IN` cho thấy dòng chặn đã tăng số lần khớp.
3. **Hỏi firewall về một gói tin.** Mở FW1 → Cấu hình → **Packet tracer**. Chọn vùng outside, TCP, nguồn 198.51.100.10, đích 203.0.113.10, cổng 22. Kết quả là chặn, kèm dòng chính sách đã chặn. Đổi sang cổng 443 thì gói được đi qua.
4. **VPN.** Trên BPC1, `ping 10.80.40.10`. Trên BFW1, `show crypto ipsec sa` có số gói mã hóa và giải mã tăng lên.
5. **Hỏng firewall.** Rút cáp FW1 Gi0/1, chờ vài giây rồi gõ `show failover` trên FW2. FW2 chuyển thành Active và các kết nối đang mở vẫn giữ.
6. **Mất một ISP.** Rút cáp ISP1–EDGE1 rồi chạy `tracert 198.51.100.10` trên PC1. Đường đi chuyển sang EDGE2 và ISP2.
7. **Quy tắc quá rộng.** Trên FW1, thêm quy tắc `permit tcp any any` vào OUTSIDE-IN rồi chấm lại. Mục tiêu "Internet → WEB1 cổng 22: chặn" không còn đạt.

## Giới hạn

- Mẫu này chỉ dùng IPv4. Firewall chạy được IPv6 cho chuyển tiếp, lọc, NAT và VPN.
- VPN mã hóa gói tin bằng khóa của phiên. Khóa sinh từ đồng hồ mô phỏng để lab chạy lại giống nhau, nên không dùng ngoài lab.
- Lệnh theo kiểu firewall doanh nghiệp phổ biến. Danh sách đầy đủ ở [COMMANDS.md](../COMMANDS.md), cột F.
