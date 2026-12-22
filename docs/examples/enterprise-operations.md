# Enterprise · Vận hành thực tế

Trong **My Lab → Lab mới**, chọn **Enterprise · Vận hành thực tế → Tạo và mở lab**. Mẫu có 22 thiết bị, 25 kết nối và 18 mục tiêu. Bấm **Mục tiêu → Kiểm tra** để chấm.

Mọi tài khoản và mật khẩu trong mẫu chỉ dùng cho bài tập.

## Doanh nghiệp chạy khác bài CCNA ở đâu

| Chủ đề | Trong bài CCNA | Ngoài thực tế, và trong lab này |
| --- | --- | --- |
| Internet | Một router ISP, IP tĩnh | Hai nhà mạng. Kênh thuê riêng có IP tĩnh là đường chính, cáp quang PPPoE giá rẻ là đường phụ |
| Chuyển đường | Rút cáp là thấy | Thường cáp vẫn sáng đèn mà mạng nhà cung cấp đã hỏng. Firewall phải tự ping để biết |
| Chi nhánh | Nối serial hoặc cùng OSPF | Mỗi nơi tự thuê Internet, nối về trụ sở bằng VPN IPsec |
| Làm ở nhà | Không có | Nhân viên đăng nhập VPN trên máy, chỉ tới được máy chủ cần dùng |
| Chặn truy cập | ACL trên router | Firewall chia vùng, ghi log dòng bị chặn, có IPS và chặn máy quét cổng |
| Đường trục | 1G | 10G xuống tầng truy cập, 100G giữa hai core và lên firewall |
| Quản trị | Console | SSH chỉ từ VLAN quản trị, log gửi về máy chủ riêng |

## Sơ đồ

| Vùng | Thiết bị | Mạng |
| --- | --- | --- |
| Internet và nhà mạng | ISP-A, ISP-B, INET | INET 198.51.100.10. ISP-B nhận quay số PPPoE |
| Trụ sở TP.HCM | FW-HCM, CORE1, CORE2, ASW-T1, ASW-T2, FILE, LOG, bốn máy tính | 10.10.0.0/16 |
| DMZ | WEB | 172.16.10.10, công khai ở 203.0.113.3 (ISP-A) và 192.0.2.11 (ISP-B) |
| Chi nhánh Đà Nẵng | FW-DN, SW-DN, PC-DN1, PC-DN2 | 10.20.10.0/24 |
| Nhân viên làm ở nhà | PC-AN sau router Wi-Fi, PC-BINH cắm thẳng modem quang | Nhận địa chỉ VPN trong 10.99.0.0/24 |

VLAN tại trụ sở: 10 nhân viên, 20 kế toán, 40 máy chủ, 99 quản trị. FILE cấp DHCP, DNS và xác thực RADIUS cho VPN.

| Đường | Cổng trên FW-HCM | Địa chỉ | Cách nhận |
| --- | --- | --- | --- |
| Chính, ISP-A | Gi0/0, vùng outside | 203.0.113.2 | Tĩnh |
| Phụ, ISP-B | Gi0/1, vùng backup | 192.0.2.10 | PPPoE, tài khoản `congty-hcm@ispb` |

## Các bước thử

Gói ping đầu tiên có thể mất vì thiết bị còn hỏi ARP hoặc đang dựng VPN.

### 1. Đường chính hỏng mà cáp vẫn sáng đèn

1. Trên FW-HCM, `show track` báo Up và `show route` có đường mặc định qua 203.0.113.1.
2. Trên ISP-A, đổi địa chỉ cổng Gi0/1 để giả lập lỗi phía nhà mạng:

   ```text
   configure terminal
   interface Gi0/1
   ip address 203.0.113.6 255.255.255.248
   ```

3. Chờ khoảng 40 giây. `show track` báo Down, đường mặc định chuyển sang 192.0.2.1. PC-NV1 vẫn ping được 198.51.100.10.
4. Trả lại địa chỉ 203.0.113.1. Đường chính tự quay về.

Cổng Gi0/0 của firewall luôn sáng đèn trong lúc này. Chỉ có lệnh ping định kỳ của IP SLA phát hiện được lỗi.

### 2. Quay số PPPoE

1. Trên WIFI-NHA-AN, `show pppoe session` và `show ip interface brief`: Dialer1 nhận địa chỉ 100.70.0.x qua IPCP.
2. Trên ISP-B, `show pppoe session` liệt kê bốn thuê bao, `show ip local pool` cho biết còn bao nhiêu địa chỉ.
3. Mở PC-BINH → **Quay số PPPoE**. Ngắt, nhập sai mật khẩu rồi quay lại để xem lỗi xác thực.
4. Trên FW-HCM → Cấu hình → **Phiên PPPoE** là cùng thông tin đó ở phía firewall.

PPPoE thêm 8 byte vào mỗi gói nên MTU còn 1492. Lệnh `ip tcp adjust-mss 1452` giữ cho gói TCP vừa đường truyền. Thiếu nó ngoài thực tế, ping vẫn chạy nhưng nhiều trang web không mở được.

### 3. Làm việc ở nhà qua VPN

