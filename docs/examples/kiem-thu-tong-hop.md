# Kiểm thử thủ công toàn hệ thống

Tệp này gồm một bài lab lớn để tự cấu hình, các tình huống sự cố, và danh sách kiểm tra giao diện. Đánh dấu vào cột **Kết quả** khi làm: `Đạt`, `Lỗi`, hoặc `Bỏ qua`.

| | |
| --- | --- |
| Người kiểm thử | |
| Ngày | |
| Trình duyệt, độ phân giải | |

## 1. Chuẩn bị

1. Mở địa chỉ hệ thống và đăng nhập bằng tài khoản test.
2. Vào **My Lab**. Có hai lab:
   - **Kiểm thử tổng hợp · Đề bài**: đã cắm dây, bạn tự cấu hình.
   - **Kiểm thử tổng hợp · Đáp án**: cùng mạng đó, đã cấu hình xong.
3. Nếu chưa có, bấm **Lab mới** và chọn từ danh sách.

Có hai cách làm:

- **Nhanh, khoảng một buổi:** mở Đáp án, làm mục 4 và mục 5.
- **Đầy đủ:** mở Đề bài, làm mục 3 từng phần, rồi làm mục 4 và mục 5.

Bí ở đâu thì xem [phụ lục](#phụ-lục-cấu-hình-đáp-án). Mỗi thiết bị cấu hình được bằng CLI hoặc bằng cửa sổ **Cấu hình**. Nên làm vài mục bằng cửa sổ để thử cả hai.

Lưu ý:

- Gói ping đầu tiên có thể mất, vì thiết bị còn hỏi ARP hoặc đang dựng VPN. Ping lại lần hai rồi mới kết luận.
- Sau khi đổi cấu hình, chờ 30 đến 60 giây cho các giao thức hội tụ.
- Mọi mật khẩu trong lab chỉ dùng cho bài tập.

## 2. Đề bài

Công ty có trụ sở ở TP.HCM, chi nhánh Đà Nẵng và Cần Thơ, một kho cũ nối vào Đà Nẵng, một đối tác, và nhân viên làm ở nhà.

| Nơi | Thiết bị bạn cấu hình | Đã cấu hình sẵn |
| --- | --- | --- |
| Internet | | ISP-A, ISP-B, INET |
| Mạng MPLS | PE1, P1, PE2 | |
| Trụ sở | SW-BIEN, FW1, FW2, CORE1, CORE2, ACC1, ACC2, R-HCM, WLC1 | SRV (DHCP, DNS, RADIUS, syslog, web nội bộ), WEB, AP1 |
| Đà Nẵng và kho | R-DN, SW-DN, R-KHO | |
| Cần Thơ | R-CT | |
| Đối tác | FW-DT | |
| Máy tính | | Tất cả. Riêng PC-NHA: bạn tự bấm kết nối VPN |

### Địa chỉ

| Mạng | Địa chỉ | Ghi chú |
| --- | --- | --- |
| VLAN 10 NHANVIEN | 10.10.10.0/24, 2001:db8:10:10::/64 | Gateway ảo .1, CORE1 .2, CORE2 .3 (IPv6 ::1, ::2) |
| VLAN 20 KETOAN | 10.10.20.0/24 | Như trên |
| VLAN 40 MAYCHU | 10.10.40.0/24, 2001:db8:10:40::/64 | SRV .10 |
| VLAN 50 WIFI | 10.10.50.0/24 | WLC1 .5 |
| VLAN 99 QUANTRI | 10.10.99.0/24 | WLC1 .5, ACC1 .11, ACC2 .12 |
| VLAN 254 FIREWALL | 10.10.254.0/29 | FW1 .1, FW2 dự phòng .2, CORE1 .3, CORE2 .4 |
| CORE1 – R-HCM | 10.10.255.0/30 | R-HCM .1, CORE1 .2 |
| CORE2 – R-HCM | 10.10.255.4/30 | R-HCM .5, CORE2 .6 |
| Loopback0 | R-HCM 10.10.255.100, CORE1 .101, CORE2 .102 | R-HCM còn có 2001:db8:10:ff::1/128 |
| DMZ | 172.16.10.0/24 | FW1 .1, FW2 .2, WEB .10 |
| Đường ISP-A | 203.0.113.0/28 | ISP-A .1, FW1 .2, FW2 .3, WEB công khai .4 |
| R-HCM – ISP-B | 192.0.2.0/30 | ISP-B .1, R-HCM .2 |
| R-DN – ISP-B | 192.0.2.4/30 | ISP-B .5, R-DN .6 |
| R-HCM – PE1 | 172.30.1.0/30 | PE1 .1, R-HCM .2 |
| R-DN – PE2 | 172.30.2.0/30 | PE2 .1, R-DN .2 |
| Lõi MPLS | 172.31.0.0/30 và 172.31.0.4/30 | PE1 .1, P1 .2; P1 .5, PE2 .6. Loopback 10.255.0.1, .2, .3 |
| Đà Nẵng | VLAN 10: 10.20.10.0/24, VLAN 20: 10.20.20.0/24 | R-DN .1, định tuyến bằng cổng con |
| R-DN – R-KHO | 10.20.255.0/30 | R-DN .1, R-KHO .2 |
| Kho cũ | 10.20.50.0/24 | R-KHO .1, PC-KHO .10 |
| Cần Thơ | 10.30.10.0/24 | R-CT .1. Đường Internet nhận IP qua PPPoE |
| DMVPN | 10.0.100.0/24 | R-HCM .1, R-DN .2, R-CT .3 |
| Đối tác | 172.20.1.0/24; đường Internet 203.0.113.16/30 | FW-DT .1 bên trong, .18 bên ngoài; PC-DT .10 |
| Nhân viên VPN | 10.99.0.10 đến 10.99.0.60 | |

### Đấu dây

| Thiết bị | Cổng |
| --- | --- |
| SW-BIEN | Gi0/1 ISP-A, Gi0/2 FW1 Gi0/0, Gi0/3 FW2 Gi0/0, Gi0/4 FW1 Gi0/2, Gi0/5 FW2 Gi0/2, Gi0/6 WEB |
| FW1, FW2 | Gi0/0 outside, Gi0/1 inside, Gi0/2 dmz, Gi0/7 nối hai firewall |
| CORE1, CORE2 | Gi0/1 firewall, Gi0/2 R-HCM, Gi0/5 SRV (CORE1) và WLC1 (CORE2), Gi0/11 ACC1, Gi0/12 ACC2, Gi0/23–24 nối nhau |
| ACC1 | Gi0/1 PC-NV1, Gi0/2 PC-KT1, Gi0/23 CORE1, Gi0/24 CORE2 |
| ACC2 | Gi0/1 PC-IT, Gi0/2 PC-NV2, Gi0/5 AP1, Gi0/23 CORE1, Gi0/24 CORE2 |
| R-HCM | Gi0/0 CORE1, Gi0/1 CORE2, Gi0/2 ISP-B, Gi0/3 PE1 |
| R-DN | Gi0/0 SW-DN Gi0/8, Gi0/1 R-KHO, Gi0/2 ISP-B, Gi0/3 PE2 |
| PE1, P1, PE2 | PE1 Gi0/0 – P1 Gi0/0, P1 Gi0/1 – PE2 Gi0/0, Gi0/1 của PE nối khách hàng |
| Còn lại | Gi0/0 phía ngoài, Gi0/1 phía trong. SW-DN: Gi0/1 PC-DN1, Gi0/2 PC-DN2 |

### Tài khoản và khóa trong lab

| Dùng cho | Giá trị |
| --- | --- |
| OSPF MD5, key 1 | `Ospf-Lab26` |
| PPPoE của R-CT | `ct@ispb` / `Pppoe-Ct26` |
| IPsec của DMVPN | `Dmvpn-Lab26`; NHRP `NhrpLab`, network-id 100 |
| IPsec với đối tác (IKEv2) | `LabS2S-2026` |
| RADIUS trên SRV | `Radius-Lab26`. SRV đã khai báo 10.10.254.1, 10.10.99.5, 10.10.99.12 |
| VPN nhân viên | `an` / `Vpn-An26`, nhóm `NhanVien` |
| Wi-Fi CongTy | `lan` / `Wifi-Lan26` |
| 802.1X của PC-NV2 | `nv2` / `Dot1x-Nv26` |
| SSH thiết bị | `quantri` / `Quantri-Lab26` |

## 3. Làm bài theo từng phần

Sau mỗi phần, bấm **Mục tiêu** rồi **Kiểm tra**. Mục tiêu có số phần đứng đầu. Khi mới mở Đề bài, 2 trong 43 mục đã đạt sẵn vì chúng kiểm tra việc *không* truy cập được.

### Phần 1. Switching ở trụ sở

Yêu cầu:

1. SW-BIEN: VLAN 100 cho Gi0/1–3, VLAN 200 cho Gi0/4–6.
2. CORE1 và CORE2 ghép Gi0/23–24 thành Port-channel 1 bằng LACP. Trunk xuống ACC1, ACC2 chỉ cho VLAN 10, 20, 50, 99.
3. Rapid PVST: CORE1 là root của VLAN 10, 40, 99, 254. CORE2 là root của VLAN 20, 50.
4. HSRP khớp với root ở trên. CORE1 giảm ưu tiên VLAN 10 đi 30 khi cổng Gi0/2 mất.
5. DHCP relay về 10.10.40.10.
6. ACC1, ACC2: PortFast, BPDU guard, DHCP snooping, dynamic ARP inspection cho VLAN 10 và 20. ACC1 có port security, tối đa 2 MAC, chế độ restrict.
7. ACC2 Gi0/2 bắt đăng nhập 802.1X qua RADIUS.

| Mã | Thiết bị | Lệnh | Kết quả mong đợi | Kết quả |
| --- | --- | --- | --- | --- |
| P1.1 | CORE1 | `show etherchannel summary` | `Po1(SU)`, Gi0/23 và Gi0/24 đều `(P)` | |
| P1.2 | CORE1 | `show standby brief` | Vl40, Vl99 là Active; Vl20, Vl50 là Standby. Vl10 là Active sau khi làm phần 2 (trước đó đường tới R-HCM còn tắt nên CORE1 nhường) | |
| P1.3 | ACC1 | `show spanning-tree vlan 10` | Gi0/23 là Root FWD, Gi0/24 bị chặn | |
| P1.4 | PC-NV1 | `ipconfig` | 10.10.10.x, gateway 10.10.10.1, có cả địa chỉ IPv6 | |
| P1.5 | ACC1 | `show ip dhcp snooping binding` | Có PC-NV1 ở Gi0/1 và PC-KT1 ở Gi0/2 | |
| P1.6 | ACC2 | `show authentication sessions` | Gi0/2, dot1x, `Auth` | |

### Phần 2. Định tuyến trong trụ sở

Yêu cầu:

1. OSPF 1: đường nối và loopback thuộc area 0, VLAN người dùng thuộc area 10. VLAN người dùng để passive.
2. Đường CORE – R-HCM là point-to-point, xác thực MD5.
3. R-HCM: đường mặc định ra ISP-B, NAT overload cho 10.10.0.0/16, và quảng bá đường mặc định vào OSPF với metric 100 để dự phòng.
4. OSPFv3 cho VLAN 10, VLAN 40 và loopback của R-HCM.
5. Multicast PIM sparse, RP là 10.10.255.101.

| Mã | Thiết bị | Lệnh | Kết quả mong đợi | Kết quả |
| --- | --- | --- | --- | --- |
| P2.1 | CORE1 | `show ip ospf neighbor` | Thấy R-HCM, CORE2, và FW1 sau khi làm phần 3; đều FULL | |
| P2.2 | CORE1 | `show ipv6 ospf neighbor` | Thấy R-HCM và CORE2 | |
| P2.3 | PC-NV1 | `ping 2001:db8:10:ff::1` | Có trả lời | |

### Phần 3. Cặp firewall

Yêu cầu:

1. FW1 là primary, FW2 là secondary, nối qua Gi0/7, mạng 169.254.80.0/30.
2. Ba vùng: outside (0), dmz (50), inside (100).
3. IP SLA ping 203.0.113.1. Đường mặc định gắn với track 1.
4. OSPF với hai core, quảng bá đường mặc định metric 10.
5. NAT: mạng trong ra bằng địa chỉ cổng; WEB công khai ở 203.0.113.4.
6. Từ Internet chỉ mở được 80 và 443 của WEB. DMZ chỉ được gửi syslog vào trong. Bật kiểm tra ICMP, IPS và chặn máy quét cổng.

| Mã | Thiết bị | Lệnh | Kết quả mong đợi | Kết quả |
| --- | --- | --- | --- | --- |
| P3.1 | FW1 | `show failover` | `This host: Primary - Active`, bên kia `Standby Ready` | |
| P3.2 | FW1 | `show track` | Track 1 Up | |
| P3.3 | PC-NV1 | `tracert -d 198.51.100.10` | Đi qua 203.0.113.1 | |
| P3.4 | FW1 | `packet-tracer input outside tcp 198.51.100.10 12345 203.0.113.4 443` | `Action: allow`, có bước UN-NAT | |
| P3.5 | FW1 | Lệnh trên, đổi cổng 443 thành 22 | `Action: drop` | |
| P3.6 | PC-NHA | Trình duyệt, mở `https://203.0.113.4` | Trang công ty. Có thể hiện cảnh báo chứng chỉ trước | |

### Phần 4. MPLS, BGP, RIP và chi nhánh Đà Nẵng

Yêu cầu:

1. PE1, P1, PE2 chạy IS-IS level 2 và LDP. PE1 và PE2 chạy MP-BGP VPNv4, AS 64700.
2. VRF `CONGTY`, RD và route target `64700:10`.
3. R-HCM (AS 65010) quảng bá đúng một mạng 10.10.0.0/16. R-DN (AS 65020) quảng bá 10.20.10.0/24, 10.20.20.0/24 và 10.20.50.0/24.
4. R-HCM đưa route BGP vào OSPF.
5. R-DN: định tuyến VLAN 10 và 20 bằng cổng con, cấp DHCP, NAT ra ISP-B.
6. R-KHO và R-DN chạy RIP v2. R-DN phát đường mặc định cho kho.

| Mã | Thiết bị | Lệnh | Kết quả mong đợi | Kết quả |
| --- | --- | --- | --- | --- |
| P4.1 | PE1 | `show isis neighbors` | P1, L2, UP | |
| P4.2 | PE1 | `show mpls forwarding-table` | 10.255.0.3/32 có nhãn ra; 10.10.0.0/16 có `[V]` | |
| P4.3 | PE1 | `show ip bgp vpnv4 all` | Ba mạng Đà Nẵng qua 10.255.0.3, đường 65020 | |
| P4.4 | R-HCM | `show ip route 10.20.10.0` | `Known via "bgp 65010"` | |
| P4.5 | R-DN | `show ip route rip` | 10.20.50.0/24 | |
| P4.6 | PC-NV1 | `tracert -d 10.20.50.10` | Qua 172.30.1.1 (PE1) và 172.31.0.2 (P1), khoảng 9 ms | |

### Phần 5. DMVPN, PPPoE và firewall trên router

Yêu cầu:

1. R-CT quay PPPoE, cấp DHCP, NAT ra Internet.
2. DMVPN phase 3 có IPsec: R-HCM là hub, R-DN và R-CT là spoke. EIGRP 100 chạy trong tunnel. Hub gửi route tóm tắt 10.0.0.0/8.
3. R-HCM đưa route EIGRP vào OSPF nhưng **chặn 10.0.0.0/8**. Nếu quên, gói trả về cho nhân viên VPN sẽ đi nhầm sang R-HCM.
4. R-CT: firewall theo vùng. Trong ra Internet: được. Trong và VPN: hai chiều. Internet vào trong: không.

| Mã | Thiết bị | Lệnh | Kết quả mong đợi | Kết quả |
| --- | --- | --- | --- | --- |
| P5.1 | R-CT | `show pppoe session` | Một phiên, `UP` | |
| P5.2 | R-HCM | `show dmvpn` | Hai spoke, `UP` | |
| P5.3 | R-HCM | `show ip eigrp neighbors` | 10.0.100.2 và 10.0.100.3 | |
| P5.4 | PC-CT | `ping 10.10.40.10` | Có trả lời | |
| P5.5 | R-CT | `show policy-map type inspect zone-pair sessions` | Ba zone-pair | |

### Phần 6. VPN với đối tác và VPN nhân viên

Yêu cầu:

1. FW1 và FW-DT: IPsec IKEv2, AES-256, SHA-256, nhóm 14. Chỉ mạng máy chủ 10.10.40.0/24 nối với 172.20.1.0/24.
2. VPN nhân viên trên FW1: đăng nhập qua RADIUS, chỉ tới được 10.10.40.0/24, Internet vẫn ra thẳng (split tunnel).
3. Trên PC-NHA, mở **VPN**, chọn **Công ty** rồi kết nối.

| Mã | Thiết bị | Lệnh | Kết quả mong đợi | Kết quả |
| --- | --- | --- | --- | --- |
| P6.1 | PC-DT | `ping 10.10.40.10` hai lần | Lần hai có đủ 4 trả lời | |
| P6.2 | FW1 | `show crypto ikev2 sa` | 203.0.113.18, `UP-ACTIVE` | |
| P6.3 | FW1 | `show crypto ipsec sa` | Số gói encaps và decaps lớn hơn 0 | |
| P6.4 | PC-DT | `ping 10.10.10.2` | Không trả lời | |
| P6.5 | FW1 | `show vpn-sessiondb anyconnect` | Người dùng `an`, 10.99.0.x | |
| P6.6 | PC-NHA | `curl http://10.10.40.10` | Nội dung trang Cổng nội bộ | |
| P6.7 | PC-NHA | `ping 10.10.10.2` | Không trả lời | |
| P6.8 | PC-NHA | `ping 198.51.100.10` | Có trả lời | |

### Phần 7. Wi-Fi

WLC1: địa chỉ quản trị 10.10.99.5 ở VLAN 99, cổng `nhanvien` ở VLAN 50, SSID `CongTy` dùng WPA2-Enterprise qua SRV.

| Mã | Thiết bị | Việc làm | Kết quả mong đợi | Kết quả |
| --- | --- | --- | --- | --- |
| P7.1 | WLC1 | Mở cửa sổ cấu hình | AP1 đã nối, SSID CongTy đang bật | |
| P7.2 | LAPTOP1 | `ipconfig` | 10.10.50.x | |
| P7.3 | LAPTOP1 | `ping 10.10.40.10` | Có trả lời | |

### Phần 8. Quản trị và QoS

Yêu cầu:

1. CORE1 là máy chủ giờ, stratum 3. CORE2, R-HCM, ACC1, ACC2 lấy giờ từ 10.10.255.101.
2. CORE1, CORE2, R-HCM, ACC1: SSH v2, chỉ cho VLAN 99; gửi log và SNMP.
3. R-DN: QoS trên đường MPLS. EF được ưu tiên 20%, AF31 được 40%.

| Mã | Thiết bị | Lệnh | Kết quả mong đợi | Kết quả |
| --- | --- | --- | --- | --- |
| P8.1 | R-HCM | `show ntp associations` | `*~10.10.255.101` | |
| P8.2 | PC-IT | `ssh -l quantri 10.10.255.100` | Hỏi mật khẩu, rồi vào `R-HCM#` | |
| P8.3 | PC-NV1 | Lệnh trên | Bị từ chối | |
| P8.4 | R-DN | `show policy-map interface Gi0/3` | Ba lớp: THOAI, NGHIEP-VU, class-default | |

**Hoàn thành phần làm bài:** ____ / 43 mục tiêu.

## 4. Tình huống sự cố

Làm trên lab Đáp án, hoặc trên bài của bạn khi đã đạt 43/43. Khôi phục xong mỗi tình huống rồi mới sang tình huống tiếp theo.

| Mã | Gây sự cố | Kết quả mong đợi | Khôi phục | Kết quả |
| --- | --- | --- | --- | --- |
| S1 | ISP-A: `interface Gi0/1`, `shutdown`. Chờ 1 phút | FW1 `show track` báo Down. CORE1 `show ip route 0.0.0.0` chuyển sang 10.10.255.1. PC-NV1 vẫn ping được 198.51.100.10 | `no shutdown`, chờ 1 phút: đường mặc định về lại 10.10.254.1 | |
| S2 | PE1: `interface Gi0/1`, `shutdown`. Chờ 30 giây | R-HCM `show ip route 10.20.10.0` đổi từ bgp sang eigrp. PC-NV1 vẫn ping được 10.20.50.10 | `no shutdown`, chờ 90 giây: về lại bgp | |
| S3 | Giữ sự cố S2, PC-CT ping 10.20.50.10 hai lần | R-CT `show ip nhrp shortcut` có 10.20.50.0/24 qua 10.0.100.2: hai chi nhánh nói chuyện thẳng | Như S2 | |
| S4 | SW-BIEN: `interface Gi0/2`, `shutdown` (FW1 mất đường Internet). Chờ 1 phút | FW2 `show failover`: `Secondary - Active`. CORE1 `show ip route 0.0.0.0` vẫn qua 10.10.254.1. PC-NV1 vẫn ra Internet, PC-DT vẫn ping được SRV | `no shutdown`, chờ 1 phút, rồi trên FW1 gõ `failover active` | |
| S5 | CORE1: `interface Gi0/2`, `shutdown`. Chờ 20 giây | CORE2 `show standby brief`: Vl10 Active. PC-NV1 vẫn ping được 10.20.50.10 | `no shutdown` | |
| S6 | CORE1: `interface Gi0/23`, `shutdown` | Po1 vẫn `SU` với Gi0/24 | `no shutdown` | |
| S7 | R-HCM: `router ospf 1`, `redistribute eigrp 100 subnets` (bỏ route-map) | PC-NHA không ping được 10.10.40.10. CORE1 `show ip route` có 10.0.0.0/8 qua 10.10.255.1 | `redistribute eigrp 100 subnets route-map EIGRP-OSPF` | |
| S8 | PC-NHA: ngắt VPN, đăng nhập lại với mật khẩu sai | Báo sai tài khoản, không vào được | Đăng nhập đúng | |

## 5. Giao diện và chức năng khác

Làm bằng tài khoản test. Mục Sandbox và Data Center không cần lab ở trên.

| Mã | Việc làm | Kết quả mong đợi | Kết quả |
| --- | --- | --- | --- |
| G1 | Đăng xuất, đăng nhập sai mật khẩu, rồi đăng nhập đúng | Sai thì báo lỗi, đúng thì vào Tổng quan | |
| G2 | Đổi VI/EN và giao diện sáng/tối, tải lại trang | Lựa chọn được giữ | |
| G3 | My Lab: sửa hostname một router, bấm **Lưu phiên bản**, đóng trình duyệt, mở lại | Hostname mới còn nguyên; **Lịch sử** có phiên bản mới | |
| G4 | Lịch sử: khôi phục phiên bản cũ | Hostname cũ trở lại | |
| G5 | **Xuất** lab ra tệp, rồi tạo lab mới từ tệp đó | Lab mới giống lab cũ | |
| G6 | Cửa sổ **Cấu hình** của CORE1: đổi mô tả một cổng, bấm **Xem trước lệnh**, rồi **Áp dụng** | Lệnh xem trước đúng; CLI `show running-config` có thay đổi | |
| G7 | CLI của CORE1: đổi mô tả đó | Form đang mở cập nhật theo | |
| G8 | CLI: gõ `sh ip int br`, phím Tab, dấu `?`, và một lệnh sai | Viết tắt chạy được, có gợi ý, lệnh sai báo `% Invalid input` có dấu `^` | |
| G9 | Mở **Gói tin**, ping từ PC-NV1, bấm vào một gói | Thấy từng chặng và từng lớp của gói | |
| G10 | Sơ đồ: thêm **Vùng màu** và **Ghi chú**, đổi màu và độ mờ | Lưu lại được | |
| G11 | Sandbox: thêm **Core Switch → StackWise × 3**. Mở **Cụm stack**, rút cáp thứ hai và thứ ba | Báo cụm đứt đôi; switch 3 có nút **Mở console** | |
| G12 | Nối lại cáp ở G11 | Nửa thua khởi động lại và nhập cụm | |
| G13 | Data Center: thêm switch và patch panel vào tủ, cắm cáp giữa hai cổng | Đèn cổng sáng; 3D khớp với 2D | |
| G14 | Data Center: nhấp đúp một cổng để rút cáp, bấm cổng khác để cắm | Cáp chuyển sang cổng mới | |
| G15 | Data Center: thêm tủ rack thứ hai, nối cáp giữa hai tủ | Hai thiết bị thấy nhau | |
| G16 | Kho Lab: mở một bài, làm theo đáp án, chấm | Đạt đủ mục tiêu | |
| G17 | Thi thử: làm vài câu rồi nộp | Có điểm và phần giải thích | |
| G18 | Thu cửa sổ còn khoảng 375 px | Không vỡ bố cục, không có thanh cuộn ngang | |

## 6. Ghi lỗi

Chép khối này cho mỗi lỗi. Kèm tệp lab xuất bằng nút **Xuất** thì tái hiện được đúng trạng thái.

```text
Mã kiểm tra:
Mức độ: chặn / nặng / nhẹ
Thiết bị và lệnh (hoặc nút) đã dùng:
Mong đợi:
Thực tế (dán đầu ra CLI hoặc ảnh):
Lặp lại được không:
```

## Phụ lục: cấu hình đáp án

Dán được cả khối vào CLI của thiết bị. Gõ `enable` trước; mỗi khối đã có `configure terminal` và `end`. Bạn dán FW2 trước hay sau FW1 đều được, FW2 tự nhận cấu hình từ FW1.

### SW-BIEN

Phần 1

```text
configure terminal
vlan 100
 name INTERNET
 exit
vlan 200
 name DMZ
 exit
interface range Gi0/1 - 3
 switchport mode access
 switchport access vlan 100
 spanning-tree portfast
 exit
interface range Gi0/4 - 6
 switchport mode access
 switchport access vlan 200
 spanning-tree portfast
 exit
end
```

### CORE1

Phần 1, 2

```text
configure terminal
track 1 interface Gi0/2 line-protocol
exit
vlan 10
 name NHANVIEN
 exit
vlan 20
 name KETOAN
 exit
vlan 40
 name MAYCHU
 exit
vlan 50
 name WIFI
 exit
vlan 99
 name QUANTRI
 exit
vlan 254
 name FIREWALL
 exit
ip routing
ipv6 unicast-routing
ip multicast-routing
spanning-tree mode rapid-pvst
spanning-tree vlan 10,40,99,254 priority 4096
spanning-tree vlan 20,50 priority 8192
interface range Gi0/23 - 24
 description LACP-CORE2
 switchport mode trunk
 channel-group 1 mode active
 exit
interface Port-channel1
 switchport mode trunk
 exit
interface range Gi0/11 - 12
 description ACC
 switchport mode trunk
 switchport trunk allowed vlan 10,20,50,99
 exit
interface Gi0/1
 description FW1-INSIDE
 switchport mode access
 switchport access vlan 254
 spanning-tree portfast
 exit
interface Gi0/5
 description SRV
 switchport mode access
 switchport access vlan 40
 spanning-tree portfast
 exit
interface Loopback0
 ip address 10.10.255.101 255.255.255.255
 ip pim sparse-mode
 exit
interface Gi0/2
 description R-HCM
 no switchport
 ip address 10.10.255.2 255.255.255.252
 ip pim sparse-mode
 ip ospf network point-to-point
 ip ospf authentication message-digest
 ip ospf message-digest-key 1 md5 Ospf-Lab26
 ipv6 enable
 ipv6 ospf 1 area 0
 no shutdown
 exit
interface Vlan10
 ip address 10.10.10.2 255.255.255.0
 standby 10 ip 10.10.10.1
 standby 10 priority 120
 standby 10 preempt
 standby 10 track 1 decrement 30
 ip helper-address 10.10.40.10
 ip pim sparse-mode
 ipv6 address 2001:db8:10:10::1/64
 ipv6 ospf 1 area 0
 no shutdown
 exit
interface Vlan20
 ip address 10.10.20.2 255.255.255.0
 standby 20 ip 10.10.20.1
 standby 20 priority 100
 standby 20 preempt
 ip helper-address 10.10.40.10
 ip pim sparse-mode
 no shutdown
 exit
interface Vlan40
 ip address 10.10.40.2 255.255.255.0
 standby 40 ip 10.10.40.1
 standby 40 priority 120
 standby 40 preempt
 ipv6 address 2001:db8:10:40::1/64
 ipv6 ospf 1 area 0
 no shutdown
 exit
interface Vlan50
 ip address 10.10.50.2 255.255.255.0
 standby 50 ip 10.10.50.1
 standby 50 priority 100
 standby 50 preempt
 ip helper-address 10.10.40.10
 no shutdown
 exit
interface Vlan99
 ip address 10.10.99.2 255.255.255.0
 standby 99 ip 10.10.99.1
 standby 99 priority 120
 standby 99 preempt
 ip helper-address 10.10.40.10
 no shutdown
 exit
interface Vlan254
 ip address 10.10.254.3 255.255.255.248
 no shutdown
 exit
ip pim rp-address 10.10.255.101
router ospf 1
 router-id 10.10.255.101
 passive-interface default
 no passive-interface Gi0/2
 no passive-interface Vlan254
 network 10.10.254.0 0.0.0.7 area 0
 network 10.10.255.0 0.0.0.255 area 0
 network 10.10.10.0 0.0.0.255 area 10
 network 10.10.20.0 0.0.0.255 area 10
 network 10.10.40.0 0.0.0.255 area 10
 network 10.10.50.0 0.0.0.255 area 10
 network 10.10.99.0 0.0.0.255 area 10
 exit
ipv6 router ospf 1
 router-id 10.10.255.101
 exit
end
```

Phần 8

```text
configure terminal
clock timezone ICT 7
ntp master 3
ip domain-name congty.lab
username quantri privilege 15 secret Quantri-Lab26
crypto key generate rsa modulus 2048
ip ssh version 2
ip access-list standard QUAN-TRI
 permit 10.10.99.0 0.0.0.255
 exit
line vty 0 4
 login local
 transport input ssh
 access-class QUAN-TRI in
 exit
service timestamps log datetime msec
logging host 10.10.40.10
snmp-server community Snmp-Lab26 RO QUAN-TRI
end
```

### CORE2

Phần 1, 2

```text
configure terminal
vlan 10
 name NHANVIEN
 exit
vlan 20
 name KETOAN
 exit
vlan 40
 name MAYCHU
 exit
vlan 50
 name WIFI
 exit
vlan 99
 name QUANTRI
 exit
vlan 254
 name FIREWALL
 exit
ip routing
ipv6 unicast-routing
ip multicast-routing
spanning-tree mode rapid-pvst
spanning-tree vlan 20,50 priority 4096
spanning-tree vlan 10,40,99,254 priority 8192
interface range Gi0/23 - 24
 description LACP-CORE1
 switchport mode trunk
 channel-group 1 mode active
 exit
interface Port-channel1
 switchport mode trunk
 exit
interface range Gi0/11 - 12
 description ACC
 switchport mode trunk
 switchport trunk allowed vlan 10,20,50,99
 exit
interface Gi0/1
 description FW2-INSIDE
 switchport mode access
 switchport access vlan 254
 spanning-tree portfast
 exit
interface Gi0/5
 description WLC
 switchport mode trunk
 switchport trunk allowed vlan 50,99
 exit
interface Loopback0
 ip address 10.10.255.102 255.255.255.255
 ip pim sparse-mode
 exit
interface Gi0/2
 description R-HCM
 no switchport
 ip address 10.10.255.6 255.255.255.252
 ip pim sparse-mode
 ip ospf network point-to-point
 ip ospf authentication message-digest
 ip ospf message-digest-key 1 md5 Ospf-Lab26
 ipv6 enable
 ipv6 ospf 1 area 0
 no shutdown
 exit
interface Vlan10
 ip address 10.10.10.3 255.255.255.0
 standby 10 ip 10.10.10.1
 standby 10 priority 100
 standby 10 preempt
 ip helper-address 10.10.40.10
 ip pim sparse-mode
 ipv6 address 2001:db8:10:10::2/64
 ipv6 ospf 1 area 0
 no shutdown
 exit
interface Vlan20
 ip address 10.10.20.3 255.255.255.0
 standby 20 ip 10.10.20.1
 standby 20 priority 120
 standby 20 preempt
 ip helper-address 10.10.40.10
 ip pim sparse-mode
 no shutdown
 exit
interface Vlan40
 ip address 10.10.40.3 255.255.255.0
 standby 40 ip 10.10.40.1
 standby 40 priority 100
 standby 40 preempt
 ipv6 address 2001:db8:10:40::2/64
 ipv6 ospf 1 area 0
 no shutdown
 exit
interface Vlan50
 ip address 10.10.50.3 255.255.255.0
 standby 50 ip 10.10.50.1
 standby 50 priority 120
 standby 50 preempt
 ip helper-address 10.10.40.10
 no shutdown
 exit
interface Vlan99
 ip address 10.10.99.3 255.255.255.0
 standby 99 ip 10.10.99.1
 standby 99 priority 100
 standby 99 preempt
 ip helper-address 10.10.40.10
 no shutdown
 exit
interface Vlan254
 ip address 10.10.254.4 255.255.255.248
 no shutdown
 exit
ip pim rp-address 10.10.255.101
router ospf 1
 router-id 10.10.255.102
 passive-interface default
 no passive-interface Gi0/2
 no passive-interface Vlan254
 network 10.10.254.0 0.0.0.7 area 0
 network 10.10.255.0 0.0.0.255 area 0
 network 10.10.10.0 0.0.0.255 area 10
 network 10.10.20.0 0.0.0.255 area 10
 network 10.10.40.0 0.0.0.255 area 10
 network 10.10.50.0 0.0.0.255 area 10
 network 10.10.99.0 0.0.0.255 area 10
 exit
ipv6 router ospf 1
 router-id 10.10.255.102
 exit
end
```

Phần 8

```text
configure terminal
clock timezone ICT 7
ntp server 10.10.255.101
ip domain-name congty.lab
username quantri privilege 15 secret Quantri-Lab26
crypto key generate rsa modulus 2048
ip ssh version 2
ip access-list standard QUAN-TRI
 permit 10.10.99.0 0.0.0.255
 exit
line vty 0 4
 login local
 transport input ssh
 access-class QUAN-TRI in
 exit
service timestamps log datetime msec
logging host 10.10.40.10
snmp-server community Snmp-Lab26 RO QUAN-TRI
end
```

### ACC1

Phần 1

```text
configure terminal
vlan 10
 name NHANVIEN
 exit
vlan 20
 name KETOAN
 exit
vlan 50
 name WIFI
 exit
vlan 99
 name QUANTRI
 exit
spanning-tree mode rapid-pvst
interface range Gi0/23 - 24
 description CORE
 switchport mode trunk
 switchport trunk allowed vlan 10,20,50,99
 ip dhcp snooping trust
 ip arp inspection trust
 exit
interface Vlan99
 ip address 10.10.99.11 255.255.255.0
 no shutdown
 exit
ip default-gateway 10.10.99.1
ip dhcp snooping
ip dhcp snooping vlan 10,20
no ip dhcp snooping information option
ip arp inspection vlan 10,20
interface Gi0/1
 switchport mode access
 switchport access vlan 10
 spanning-tree portfast
 spanning-tree bpduguard enable
 switchport port-security
 switchport port-security maximum 2
 switchport port-security violation restrict
 switchport port-security mac-address sticky
 exit
interface Gi0/2
 switchport mode access
 switchport access vlan 20
 spanning-tree portfast
 spanning-tree bpduguard enable
 switchport port-security
 switchport port-security maximum 2
 switchport port-security violation restrict
 switchport port-security mac-address sticky
 exit
end
```

Phần 8

```text
configure terminal
clock timezone ICT 7
ntp server 10.10.255.101
ip domain-name congty.lab
username quantri privilege 15 secret Quantri-Lab26
crypto key generate rsa modulus 2048
ip ssh version 2
ip access-list standard QUAN-TRI
 permit 10.10.99.0 0.0.0.255
 exit
line vty 0 4
 login local
 transport input ssh
 access-class QUAN-TRI in
 exit
service timestamps log datetime msec
logging host 10.10.40.10
snmp-server community Snmp-Lab26 RO QUAN-TRI
end
```

### ACC2

Phần 1

```text
configure terminal
vlan 10
 name NHANVIEN
 exit
vlan 20
 name KETOAN
 exit
vlan 50
 name WIFI
 exit
vlan 99
 name QUANTRI
 exit
spanning-tree mode rapid-pvst
interface range Gi0/23 - 24
 description CORE
 switchport mode trunk
 switchport trunk allowed vlan 10,20,50,99
 ip dhcp snooping trust
 ip arp inspection trust
 exit
interface Vlan99
 ip address 10.10.99.12 255.255.255.0
 no shutdown
 exit
ip default-gateway 10.10.99.1
ip dhcp snooping
ip dhcp snooping vlan 10,20
no ip dhcp snooping information option
ip arp inspection vlan 10,20
aaa new-model
radius server SRV
 address ipv4 10.10.40.10 auth-port 1812 acct-port 1813
 key Radius-Lab26
 exit
aaa authentication dot1x default group radius
dot1x system-auth-control
interface Gi0/1
 switchport mode access
 switchport access vlan 99
 spanning-tree portfast
 spanning-tree bpduguard enable
 exit
interface Gi0/2
 switchport mode access
 switchport access vlan 10
 spanning-tree portfast
 spanning-tree bpduguard enable
 dot1x pae authenticator
 authentication port-control auto
 exit
interface Gi0/5
 switchport mode access
 switchport access vlan 99
 spanning-tree portfast
 spanning-tree bpduguard enable
 exit
end
```

Phần 8

```text
configure terminal
clock timezone ICT 7
ntp server 10.10.255.101
end
```

### R-HCM

Phần 2

```text
configure terminal
ip multicast-routing
ipv6 unicast-routing
interface Loopback0
 ip address 10.10.255.100 255.255.255.255
 ipv6 address 2001:db8:10:ff::1/128
 ipv6 ospf 1 area 0
 exit
interface Gi0/0
 description CORE1
 ip address 10.10.255.1 255.255.255.252
 ip nat inside
 ip pim sparse-mode
 ip ospf network point-to-point
 ip ospf authentication message-digest
 ip ospf message-digest-key 1 md5 Ospf-Lab26
 ipv6 enable
 ipv6 ospf 1 area 0
 no shutdown
 exit
interface Gi0/1
 description CORE2
 ip address 10.10.255.5 255.255.255.252
 ip nat inside
 ip pim sparse-mode
 ip ospf network point-to-point
 ip ospf authentication message-digest
 ip ospf message-digest-key 1 md5 Ospf-Lab26
 ipv6 enable
 ipv6 ospf 1 area 0
 no shutdown
 exit
interface Gi0/2
 description ISP-B
 ip address 192.0.2.2 255.255.255.252
 ip nat outside
 no shutdown
 exit
interface Gi0/3
 description MPLS-PE1
 ip address 172.30.1.2 255.255.255.252
 no shutdown
 exit
ip pim rp-address 10.10.255.101
ip route 0.0.0.0 0.0.0.0 192.0.2.1
ipv6 router ospf 1
 router-id 10.10.255.100
 exit
router ospf 1
 router-id 10.10.255.100
 network 10.10.255.0 0.0.0.255 area 0
 default-information originate metric 100
 exit
access-list 1 permit 10.10.0.0 0.0.255.255
ip nat inside source list 1 interface Gi0/2 overload
end
```

Phần 4

```text
configure terminal
ip route 10.10.0.0 255.255.0.0 Null0
ip prefix-list RA-MPLS seq 5 permit 10.10.0.0/16
router bgp 65010
 neighbor 172.30.1.1 remote-as 64700
 neighbor 172.30.1.1 prefix-list RA-MPLS out
 network 10.10.0.0 mask 255.255.0.0
 exit
router ospf 1
 redistribute bgp 65010 subnets
 exit
end
```

Phần 5

```text
configure terminal
crypto isakmp policy 10
 encryption aes 256
 hash sha256
 authentication pre-share
 group 14
 exit
crypto isakmp key Dmvpn-Lab26 address 0.0.0.0
crypto ipsec transform-set TS esp-aes 256 esp-sha256-hmac
 mode transport
 exit
crypto ipsec profile DMVPN
 set transform-set TS
 exit
interface Tunnel0
 ip address 10.0.100.1 255.255.255.0
 ip mtu 1400
 ip tcp adjust-mss 1360
 tunnel source Gi0/2
 tunnel mode gre multipoint
 ip nhrp network-id 100
 ip nhrp authentication NhrpLab
 ip nhrp holdtime 300
 ip nhrp map multicast dynamic
 ip nhrp redirect
 ip summary-address eigrp 100 10.0.0.0 255.0.0.0
 tunnel protection ipsec profile DMVPN
 exit
router eigrp 100
 network 10.0.100.0 0.0.0.255
 no auto-summary
 exit
ip prefix-list BO-TOM-TAT seq 5 deny 10.0.0.0/8
ip prefix-list BO-TOM-TAT seq 10 permit 0.0.0.0/0 le 32
route-map EIGRP-OSPF permit 10
 match ip address prefix-list BO-TOM-TAT
 exit
router ospf 1
 redistribute eigrp 100 subnets route-map EIGRP-OSPF
 exit
end
```

Phần 8

```text
configure terminal
clock timezone ICT 7
ntp server 10.10.255.101
ip domain-name congty.lab
username quantri privilege 15 secret Quantri-Lab26
crypto key generate rsa modulus 2048
ip ssh version 2
ip access-list standard QUAN-TRI
 permit 10.10.99.0 0.0.0.255
 exit
line vty 0 4
 login local
 transport input ssh
 access-class QUAN-TRI in
 exit
service timestamps log datetime msec
logging host 10.10.40.10
snmp-server community Snmp-Lab26 RO QUAN-TRI
end
```

### FW1

Phần 3

```text
configure terminal
interface Gi0/0
 nameif outside
 security-level 0
 ip address 203.0.113.2 255.255.255.240 standby 203.0.113.3
 no shutdown
 exit
interface Gi0/1
 nameif inside
 security-level 100
 ip address 10.10.254.1 255.255.255.248 standby 10.10.254.2
 no shutdown
 exit
interface Gi0/2
 nameif dmz
 security-level 50
 ip address 172.16.10.1 255.255.255.0 standby 172.16.10.2
 no shutdown
 exit
failover lan unit primary
failover lan interface FO Gi0/7
failover interface ip FO 169.254.80.1 255.255.255.252 standby 169.254.80.2
interface Gi0/7
 description FAILOVER
 no shutdown
 exit
failover
sla monitor 1
 type echo protocol ipIcmpEcho 203.0.113.1 interface outside
 frequency 10
 timeout 1000
 exit
sla monitor schedule 1 life forever start-time now
track 1 rtr 1 reachability
route outside 0.0.0.0 0.0.0.0 203.0.113.1 1 track 1
router ospf 1
 router-id 10.10.254.1
 network 10.10.254.0 255.255.255.248 area 0
 default-information originate metric 10
 exit
object network HCM-LAN
 subnet 10.10.0.0 255.255.0.0
 nat (inside,outside) dynamic interface
 exit
object network WEB
 host 172.16.10.10
 nat (dmz,outside) static 203.0.113.4
 exit
object network HCM-NET
 subnet 10.10.0.0 255.255.0.0
 exit
object network SERVERS
 subnet 10.10.40.0 255.255.255.0
 exit
object network DOITAC-LAN
 subnet 172.20.1.0 255.255.255.0
 exit
object network VPN-USERS
 subnet 10.99.0.0 255.255.255.0
 exit
object-group service WEB-PORTS tcp
 port-object eq 80
 port-object eq 443
 exit
nat (inside,outside) source static SERVERS SERVERS destination static DOITAC-LAN DOITAC-LAN
nat (inside,outside) source static HCM-NET HCM-NET destination static VPN-USERS VPN-USERS
access-list OUTSIDE-IN extended permit tcp any object WEB object-group WEB-PORTS
access-list OUTSIDE-IN extended deny ip any any log
access-group OUTSIDE-IN in interface outside
access-list DMZ-IN extended permit udp 172.16.10.0 255.255.255.0 host 10.10.40.10 eq 514
access-list DMZ-IN extended deny ip any object HCM-NET log
access-list DMZ-IN extended permit ip any any
access-group DMZ-IN in interface dmz
icmp permit 10.10.0.0 255.255.0.0 inside
icmp permit 203.0.113.0 255.255.255.240 outside
icmp deny any outside
threat-detection scanning-threat shun
policy-map global_policy
 class inspection_default
  inspect icmp
  ips inline fail-open
  exit
 exit
logging host 10.10.40.10
end
```

Phần 6

```text
configure terminal
access-list S2S extended permit ip object SERVERS object DOITAC-LAN
crypto ikev2 policy 10
 encryption aes-256
 integrity sha256
 group 14
 exit
crypto ipsec ikev2 ipsec-proposal AES-256
 protocol esp encryption aes-256
 protocol esp integrity sha256
 exit
crypto map VPN-MAP 10 match address S2S
crypto map VPN-MAP 10 set peer 203.0.113.18
crypto map VPN-MAP 10 set ikev2 ipsec-proposal AES-256
crypto map VPN-MAP interface outside
crypto ikev2 enable outside
tunnel-group 203.0.113.18 type ipsec-l2l
tunnel-group 203.0.113.18 ipsec-attributes
 ikev2 pre-shared-key LabS2S-2026
 exit
aaa new-model
radius server SRV
 address ipv4 10.10.40.10 auth-port 1812 acct-port 1813
 key Radius-Lab26
 exit
aaa group server radius VPN-AAA
 server name SRV
 exit
ip local pool VPN-POOL 10.99.0.10-10.99.0.60 mask 255.255.255.0
webvpn
 enable outside
 anyconnect enable
 exit
access-list SPLIT standard permit 10.10.0.0 255.255.0.0
access-list VPN-FILTER extended permit ip 10.99.0.0 255.255.255.0 10.10.40.0 255.255.255.0
access-list VPN-FILTER extended deny ip any any log
group-policy NHANVIEN internal
group-policy NHANVIEN attributes
 vpn-tunnel-protocol ssl-client
 dns-server value 10.10.40.10
 vpn-filter value VPN-FILTER
 split-tunnel-policy tunnelspecified
 split-tunnel-network-list value SPLIT
 exit
tunnel-group NHANVIEN-VPN type remote-access
tunnel-group NHANVIEN-VPN general-attributes
 address-pool VPN-POOL
 authentication-server-group VPN-AAA LOCAL
 default-group-policy NHANVIEN
 exit
tunnel-group NHANVIEN-VPN webvpn-attributes
 group-alias NhanVien enable
 exit
end
```

### FW2

Phần 3

```text
configure terminal
failover lan unit secondary
failover lan interface FO Gi0/7
failover interface ip FO 169.254.80.1 255.255.255.252 standby 169.254.80.2
interface Gi0/7
 description FAILOVER
 no shutdown
 exit
failover
end
```

### PE1

Phần 4

```text
configure terminal
interface Loopback0
 ip address 10.255.0.1 255.255.255.255
 ip router isis
 exit
router isis
 net 49.0001.0000.0000.0001.00
 is-type level-2-only
 exit
mpls ldp router-id Loopback0 force
interface Gi0/0
 ip address 172.31.0.1 255.255.255.252
 ip router isis
 mpls ip
 no shutdown
 exit
vrf definition CONGTY
 rd 64700:10
 route-target both 64700:10
 address-family ipv4
 exit-address-family
 exit
interface Gi0/1
 vrf forwarding CONGTY
 ip address 172.30.1.1 255.255.255.252
 no shutdown
 exit
router bgp 64700
 neighbor 10.255.0.3 remote-as 64700
 neighbor 10.255.0.3 update-source Loopback0
 address-family vpnv4
  neighbor 10.255.0.3 activate
  neighbor 10.255.0.3 send-community extended
  exit-address-family
 address-family ipv4 vrf CONGTY
  neighbor 172.30.1.2 remote-as 65010
  neighbor 172.30.1.2 activate
  exit-address-family
 exit
end
```

### P1

Phần 4

```text
configure terminal
interface Loopback0
 ip address 10.255.0.2 255.255.255.255
 ip router isis
 exit
router isis
 net 49.0001.0000.0000.0002.00
 is-type level-2-only
 exit
mpls ldp router-id Loopback0 force
interface Gi0/0
 ip address 172.31.0.2 255.255.255.252
 ip router isis
 mpls ip
 no shutdown
 exit
interface Gi0/1
 ip address 172.31.0.5 255.255.255.252
 ip router isis
 mpls ip
 no shutdown
 exit
end
```

### PE2

Phần 4

```text
configure terminal
interface Loopback0
 ip address 10.255.0.3 255.255.255.255
 ip router isis
 exit
router isis
 net 49.0001.0000.0000.0003.00
 is-type level-2-only
 exit
mpls ldp router-id Loopback0 force
interface Gi0/0
 ip address 172.31.0.6 255.255.255.252
 ip router isis
 mpls ip
 no shutdown
 exit
vrf definition CONGTY
 rd 64700:10
 route-target both 64700:10
 address-family ipv4
 exit-address-family
 exit
interface Gi0/1
 vrf forwarding CONGTY
 ip address 172.30.2.1 255.255.255.252
 no shutdown
 exit
router bgp 64700
 neighbor 10.255.0.1 remote-as 64700
 neighbor 10.255.0.1 update-source Loopback0
 address-family vpnv4
  neighbor 10.255.0.1 activate
  neighbor 10.255.0.1 send-community extended
  exit-address-family
 address-family ipv4 vrf CONGTY
  neighbor 172.30.2.2 remote-as 65020
  neighbor 172.30.2.2 activate
  exit-address-family
 exit
end
```

### R-DN

Phần 4

```text
configure terminal
interface Gi0/0
 no shutdown
 exit
interface Gi0/0.10
 encapsulation dot1Q 10
 ip address 10.20.10.1 255.255.255.0
 ip nat inside
 exit
interface Gi0/0.20
 encapsulation dot1Q 20
 ip address 10.20.20.1 255.255.255.0
 ip nat inside
 exit
interface Gi0/1
 description R-KHO
 ip address 10.20.255.1 255.255.255.252
 ip nat inside
 no shutdown
 exit
interface Gi0/2
 description ISP-B
 ip address 192.0.2.6 255.255.255.252
 ip nat outside
 no shutdown
 exit
interface Gi0/3
 description MPLS-PE2
 ip address 172.30.2.2 255.255.255.252
 no shutdown
 exit
ip route 0.0.0.0 0.0.0.0 192.0.2.5
ip dhcp excluded-address 10.20.10.1 10.20.10.99
ip dhcp excluded-address 10.20.20.1 10.20.20.99
ip dhcp pool DN-NV
 network 10.20.10.0 255.255.255.0
 default-router 10.20.10.1
 dns-server 10.10.40.10
 exit
ip dhcp pool DN-KT
 network 10.20.20.0 255.255.255.0
 default-router 10.20.20.1
 dns-server 10.10.40.10
 exit
access-list 1 permit 10.20.0.0 0.0.255.255
ip nat inside source list 1 interface Gi0/2 overload
router rip
 version 2
 no auto-summary
 network 10.0.0.0
 passive-interface default
 no passive-interface Gi0/1
 default-information originate
 exit
router bgp 65020
 neighbor 172.30.2.1 remote-as 64700
 network 10.20.10.0 mask 255.255.255.0
 network 10.20.20.0 mask 255.255.255.0
 network 10.20.50.0 mask 255.255.255.0
 exit
end
```

Phần 5

```text
configure terminal
crypto isakmp policy 10
 encryption aes 256
 hash sha256
 authentication pre-share
 group 14
 exit
crypto isakmp key Dmvpn-Lab26 address 0.0.0.0
crypto ipsec transform-set TS esp-aes 256 esp-sha256-hmac
 mode transport
 exit
crypto ipsec profile DMVPN
 set transform-set TS
 exit
interface Tunnel0
 ip address 10.0.100.2 255.255.255.0
 ip mtu 1400
 ip tcp adjust-mss 1360
 tunnel source Gi0/2
 tunnel mode gre multipoint
 ip nhrp network-id 100
 ip nhrp authentication NhrpLab
 ip nhrp holdtime 300
 ip nhrp nhs 10.0.100.1 nbma 192.0.2.2 multicast
 ip nhrp shortcut
 tunnel protection ipsec profile DMVPN
 exit
router eigrp 100
 network 10.0.100.0 0.0.0.255
 network 10.20.10.0 0.0.0.255
 network 10.20.20.0 0.0.0.255
 redistribute rip metric 100000 100 255 1 1500
 no auto-summary
 exit
end
```

Phần 8

```text
configure terminal
class-map match-any THOAI
 match dscp ef
 exit
class-map match-any NGHIEP-VU
 match dscp af31
 exit
policy-map WAN-QOS
 class THOAI
  priority percent 20
  exit
 class NGHIEP-VU
  bandwidth percent 40
  exit
 class class-default
  fair-queue
  exit
 exit
interface Gi0/3
 service-policy output WAN-QOS
 exit
end
```

### SW-DN

Phần 4

```text
configure terminal
vlan 10
 name NHANVIEN
 exit
vlan 20
 name KETOAN
 exit
interface Gi0/8
 switchport mode trunk
 switchport trunk allowed vlan 10,20
 exit
interface Gi0/1
 switchport mode access
 switchport access vlan 10
 spanning-tree portfast
 exit
interface Gi0/2
 switchport mode access
 switchport access vlan 20
 spanning-tree portfast
 exit
end
```

### R-KHO

Phần 4

```text
configure terminal
interface Gi0/0
 ip address 10.20.255.2 255.255.255.252
 no shutdown
 exit
interface Gi0/1
 ip address 10.20.50.1 255.255.255.0
 no shutdown
 exit
router rip
 version 2
 no auto-summary
 network 10.0.0.0
 passive-interface Gi0/1
 exit
end
```

### R-CT

Phần 5

```text
configure terminal
interface Dialer1
 mtu 1492
 ip address negotiated
 ip nat outside
 encapsulation ppp
 dialer pool 1
 ppp chap hostname ct@ispb
 ppp chap password 0 Pppoe-Ct26
 ppp ipcp route default
 ip tcp adjust-mss 1452
 exit
interface Gi0/0
 pppoe-client dial-pool-number 1
 no shutdown
 exit
interface Gi0/1
 ip address 10.30.10.1 255.255.255.0
 ip nat inside
 no shutdown
 exit
ip dhcp excluded-address 10.30.10.1 10.30.10.99
ip dhcp pool CT
 network 10.30.10.0 255.255.255.0
 default-router 10.30.10.1
 dns-server 10.10.40.10
 exit
access-list 1 permit 10.30.10.0 0.0.0.255
ip nat inside source list 1 interface Dialer1 overload
crypto isakmp policy 10
 encryption aes 256
 hash sha256
 authentication pre-share
 group 14
 exit
crypto isakmp key Dmvpn-Lab26 address 0.0.0.0
crypto ipsec transform-set TS esp-aes 256 esp-sha256-hmac
 mode transport
 exit
crypto ipsec profile DMVPN
 set transform-set TS
 exit
interface Tunnel0
 ip address 10.0.100.3 255.255.255.0
 ip mtu 1400
 ip tcp adjust-mss 1360
 tunnel source Dialer1
 tunnel mode gre multipoint
 ip nhrp network-id 100
 ip nhrp authentication NhrpLab
 ip nhrp holdtime 300
 ip nhrp nhs 10.0.100.1 nbma 192.0.2.2 multicast
 ip nhrp shortcut
 tunnel protection ipsec profile DMVPN
 exit
router eigrp 100
 network 10.0.100.0 0.0.0.255
 network 10.30.10.0 0.0.0.255
 no auto-summary
 exit
zone security TRONG
 exit
zone security NGOAI
 exit
zone security VPN
 exit
class-map type inspect match-any DI-RA
 match protocol tcp
 match protocol udp
 match protocol icmp
 exit
policy-map type inspect TRONG-RA-NGOAI
 class type inspect DI-RA
  inspect
  exit
 class class-default
  drop
  exit
 exit
policy-map type inspect QUA-VPN
 class type inspect DI-RA
  inspect
  exit
 class class-default
  drop
  exit
 exit
zone-pair security TRONG-NGOAI source TRONG destination NGOAI
 service-policy type inspect TRONG-RA-NGOAI
 exit
zone-pair security TRONG-VPN source TRONG destination VPN
 service-policy type inspect QUA-VPN
 exit
zone-pair security VPN-TRONG source VPN destination TRONG
 service-policy type inspect QUA-VPN
 exit
interface Gi0/1
 zone-member security TRONG
 exit
interface Dialer1
 zone-member security NGOAI
 exit
interface Tunnel0
 zone-member security VPN
 exit
end
```

### FW-DT

Phần 6

```text
configure terminal
interface Gi0/0
 nameif outside
 security-level 0
 ip address 203.0.113.18 255.255.255.252
 no shutdown
 exit
interface Gi0/1
 nameif inside
 security-level 100
 ip address 172.20.1.1 255.255.255.0
 no shutdown
 exit
route outside 0.0.0.0 0.0.0.0 203.0.113.17
object network DOITAC-LAN
 subnet 172.20.1.0 255.255.255.0
 exit
object network DOITAC-RA
 subnet 172.20.1.0 255.255.255.0
 nat (inside,outside) dynamic interface
 exit
object network SERVERS
 subnet 10.10.40.0 255.255.255.0
 exit
nat (inside,outside) source static DOITAC-LAN DOITAC-LAN destination static SERVERS SERVERS
policy-map global_policy
 class inspection_default
  inspect icmp
  exit
 exit
access-list S2S extended permit ip object DOITAC-LAN object SERVERS
crypto ikev2 policy 10
 encryption aes-256
 integrity sha256
 group 14
 exit
crypto ipsec ikev2 ipsec-proposal AES-256
 protocol esp encryption aes-256
 protocol esp integrity sha256
 exit
crypto map VPN-MAP 10 match address S2S
crypto map VPN-MAP 10 set peer 203.0.113.2
crypto map VPN-MAP 10 set ikev2 ipsec-proposal AES-256
crypto map VPN-MAP interface outside
crypto ikev2 enable outside
tunnel-group 203.0.113.2 type ipsec-l2l
tunnel-group 203.0.113.2 ipsec-attributes
 ikev2 pre-shared-key LabS2S-2026
 exit
end
```

### WLC1

Phần 7. WLC không dùng `enable`, gõ thẳng:

```text
config interface address management 10.10.99.5 255.255.255.0 10.10.99.1
config interface vlan management 99
config interface create nhanvien 50
config interface address dynamic-interface nhanvien 10.10.50.5 255.255.255.0 10.10.50.1
config radius auth add 1 10.10.40.10 1812 ascii Radius-Lab26
config wlan create 1 CongTy CongTy
config wlan interface 1 nhanvien
config wlan radius_server auth add 1 1
config wlan enable 1
```
