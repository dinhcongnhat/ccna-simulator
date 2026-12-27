# Bảng đối chiếu giáo trình với đề thi CCNA 200-301

Bảng này nói mỗi chủ đề của đề thi được dạy ở chương nào và thực hành ở lab nào. `apps/web/test/ccna-coverage.test.ts` đọc chính tệp này rồi kiểm tra:

- Mọi mục của hai bản đề (1.1 và 2.0) đều có mặt, không mục nào trống.
- Mỗi **dấu hiệu** (từ khóa hoặc lệnh) có thật trong các chương đã ghi, ở **cả** bản tiếng Việt và tiếng Anh.
- Mỗi lab đã ghi có thật. `textbooks.test.ts` giải và chấm lab đó trên trình mô phỏng, cũng ở cả hai thứ tiếng.
- Mục nào đề yêu cầu cấu hình, kiểm tra hoặc xử lý sự cố (cột **Làm** = có) thì phải có ít nhất một lab.

Giới hạn: bảng chứng minh chủ đề có được dạy và có bài thực hành chạy được. Bảng không hứa ai đọc xong cũng thi đỗ, và Cisco có thể hỏi thêm chủ đề liên quan. OneNetLab không liên kết với Cisco. Tên chủ đề dưới đây do OneNetLab tự tóm tắt; danh sách gốc: [v1.1](https://learningcontent.cisco.com/documents/marketing/exam-topics/200-301-CCNA-v1.1.pdf), [v2.0](https://learningcontent.cisco.com/documents/marketing/exam-topics/200-301_CCNA_v2.0_Exam_Topics_PDF.pdf).

## Bản 2.0 (từ 03/02/2027)

| Mục | Chủ đề | Làm | Chương | Lab | Dấu hiệu |
| --- | --- | --- | --- | --- | --- |
| 1.1 | Lỗi cổng và cáp: đồng, quang, song công, tốc độ, mức tín hiệu, đấu dây | có | 1-05, 1-08, 2-01, 3-14 | 1-05-a, 2-01-b | `late collision`, `duplex`, `CRC`, `T568`, `SMF`, `MMF`, `dBm`, `Auto-MDIX` |
| 1.2 | Hypervisor, máy ảo, container | | 3-15 | 3-15-b | `hypervisor`, `container`, `VM` |
| 1.3 | Xử lý sự cố địa chỉ và chia mạng IPv4 | có | 1-09, 1-11, 3-14 | 1-09-b, 1-11-b, 3-14-b | `169.254`, `10.0.0.0/8`, `VLSM`, `ipconfig` |
| 1.4 | Xử lý sự cố địa chỉ IPv6, EUI-64 | có | 1-13, 2-10 | 1-13-b, 2-10-b | `EUI-64`, `2000::/3`, `FE80`, `show ipv6 interface` |
| 1.5 | Wi-Fi: băng tần, kênh, sóng, bảo mật, nhiễu | | 2-14 | 2-14-a, 2-14-b | `1, 6, 11`, `5 GHz`, `dBm`, `WPA3`, `SNR` |
| 1.6 | Xử lý sự cố máy có dây và Wi-Fi trên Windows, macOS, Linux | có | 1-03, 1-09, 2-14, 2-15, 3-14 | 1-09-b, 2-15-b, 3-14-b | `ipconfig`, `ifconfig`, `ip addr`, `WPA2`, `scutil`, `nmcli` |
| 1.7 | Xử lý sự cố DHCPv4: máy chủ, máy khách, relay | có | 2-09 | 2-09-a, 2-09-b | `ip helper-address`, `ip address dhcp`, `ip dhcp pool`, `show ip dhcp binding` |
| 2.1 | Cổng lớp 2, lớp 3, trunk 802.1Q, EtherChannel LACP, SVI | có | 2-03, 2-04, 2-05, 2-08 | 2-04-a, 2-05-b, 2-08-a, 2-08-b | `no switchport`, `switchport mode trunk`, `channel-group`, `interface vlan`, `encapsulation dot1q` |
| 2.2 | Cổng cho máy in, AP, điện thoại, máy ảo, thiết bị mạng | có | 2-03, 2-08, 2-15, 3-15 | 2-03-b, 2-08-b, 3-15-b | `switchport voice vlan`, `power inline`, `IoT`, `switchport trunk native vlan`, `channel-group` |
| 2.3 | Đối chiếu tài liệu bằng CDP và LLDP | có | 3-11, 3-14 | 3-11-a | `show cdp neighbors`, `lldp run`, `show lldp neighbors` |
| 2.4 | Tìm lỗi bằng show, nhật ký, ping mở rộng, traceroute, bắt gói | có | 1-04, 1-14, 3-11, 3-14 | 1-14-a, 1-14-b, 3-14-a | `show logging`, `traceroute`, `source`, `Wireshark`, `show interfaces` |
| 2.5 | Rapid PVST+: vai trò, trạng thái, PortFast, các loại guard | có | 2-06, 2-07 | 2-06-a, 2-07-a, 2-07-b | `rapid-pvst`, `root primary`, `portfast`, `guard root`, `loopguard`, `bpduguard`, `Discarding` |
| 3.1 | Đọc bảng định tuyến, chọn next hop | | 2-16 | 2-16-a, 2-16-b | `show ip route`, `Gateway of last resort`, `AD`, `metric` |
| 3.2 | Xử lý sự cố tuyến tĩnh IPv4, IPv6: mặc định, mạng, máy, dự phòng | có | 2-17, 2-18 | 2-17-a, 2-17-b, 2-18-a, 2-18-b | `ip route 0.0.0.0 0.0.0.0`, `ipv6 route`, `255.255.255.255`, `/128`, `floating` |
| 3.3 | OSPFv2 và OSPFv3 một vùng | có | 3-01, 3-02, 3-03, 3-17 | 3-02-a, 3-02-b, 3-03-a, 3-17-a, 3-17-b | `router ospf`, `ipv6 router ospf`, `router-id`, `point-to-point`, `ip ospf priority`, `show ip ospf neighbor` |
| 3.4 | Đọc trạng thái HSRP và VRRP | | 2-11 | 2-11-a, 2-11-b, 2-11-c | `show standby`, `show vrrp`, `VRRP`, `preempt` |
| 4.1 | Tài khoản cục bộ và khách AAA: TACACS+, RADIUS | có | 1-17, 3-18 | 1-17-a, 3-18-a, 3-18-b | `username`, `aaa new-model`, `tacacs server`, `radius server`, `aaa authentication login` |
| 4.2 | Chép cấu hình và phần mềm bằng SCP, SFTP | có | 3-12 | 3-12-a | `ip scp server enable`, `copy running-config scp:`, `sftp`, `verify /md5` |
| 4.3 | NAT và PAT | có | 3-07 | 3-07-a, 3-07-b | `ip nat inside source static`, `ip nat pool`, `overload`, `show ip nat translations` |
| 4.4 | Bản ghi DNS: A, AAAA, CNAME, MX, NS, PTR | có | 1-16 | 1-16-a | `AAAA`, `CNAME`, `MX`, `NS`, `PTR`, `nslookup` |
| 4.5 | IPsec: truy cập từ xa, site-to-site, giao thức, chế độ | | 3-09 | 3-09-b | `ESP`, `AH`, `IKE`, `transport`, `tunnel`, `site-to-site` |
| 4.6 | ACL IPv4: chuẩn, mở rộng, đánh số, đặt tên | có | 3-05, 3-06 | 3-05-a, 3-05-b, 3-06-a, 3-06-b | `access-list`, `ip access-list extended`, `ip access-list standard`, `ip access-group`, `access-class` |
| 4.7 | Bảo mật lớp 2: DHCP snooping, DAI, storm control, RA guard, port security | có | 2-12, 2-13 | 2-13-a, 2-13-b | `ip dhcp snooping`, `ip arp inspection`, `storm-control`, `raguard`, `switchport port-security` |
| 5.1 | AI tác tử trong vận hành mạng | | 3-19 | 3-19-b | `agent`, `prompt injection`, `AAA accounting` |
| 5.2 | Chọn prompt: phân loại dữ liệu, dạng kết quả, vai trò, chỉ dẫn | | 3-19 | 3-19-a | `JSON`, `token`, `prompt`, `RAG` |
| 5.3 | Năm cách quản lý mạng | | 3-19 | | `Terraform`, `Ansible`, `CLI`, `configuration drift` |
| 5.4 | SNMP | | 3-11 | 3-11-b | `MIB`, `OID`, `trap`, `snmp-server community`, `SNMPv3` |
| 5.5 | Chạy lệnh bằng Ansible | có | 3-16 | 3-16-a | `ansible-playbook`, `ios_config`, `hosts`, `changed=0` |
| 5.6 | Đọc syslog: nội dung, mức, facility | | 3-11 | 3-11-a | `facility`, `local7`, `logging trap`, `%LINK-3-UPDOWN`, `logging host` |

## Bản 1.1 (thi được tới hết 02/02/2027)

| Mục | Chủ đề | Làm | Chương | Lab | Dấu hiệu |
| --- | --- | --- | --- | --- | --- |
| 1.1 | Vai trò của router, switch, NGFW, IPS, AP, bộ điều khiển, máy chủ, PoE | | 1-01, 1-05, 2-14, 3-04 | 1-01-a | `router`, `switch`, `NGFW`, `IPS`, `WLC`, `PoE` |
| 1.2 | Kiến trúc hai lớp, ba lớp, spine-leaf, WAN, SOHO, đám mây | | 3-08, 3-13, 3-15 | 3-13-a, 3-13-b | `spine`, `leaf`, `SOHO`, `MPLS`, `IaaS` |
| 1.3 | Cáp quang, cáp đồng, đường chung và điểm - điểm | | 1-05, 1-07, 2-02 | 1-05-a | `SMF`, `MMF`, `UTP`, `CSMA/CD` |
| 1.4 | Lỗi cổng và cáp | | 1-05, 2-01, 3-14 | 2-01-b | `late collision`, `CRC`, `duplex` |
| 1.5 | TCP và UDP | | 1-15 | 1-15-a | `SYN`, `ACK`, `UDP`, `window` |
| 1.6 | Địa chỉ và chia mạng IPv4 | có | 1-09, 1-11, 1-12 | 1-09-a, 1-11-a, 1-12-a | `ip address`, `VLSM`, `/27` |
| 1.7 | Địa chỉ IPv4 riêng | | 1-09 | 1-09-a | `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16` |
| 1.8 | Địa chỉ và tiền tố IPv6 | có | 1-13 | 1-13-a, 1-13-b | `ipv6 address`, `ipv6 unicast-routing`, `/64` |
| 1.9 | Loại địa chỉ IPv6: unicast, anycast, multicast, EUI-64 | | 1-13 | 1-13-a | `anycast`, `multicast`, `FC00::/7`, `FE80`, `EUI-64`, `FF02::1` |
| 1.10 | Thông số IP trên Windows, macOS, Linux | có | 1-03, 1-09, 3-14 | 1-03-b, 1-09-b | `ipconfig /all`, `ifconfig`, `ip addr` |
| 1.11 | Kênh không chồng lấn, SSID, sóng, mã hóa | | 2-14 | 2-14-a | `SSID`, `1, 6, 11`, `dBm`, `AES` |
| 1.12 | Ảo hóa máy chủ, container, VRF | | 3-15 | 3-15-a | `hypervisor`, `container`, `vrf definition` |
| 1.13 | Switch học MAC, chuyển, tràn | | 1-08 | 1-08-a, 1-08-b | `show mac address-table`, `aging`, `flood` |
| 2.1 | VLAN qua nhiều switch, cổng dữ liệu và thoại, định tuyến giữa VLAN | có | 2-03, 2-04, 2-05 | 2-03-a, 2-03-b, 2-05-a | `switchport access vlan`, `switchport voice vlan`, `show vlan brief`, `encapsulation dot1q` |
| 2.2 | Trunk, 802.1Q, native VLAN | có | 2-04 | 2-04-a, 2-04-b | `switchport trunk native vlan`, `802.1Q`, `show interfaces trunk` |
| 2.3 | CDP và LLDP | có | 3-11 | 3-11-a | `show cdp neighbors`, `lldp run` |
| 2.4 | EtherChannel lớp 2 và 3 (LACP) | có | 2-08 | 2-08-a, 2-08-b | `mode active`, `show etherchannel summary`, `no switchport` |
| 2.5 | Rapid PVST+, PortFast, root guard, loop guard, BPDU filter, BPDU guard | | 2-06, 2-07 | 2-07-a, 2-07-b | `rapid-pvst`, `guard root`, `loopguard`, `bpdufilter`, `bpduguard`, `root secondary` |
| 2.6 | Kiến trúc Wi-Fi và chế độ AP | | 2-14, 2-15 | 2-14-b | `CAPWAP`, `FlexConnect`, `monitor`, `sniffer` |
| 2.7 | Nối dây cho AP và WLC, LAG | | 2-14, 2-15 | 2-15-a | `LAG`, `trunk`, `access` |
| 2.8 | Đường quản trị: Telnet, SSH, HTTP, console, AAA, đám mây | | 1-02, 1-17, 3-18, 3-19 | 1-17-a, 3-18-a | `Telnet`, `SSH`, `console`, `TACACS+`, `RADIUS`, `HTTPS` |
| 2.9 | Đọc cấu hình WLAN trên giao diện web | | 2-15 | 2-15-a | `WLAN`, `Platinum`, `PSK`, `Advanced` |
| 3.1 | Các phần của bảng định tuyến | | 2-16 | 2-16-a | `show ip route`, `AD`, `metric`, `Gateway of last resort` |
| 3.2 | Router chọn đường: tiền tố dài nhất, AD, metric | | 2-16 | 2-16-b | `/24`, `AD`, `metric` |
| 3.3 | Tuyến tĩnh IPv4 và IPv6 | có | 2-17, 2-18 | 2-17-a, 2-17-b | `ip route`, `ipv6 route`, `floating`, `255.255.255.255` |
| 3.4 | OSPFv2 một vùng | có | 3-01, 3-02, 3-03 | 3-02-a, 3-02-b, 3-03-a, 3-03-b | `router-id`, `ip ospf network point-to-point`, `DR`, `show ip ospf neighbor` |
| 3.5 | Giao thức dự phòng gateway | | 2-11 | 2-11-a | `HSRP`, `VRRP`, `GLBP`, `standby` |
| 4.1 | NAT tĩnh và theo dải | có | 3-07 | 3-07-a, 3-07-b | `ip nat inside source static`, `ip nat pool` |
| 4.2 | NTP máy khách và máy chủ | có | 3-11 | 3-11-a | `ntp server`, `ntp master`, `show ntp status` |
| 4.3 | Vai trò của DHCP và DNS | | 1-16, 2-09 | 1-16-a, 2-09-a | `DORA`, `DNS`, `DHCP` |
| 4.4 | SNMP | | 3-11 | 3-11-b | `MIB`, `trap`, `get` |
| 4.5 | Syslog: facility và mức | | 3-11 | 3-11-a | `facility`, `logging trap`, `Emergency` |
| 4.6 | DHCP máy khách và relay | có | 2-09 | 2-09-b | `ip address dhcp`, `ip helper-address` |
| 4.7 | QoS: phân loại, đánh dấu, hàng đợi, nghẽn, policing, shaping | | 3-10 | 3-10-a, 3-10-b | `DSCP`, `LLQ`, `CBWFQ`, `policing`, `shape average`, `WRED` |
| 4.8 | SSH | có | 1-17, 2-01 | 1-17-a, 2-01-a | `crypto key generate rsa`, `transport input ssh`, `ip ssh version 2` |
| 4.9 | TFTP và FTP | | 1-16, 3-12 | 3-12-a | `TFTP`, `FTP`, `copy running-config tftp:` |
| 5.1 | Mối đe dọa, lỗ hổng, khai thác, cách giảm | | 3-04 | 3-04-a | `exploit`, `phishing`, `DDoS` |
| 5.2 | Chương trình bảo mật: nhận thức, đào tạo, kiểm soát vật lý | | 3-04, 3-18 | | `AAA`, `rack`, `camera` |
| 5.3 | Mật khẩu cục bộ | có | 1-17, 1-12 | 1-17-a | `enable secret`, `line vty`, `username`, `service password-encryption` |
| 5.4 | Chính sách mật khẩu, MFA, chứng chỉ, sinh trắc học | | 3-18 | | `MFA`, `Passkey`, `PIN`, `802.1X` |
| 5.5 | VPN IPsec | | 3-09 | 3-09-b | `site-to-site`, `IPsec`, `TLS` |
| 5.6 | ACL | có | 3-05, 3-06 | 3-05-a, 3-06-a, 3-06-b | `access-list`, `ip access-group`, `deny` |
| 5.7 | DHCP snooping, DAI, port security | có | 2-13 | 2-13-a, 2-13-b | `ip dhcp snooping`, `ip arp inspection`, `switchport port-security` |
| 5.8 | Xác thực, phân quyền, ghi nhận | | 3-18 | 3-18-a | `Authentication`, `Authorization`, `Accounting` |
| 5.9 | WPA, WPA2, WPA3 | | 2-14 | | `WPA`, `WPA2`, `WPA3`, `SAE`, `TKIP` |
| 5.10 | Tạo WLAN WPA2 PSK trên giao diện web | có | 2-15 | 2-15-a, 2-15-b | `WPA2`, `PSK`, `WLAN` |
| 6.1 | Tự động hóa thay đổi việc quản lý thế nào | | 3-16 | 3-16-a | `Ansible`, `Git`, `200` |
| 6.2 | Mạng truyền thống và mạng có bộ điều khiển | | 3-15, 3-19 | | `SDN`, `Catalyst Center` |
| 6.3 | Overlay, underlay, fabric, API hướng bắc và nam | | 3-15 | | `Overlay`, `Underlay`, `Fabric`, `NETCONF`, `VXLAN` |
| 6.4 | AI tạo sinh, dự đoán và học máy | | 3-19 | 3-19-a, 3-19-b | `LLM`, `baseline`, `false positive` |
| 6.5 | REST: CRUD, động từ HTTP, xác thực, mã hóa dữ liệu | | 3-16 | 3-16-b | `CRUD`, `GET`, `PATCH`, `Bearer`, `OAuth`, `404` |
| 6.6 | Ansible và Terraform | | 3-16, 3-19 | 3-16-a | `Ansible`, `Terraform`, `playbook` |
| 6.7 | Đọc JSON | | 3-16 | 3-16-b | `JSON`, `"R1"`, `true` |