1. Mở PC-AN → **VPN**: máy đang nối tới 203.0.113.2.
2. `curl http://file.congty.lab` mở được cổng nội bộ. `ping 10.10.10.100` không có trả lời, vì VPN chỉ cho tới VLAN máy chủ.
3. `route print` cho thấy chỉ 10.10.0.0/16 đi vào VPN. Internet vẫn ra thẳng nhà mạng (split tunnel).
4. Trên FW-HCM, `show vpn-sessiondb anyconnect`, hoặc Cấu hình → **Người dùng VPN** rồi bấm **Ngắt**.

### 4. VPN chi nhánh

Trên PC-DN1, `ping 10.10.40.10`. Trên FW-DN, `show crypto ipsec sa` cho thấy số gói tăng. FW-DN lấy địa chỉ bằng PPPoE nhưng nhà mạng luôn cấp đúng 192.0.2.20, nên FW-HCM khai báo được đầu bên kia.

FW-DN khai hai địa chỉ của trụ sở: `set peer 203.0.113.2 192.0.2.10`. Để thử đường phụ:

1. Trên ISP-A, `shutdown` cổng Gi0/1 và chờ khoảng một phút.
2. Trên PC-DN1, `ping 10.10.40.10` vài lần. Trên FW-DN, `show crypto ikev2 sa` cho thấy đầu bên kia đã là 192.0.2.10.
3. Từ PC-AN, `curl http://192.0.2.11` vẫn mở được trang công ty, vì WEB có thêm một địa chỉ công khai ở ISP-B.
4. Trên PC-BINH → **VPN**, chọn **Công ty (đường phụ, IKEv2)**. Kết nối này dùng IPsec, đi qua UDP 500 và 4500.
5. Trên ISP-A, `no shutdown` cổng Gi0/1.

### 5. Tấn công vào trang web công ty

1. Trên PC-BINH, chạy `curl http://203.0.113.3/?id=1'%20or%20'1'='1`. Trên FW-HCM, `show ips` ghi lại một lần SQL injection.
2. Chạy lại với `curl -k https://203.0.113.3/?id=1'%20or%20'1'='1`. Firewall giữ khóa của WEB (`decrypt known-key object WEB`) nên đọc được cả HTTPS và vẫn chặn. Xem số phiên đã đọc bằng `show ssl-policy`.
3. Một máy bị từ chối ở 20 cổng hoặc địa chỉ khác nhau trong một phút sẽ bị chặn hẳn trong 10 phút. Xem ở `show threat-detection scanning-threat`, cho vào lại bằng `clear threat-detection shun`.
4. Muốn đọc cả HTTPS nhân viên mở ra ngoài: FW-HCM → Cấu hình → **Giải mã HTTPS**, bấm trợ giúp ở đầu mục. Sau đó mở https://198.51.100.10 trên PC-NV1. Trình duyệt cảnh báo cho tới khi bấm **Tin cậy CA này**. Công ty thật cài CA này lên mọi máy nhân viên bằng chính sách nhóm.

### 6. Chính sách theo giờ

Kế toán không ra Internet từ 18:00 các ngày trong tuần và cả cuối tuần. `show time-range` cho biết quy tắc đang có hiệu lực hay không. Firewall dùng đồng hồ riêng: gõ `clock set 20:00:00 22 December 2026` rồi ping 198.51.100.10 từ PC-KT1. Máy kế toán bị chặn, PC-NV1 vẫn ra được.

## Tự làm lại bằng giao diện

Trong cửa sổ Cấu hình của firewall có mục **Quay PPPoE**, **Theo dõi đường truyền**, **VPN cho nhân viên**, **VPN site-to-site**, **Giải mã HTTPS**, **Port-channel** và **IPS và chống quét cổng**. Form thiết lập nhanh hỏi vài thông tin rồi cấu hình hết các phần liên quan. Với các form còn lại, bấm **Xem trước lệnh** để đối chiếu với CLI.

## Khi hỏng thì xem gì trước

| Triệu chứng | Xem ở đâu |
| --- | --- |
| Cả công ty mất Internet | `show track`, `show route` trên FW-HCM |
| PPPoE không lên | `show pppoe session` ở hai đầu, rồi tài khoản và mật khẩu |
| VPN nối được nhưng không vào được máy chủ | `show vpn-sessiondb anyconnect` hoặc `show vpn-sessiondb ra-ikev2-ipsec`, danh sách VPN-FILTER và SPLIT |
| Một dịch vụ bị chặn | Packet tracer trên firewall, chỉ đúng quy tắc đã chặn |
| Chi nhánh mất kết nối | `show crypto ipsec sa` ở hai đầu |

## Giới hạn

- VPN và IPsec mã hóa gói tin bằng khóa của phiên. Khóa sinh từ đồng hồ mô phỏng để lab chạy lại giống nhau, nên không dùng ngoài lab.
- IPS nhận ra một số mẫu tấn công phổ biến, trong HTTP và trong HTTPS đã giải mã.
- Mẫu này chỉ dùng IPv4. NAT, VPN, quy tắc truy cập và định tuyến của firewall chạy được cả với IPv6.
- Sandbox chấm điểm tệp theo nội dung văn bản, không chạy tệp.
- Khi đường chính hỏng, khách phải dùng địa chỉ thứ hai của WEB. Ngoài thực tế, DNS hoặc BGP lo việc này, và lab dựng được cả hai cách đó.
- Muốn thấy trang web bị treo do sai MTU, gõ `no ip unreachables` trên router có MTU nhỏ rồi bỏ `ip tcp adjust-mss`.
- Danh sách lệnh đầy đủ ở [COMMANDS.md](../COMMANDS.md), cột F.
