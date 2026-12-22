/**
 * Vietnamese metadata and curated 50-Lab CCNA 200-301 Exam Track over the 84 verified
 * client-side simulation engine labs in `@ccna-sim/engine`.
 * Every lab listed here is backed by live IOS CLI execution, real packet forwarding,
 * and automated Vitest-verified grading checks.
 */
export interface LabViMeta {
  titleVi: string;
  summaryVi: string;
  core50Order?: number;
}

export const CORE_50_CCNA_LAB_IDS: readonly string[] = [
  // 1.0 Network Fundamentals (8 labs)
  'router-basics',
  'cable-types',
  'subnetting-hosts',
  'ipv6-addressing',
  'tcp-handshake',
  'dhcp-server',
  'dhcp-relay',
  'fix-the-office',
  // 2.0 Network Access — Switching, VLANs, STP, EtherChannel, Discovery, Wireless (15 labs)
  'vlans-basic',
  'trunk-two-switches',
  'router-on-a-stick',
  'l3-switch-svi',
  'switch-management',
  'stp-root-bridge',
  'stp-portfast-bpduguard',
  'etherchannel-lacp',
  'etherchannel-troubleshoot',
  'cdp-lldp-map',
  'cdp-native-vlan',
  'wlan-wpa2-psk',
  'ap-join-option43',
  'wireless-channels',
  'wlan-enterprise-guest',
  // 3.0 IP Connectivity — Static, Floating, IPv6, OSPF, FHRP (11 labs)
  'static-routing',
  'default-route',
  'floating-static',
  'ipv6-static-routing',
  'ipv6-troubleshoot',
  'ospf-single-area',
  'ospf-dr-bdr',
  'ospf-troubleshoot',
  'hsrp-basic',
  'hsrp-troubleshoot',
  'vrrp-basic',
  // 4.0 IP Services & Security — DNS, NAT/PAT, ACLs, L2 Security, QoS, SSH, AAA (11 labs)
  'dns-records',
  'nat-pat',
  'nat-static',
  'acl-standard',
  'acl-extended',
  'acl-troubleshoot',
  'port-security',
  'dhcp-snooping',
  'dynamic-arp-inspection',
  'ssh-remote-access',
  'aaa-tacacs',
  // 5.0 Operations, Automation & Capstone (5 labs)
  'syslog-read',
  'ntp-clock',
  'snmpv3-secure',
  'restconf-api',
  'capstone-branch-internet',
] as const;

export const CORE_50_SET = new Set<string>(CORE_50_CCNA_LAB_IDS);

export const LAB_VI_CATALOG: Record<string, LabViMeta> = {
  'router-basics': {
    titleVi: 'Khởi động & cấu hình cơ bản Router',
    summaryVi: 'Đặt hostname, cấu hình IP cho 2 cổng GigabitEthernet, bật no shutdown và kiểm tra ping giữa 2 LAN.',
  },
  'cable-types': {
    titleVi: 'Gỡ lỗi chọn đúng loại cáp Ethernet & Auto-MDIX',
    summaryVi: 'Phân biệt cáp thẳng/chéo (MDI vs MDI-X) và khắc phục liên kết bị down khi tắt Auto-MDIX.',
  },
  'subnetting-hosts': {
    titleVi: 'Chia mạng con VLSM & gán IP cho máy trạm',
    summaryVi: 'Tính toán subnet VLSM không chồng lấn và cấu hình địa chỉ IP/gateway chính xác cho từng phòng ban.',
  },
  'ipv6-addressing': {
    titleVi: 'Cấu hình địa chỉ IPv6, EUI-64 và SLAAC',
    summaryVi: 'Bật ipv6 unicast-routing, cấu hình Global Unicast + EUI-64 trên Router và cấp phát tự động SLAAC cho PC.',
  },
  'tcp-handshake': {
    titleVi: 'Quan sát bắt tay 3 bước TCP (3-Way Handshake)',
    summaryVi: 'Thực hiện kết nối TCP thật và phân tích gói SYN, SYN-ACK, ACK bằng công cụ bắt gói tin.',
  },
  'vlans-basic': {
    titleVi: 'Tách 2 phòng ban bằng VLAN cơ bản',
    summaryVi: 'Tạo VLAN 10 và VLAN 20, gán cổng access và kiểm chứng cô lập broadcast domain ở Layer 2.',
  },
  'trunk-two-switches': {
    titleVi: 'Đấu nối đường Trunk 802.1Q giữa 2 Switch',
    summaryVi: 'Cấu hình switchport mode trunk và allowed VLAN để PC cùng VLAN ở 2 switch thông nhau.',
  },
  'router-on-a-stick': {
    titleVi: 'Định tuyến liên VLAN bằng Router-on-a-Stick',
    summaryVi: 'Tạo sub-interface dot1Q trên Router kết hợp cổng trunk Switch để định tuyến giữa nhiều VLAN.',
  },
  'l3-switch-svi': {
    titleVi: 'Định tuyến liên VLAN bằng Switch Layer 3 (SVI)',
    summaryVi: 'Bật ip routing, cấu hình interface vlan (SVI) trên L3 Switch cho tốc độ định tuyến phần cứng.',
  },
  'switch-management': {
    titleVi: 'Cấu hình quản trị Switch từ xa qua SVI & Default Gateway',
    summaryVi: 'Gán IP quản trị cho Switch L2 và lệnh ip default-gateway để quản trị từ subnet khác.',
  },
  'stp-root-bridge': {
    titleVi: 'Bầu chọn Root Bridge theo từng VLAN (PVST+)',
    summaryVi: 'Điều chỉnh Spanning Tree Priority / root primary để tối ưu đường đi Layer 2 theo từng VLAN.',
  },
  'stp-portfast-bpduguard': {
    titleVi: 'Chặn Switch lạ bằng PortFast và BPDU Guard',
    summaryVi: 'Bật PortFast tăng tốc cổng access và dùng BPDU Guard khóa ngay cổng nếu cắm switch trái phép.',
  },
  'etherchannel-lacp': {
    titleVi: 'Gộp băng thông 2 liên kết bằng EtherChannel LACP',
    summaryVi: 'Cấu hình Port-Channel chuẩn mở IEEE 802.3ad (active/passive) loại bỏ cổng bị STP chặn.',
  },
  'etherchannel-troubleshoot': {
    titleVi: 'Gỡ lỗi EtherChannel không lên trạng thái (SU)',
    summaryVi: 'Kiểm tra mismatch chế độ LACP/PAgP, allowed VLAN và trunk mode làm cổng bị suspended.',
  },
  'cdp-lldp-map': {
    titleVi: 'Vẽ sơ đồ láng giềng Layer 2 bằng CDP & LLDP',
    summaryVi: 'Bật LLDP đa hãng và dùng show cdp/lldp neighbors detail để thu thập thông tin cổng và IP.',
  },
  'cdp-native-vlan': {
    titleVi: 'Gỡ lỗi sai lệch Native VLAN từ cảnh báo CDP',
    summaryVi: 'Đọc thông báo Native VLAN mismatch và đồng bộ Native VLAN trên cả hai đầu đường trunk.',
  },
  'static-routing': {
    titleVi: 'Kết nối 2 chi nhánh bằng Định tuyến tĩnh (Static Route)',
    summaryVi: 'Cấu hình ip route hai chiều giữa hai router và kiểm tra bảng định tuyến + ping đầu cuối.',
  },
  'default-route': {
    titleVi: 'Cấu hình Default Route (0.0.0.0/0) ra Internet',
    summaryVi: 'Thiết lập tuyến mặc định hướng về ISP Edge Router cho mạng chi nhánh.',
  },
  'floating-static': {
    titleVi: 'Tạo đường dự phòng bằng Floating Static Route',
    summaryVi: 'Cấu hình tuyến tĩnh có Administrative Distance cao hơn để tự động chuyển mạch khi link chính đứt.',
  },
  'ipv6-static-routing': {
    titleVi: 'Định tuyến tĩnh IPv6 giữa các chi nhánh',
    summaryVi: 'Cấu hình ipv6 route toàn cục và next-hop link-local để kết nối hai mạng IPv6.',
  },
  'ipv6-troubleshoot': {
    titleVi: 'Gỡ lỗi mất kết nối mạng chi nhánh IPv6',
    summaryVi: 'Tìm nguyên nhân thiếu ipv6 unicast-routing, sai prefix hoặc gateway IPv6.',
  },
  'ospf-single-area': {
    titleVi: 'Cấu hình định tuyến động OSPFv2 Single-Area (Area 0)',
    summaryVi: 'Quảng bá mạng vào OSPF Area 0, đặt router-id, passive-interface và xác minh FULL adjacency.',
  },
  'ospf-dr-bdr': {
    titleVi: 'Điều khiển bầu chọn OSPF DR và BDR',
    summaryVi: 'Cấu hình ip ospf priority (kể cả priority 0) trên mạng Broadcast multi-access.',
  },
  'ospf-troubleshoot': {
    titleVi: 'Gỡ lỗi OSPF không lên Neighbor Adjacency',
    summaryVi: 'Khắc phục lỗi lệch Area ID, Hello/Dead timer, wildcard mask và passive-interface.',
  },
  'rip-to-the-edge': {
    titleVi: 'RIPv2 và default route ra Internet',
    summaryVi: 'Chạy RIPv2 trên ba router, tắt auto-summary và quảng bá default route cho hai văn phòng.',
  },
  'eigrp-feasible-successor': {
    titleVi: 'EIGRP và đường dự phòng (Feasible Successor)',
    summaryVi: 'Dựng EIGRP trên tam giác ba router, lái lưu lượng bằng delay và đọc topology table.',
  },
  'bgp-two-providers': {
    titleVi: 'BGP với hai nhà cung cấp Internet',
    summaryVi: 'Quảng bá mạng của công ty tới hai ISP và chọn đường ra bằng local preference.',
  },
  'hsrp-basic': {
    titleVi: 'Dự phòng Default Gateway bằng HSRP',
    summaryVi: 'Cấu hình Virtual IP, Priority và Preempt giúp mạng LAN không gián đoạn khi 1 router hỏng.',
  },
  'hsrp-troubleshoot': {
    titleVi: 'Gỡ lỗi HSRP không chuyển đổi dự phòng (Failover)',
    summaryVi: 'Kiểm tra group ID, virtual IP, preempt và trạng thái cổng Active/Standby.',
  },
  'vrrp-basic': {
    titleVi: 'Dự phòng Gateway chuẩn mở bằng VRRP',
    summaryVi: 'Triển khai Virtual Router Redundancy Protocol chuẩn IETF với Master/Backup router.',
  },
  'glbp-load-balancing': {
    titleVi: 'Cân bằng tải Gateway bằng GLBP',
    summaryVi: 'Cấu hình AVG và AVF để phân tải lưu lượng đồng thời qua cả hai gateway.',
  },
  'dhcp-server': {
    titleVi: 'Cấu hình Cisco IOS DHCP Server cấp IP tự động',
    summaryVi: 'Tạo excluded-address, DHCP pool, default-router, dns-server và kiểm tra lease trên PC.',
  },
  'dhcp-relay': {
    titleVi: 'Gỡ lỗi chuyển tiếp DHCP qua Router (ip helper-address)',
    summaryVi: 'Cấu hình DHCP Relay Agent để PC ở VLAN khác nhận IP từ máy chủ DHCP trung tâm.',
  },
  'dns-records': {
    titleVi: 'Cấu hình bản ghi DNS (A, CNAME, PTR) cho doanh nghiệp',
    summaryVi: 'Thiết lập máy chủ DNS nội bộ và xác minh phân giải tên miền từ PC và Router.',
  },
  'dns-troubleshoot': {
    titleVi: 'Gỡ lỗi không phân giải được tên miền DNS',
    summaryVi: 'Kiểm tra bản ghi DNS, địa chỉ DNS server trên DHCP/host và kết nối UDP 53.',
  },
  'nat-pat': {
    titleVi: 'Dịch địa chỉ PAT (NAT Overload) ra Internet',
    summaryVi: 'Gán inside/outside, ACL matching mạng LAN và lệnh overload chia sẻ 1 Public IP.',
  },
  'nat-static': {
    titleVi: 'Xuất bản Web Server nội bộ bằng Static NAT',
    summaryVi: 'Ánh xạ 1-1 giữa Inside Local và Inside Global cho máy chủ web doanh nghiệp.',
  },
  'acl-standard': {
    titleVi: 'Chặn mạng Khách vào khu Server bằng Standard ACL',
    summaryVi: 'Viết Standard ACL chuẩn (đặt gần đích) và nhớ quy tắc implicit deny any.',
  },
  'acl-extended': {
    titleVi: 'Lọc lưu lượng theo cổng TCP/UDP bằng Named Extended ACL',
    summaryVi: 'Chặn/cho phép chính xác HTTP, HTTPS, SSH, ICMP và áp gần nguồn theo đúng chiều in/out.',
  },
  'acl-troubleshoot': {
    titleVi: 'Gỡ lỗi ACL làm gián đoạn đường WAN & OSPF',
    summaryVi: 'Phát hiện dòng ACL chặn nhầm giao thức định tuyến hoặc thiếu permit ip any any.',
  },
  'acl-established': {
    titleVi: 'Cho phép lưu lượng phản hồi TCP bằng từ khóa established',
    summaryVi: 'Lọc chiều vào chỉ chấp nhận gói TCP mang cờ ACK/RST thuộc phiên đã khởi tạo từ trong.',
  },
  'port-security': {
    titleVi: 'Khóa cổng Access bằng Switch Port Security',
    summaryVi: 'Giới hạn maximum MAC, bật sticky MAC learning và chọn violation mode phù hợp.',
  },
  'port-security-errdisable': {
    titleVi: 'Khôi phục cổng bị tắt err-disabled do Port Security',
    summaryVi: 'Chẩn đoán cổng bị vi phạm MAC, xóa MAC cũ và phục hồi cổng an toàn.',
  },
  'dhcp-snooping': {
    titleVi: 'Chặn Rogue DHCP Server bằng DHCP Snooping',
    summaryVi: 'Bật DHCP Snooping theo VLAN, cấu hình cổng trust uplink và giới hạn rate limit.',
  },
  'dhcp-snooping-troubleshoot': {
    titleVi: 'Gỡ lỗi PC mất IP sau khi bật DHCP Snooping',
    summaryVi: 'Tìm cổng uplink chưa được đánh dấu ip dhcp snooping trust và khôi phục cấp phát DHCP.',
  },
  'dynamic-arp-inspection': {
    titleVi: 'Chống tấn công ARP Poisoning bằng Dynamic ARP Inspection',
    summaryVi: 'Bật DAI kết hợp DHCP Snooping Binding Table để chặn gói ARP giả mạo.',
  },
  'dai-arp-acl': {
    titleVi: 'Cấu hình ARP ACL cho Server IP tĩnh đi qua DAI',
    summaryVi: 'Tạo arp access-list ánh xạ tĩnh IP–MAC cho máy chủ không dùng DHCP.',
  },
  'ip-source-guard': {
    titleVi: 'Chống giả mạo địa chỉ IP bằng IP Source Guard',
    summaryVi: 'Bật ip verify source trên cổng access dựa trên bảng binding DHCP Snooping.',
  },
  'storm-control': {
    titleVi: 'Ngăn chặn Broadcast Storm bằng Storm Control',
    summaryVi: 'Giới hạn ngưỡng băng thông broadcast/multicast bảo vệ CPU và băng thông switch.',
  },
  'ra-guard': {
    titleVi: 'Chặn Router Advertisement IPv6 giả mạo bằng RA Guard',
    summaryVi: 'Áp ipv6 nd raguard policy phân tách vai trò host và router trên cổng Switch.',
  },
  'qos-marking': {
    titleVi: 'Đánh dấu ưu tiên lưu lượng thoại (DSCP EF) với QoS',
    summaryVi: 'Tạo class-map, policy-map (set dscp ef) và áp service-policy trên đường WAN.',
  },
  'qos-trust-boundary': {
    titleVi: 'Gỡ lỗi mất đánh dấu QoS DSCP tại Trust Boundary',
    summaryVi: 'Bật mls qos trust dscp đúng vị trí ranh giới tin cậy trên Switch.',
  },
  'qos-congestion': {
    titleVi: 'Bảo vệ chất lượng thoại khi đường WAN bị nghẽn (LLQ)',
    summaryVi: 'Cấu hình priority queue (Low Latency Queuing) cho lưu lượng VoIP giữa lúc nghẽn dữ liệu.',
  },
  'qos-shaping': {
    titleVi: 'Làm phẳng lưu lượng băng thông bằng Traffic Shaping',
    summaryVi: 'Áp shape average phù hợp CIR của nhà mạng giúp giảm mất gói TCP.',
  },
  'qos-congestion-troubleshoot': {
    titleVi: 'Gỡ lỗi cuộc gọi vẫn giật dù đã bật QoS',
    summaryVi: 'Kiểm tra phân loại class-map, giới hạn bandwidth và hướng áp policy-map.',
  },
  'qos-tcp-vs-udp': {
    titleVi: 'So sánh hành vi TCP và UDP dưới tắc nghẽn mạng',
    summaryVi: 'Chạy traffic generator quan sát TCP tự giảm tốc còn UDP chiếm băng thông.',
  },
  'qos-wred': {
    titleVi: 'Phá vỡ TCP Global Synchronization bằng WRED',
    summaryVi: 'Cấu hình random-detect để chủ động thả gói sớm và giữ thông lượng ổn định.',
  },
  'wlan-wpa2-psk': {
    titleVi: 'Tạo mạng Wi-Fi WPA2-Personal trên WLC',
    summaryVi: 'Cấu hình WLAN, ánh xạ VLAN và kết nối Laptop không dây qua giao diện WLC.',
  },
  'ap-join-option43': {
    titleVi: 'Gỡ lỗi Lightweight AP tìm WLC bằng DHCP Option 43',
    summaryVi: 'Cấu hình DHCP Option 43 giúp AP khác subnet khám phá và join CAPWAP vào WLC.',
  },
  'wireless-channels': {
    titleVi: 'Quy hoạch kênh Wi-Fi 2.4 GHz (1–6–11) chống nhiễu',
    summaryVi: 'Phát hiện nhiễu đồng kênh và gán kênh không chồng lấn giữa các AP liền kề.',
  },
  'wlan-enterprise-guest': {
    titleVi: 'Triển khai song song WPA2-Enterprise (802.1X) & WPA3-Guest',
    summaryVi: 'Tích hợp máy chủ RADIUS cho WLAN nhân viên và WPA3-SAE cô lập mạng khách.',
  },
  'wireless-troubleshoot': {
    titleVi: 'Gỡ lỗi Laptop kết nối Wi-Fi nhưng không có mạng',
    summaryVi: 'Kiểm tra ánh xạ WLAN → Interface VLAN trên WLC và đường trunk về Router.',
  },
  'ssh-remote-access': {
    titleVi: 'Quản trị Switch an toàn chỉ qua SSHv2',
    summaryVi: 'Đặt domain-name, sinh khóa RSA, tạo tài khoản cục bộ và khóa Telnet bằng transport input ssh.',
  },
  'reload-startup-config': {
    titleVi: 'Lưu cấu hình NVRAM bền vững sau khi Reload',
    summaryVi: 'Thực hành copy running-config startup-config và kiểm chứng sau lệnh reload.',
  },
  'config-backup': {
    titleVi: 'Sao lưu cấu hình Router/Switch lên TFTP Server',
    summaryVi: 'Backup running-config ra máy chủ TFTP tập trung phục vụ vận hành.',
  },
  'ftp-restore': {
    titleVi: 'Khôi phục Router chi nhánh từ bản sao lưu FTP',
    summaryVi: 'Tải lại file cấu hình từ máy chủ FTP và áp dụng lên thiết bị bị lỗi.',
  },
  'factory-reset-switch': {
    titleVi: 'Khôi phục Switch về mặc định nhà sản xuất (erase + vlan.dat)',
    summaryVi: 'Xóa startup-config lẫn flash:vlan.dat trước khi reload thiết bị cũ.',
  },
  'password-recovery': {
    titleVi: 'Khôi phục mật khẩu Router qua ROMMON (confreg 0x2142)',
    summaryVi: 'Dùng Send Break vào ROMMON, bỏ qua startup-config để đặt lại enable secret an toàn.',
  },
  'reload-safety-net': {
    titleVi: 'Bảo vệ khi cấu hình từ xa bằng lệnh reload in',
    summaryVi: 'Hẹn giờ tự khởi động lại phòng trường hợp mất kết nối SSH rồi hủy khi đã xác nhận OK.',
  },
  'config-archive': {
    titleVi: 'Lưu vết lịch sử cấu hình với Cisco IOS Archive',
    summaryVi: 'Bật archive path và write-memory để tự động lưu phiên bản mỗi lần ghi cấu hình.',
  },
  'config-replace-rollback': {
    titleVi: 'Hoàn tác cấu hình lỗi nhanh bằng configure replace',
    summaryVi: 'So sánh diff cấu hình và khôi phục tức thì về bản snapshot ổn định.',
  },
  'config-revert-timer': {
    titleVi: 'Dùng bộ đếm tự hoàn tác (revert timer) khi đổi config rủi ro',
    summaryVi: 'Áp dụng configure terminal revert timer để hệ thống tự rollback nếu quên xác nhận.',
  },
  'aaa-tacacs': {
    titleVi: 'Xác thực quản trị tập trung bằng AAA & TACACS+',
    summaryVi: 'Bật aaa new-model, khai báo TACACS+ server và method list kèm local fallback.',
  },
  'aaa-radius-troubleshoot': {
    titleVi: 'Gỡ lỗi đăng nhập AAA RADIUS thất bại',
    summaryVi: 'Kiểm tra shared secret, IP nguồn RADIUS và thứ tự method list.',
  },
  'syslog-read': {
    titleVi: 'Đọc & phân tích sự cố mạng qua Syslog Server',
    summaryVi: 'Cấu hình logging host, lọc severity level và truy vết nguyên nhân lỗi từ log.',
  },
  'ntp-clock': {
    titleVi: 'Đồng bộ thời gian hệ thống mạng bằng NTP',
    summaryVi: 'Cấu hình ntp server, múi giờ clock timezone và kiểm tra trạng thái synchronized.',
  },
  'snmp-v2c-traps': {
    titleVi: 'Giám sát thiết bị mạng bằng SNMPv2c & Traps',
    summaryVi: 'Thiết lập community string RO/RW và đẩy cảnh báo trap về NMS Server.',
  },
  'snmpv3-secure': {
    titleVi: 'Nâng cấp bảo mật giám sát từ SNMPv2c lên SNMPv3 (authPriv)',
    summaryVi: 'Gỡ community clear-text, tạo SNMPv3 group và user có xác thực SHA + mã hóa AES.',
  },
  'restconf-api': {
    titleVi: 'Đọc & thay đổi cấu hình Router qua RESTCONF API (JSON)',
    summaryVi: 'Bật restconf, gọi GET/PATCH qua HTTPS JSON từ Linux Automation Server.',
  },
  'netconf-yang': {
    titleVi: 'Tự động hóa thiết bị qua NETCONF (SSH 830 / YANG XML)',
    summaryVi: 'Gửi RPC <get-config> và <edit-config> chuẩn YANG từ máy chủ quản trị.',
  },
  'netconf-troubleshoot': {
    titleVi: 'Gỡ lỗi kết nối NETCONF-YANG thất bại',
    summaryVi: 'Kiểm tra dịch vụ netconf-yang, quyền privilege 15 và xác thực SSH.',
  },
  'ansible-playbook': {
    titleVi: 'Cấu hình đồng loạt 2 Router bằng Ansible Playbook',
    summaryVi: 'Sửa inventory & YAML playbook trên máy chủ điều khiển và triển khai tự động qua SSH.',
  },
  'capture-the-fault': {
    titleVi: 'Chẩn đoán lỗi ẩn bằng phân tích gói tin (Packet Capture)',
    summaryVi: 'Đọc frame ARP/ICMP/802.1Q trên dây cáp để phát hiện lỗi cấu hình.',
  },
  'tcp-timeout-troubleshoot': {
    titleVi: 'Gỡ lỗi kết nối TCP bị timeout không phản hồi',
    summaryVi: 'Phân biệt ICMP unreachable, RST từ port đóng và SYN bị drop âm thầm.',
  },
  'fix-the-office': {
    titleVi: 'Tổng hợp sửa lỗi toàn mạng văn phòng bị gián đoạn',
    summaryVi: 'Kịch bản troubleshooting đa tầng từ Layer 1 đến Layer 3 trong mạng công ty.',
  },
  'capstone-two-sites': {
    titleVi: 'Đồ án tổng hợp: Xây dựng mạng 2 chi nhánh hoàn chỉnh',
    summaryVi: 'Tự cấu hình từ đầu VLAN, Trunk, Router-on-a-Stick, OSPF và kiểm thông toàn mạng.',
  },
  'capstone-branch-internet': {
    titleVi: 'Đồ án tổng hợp: Kết nối Chi nhánh ra Internet (VLAN + DHCP + NAT + ACL)',
    summaryVi: 'Kết hợp chuyển mạch VLAN, cấp phát DHCP, định tuyến, PAT ra Internet và lọc bảo mật ACL.',
  },
};

export function getLabVi(id: string): LabViMeta | undefined {
  return LAB_VI_CATALOG[id];
}
