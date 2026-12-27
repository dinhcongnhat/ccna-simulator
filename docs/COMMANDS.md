# Lệnh IOS được hỗ trợ

<!-- Tạo từ mã nguồn bởi packages/engine/test/commands-doc.test.ts. Đừng sửa tay. -->

OneNetLab có 4017 lệnh cho router, switch và tường lửa. Lệnh trong bảng tác động lên mạng mô phỏng hoặc đọc trạng thái thật của nó. Hai ngoại lệ: các phần ghi ở mục Mô phỏng một phần, và 446 lệnh có ghi chú *(stored in the configuration; no effect in the simulation)*: máy kiểm tra cú pháp, lưu vào cấu hình và cho hiện lại, nhưng mạng mô phỏng không thay đổi vì chúng nói về phần cứng hoặc bộ đếm thời gian mà mô phỏng không có. Lệnh không có trong bảng bị từ chối với dấu `^` dưới từ sai, giống thiết bị thật.

- **Thiết bị**: R là router, S là switch, F là tường lửa.
- **`no`**: có dạng `no` để gỡ cấu hình.
- Gõ tắt, `?`, Tab, `do` và `| include`, `| exclude`, `| begin`, `| section`, `| count` dùng được như trên IOS.
- PC có lệnh kiểu Windows và thêm nhóm `show` (`show arp`, `show ip route`, `show interfaces`…). Gõ `help` để xem.

## Mô phỏng một phần

| Phần | Chưa có hoặc khác thiết bị thật |
|---|---|
| OSPF | OSPFv2 nhiều vùng: ABR, `O IA`, stub, NSSA, `area range`, xác thực. virtual link. OSPFv3 cho IPv6 làm được như vậy, xác thực bằng IPsec (chỉ MD5) |
| EIGRP | Metric cổ điển 32 bit; named mode dùng metric rộng 64 bit. Có `summary-address`, `auto-summary`, stub, xác thực MD5, EIGRP cho IPv6 |
| BGP | Có multipath, route reflector, community, `aggregate-address`, mật khẩu, peer-group, IPv6. Chính sách mới có hiệu lực ngay, không cần chờ `clear ip bgp … soft` |
| RIP | RIPv1, RIPv2 và RIPng (IPv6). Xác thực chỉ với phiên bản 2 |
| Tunnel và IPsec trên router | GRE, IP trong IP, VTI, keepalive, khóa tunnel; OSPF, EIGRP và IPv6 chạy qua GRE. IPsec dùng IKEv1 (main mode) hoặc IKEv2, khóa chung hoặc chứng chỉ, PFS, DPD, crypto map và `tunnel protection`, nối được với tường lửa. DES và GCM bị từ chối |
| Tường lửa theo vùng trên router (ZBF) | Zone, zone-pair (kể cả `self`), class-map và policy-map `type inspect`, `parameter-map`, IPv4 và IPv6. Kiểm tra đến lớp 4: giao thức nhận biết theo cổng, không đọc nội dung như tường lửa chuyên dụng |
| StackWise | Cụm 2 đến 8 switch (thư viện có sẵn 2, 3 và 4). Bầu active và standby theo ưu tiên rồi MAC, chuyển quyền không gián đoạn, đổi số, khai báo trước, vòng cáp stack, nguồn riêng từng thành viên. Cụm bị đứt đôi thì mỗi nửa tự chạy tiếp với cùng địa chỉ IP và MAC, như máy thật; vào console của nửa kia bằng `session switch <số>`. Nối lại thì nửa thua bầu cử khởi động lại |
| QoS theo lớp | `class-map`, `policy-map`, `service-policy` trên router và switch, cả hai chiều. Trên port-channel thì gắn vào từng cổng thành viên |
| MTU của đường đi | TCP đặt bit cấm phân mảnh. Router báo gói quá lớn thì bên gửi chia nhỏ hơn; ICMP bị chặn (`no ip unreachables`) thì trang dài treo còn ping vẫn chạy, sửa bằng `ip tcp adjust-mss` |
| IS-IS | Hai mức, metric narrow và wide, DIS và pseudonode trên mạng LAN, IPv4 và IPv6 (một hoặc hai topology), tóm tắt, route leaking, xác thực, qua GRE và trong VRF. Mỗi router một mảnh LSP. Tường lửa không chạy IS-IS |
| Multicast | IGMPv2 và IGMPv3, IGMP snooping (có querier), PIM sparse (RP tĩnh hoặc BSR, chuyển sang đường ngắn nhất), SSM, PIM dense, assert, qua GRE và trong VRF. Có Auto-RP, BSR và MSDP. IPv6: MLDv1 và MLDv2, MLD snooping, PIM sparse, SSM, BSR và embedded RP. |
| VRF và MPLS | VRF cho định tuyến tĩnh, RIP, EIGRP, OSPF, BGP, DHCP, HSRP/VRRP/GLBP, chuyển route giữa các VRF. MPLS dùng LDP, gỡ nhãn ở chặng áp chót, VPN lớp 3 qua BGP VPNv4 với `as-override` và `allowas-in`. VPN qua MPLS chở IPv4 và IPv6 (6VPE); route OSPF từ PE sang CE là `O E2` |
| Switch | `ip routing` bật định tuyến trên SVI và cổng `no switchport`. Mọi mẫu switch trong mô phỏng đều làm được, dù thiết bị thật dòng thấp thì không. NAT làm được khi bật định tuyến, như các dòng switch lớp 3 cao cấp |
| Tường lửa | Trạng thái kết nối, NAT (IPv4, IPv6, NAT64), chính sách, kiểm tra ứng dụng, lọc web theo tên miền và đường dẫn, IPS, port-channel, cặp active/standby (dùng được với PPPoE). HTTPS được giải mã theo khóa máy chủ hoặc ký lại bằng CA của tường lửa. Quy tắc và định tuyến tĩnh cho IPv6. OSPFv3. Sandbox mở tệp trên một máy ảo mô phỏng: chạy lệnh cmd, PowerShell và shell trong tệp, ghi lại từng bước rồi chấm điểm. Tệp trong mô phỏng là văn bản nên không có mã máy |
| VPN | IKEv2 site-to-site và người dùng từ xa (TLS hoặc IKEv2/IPsec), IPv4 và IPv6, khóa chia sẻ trước hoặc chứng chỉ, CA nhiều cấp có thu hồi, địa chỉ dự phòng và NAT-T. Gói tin được mã hóa thật bằng khóa của phiên. Mỗi mục crypto map có một child SA |
| `duplex` | Lệch duplex làm mất gói theo một mô hình: 10% khung khi đường dây rảnh, nhiều hơn khi bận |
| `show processes cpu` | Tính từ số khung thiết bị đã xử lý so với 20.000 gói mỗi giây |
| `show environment` | Nhiệt độ theo mô hình: phòng 23 °C cộng tải CPU và số cổng đang hoạt động |
| VTP | Tên miền đã đặt không xóa được, giống IOS |

## Không hỗ trợ

Lệnh không có trong bảng bị từ chối, không in kết quả giả.

## show

| Lệnh | Thiết bị | `no` | Tác dụng |
|---|---|---|---|
| `show aaa local user` | F |  | Local users and whether they are locked |
| `show aaa local user lockout` | R, S, F |  | Locked local users |
| `show aaa method-lists all` | R, S, F |  | Configured method lists |
| `show aaa servers` | R, S, F |  | RADIUS and TACACS+ servers and their counters |
| `show aaa sessions` | R, S, F |  | AAA sessions since the last start |
| `show aaa-server` | F |  | Servers and their counters |
| `show aaa-server <group>` | F |  | Servers of one group |
| `show access-list` | F |  | Access lists with hit counts |
| `show access-list <name>` | F |  | One access list with hit counts |
| `show access-list <name> brief` | F |  | Only the lines that matched |
| `show access-lists` | R, S |  | Every ACL with match counters |
| `show access-lists <name>` | R, S |  | One ACL |
| `show access-lists mac` | R, S |  | MAC access lists |
| `show activation-key` | F |  | Licensed features |
| `show adjacency` | R, S, F |  | Resolved next hops |
| `show adjacency detail` | R, S, F |  | Resolved next hops and the header put in front |
| `show aliases` | R, S |  | Aliases by mode |
| `show archive` | R, S, F |  | Archived configurations |
| `show archive config differences` | R, S, F |  | startup-config compared with running-config |
| `show archive config differences <file>` | R, S, F |  | A file compared with running-config |
| `show archive config differences <file> <file2>` | R, S, F |  | Two files compared |
| `show archive config incremental-diffs <file>` | R, S, F |  | Lines in the file that running-config lacks |
| `show archive log config all` | R, S, F |  | Configuration commands typed, by session and user |
| `show arp` | R, S, F |  | ARP table |
| `show arp access-list` | S |  | ARP ACLs |
| `show arp statistics` | F |  | The ARP table in numbers |
| `show arp summary` | R, S, F |  | Number of ARP entries |
| `show asp drop` | F |  | Why packets were dropped |
| `show asp table classify` | F |  | Rules by interface, in the order they are tried |
| `show asp table routing` | F |  | The routes the fast path uses |
| `show asp table socket` | F |  | Ports the firewall itself listens on |
| `show authentication sessions` | S |  | Devices on ports that ask for proof |
| `show authentication sessions interface <name...>` | S |  | Devices on one port, [details] |
| `show authentication sessions mac <mac>` | S |  | One device |
| `show auto qos` | S |  | Ports with automatic QoS |
| `show banner login` | R, S, F |  | Display the login banner |
| `show banner motd` | R, S, F |  | Display the MOTD banner |
| `show bfd neighbors` | R, S |  | BFD sessions |
| `show bfd neighbors details` | R, S |  | BFD sessions, with timers and users |
| `show bfd summary` | R, S |  | Number of BFD sessions |
| `show bgp` | F |  | BGP table |
| `show bgp <rest...>` | F |  | BGP table |
| `show bgp all summary` | R, S, F |  | Every address family |
| `show bgp ipv4 unicast` | R, S, F |  | BGP for IPv4: the same as show ip bgp |
| `show bgp ipv4 unicast <rest...>` | R, S, F |  | BGP for IPv4: the same as show ip bgp |
| `show bgp ipv6 unicast` | R, S, F |  | BGP table, IPv6 Unicast |
| `show bgp ipv6 unicast neighbors` | R, S, F |  | BGP neighbors |
| `show bgp ipv6 unicast neighbors <ip> advertised-routes` | R, S, F |  | Routes advertised to a neighbor |
| `show bgp ipv6 unicast neighbors <ip> routes` | R, S, F |  | Routes accepted from a neighbor |
| `show bgp ipv6 unicast summary` | R, S, F |  | Summary of BGP neighbor status |
| `show bgp summary` | R, S, F |  | Summary of BGP neighbor status |
| `show bgp vpnv4 unicast` | R, S, F |  | BGP for VPNv4: the same as show ip bgp vpnv4 |
| `show bgp vpnv4 unicast <rest...>` | R, S, F |  | BGP for VPNv4: the same as show ip bgp vpnv4 |
| `show bgp vpnv6 unicast all` | R |  | IPv6 VPN routes, by route distinguisher |
| `show bgp vpnv6 unicast all labels` | R |  | Labels of the IPv6 VPN routes |
| `show bgp vpnv6 unicast all summary` | R |  | Summary of VPNv6 neighbors |
| `show bgp vpnv6 unicast vrf <vrf>` | R |  | IPv6 BGP table of one VRF |
| `show bgp vpnv6 unicast vrf <vrf> summary` | R |  | IPv6 BGP neighbors of one VRF |
| `show blocks` | F |  | Packet buffers |
| `show boot` | R, S, F |  | Boot attributes |
| `show bootvar` | R, S, F |  | Boot attributes |
| `show cable-diagnostics tdr interface <name...>` | R, S, F |  | Length and state of the cable on a port |
| `show capture` | F |  | Captures and how full they are |
| `show capture <name>` | F |  | The packets of a capture |
| `show capture <name> <options...>` | F |  | detail \| count <n> \| packet-number <n>: detail, count, packet-number, dump |
| `show cdp` | R, S, F |  | CDP timers and state |
| `show cdp entry <name>` | R, S, F |  | * \| <device>: one neighbor in detail: * |
| `show cdp interface` | R, S, F |  | Interfaces that send CDP |
| `show cdp interface <name...>` | R, S, F |  | CDP on one interface |
| `show cdp neighbors` | R, S, F |  | Directly connected Cisco devices |
| `show cdp neighbors <name>` | R, S, F |  | detail \| <interface>: neighbors on one port |
| `show cdp neighbors <name> detail` | R, S, F |  | Neighbors on one port, with addresses and version |
| `show cdp neighbors detail` | R, S, F |  | Neighbors with addresses, platform and version |
| `show cdp traffic` | R, S, F |  | CDP packets sent and received |
| `show checksum` | F |  | Checksum of the configuration |
| `show class-map` | R, S |  | Class maps and their match lines |
| `show class-map type inspect` | R |  | Class maps of the zone policy |
| `show class-map type inspect <name>` | R |  | One class map |
| `show clns interface` | R, S |  | Interfaces and their IS-IS settings |
| `show clns interface <name...>` | R, S |  | One interface |
| `show clns neighbors` | R, S |  | Neighbors with their hardware addresses |
| `show clns protocol` | R, S |  | IS-IS processes |
| `show clock` | R, S, F |  | The time on this device |
| `show clock detail` | R, S, F |  | The time and where it came from |
| `show configuration` | R, S, F |  | The saved configuration |
| `show conn` | F |  | Connections passing through the firewall |
| `show conn <options...>` | F |  | detail \| long \| all \| protocol tcp\|udp\|icmp \| port <n> \| address <ip> \| state up\|finin\|tcp_embryonic: detail, long, all, protocol, port, address, state |
| `show conn address <ip>` | F |  | Connections of one host |
| `show conn count` | F |  | How many connections there are |
| `show context` | F |  | Security contexts |
| `show control-plane host open-ports` | R, S |  | Ports the device listens on |
| `show controllers` | R, S, F |  | Interface controller status |
| `show controllers <name...>` | R, S, F |  | Interface controller status |
| `show controllers ethernet-controller <name...>` | S |  | Frames the port hardware counted |
| `show controllers utilization` | R, S, F |  | Load of every port |
| `show cpu` | F |  | How busy the firewall is |
| `show cpu detailed` | F |  | By core |
| `show cpu usage` | F |  | How busy the firewall is |
| `show crashinfo` | F |  | Whether the firewall ever crashed |
| `show crypto accelerator statistics` | F |  | Packets the crypto hardware worked on |
| `show crypto ca certificates` | F |  | Certificates of this device and their authorities |
| `show crypto ca crls` | F |  | Revocation lists that were fetched |
| `show crypto ca server` | F |  | State of the authority, waiting requests and issued certificates |
| `show crypto ca trustpoints` | F |  | Trustpoints and their certificates |
| `show crypto ikev1 sa` | F |  | IKEv1 negotiations with VPN peers |
| `show crypto ikev1 sa detail` | F |  | IKEv1 negotiations in full |
| `show crypto ikev1 stats` | F |  | IKEv1 negotiations since the start |
| `show crypto ikev2 proposal` | R |  | IKEv2 proposals |
| `show crypto ikev2 sa` | R, F |  | Negotiations with VPN peers |
| `show crypto ikev2 sa detail` | F |  | Negotiations with VPN peers in full |
| `show crypto ikev2 sa detailed` | R |  | IKEv2 sessions, with their tunnels |
| `show crypto ikev2 stats` | F |  | IKEv2 negotiations since the start |
| `show crypto ipsec profile` | R, F |  | Profiles of tunnel interfaces |
| `show crypto ipsec sa` | R, F |  | Tunnels and the traffic in them |
| `show crypto ipsec sa peer <ip>` | R, F |  | The tunnel with one peer |
| `show crypto ipsec stats` | F |  | Packets of all tunnels together |
| `show crypto ipsec transform-set` | R |  | Transform sets |
| `show crypto isakmp key` | R |  | Pre-shared keys |
| `show crypto isakmp policy` | R |  | Phase 1 policies |
| `show crypto isakmp sa` | R, F |  | Negotiations with VPN peers, both versions |
| `show crypto key mypubkey ecdsa` | R, S, F |  | Key pairs of this device |
| `show crypto key mypubkey rsa` | R, S, F |  | Show RSA public keys |
| `show crypto map` | R, F |  | Crypto maps and where they are used |
| `show crypto pki certificates` | R, S |  | Certificates of this device and their authorities |
| `show crypto pki crls` | R, S |  | Revocation lists that were fetched |
| `show crypto pki server` | R, S |  | State of the authority, waiting requests and issued certificates |
| `show crypto session` | R |  | Every peer in short |
| `show crypto session detail` | R |  | Every peer with its packet counters |
| `show curpriv` | F |  | Who you are and what you may do |
| `show current` | R, S, F |  | What counts now |
| `show debugging` | R, S, F |  | State of each debugging option |
| `show device-tracking database` | S |  | Addresses seen behind the ports |
| `show dhcp lease` | R, S, F |  | Addresses this device got by DHCP |
| `show dhcp server` | R, S, F |  | Servers this device got addresses from |
| `show dhcpd binding` | F |  | Leases |
| `show dhcpd state` | F |  | Interfaces that are served |
| `show dhcpd statistics` | F |  | Messages |
| `show dhcprelay state` | F |  | Interfaces that relay |
| `show dhcprelay statistics` | F |  | Servers in use |
| `show diag` | R, S, F |  | Hardware of the chassis |
| `show dmvpn` | R, S |  | DMVPN peers |
| `show dmvpn detail` | R, S |  | DMVPN peers and their IPsec sessions |
| `show dns` | F |  | Addresses behind the names in objects |
| `show dns-hosts` | F |  | Names the firewall has looked up |
| `show dot1x` | S |  | Whether 802.1X is on |
| `show dot1x all` | S |  | 802.1X on every port |
| `show dot1x all summary` | S |  | One line for each port |
| `show dot1x interface <name...>` | S |  | 802.1X on one port, [details] |
| `show dtp` | R, S, F |  | Trunk negotiation |
| `show dtp interface <name...>` | R, S, F |  | Trunk negotiation |
| `show eigrp <rest...>` | F |  | EIGRP |
| `show env all` | S |  | Temperature, fans and power supply |
| `show env fan` | R, S, F |  | The fan part of the environment |
| `show env power` | R, S, F |  | The power part of the environment |
| `show env temperature` | R, S, F |  | The temperature part of the environment |
| `show environment` | R, S, F |  | Temperature, fans and power supply |
| `show environment all` | R, S, F |  | Temperature, fans and power supply |
| `show environment fan` | R, S, F |  | The fan part of the environment |
| `show environment power` | R, S, F |  | The power part of the environment |
| `show environment temperature` | R, S, F |  | The temperature part of the environment |
| `show ephone` | R |  | Handsets |
| `show ephone registered` | R |  | Registered handsets |
| `show errdisable detect` | S |  | What shuts a port |
| `show errdisable flap-values` | S |  | How many flaps shut a port |
| `show errdisable recovery` | S |  | Err-disable recovery causes and timers |
| `show etherchannel` | R, S |  | Channel groups in short |
| `show etherchannel <n> detail` | R, S |  | One channel |
| `show etherchannel <n> summary` | R, S |  | One channel |
| `show etherchannel detail` | R, S |  | Detail of every channel group |
| `show etherchannel load-balance` | R, S |  | How frames are spread |
| `show etherchannel port-channel` | R, S |  | Port-channel information |
| `show etherchannel protocol` | R, S |  | Protocol of every channel group |
| `show etherchannel summary` | R, S |  | EtherChannels and their member ports |
| `show event manager environment` | R, S |  | Variables |
| `show event manager history events` | R, S |  | Applets that ran |
| `show event manager policy registered` | R, S |  | Applets |
| `show failover` | F |  | State of the firewall pair |
| `show failover history` | F |  | When the units changed roles, and why |
| `show failover interface` | F |  | The failover link and its addresses |
| `show failover state` | F |  | Both units in short |
| `show failover statistics` | F |  | What the active unit copies to the other one |
| `show file systems` | R, S, F |  | List filesystems |
| `show firewall` | F |  | Firewall mode |
| `show flash` | R, S, F |  | Files in flash |
| `show flash:` | R, S, F |  | Files in flash |
| `show flow exporter` | R, S |  | Flow exporters |
| `show flow exporter statistics` | R, S |  | What the exporters sent |
| `show flow interface` | R, S |  | Interfaces with a monitor |
| `show flow monitor` | R, S |  | Flow monitors |
| `show flow monitor <name> cache` | R, S |  | Flows a monitor holds |
| `show flow record` | R, S |  | Flow records |
| `show flowcontrol` | R, S |  | Pause frames on every port |
| `show glbp` | R, S |  | GLBP groups and forwarders in detail |
| `show glbp brief` | R, S |  | GLBP gateways and forwarders, one line each |
| `show history` | R, S, F |  | Display the session command history |
| `show hosts` | R, S, F |  | Name lookup settings, static hosts and the DNS cache |
| `show http` | F |  | Who may manage the firewall with HTTP |
| `show interface` | F |  | Every interface with its counters |
| `show interface <name>` | F |  | One interface, by its name or port |
| `show interface <name> detail` | F |  | One interface in full |
| `show interface <name> stats` | F |  | Only the traffic |
| `show interface ip brief` | F |  | Address and state of every interface |
| `show interfaces` | R, S, F |  | Interface status and configuration |
| `show interfaces <name>` | R, S, F |  | Interface state, load and output queue |
| `show interfaces <name> capabilities` | R, S, F |  | What the port supports |
| `show interfaces <name> counters` | R, S, F |  | Octets and packets of one port |
| `show interfaces <name> flowcontrol` | R, S, F |  | Pause frames on one port |
| `show interfaces <name> pruning` | S |  | VLANs pruned on one trunk |
| `show interfaces <name> stats` | R, S, F |  | Packets by switching path |
| `show interfaces <name> status` | S |  | State of one port |
| `show interfaces <name> switchport` | S |  | Switchport settings for one port |
| `show interfaces <name> transceiver` | R, S, F |  | Light levels of one module |
| `show interfaces <name> transceiver detail` | R, S, F |  | Light levels of one module |
| `show interfaces <name> trunk` | S |  | Trunking on one port |
| `show interfaces <type> <number>` | R, S, F |  | Interface state, load and output queue |
| `show interfaces <type> <number> pruning` | S |  | VLANs pruned on one trunk |
| `show interfaces <type> <number> status` | S |  | State of one port |
| `show interfaces <type> <number> trunk` | S |  | Trunking on one port |
| `show interfaces capabilities` | R, S, F |  | What each port supports |
| `show interfaces counters` | R, S, F |  | Octets and packets per port |
| `show interfaces counters errors` | R, S, F |  | Error counters per port |
| `show interfaces description` | R, S, F |  | Show interface description |
| `show interfaces stats` | R, S, F |  | Packets by switching path |
| `show interfaces status` | S |  | Port status, VLAN, speed and duplex |
| `show interfaces status err-disabled` | S |  | Err-disabled ports and why |
| `show interfaces summary` | R, S, F |  | One line per interface: queues and rates |
| `show interfaces switchport` | S |  | Switchport settings for every port |
| `show interfaces switchport backup` | S |  | FlexLink pairs |
| `show interfaces transceiver` | R, S, F |  | Light levels of every module |
| `show interfaces transceiver detail` | R, S, F |  | Temperature, voltage and light levels of the modules |
| `show interfaces trunk` | S |  | Trunk ports |
| `show inventory` | R, S, F |  | Show the physical inventory |
| `show ip` | F |  | Addresses of the named interfaces |
| `show ip access-lists` | R, S |  | Every IP ACL with match counters |
| `show ip access-lists <name>` | R, S |  | One IP ACL |
| `show ip address` | F |  | Addresses of the named interfaces |
| `show ip address <nameif>` | F |  | Address of one interface |
| `show ip arp` | R, S, F |  | ARP table |
| `show ip arp inspection` | S |  | DAI checks, VLANs and counters |
| `show ip arp inspection interfaces` | S |  | Trust state and rate limit per port |
| `show ip arp inspection statistics` | S |  | ARP messages passed and dropped |
| `show ip arp inspection vlan <list>` | S |  | DAI for some VLANs |
| `show ip arp vrf <vrf>` | R, S |  | ARP table, in a VRF |
| `show ip arp vrf <vrf> inspection` | R, S |  | DAI checks, VLANs and counters, in a VRF |
| `show ip arp vrf <vrf> inspection interfaces` | R, S |  | Trust state and rate limit per port, in a VRF |
| `show ip arp vrf <vrf> inspection statistics` | R, S |  | ARP messages passed and dropped, in a VRF |
| `show ip arp vrf <vrf> inspection vlan <list>` | R, S |  | DAI for some VLANs, in a VRF |
| `show ip as-path-access-list` | R, S, F |  | AS path filters |
| `show ip as-path-access-list <n>` | R, S, F |  | One AS path filter |
| `show ip bgp` | R, S, F |  | BGP table |
| `show ip bgp <network> <mask>` | R, S, F |  | One network, by mask |
| `show ip bgp <network> <mask> longer-prefixes` | R, S, F |  | A network and everything inside it |
| `show ip bgp <prefix>` | R, S, F |  | One network and every path to it |
| `show ip bgp cidr-only` | R, S, F |  | Routes that are not classful |
| `show ip bgp community` | R, S, F |  | Routes that carry communities |
| `show ip bgp community <values...>` | R, S, F |  | Routes with these communities |
| `show ip bgp dampening <what>` | R, S, F |  | parameters \| dampened-paths \| flap-statistics: parameters, dampened-paths, flap-statistics |
| `show ip bgp filter-list <n>` | R, S, F |  | Routes an AS path list permits |
| `show ip bgp neighbors` | R, S, F |  | Detailed information on TCP and BGP neighbor connections |
| `show ip bgp neighbors <ip>` | R, S, F |  | One neighbor |
| `show ip bgp neighbors <ip> advertised-routes` | R, S, F |  | Routes advertised to a neighbor |
| `show ip bgp neighbors <ip> received-routes` | R, S, F |  | Routes as received, before our policy |
| `show ip bgp neighbors <ip> routes` | R, S, F |  | Routes accepted from a neighbor |
| `show ip bgp paths` | R, S, F |  | AS paths in use |
| `show ip bgp peer-group` | R, S, F |  | BGP peer groups and their members |
| `show ip bgp prefix-list <name>` | R, S, F |  | Routes a prefix list permits |
| `show ip bgp regexp <regexp...>` | R, S, F |  | Routes whose AS path matches |
| `show ip bgp rib-failure` | R, S, F |  | Best paths the routing table did not take |
| `show ip bgp route-map <name>` | R, S, F |  | Routes a route map permits |
| `show ip bgp summary` | R, S, F |  | Summary of BGP neighbor status |
| `show ip bgp vpnv4 all` | R |  | VPN routes, by route distinguisher |
| `show ip bgp vpnv4 all labels` | R |  | Labels of the VPN routes |
| `show ip bgp vpnv4 all summary` | R |  | Summary of VPNv4 neighbors |
| `show ip bgp vpnv4 vrf <vrf>` | R, S |  | BGP table, in a VRF |
| `show ip bgp vpnv4 vrf <vrf> <network> <mask>` | R, S |  | One network, by mask, in a VRF |
| `show ip bgp vpnv4 vrf <vrf> <network> <mask> longer-prefixes` | R, S |  | A network and everything inside it, in a VRF |
| `show ip bgp vpnv4 vrf <vrf> <prefix>` | R, S |  | One network and every path to it, in a VRF |
| `show ip bgp vpnv4 vrf <vrf> cidr-only` | R, S |  | Routes that are not classful, in a VRF |
| `show ip bgp vpnv4 vrf <vrf> community` | R, S |  | Routes that carry communities, in a VRF |
| `show ip bgp vpnv4 vrf <vrf> community <values...>` | R, S |  | Routes with these communities, in a VRF |
| `show ip bgp vpnv4 vrf <vrf> dampening <what>` | R, S |  | parameters \| dampened-paths \| flap-statistics, in a VRF: parameters, dampened-paths, flap-statistics |
| `show ip bgp vpnv4 vrf <vrf> filter-list <n>` | R, S |  | Routes an AS path list permits, in a VRF |
| `show ip bgp vpnv4 vrf <vrf> neighbors` | R, S |  | Detailed information on TCP and BGP neighbor connections, in a VRF |
| `show ip bgp vpnv4 vrf <vrf> neighbors <ip>` | R, S |  | One neighbor, in a VRF |
| `show ip bgp vpnv4 vrf <vrf> neighbors <ip> advertised-routes` | R, S |  | Routes advertised to a neighbor, in a VRF |
| `show ip bgp vpnv4 vrf <vrf> neighbors <ip> received-routes` | R, S |  | Routes as received, before our policy, in a VRF |
| `show ip bgp vpnv4 vrf <vrf> neighbors <ip> routes` | R, S |  | Routes accepted from a neighbor, in a VRF |
| `show ip bgp vpnv4 vrf <vrf> paths` | R, S |  | AS paths in use, in a VRF |
| `show ip bgp vpnv4 vrf <vrf> prefix-list <name>` | R, S |  | Routes a prefix list permits, in a VRF |
| `show ip bgp vpnv4 vrf <vrf> regexp <regexp...>` | R, S |  | Routes whose AS path matches, in a VRF |
| `show ip bgp vpnv4 vrf <vrf> rib-failure` | R, S |  | Best paths the routing table did not take, in a VRF |
| `show ip bgp vpnv4 vrf <vrf> route-map <name>` | R, S |  | Routes a route map permits, in a VRF |
| `show ip bgp vpnv4 vrf <vrf> summary` | R, S |  | Summary of BGP neighbor status, in a VRF |
| `show ip bgp vpnv4 vrf <vrf> vpnv4 all` | R, S |  | VPN routes, by route distinguisher, in a VRF |
| `show ip bgp vpnv4 vrf <vrf> vpnv4 all labels` | R, S |  | Labels of the VPN routes, in a VRF |
| `show ip bgp vpnv4 vrf <vrf> vpnv4 all summary` | R, S |  | Summary of VPNv4 neighbors, in a VRF |
| `show ip cache flow` | R, S, F |  | Flows in the cache |
| `show ip cache verbose flow` | R, S, F |  | Flows in the cache |
| `show ip cef` | R, S, F |  | Cisco Express Forwarding table |
| `show ip cef <network-address>` | R, S, F |  | How packets to one address are forwarded |
| `show ip cef detail` | R, S, F |  | Forwarding table with what each prefix resolves to |
| `show ip cef exact-route <src> <dst>` | R, S, F |  | The path one flow takes |
| `show ip cef vrf <vrf>` | R, S |  | Cisco Express Forwarding table, in a VRF |
| `show ip cef vrf <vrf> <network-address>` | R, S |  | How packets to one address are forwarded, in a VRF |
| `show ip cef vrf <vrf> detail` | R, S |  | Forwarding table with what each prefix resolves to, in a VRF |
| `show ip cef vrf <vrf> exact-route <src> <dst>` | R, S |  | The path one flow takes, in a VRF |
| `show ip community-list` | R, S, F |  | Community lists |
| `show ip default-gateway` | S |  | Where the switch itself sends its packets |
| `show ip device tracking all` | S |  | Addresses seen behind the ports |
| `show ip dhcp binding` | R, S, F |  | Addresses leased by this DHCP server |
| `show ip dhcp binding vrf <vrf>` | R, S |  | Addresses leased by this DHCP server, in a VRF |
| `show ip dhcp conflict` | R, S, F |  | Address conflicts found by the server |
| `show ip dhcp database` | R, S, F |  | Database agents of the DHCP server |
| `show ip dhcp pool` | R, S, F |  | DHCP pools and their usage |
| `show ip dhcp server statistics` | R, S, F |  | Messages and bindings |
| `show ip dhcp snooping` | S |  | DHCP snooping state and trusted ports |
| `show ip dhcp snooping binding` | S |  | Leases DHCP snooping has seen |
| `show ip dhcp snooping database` | S |  | Where the bindings are kept |
| `show ip dhcp snooping statistics` | S |  | DHCP messages passed and dropped |
| `show ip eigrp interfaces` | R, S, F |  | EIGRP interfaces |
| `show ip eigrp neighbors` | R, S, F |  | EIGRP neighbors |
| `show ip eigrp neighbors detail` | R, S, F |  | EIGRP neighbors, with stub information |
| `show ip eigrp topology` | R, S, F |  | Topology table: successors and feasible successors |
| `show ip eigrp topology <prefix>` | R, S, F |  | One route, as 10.0.0.0/24 |
| `show ip eigrp topology all-links` | R, S, F |  | Every path, loop-free or not |
| `show ip eigrp traffic` | R, S, F |  | Packets sent and received |
| `show ip eigrp vrf <vrf> interfaces` | R, S |  | EIGRP interfaces, in a VRF |
| `show ip eigrp vrf <vrf> neighbors` | R, S |  | EIGRP neighbors, in a VRF |
| `show ip eigrp vrf <vrf> neighbors detail` | R, S |  | EIGRP neighbors, with stub information, in a VRF |
| `show ip eigrp vrf <vrf> topology` | R, S |  | Topology table: successors and feasible successors, in a VRF |
| `show ip eigrp vrf <vrf> topology <prefix>` | R, S |  | One route, as 10.0.0.0/24, in a VRF |
| `show ip eigrp vrf <vrf> topology all-links` | R, S |  | Every path, loop-free or not, in a VRF |
| `show ip eigrp vrf <vrf> traffic` | R, S |  | Packets sent and received, in a VRF |
| `show ip flow cache` | R, S |  | Flows in the cache |
| `show ip flow export` | R, S |  | What was sent to collectors |
| `show ip flow interface` | R, S |  | Interfaces that count flows |
| `show ip flow top-talkers` | R, S |  | The busiest flows |
| `show ip http server all` | R, S |  | The web server in full |
| `show ip http server status` | R, S |  | The built-in web server |
| `show ip igmp groups` | R, S |  | Groups the hosts joined |
| `show ip igmp groups <group>` | R, S |  | One group |
| `show ip igmp groups detail` | R, S |  | With the sources they asked for |
| `show ip igmp interface` | R, S |  | IGMP settings, querier and designated router |
| `show ip igmp interface <name...>` | R, S |  | One interface |
| `show ip igmp snooping` | S |  | IGMP snooping settings |
| `show ip igmp snooping groups` | S |  | Groups and their ports |
| `show ip igmp snooping groups vlan <id>` | S |  | Groups of one VLAN |
| `show ip igmp snooping mrouter` | S |  | Ports with a multicast router |
| `show ip igmp snooping querier` | S |  | Who asks in each VLAN |
| `show ip igmp snooping vlan <id>` | S |  | Settings of one VLAN |
| `show ip igmp vrf <vrf> groups` | R, S |  | Groups the hosts joined, in a VRF |
| `show ip igmp vrf <vrf> groups <group>` | R, S |  | One group, in a VRF |
| `show ip igmp vrf <vrf> groups detail` | R, S |  | With the sources they asked for, in a VRF |
| `show ip igmp vrf <vrf> interface` | R, S |  | IGMP settings, querier and designated router, in a VRF |
| `show ip igmp vrf <vrf> interface <name...>` | R, S |  | One interface, in a VRF |
| `show ip interface` | R, S, F |  | IP settings of every interface |
| `show ip interface <name...>` | R, S, F |  | brief \| <interface>: IP settings, ACLs and NAT: brief |
| `show ip local policy` | R, S |  | Policy routing of our own packets |
| `show ip local pool` | R, F |  | Address pools and who has which address |
| `show ip mroute` | R, S |  | Multicast routing table |
| `show ip mroute <group>` | R, S |  | One group |
| `show ip mroute count` | R, S |  | Packets per source and group |
| `show ip mroute vrf <vrf>` | R, S |  | Multicast routing table, in a VRF |
| `show ip mroute vrf <vrf> <group>` | R, S |  | One group, in a VRF |
| `show ip mroute vrf <vrf> count` | R, S |  | Packets per source and group, in a VRF |
| `show ip msdp count` | R, S |  | Sources by peer |
| `show ip msdp peer` | R, S |  | MSDP peers in full |
| `show ip msdp peer <peer>` | R, S |  | One peer |
| `show ip msdp sa-cache` | R, S |  | Sources other rendezvous points told us of |
| `show ip msdp sa-cache <address>` | R, S |  | One group or source |
| `show ip msdp summary` | R, S |  | MSDP peers |
| `show ip nat statistics` | R, S |  | NAT counters and pools |
| `show ip nat translations` | R, S |  | NAT translation table |
| `show ip nat translations <proto>` | R, S |  | Translations of one protocol: icmp, tcp, udp, verbose |
| `show ip nat translations inside <ip>` | R, S |  | Translations of one inside host |
| `show ip nat translations vrf <vrf>` | R, S |  | NAT translation table, in a VRF |
| `show ip nhrp` | R, S |  | NHRP cache |
| `show ip nhrp brief` | R, S |  | NHRP cache, one line each |
| `show ip nhrp multicast` | R, S |  | Where multicast goes |
| `show ip nhrp nhs` | R, S |  | Next hop servers |
| `show ip nhrp nhs detail` | R, S |  | Next hop servers, with counters |
| `show ip nhrp shortcut` | R, S |  | Destinations reached directly (phase 3) |
| `show ip nhrp traffic` | R, S |  | NHRP messages |
| `show ip ospf` | R, S, F |  | OSPF process summary |
| `show ip ospf <seq>` | R, S, F |  | One process |
| `show ip ospf <seq> <rest...>` | R, S, F |  | Any of these outputs for one process |
| `show ip ospf border-routers` | R, S, F |  | Border and boundary router information |
| `show ip ospf database` | R, S, F |  | Link-state database |
| `show ip ospf database <type> <id...>` | R, S, F |  | One link state ID, or self-originate, or adv-router <id>: self-originate, adv-router |
| `show ip ospf database asbr-summary` | R, S, F |  | ASBR summary link states |
| `show ip ospf database database-summary` | R, S, F |  | How many LSAs of each type |
| `show ip ospf database external` | R, S, F |  | External link states |
| `show ip ospf database network` | R, S, F |  | Network link states |
| `show ip ospf database nssa-external` | R, S, F |  | NSSA external link states |
| `show ip ospf database router` | R, S, F |  | Router link states |
| `show ip ospf database self-originate` | R, S, F |  | What this router says itself |
| `show ip ospf database summary` | R, S, F |  | Network summary link states |
| `show ip ospf events` | R, S, F |  | What OSPF did lately, newest first |
| `show ip ospf interface` | R, S, F |  | OSPF settings per interface |
| `show ip ospf interface <name...>` | R, S, F |  | brief \| <interface>: brief |
| `show ip ospf interface brief` | R, S, F |  | Summary of OSPF interfaces |
| `show ip ospf neighbor` | R, S, F |  | OSPF neighbors and adjacency state |
| `show ip ospf neighbor <which...>` | R, S, F |  | A neighbor by its router ID, or the neighbors of an interface |
| `show ip ospf neighbor detail` | R, S, F |  | Detail of all neighbors |
| `show ip ospf rib` | R, S, F |  | Routes OSPF calculated |
| `show ip ospf statistics` | R, S, F |  | How often routes were calculated |
| `show ip ospf summary-address` | R, S, F |  | Summaries of redistributed routes |
| `show ip ospf traffic` | R, S, F |  | OSPF packets sent, received and refused |
| `show ip ospf virtual-links` | R, S, F |  | Virtual links and their state |
| `show ip pim bsr-router` | R, S |  | The bootstrap router |
| `show ip pim interface` | R, S |  | Interfaces that run PIM |
| `show ip pim neighbor` | R, S |  | PIM neighbors |
| `show ip pim rp` | R, S |  | Rendezvous points in use |
| `show ip pim rp mapping` | R, S |  | Which rendezvous point serves which groups |
| `show ip pim vrf <vrf> bsr-router` | R, S |  | The bootstrap router, in a VRF |
| `show ip pim vrf <vrf> interface` | R, S |  | Interfaces that run PIM, in a VRF |
| `show ip pim vrf <vrf> neighbor` | R, S |  | PIM neighbors, in a VRF |
| `show ip pim vrf <vrf> rp` | R, S |  | Rendezvous points in use, in a VRF |
| `show ip pim vrf <vrf> rp mapping` | R, S |  | Which rendezvous point serves which groups, in a VRF |
| `show ip policy` | R, S |  | Interfaces with policy routing |
| `show ip prefix-list` | R, S, F |  | List ip prefix lists |
| `show ip prefix-list <name>` | R, S, F |  | One prefix list |
| `show ip prefix-list <name> <prefix>` | R, S, F |  | What a prefix list says about a prefix |
| `show ip protocols` | R, S, F |  | IP routing protocol process parameters and statistics |
| `show ip protocols vrf <vrf>` | R, S |  | IP routing protocol process parameters and statistics, in a VRF |
| `show ip redirects` | S |  | Default gateway and redirects received |
| `show ip rip database` | R, S, F |  | RIP routing database |
| `show ip rip database vrf <vrf>` | R, S |  | RIP routing database, in a VRF |
| `show ip route` | R, S, F |  | IP routing table |
| `show ip route <filter>` | R, S, F |  | connected \| static \| rip \| eigrp \| ospf \| isis \| bgp \| <address>: connected, static, rip, eigrp, ospf, isis, bgp |
| `show ip route <network-address> <mask>` | R, S, F |  | One network of the table |
| `show ip route <network-address> <mask> longer-prefixes` | R, S, F |  | Routes inside a network |
| `show ip route summary` | R, S, F |  | Summary of all routes |
| `show ip route vrf <vrf>` | R, S |  | IP routing table, in a VRF |
| `show ip route vrf <vrf> <filter>` | R, S |  | connected \| static \| rip \| eigrp \| ospf \| isis \| bgp \| <address>, in a VRF: connected, static, rip, eigrp, ospf, isis, bgp |
| `show ip route vrf <vrf> <network-address> <mask>` | R, S |  | One network of the table, in a VRF |
| `show ip route vrf <vrf> <network-address> <mask> longer-prefixes` | R, S |  | Routes inside a network, in a VRF |
| `show ip route vrf <vrf> summary` | R, S |  | Summary of all routes, in a VRF |
| `show ip rpf <ip>` | R, S |  | Where packets from an address should come in |
| `show ip rpf vrf <vrf> <ip>` | R, S |  | Where packets from an address should come in, in a VRF |
| `show ip sla configuration` | R, S |  | How the probes are set up |
| `show ip sla responder` | R, S |  | Whether this router answers operations |
| `show ip sla statistics` | R, S |  | What the probes measured |
| `show ip sla statistics <1-2147483647>` | R, S |  | What one probe measured |
| `show ip sla summary` | R, S |  | One line for each probe |
| `show ip sockets` | R, S, F |  | Protocols the device listens for |
| `show ip source binding` | S |  | DHCP snooping and static bindings |
| `show ip ssh` | R, S, F |  | SSH server state and version |
| `show ip traffic` | R, S, F |  | IP protocol statistics |
| `show ip verify source` | S |  | IP Source Guard filters per port |
| `show ip verify source interface <name...>` | S |  | Reverse path check on one interface |
| `show ip verify statistics` | F |  | Packets dropped by the reverse-path check |
| `show ip vrf` | R, S |  | VRFs and their interfaces |
| `show ip vrf detail` | R, S |  | VRFs with route targets |
| `show ip vrf interfaces` | R, S |  | Interfaces in VRFs |
| `show ips` | F |  | Signatures, hits and the latest attacks |
| `show ipv6 access-list` | R, S, F |  | Access lists with IPv6 rules |
| `show ipv6 access-list <name>` | R, S |  | One IPv6 access list |
| `show ipv6 dhcp binding` | R, S |  | Addresses and prefixes given to clients |
| `show ipv6 dhcp guard policy` | S |  | DHCPv6 guard policies |
| `show ipv6 dhcp interface` | R, S |  | DHCPv6 role of each interface |
| `show ipv6 dhcp pool` | R, S |  | DHCPv6 pools |
| `show ipv6 eigrp interfaces` | R, S |  | EIGRP for IPv6: interfaces |
| `show ipv6 eigrp neighbors` | R, S |  | EIGRP for IPv6: neighbors |
| `show ipv6 eigrp topology` | R, S |  | EIGRP for IPv6: topology |
| `show ipv6 eigrp traffic` | R, S |  | EIGRP for IPv6: traffic |
| `show ipv6 general-prefix` | R, S |  | Prefixes delegated to this router |
| `show ipv6 interface` | R, S, F |  | IPv6 addresses and groups of every IPv6 interface |
| `show ipv6 interface <name...>` | R, S, F |  | brief \| <interface>: IPv6 addresses and groups: brief |
| `show ipv6 local pool` | F |  | IPv6 address pools and who has which address |
| `show ipv6 mld groups` | R, S |  | Groups the hosts joined |
| `show ipv6 mld groups <group>` | R, S |  | One group |
| `show ipv6 mld groups detail` | R, S |  | With the sources they asked for |
| `show ipv6 mld interface` | R, S |  | MLD settings and querier |
| `show ipv6 mld interface <name...>` | R, S |  | One interface |
| `show ipv6 mld snooping` | S |  | MLD snooping settings |
| `show ipv6 mld snooping address` | S |  | IPv6 groups and their ports |
| `show ipv6 mld snooping mrouter` | S |  | Ports with an IPv6 multicast router |
| `show ipv6 mroute` | R, S |  | IPv6 multicast routing table |
| `show ipv6 mroute <group>` | R, S |  | One group |
| `show ipv6 nd raguard policy` | S |  | RA guard policies and where they are attached |
| `show ipv6 nd raguard policy <name>` | S |  | One RA guard policy |
| `show ipv6 neighbors` | R, S, F |  | IPv6 neighbor cache (the ARP of IPv6) |
| `show ipv6 neighbors vrf <vrf>` | R, S |  | IPv6 neighbor cache (the ARP of IPv6), in a VRF |
| `show ipv6 ospf` | R, S, F |  | OSPFv3 process summary |
| `show ipv6 ospf database` | R, S, F |  | Link-state database |
| `show ipv6 ospf interface` | R, S, F |  | OSPFv3 settings per interface |
| `show ipv6 ospf interface <name...>` | R, S, F |  | brief \| <interface>: brief |
| `show ipv6 ospf neighbor` | R, S, F |  | OSPFv3 neighbors and adjacency state |
| `show ipv6 pim bsr election` | R, S |  | The bootstrap router |
| `show ipv6 pim group-map` | R, S |  | Which rendezvous point serves which groups |
| `show ipv6 pim group-map <group>` | R, S |  | The rendezvous point of one group |
| `show ipv6 pim interface` | R, S |  | Interfaces that run PIM |
| `show ipv6 pim neighbor` | R, S |  | PIM neighbors |
| `show ipv6 pim range-list` | R, S |  | Group ranges and their mode |
| `show ipv6 prefix-list` | R, S, F |  | List ipv6 prefix lists |
| `show ipv6 protocols` | R, S, F |  | IPv6 routing protocols |
| `show ipv6 rip` | R, S |  | RIPng processes |
| `show ipv6 rip database` | R, S |  | RIPng routes |
| `show ipv6 route` | R, S, F |  | IPv6 routing table |
| `show ipv6 route <filter>` | R, S, F |  | connected \| static \| local \| ospf \| eigrp \| rip \| isis \| bgp, or an address: connected, static, local, ospf, eigrp, rip, isis, bgp |
| `show ipv6 route summary` | R, S, F |  | Number of IPv6 routes by source |
| `show ipv6 route vrf <vrf>` | R, S |  | IPv6 routing table, in a VRF |
| `show ipv6 route vrf <vrf> <filter>` | R, S |  | connected \| static \| local \| ospf \| eigrp \| rip \| isis \| bgp, or an address, in a VRF: connected, static, local, ospf, eigrp, rip, isis, bgp |
| `show ipv6 route vrf <vrf> summary` | R, S |  | Number of IPv6 routes by source, in a VRF |
| `show ipv6 routers` | R, S, F |  | Routers heard on the links |
| `show ipv6 rpf <ipv6>` | R, S |  | Where packets from an address should come in |
| `show ipv6 traffic` | R, S, F |  | IPv6 and ICMPv6 packets |
| `show isis database` | R, S |  | Link state database |
| `show isis database <lsp-id>` | R, S |  | One link state packet, as R1.00-00 |
| `show isis database detail` | R, S |  | With what is in every link state packet |
| `show isis database level-1` | R, S |  | Level 1 only |
| `show isis database level-1 detail` | R, S |  | Level 1, in full |
| `show isis database level-2` | R, S |  | Level 2 only |
| `show isis database level-2 detail` | R, S |  | Level 2, in full |
| `show isis database verbose` | R, S |  | With what is in every link state packet |
| `show isis hostname` | R, S |  | Names behind the system IDs |
| `show isis ipv6 topology` | R, S |  | Shortest paths for IPv6 |
| `show isis neighbors` | R, S |  | IS-IS adjacencies |
| `show isis neighbors detail` | R, S |  | With areas and addresses |
| `show isis spf-log` | R, S |  | Shortest path runs |
| `show isis topology` | R, S |  | Shortest paths to every router |
| `show key chain` | R, S, F |  | Key chains |
| `show kron schedule` | R, S |  | When jobs run next |
| `show lacp counters` | R, S, F |  | LACP frames per port |
| `show lacp internal` | R, S, F |  | Our side of every LACP port |
| `show lacp neighbor` | R, S, F |  | The device at the other end of each member |
| `show lacp sys-id` | R, S, F |  | Our LACP system identifier |
| `show license` | R, S, F |  | Show license information |
| `show license all` | R, S, F |  | Every license in full |
| `show license summary` | R, S, F |  | License information |
| `show license udi` | R, S, F |  | Product and serial number for licensing |
| `show line` | R, S, F |  | TTY line information |
| `show line <line...>` | R, S, F |  | One line, by number or as vty 0, console 0; or several: vty 0 4: aux, console, vty |
| `show link state group` | S |  | Link-state groups |
| `show lldp` | R, S, F |  | LLDP timers and state |
| `show lldp interface` | R, S, F |  | What each interface sends and receives |
| `show lldp interface <name...>` | R, S, F |  | LLDP on one interface |
| `show lldp neighbors` | R, S, F |  | Directly connected LLDP devices |
| `show lldp neighbors detail` | R, S, F |  | LLDP neighbors with addresses and capabilities |
| `show lldp traffic` | R, S, F |  | LLDP frames sent and received |
| `show local-host` | F |  | Hosts with connections, by interface |
| `show local-host <ip>` | F |  | One host and its connections |
| `show logging` | R, S, F |  | Show the contents of logging buffers |
| `show logging history` | R, S, F |  | Messages kept for SNMP |
| `show logging message` | F |  | Messages that are off or have another severity |
| `show logging message list <name>` | F |  | Messages in the log that belong to a set |
| `show logging setting` | F |  | Where messages go |
| `show login` | R, S |  | Login protection |
| `show login failures` | R, S |  | Failed logins |
| `show mab all` | S |  | MAC authentication bypass on every port |
| `show mab interface <name...>` | S |  | MAC authentication bypass on one port |
| `show mac access-group` | S |  | MAC filters on the ports |
| `show mac access-lists` | S |  | MAC access lists |
| `show mac address-table` | S |  | MAC address table |
| `show mac address-table address <mac>` | S |  | Look up one MAC address |
| `show mac address-table aging-time` | S |  | How long addresses are kept |
| `show mac address-table count` | S |  | Number of MAC addresses per VLAN |
| `show mac address-table dynamic` | S |  | Dynamic MAC address entries |
| `show mac address-table interface <name...>` | S |  | MAC entries learned on one interface |
| `show mac address-table static` | S |  | Static MAC address entries |
| `show mac address-table vlan <vlan>` | S |  | MAC entries in one VLAN |
| `show mac-address-table` | S |  | The MAC address table (older spelling) |
| `show mac-address-table <rest...>` | S |  | The MAC address table (older spelling) |
| `show memory` | R, S, F |  | Free and used memory |
| `show memory detail` | F |  | Free and used memory |
| `show memory statistics` | R, S, F |  | Memory pool statistics |
| `show memory summary` | R, S, F |  | Memory statistics |
| `show mls qos` | S |  | Whether QoS is enabled |
| `show mls qos interface` | S |  | Trust state of every port |
| `show mls qos interface <name...>` | S |  | Trust state of one port |
| `show mls qos maps` | S |  | How CoS, DSCP and precedence translate |
| `show mode` | F |  | One context or several |
| `show module` | F |  | Hardware modules |
| `show monitor` | S |  | SPAN session information |
| `show monitor capture` | S |  | Packet captures |
| `show monitor capture <name>` | S |  | One packet capture |
| `show monitor capture <name> buffer` | S |  | Captured packets, one line each |
| `show monitor capture <name> buffer brief` | S |  | Captured packets, one line each |
| `show monitor capture <name> buffer detailed` | S |  | Captured packets, field by field |
| `show monitor session <id>` | S |  | One SPAN session |
| `show monitor session all` | S |  | Every SPAN session |
| `show mpls forwarding-table` | R |  | What happens to each incoming label |
| `show mpls forwarding-table vrf <vrf>` | R |  | Labels of the routes of a VRF |
| `show mpls interfaces` | R |  | Interfaces with MPLS |
| `show mpls ldp bindings` | R |  | Labels: ours, and those of each neighbor |
| `show mpls ldp discovery` | R |  | LDP hellos by interface |
| `show mpls ldp neighbor` | R |  | LDP sessions |
| `show nameif` | F |  | Interface names and security levels |
| `show nat` | F |  | NAT rules and how often they were used |
| `show nat detail` | F |  | NAT rules with the addresses behind the names |
| `show nat pool` | F |  | Ports in use on every address used for port translation |
| `show netconf-yang sessions` | R, S, F |  | Open NETCONF sessions and datastore locks |
| `show netconf-yang status` | R, S, F |  | Whether NETCONF runs, and on which port |
| `show ntp associations` | R, S, F |  | NTP servers and their state |
| `show ntp associations detail` | R, S, F |  | Each NTP server in full |
| `show ntp authentication-keys` | R, S, F |  | Keys, and which are trusted |
| `show ntp information` | R, S, F |  | The NTP program |
| `show ntp packets` | R, S, F |  | NTP packets received |
| `show ntp status` | R, S, F |  | NTP synchronization and stratum |
| `show object-group` | R, S, F |  | Object groups |
| `show object-group <name>` | R, S, F |  | One object group |
| `show ospf` | F |  | OSPF |
| `show ospf <rest...>` | F |  | OSPF |
| `show ospfv3 database` | R, S, F |  | OSPFv3 link-state database |
| `show ospfv3 interface` | R, S, F |  | OSPFv3 settings per interface |
| `show ospfv3 neighbor` | R, S, F |  | OSPFv3 neighbors |
| `show pagp internal` | S |  | Our side of every PAgP port |
| `show pagp neighbor` | S |  | Partners heard over PAgP |
| `show parameter-map type inspect` | R |  | Timeouts and limits |
| `show parameter-map type inspect <name>` | R |  | One parameter map |
| `show parser view` | R, S |  | The view of this session |
| `show parser view all` | R, S |  | Every view |
| `show pending` | R, S, F |  | What will count after exit |
| `show perfmon` | F |  | Connections and inspections per second |
| `show platform software yang-management process` | R, S, F |  | State of the model-driven programmability processes |
| `show platform tcam utilization` | R, S, F |  | How full the hardware tables are |
| `show policy-firewall sessions` | R |  | Sessions of the zone policy |
| `show policy-firewall stats` | R |  | Session counts and drops outside any policy |
| `show policy-map` | R, S |  | Policy maps and their actions |
| `show policy-map <name>` | R, S |  | One policy map |
| `show policy-map control-plane` | R, S |  | What the control plane policy did |
| `show policy-map control-plane input` | R, S |  | What the control plane policy did |
| `show policy-map interface` | R, S |  | Service policies with per-class counters |
| `show policy-map interface <name...>` | R, S |  | One interface: per-class counters |
| `show policy-map type inspect` | R |  | Policy maps of the zone policy |
| `show policy-map type inspect <name>` | R |  | Policy maps of the zone policy |
| `show policy-map type inspect zone-pair` | R |  | What the zone policy did, with its sessions |
| `show policy-map type inspect zone-pair <name>` | R |  | One zone pair |
| `show policy-map type inspect zone-pair <name> sessions` | R |  | Only the sessions of one zone pair |
| `show policy-map type inspect zone-pair sessions` | R |  | Only the sessions |
| `show policy-route` | F |  | Interfaces with policy routing |
| `show port-channel` | F |  | Port-channels, their members and which ones carry traffic |
| `show port-channel summary` | F |  | Port-channels, their members and which ones carry traffic |
| `show port-security` | S |  | Port security on every port |
| `show port-security address` | S |  | Secure MAC addresses |
| `show port-security interface <name>` | S |  | Port security on one port |
| `show power inline` | S |  | Inline power (PoE) status |
| `show power inline <name>` | S |  | Power of one port |
| `show power inline <name> detail` | S |  | Power of one port |
| `show power inline consumption` | S |  | Power planned per device |
| `show ppp all` | R |  | PPP links: how far each one got, and who is at the far end |
| `show ppp multilink` | R |  | Bundles of PPP links |
| `show pppoe session` | R |  | PPPoE sessions, as client and as server |
| `show pppoe statistics` | R |  | PPPoE packets by type |
| `show prefix-list` | F |  | Prefix lists |
| `show prefix-list <rest...>` | F |  | Prefix lists |
| `show priority-queue statistics` | F |  | Packets sent first |
| `show private-vlan` | S |  | Primary and secondary VLANs |
| `show privilege` | R, S, F |  | Show current privilege level |
| `show processes` | R, S, F |  | Active process statistics |
| `show processes cpu` | R, S, F |  | Show CPU use per process |
| `show processes cpu history` | R, S, F |  | CPU use over the last minute, hour and three days |
| `show processes cpu sorted` | R, S, F |  | Show CPU use per process, busiest first |
| `show processes memory` | R, S, F |  | Memory each process holds |
| `show processes memory sorted` | R, S, F |  | Memory per process, largest first |
| `show protocols` | R, S, F |  | Active network routing protocols |
| `show radius statistics` | R, S, F |  | RADIUS packets of all servers |
| `show redundancy` | R, S |  | Active and standby supervisor |
| `show redundancy states` | R, S |  | Redundancy state in short |
| `show reload` | R, S, F |  | Scheduled reload information |
| `show resource usage` | F |  | Connections, translations and users against their limits |
| `show route` | F |  | Routing table with interface names |
| `show route <what>` | F |  | static \| connected \| ospf \| bgp \| eigrp \| rip \| summary \| <nameif> \| <address>: part of the routing table: static, connected, ospf, bgp, eigrp, rip |
| `show route-map` | R, S, F |  | Route map information |
| `show route-map <name>` | R, S, F |  | One route map |
| `show running-config` | R, S, F |  | Current operating configuration |
| `show running-config <section...>` | F |  | Part of the configuration: access-list, object, nat, crypto, failover ... |
| `show running-config aaa` | R, S |  | The aaa part of the running configuration |
| `show running-config access-list` | R, S |  | The ip access-list part of the running configuration |
| `show running-config all` | R, S, F |  | The configuration |
| `show running-config all <section...>` | F |  | Part of the configuration |
| `show running-config class-map` | R, S |  | The class-map part of the running configuration |
| `show running-config http` | F |  | Who may use the graphical manager |
| `show running-config interface <name...>` | R, S, F |  | Show running-config for one interface |
| `show running-config linenum` | R, S, F |  | The configuration with line numbers |
| `show running-config names` | F |  | Names of addresses |
| `show running-config policy-map` | R, S |  | The policy-map part of the running configuration |
| `show running-config route-map` | R, S |  | The route-map part of the running configuration |
| `show running-config router` | R, S |  | The router part of the running configuration |
| `show running-config timeout` | F |  | Timeouts |
| `show running-config vlan` | R, S |  | The vlan part of the running configuration |
| `show running-config vrf` | R, S |  | The vrf part of the running configuration |
| `show sandbox` | F |  | Files the sandbox has seen and what it thinks of them |
| `show sandbox report <file>` | F |  | What a file did on the computer of the sandbox, step by step |
| `show sdm prefer` | S |  | The template in use |
| `show service-policy` | F |  | Inspection counters, limits and policing |
| `show service-policy flow <flow...>` | F |  | tcp host <ip> host <ip> eq <port>: which classes a flow falls in |
| `show service-policy inspect <protocol>` | F |  | Counters of one inspection |
| `show service-policy interface <nameif>` | F |  | The policy of one interface |
| `show service-policy police` | F |  | Policed classes |
| `show sessions` | R, S, F |  | Telnet and SSH connections opened from here |
| `show shun` | F |  | Hosts that are shunned |
| `show sla monitor configuration` | F |  | How the probes are set up |
| `show sla monitor operational-state` | F |  | What the probes measured |
| `show snmp` | R, S, F |  | SNMP agent counters |
| `show snmp community` | R, S, F |  | Communities and their access |
| `show snmp engineID` | R, S, F |  | SNMP engine identifier |
| `show snmp group` | R, S, F |  | SNMPv3 groups |
| `show snmp host` | R, S, F |  | Where traps are sent |
| `show snmp user` | R, S, F |  | SNMPv3 users |
| `show snmp view` | R, S, F |  | SNMP views |
| `show snmp-server group` | F |  | SNMPv3 groups |
| `show snmp-server host` | F |  | Where traps are sent |
| `show snmp-server statistics` | F |  | SNMP agent counters |
| `show snmp-server user` | F |  | SNMPv3 users |
| `show spanning-tree` | S |  | Spanning tree state for every VLAN |
| `show spanning-tree active` | S |  | Spanning tree on the ports that are up |
| `show spanning-tree backbonefast` | S |  | Whether backbonefast is on |
| `show spanning-tree blockedports` | S |  | Blocked ports of each VLAN |
| `show spanning-tree bridge` | S |  | Our bridge ID in every tree |
| `show spanning-tree detail` | S |  | Detailed information |
| `show spanning-tree inconsistentports` | S |  | Ports a guard has blocked |
| `show spanning-tree interface <name>` | S |  | Spanning tree on one port |
| `show spanning-tree interface <name> detail` | S |  | Detailed information |
| `show spanning-tree interface <name> portfast` | S |  | Whether the port is an edge port |
| `show spanning-tree mst` | S |  | Every MST instance |
| `show spanning-tree mst <n>` | S |  | One MST instance |
| `show spanning-tree mst configuration` | S |  | Region name, revision and instances |
| `show spanning-tree mst configuration digest` | S |  | With the digest neighbors compare |
| `show spanning-tree pathcost method` | S |  | Short or long path costs |
| `show spanning-tree root` | S |  | Root bridge of each VLAN |
| `show spanning-tree summary` | S |  | Mode, root bridge and port counts |
| `show spanning-tree summary totals` | S |  | Settings and totals only |
| `show spanning-tree uplinkfast` | S |  | Whether uplinkfast is on |
| `show spanning-tree vlan <id>` | S |  | Spanning tree for one VLAN |
| `show spanning-tree vlan <id> detail` | S |  | One VLAN in detail |
| `show ssh` | R, S, F |  | Who may manage the firewall with SSH |
| `show ssh sessions` | F |  | Who is logged in |
| `show ssl-policy` | F |  | Policies for HTTPS and how many sessions they met |
| `show standby` | R, S |  | HSRP groups in detail |
| `show standby all` | R, S |  | HSRP groups in detail |
| `show standby brief` | R, S |  | One line per HSRP group |
| `show startup-config` | R, S, F |  | The saved configuration |
| `show startup-config all` | F |  | The saved configuration |
| `show storm-control` | S |  | Storm-control thresholds and state (broadcast) |
| `show storm-control <args...>` | S |  | [interface] [broadcast \| multicast \| unicast] |
| `show switch` | R, S |  | Members of the switch stack |
| `show switch <1-9>` | R, S |  | One member of the stack |
| `show switch detail` | R, S |  | Members, stack ports and neighbors |
| `show switch neighbors` | R, S |  | Which member each stack port reaches |
| `show switch stack-ports` | R, S |  | State of the stack ports |
| `show switch stack-ports summary` | R, S |  | State of the stack ports and cables |
| `show switch stack-ring speed` | R, S |  | Speed of the stack ring, and whether it is closed |
| `show system mtu` | S |  | Largest frames |
| `show tacacs` | R, S, F |  | TACACS+ servers and their counters |
| `show tcp` | R, S, F |  | TCP connections in full |
| `show tcp brief` | R, S, F |  | TCP connections: local and foreign address and state |
| `show tcp brief all` | R, S, F |  | TCP connections, plus the ports listening |
| `show tech-support` | R, S, F |  | Everything support asks for |
| `show telephony-service` | R |  | CME configuration |
| `show telnet` | F |  | Who may manage the firewall with TELNET |
| `show terminal` | R, S, F |  | Display terminal configuration parameters |
| `show threat-detection rate` | F |  | Refused packets per second, by reason |
| `show threat-detection scanning-threat` | F |  | Hosts caught scanning |
| `show threat-detection shun` | F |  | Scanners shut out |
| `show threat-detection statistics top` | F |  | Rules and hosts with the most traffic |
| `show time-range` | R, S, F |  | Time ranges, and whether they apply now |
| `show time-range <name>` | R, S, F |  | One time range |
| `show timeout` | F |  | Connection timeouts |
| `show track` | R, S, F |  | Track objects and what depends on them |
| `show track <1-1000>` | R, S, F |  | One track object |
| `show track brief` | R, S, F |  | One line for each track object |
| `show traffic` | F |  | Packets and bytes by interface |
| `show uauth` | F |  | Users logged in |
| `show udld` | S |  | UDLD on every port |
| `show udld <name>` | S |  | UDLD on one port |
| `show udld neighbors` | S |  | Who answers UDLD |
| `show udp` | R, S, F |  | UDP ports the device listens on |
| `show uptime` | F |  | Time since the last boot |
| `show url-filter` | F |  | Web filters and what they matched |
| `show users` | R, S, F |  | Who is on the console and the VTY lines |
| `show users all` | R, S, F |  | Every line, used or not |
| `show version` | R, S, F |  | System hardware and software status |
| `show vlan` | S, F |  | VLANs in use on sub-interfaces |
| `show vlan access-map` | S |  | Access maps |
| `show vlan brief` | S |  | VLAN summary |
| `show vlan dot1q tag native` | S |  | Whether the native VLAN is tagged |
| `show vlan filter` | S |  | Which VLANs are filtered |
| `show vlan id <vlan>` | S |  | VTP VLAN status by VLAN id |
| `show vlan internal usage` | S |  | VLANs taken by routed ports |
| `show vlan name <name>` | S |  | VTP VLAN status by VLAN name |
| `show vlan private-vlan` | S |  | Private VLANs and their ports |
| `show vlan remote-span` | S |  | VLANs of RSPAN |
| `show vlan summary` | S |  | VLAN summary information |
| `show vlans` | S |  | VLANs of the sub-interfaces |
| `show vpdn group` | F |  | Provider groups |
| `show vpdn session pppoe state` | F |  | PPPoE sessions |
| `show vpn-sessiondb` | F |  | VPN sessions by type |
| `show vpn-sessiondb anyconnect` | F |  | Users connected with a VPN client |
| `show vpn-sessiondb detail` | F |  | VPN sessions by type |
| `show vpn-sessiondb detail anyconnect` | F |  | Sessions of this kind in full |
| `show vpn-sessiondb detail l2l` | F |  | Sessions of this kind in full |
| `show vpn-sessiondb detail ra-ikev2-ipsec` | F |  | Sessions of this kind in full |
| `show vpn-sessiondb l2l` | F |  | Site-to-site tunnels |
| `show vpn-sessiondb ra-ikev2-ipsec` | F |  | Users connected with IKEv2 and IPsec |
| `show vpn-sessiondb ratio encryption` | F |  | Ciphers in use |
| `show vpn-sessiondb summary` | F |  | VPN sessions by type |
| `show vrf` | R, S |  | VRFs and their interfaces |
| `show vrf brief` | R, S |  | VRFs and their interfaces |
| `show vrf detail` | R, S |  | VRFs with route targets |
| `show vrf interfaces` | R, S |  | Interfaces in VRFs |
| `show vrrp` | R, S |  | VRRP groups in detail |
| `show vrrp brief` | R, S |  | One line per VRRP group |
| `show vtp counters` | S |  | VTP statistics |
| `show vtp interface` | S |  | VTP on every port |
| `show vtp password` | S |  | VTP password |
| `show vtp status` | S |  | VTP domain status |
| `show webvpn anyconnect` | F |  | Whether VPN clients are allowed, and where |
| `show xlate` | F |  | Address translations in use |
| `show xlate <what> <ip>` | F |  | global \| local <address>: translations of one address: global, local |
| `show xlate count` | F |  | How many translations there are |
| `show zone security` | R |  | Zones and their interfaces |
| `show zone security <name>` | R |  | One zone |
| `show zone-pair security` | R |  | Zone pairs and their policies |
| `show zone-pair security source <zone> destination <zone>` | R |  | The zone pair between two zones |

## debug, clear

| Lệnh | Thiết bị | `no` | Tác dụng |
|---|---|---|---|
| `clear aaa local user lockout username <name>` | R, S, F |  | Unlock a user |
| `clear aaa-server statistics` | F |  | Reset the counters |
| `clear access-list <name> counters` | F |  | Reset hit counts |
| `clear access-list counters` | R, S |  | Reset ACL match counters |
| `clear arp-cache` | R, S, F |  | Clear the entire ARP cache |
| `clear arp-cache <ip>` | R, S, F |  | Clear one ARP entry |
| `clear asp drop` | F |  | Reset the drop counters |
| `clear authentication sessions` | S |  | Check every device again |
| `clear authentication sessions interface <name...>` | S |  | Check the devices of one port again |
| `clear bgp <what>` | F |  | Start BGP sessions again |
| `clear bgp ipv4 unicast` | R, S, F |  | The same as clear ip bgp |
| `clear bgp ipv4 unicast <rest...>` | R, S, F |  | The same as clear ip bgp |
| `clear capture <name>` | F |  | Empty a capture (/all: every one) |
| `clear cdp counters` | R, S, F |  | Zero the counters |
| `clear cdp table` | R, S, F |  | Forget the neighbors until they speak again |
| `clear configure <section...>` | F |  | Remove part of the configuration: all \| access-list [name] \| nat \| object \| crypto \| …: all, access-group, access-list, aaa-server, aaa, capture, class-map, crypto, dhcpd, dhcprelay, failover, filter, group-policy, http, icmp, interface, logging, nat, ntp, object, object-group, policy-map, prefix-list, route, route-map, router, service-policy, sla, snmp-server, ssh, telnet, threat-detection, timeout, track, tunnel-group, url-filter, username, webvpn |
| `clear configure access-list <name>` | F |  | Remove the whole list |
| `clear conn` | F |  | Drop every connection |
| `clear conn <options...>` | F |  | protocol \| port \| address \| state: drop those connections: all, protocol, port, address, state |
| `clear conn address <ip>` | F |  | Drop the connections of one host |
| `clear counters` | R, S, F |  | Reset interface and QoS counters |
| `clear counters <name...>` | R, S, F |  | Reset one interface |
| `clear crypto ikev1 sa` | F |  | Take the IKEv1 tunnels down |
| `clear crypto ikev1 sa <ip>` | F |  | Take one tunnel down |
| `clear crypto ikev2 sa` | R, F |  | Take all tunnels down |
| `clear crypto ikev2 sa <ip>` | F |  | Take one tunnel down |
| `clear crypto ipsec sa` | F |  | Take all tunnels down |
| `clear crypto ipsec sa peer <ip>` | F |  | Take one tunnel down |
| `clear crypto isakmp` | R |  | Take the tunnels down; they are built again |
| `clear crypto isakmp sa` | F |  | Take all tunnels down |
| `clear crypto sa` | R |  | Take the tunnels down; they are built again |
| `clear crypto sa peer <ip>` | R |  | Take the tunnel to one peer down |
| `clear crypto session` | R |  | Take the tunnels down; they are built again |
| `clear dhcpd binding` | F |  | Forget every lease |
| `clear dmvpn session` | R, S |  | Start all DMVPN sessions again |
| `clear errdisable interface <name> vlan` | S |  | Bring an err-disabled port back |
| `clear flow monitor <name> cache` | R, S |  | Send its flows out and empty it |
| `clear host <name>` | R, S, F |  | <name> \| *: remove names from the DNS cache |
| `clear interface <name...>` | R, S, F |  | Reset the interface: it goes down and comes back |
| `clear interface <nameif>` | F |  | Reset the counters of an interface |
| `clear ip access-list counters` | R, S |  | Reset ACL match counters |
| `clear ip arp <ip>` | R, S, F |  | Forget one ARP entry |
| `clear ip arp inspection statistics` | S |  | Reset the DAI counters |
| `clear ip arp vrf <vrf> <ip>` | R, S |  | Forget one ARP entry, in a VRF |
| `clear ip arp vrf <vrf> inspection statistics` | R, S |  | Reset the DAI counters, in a VRF |
| `clear ip bgp <target>` | R, S, F |  | * \| <neighbor> \| <as> |
| `clear ip bgp <target> in` | R, S, F |  | Reapply inbound policy without dropping the session |
| `clear ip bgp <target> out` | R, S, F |  | Reapply policy and send routes again without dropping the session |
| `clear ip bgp <target> soft` | R, S, F |  | Reapply policy and send routes again without dropping the session |
| `clear ip bgp <target> soft in` | R, S, F |  | Reapply inbound policy without dropping the session |
| `clear ip bgp <target> soft out` | R, S, F |  | Reapply policy and send routes again without dropping the session |
| `clear ip bgp dampening` | R, S, F |  | Forget the penalties |
| `clear ip bgp vpnv4 vrf <vrf> <target>` | R, S |  | * \| <neighbor> \| <as>, in a VRF |
| `clear ip bgp vpnv4 vrf <vrf> <target> in` | R, S |  | Reapply inbound policy without dropping the session, in a VRF |
| `clear ip bgp vpnv4 vrf <vrf> <target> out` | R, S |  | Reapply policy and send routes again without dropping the session, in a VRF |
| `clear ip bgp vpnv4 vrf <vrf> <target> soft` | R, S |  | Reapply policy and send routes again without dropping the session, in a VRF |
| `clear ip bgp vpnv4 vrf <vrf> <target> soft in` | R, S |  | Reapply inbound policy without dropping the session, in a VRF |
| `clear ip bgp vpnv4 vrf <vrf> <target> soft out` | R, S |  | Reapply policy and send routes again without dropping the session, in a VRF |
| `clear ip bgp vpnv4 vrf <vrf> dampening` | R, S |  | Forget the penalties, in a VRF |
| `clear ip dhcp binding <which>` | R, S, F |  | * \| <address> |
| `clear ip dhcp conflict <which>` | R, S, F |  | * \| <address>: forget address conflicts: * |
| `clear ip dhcp snooping binding` | S |  | Forget the leases seen |
| `clear ip dhcp snooping binding <which...>` | S |  | * \| <address>: forget leases seen: * |
| `clear ip eigrp neighbors` | R, S, F |  | Reset all EIGRP adjacencies |
| `clear ip eigrp vrf <vrf> neighbors` | R, S |  | Reset all EIGRP adjacencies, in a VRF |
| `clear ip flow stats` | R, S |  | Empty the cache |
| `clear ip igmp group` | R, S |  | Forget the memberships until hosts report again |
| `clear ip mroute <group>` | R, S |  | * or one group |
| `clear ip mroute vrf <vrf> <group>` | R, S |  | * or one group, in a VRF |
| `clear ip msdp peer <peer>` | R, S |  | Close the session; it opens again |
| `clear ip msdp sa-cache` | R, S |  | Forget the sources until they are told again |
| `clear ip msdp statistics` | R, S |  | Counters of the peers |
| `clear ip nat statistics` | R, S |  | Reset the NAT counters |
| `clear ip nat translation <which...>` | R, S |  | * \| inside <global> <local> \| tcp\|udp <global> <port> <local> <port>: *, inside, tcp, udp, icmp |
| `clear ip nhrp` | R, S |  | Forget what NHRP learned |
| `clear ip ospf <1-65535> process` | R, S, F |  | Restart one process |
| `clear ip ospf process` | R, S, F |  | Restart OSPF (new router ID, new DR election) |
| `clear ip route *` | R, S, F |  | Delete all routes and learn them again |
| `clear ip route vrf <vrf> *` | R, S |  | Delete all routes and learn them again, in a VRF |
| `clear ip sla statistics` | R, S |  | Start counting again |
| `clear ips statistics` | F |  | Forget hits and events |
| `clear ipv6 access-list` | R, S |  | Reset the match counters of IPv6 access lists |
| `clear ipv6 dhcp binding <which>` | R, S |  | *: forget every client |
| `clear ipv6 eigrp neighbors` | R, S |  | Reset all EIGRP adjacencies |
| `clear ipv6 mld groups` | R, S |  | Forget the memberships until hosts report again |
| `clear ipv6 mroute <group>` | R, S |  | * or one group |
| `clear ipv6 neighbors` | R, S, F |  | Forget the neighbors that were learned |
| `clear ipv6 ospf process` | R, S, F |  | Restart OSPFv3 |
| `clear isis *` | R, S |  | Start IS-IS again |
| `clear lacp counters` | R, S, F |  | Zero the LACP counters |
| `clear line <line...>` | R, S, F |  | Close the session on a line: vty 0, console 0 or its number: aux, console, vty |
| `clear lldp counters` | R, S, F |  | Zero the counters |
| `clear lldp table` | R, S, F |  | Forget the neighbors until they speak again |
| `clear local-host` | F |  | Forget every host and its connections |
| `clear local-host <ip>` | F |  | Forget one host |
| `clear logging` | R, S, F |  | Clear logging buffer |
| `clear logging buffer` | F |  | Empty the log |
| `clear mac address-table dynamic` | S |  | Clear learned addresses |
| `clear mac address-table dynamic address <mac>` | S |  | Forget one address |
| `clear mac address-table dynamic interface <name...>` | S |  | Forget what was learned on one port |
| `clear mac address-table dynamic vlan <vlan>` | S |  | Forget what was learned in one VLAN |
| `clear nat counters` | F |  | Reset the hits of the NAT rules |
| `clear ospf process` | F |  | Start OSPF again |
| `clear pagp counters` | S |  | Zero the PAGP counters |
| `clear port-security <kind>` | S |  | all \| configured \| dynamic \| sticky: forget secure addresses: all, configured, dynamic, sticky |
| `clear port-security <kind> address <mac>` | S |  | all \| configured \| dynamic \| sticky: forget secure addresses: all, configured, dynamic, sticky |
| `clear port-security <kind> interface <name...>` | S |  | all \| configured \| dynamic \| sticky: forget secure addresses: all, configured, dynamic, sticky |
| `clear pppoe all` | R, F |  | Hang up and dial again |
| `clear route` | F |  | Learn the routes again |
| `clear sandbox` | F |  | Forget every file and verdict |
| `clear service-policy` | F |  | Reset the counters |
| `clear shun` | F |  | Let every shunned host talk again |
| `clear spanning-tree counters` | S |  | Zero the counters |
| `clear spanning-tree detected-protocols` | S |  | Look again at who is behind the ports |
| `clear threat-detection rate` | F |  | Start counting again |
| `clear threat-detection shun` | F |  | Let every scanner back in |
| `clear traffic` | F |  | Reset the interface counters |
| `clear vtp counters` | S |  | Zero the VTP counters |
| `clear xlate` | F |  | Forget dynamic translations and their connections |
| `clear zone-pair counter` | R |  | Reset the packet counters |
| `clear zone-pair inspect sessions` | R |  | End every session |
| `debug aaa authentication` | R, S, F | có | Logins and the methods that checked them |
| `debug aaa authorization` | R, S, F | có | What users may do |
| `debug all` | R, S, F | có | Turn all debugging off |
| `debug arp` | R, S, F | có | IP ARP and HP Probe transactions |
| `debug cdp packets` | R, S, F | có | CDP packets |
| `debug crypto ikev1` | F | có | Negotiations with VPN peers as they happen |
| `debug crypto ikev1 <1-255>` | F | có | Negotiations with VPN peers as they happen |
| `debug crypto ikev2` | R | có | IKEv2 negotiation |
| `debug crypto ikev2 platform` | F | có | Negotiations with VPN peers as they happen |
| `debug crypto ikev2 platform <1-255>` | F | có | Negotiations with VPN peers as they happen |
| `debug crypto ikev2 protocol` | F | có | Negotiations with VPN peers as they happen |
| `debug crypto ikev2 protocol <1-255>` | F | có | Negotiations with VPN peers as they happen |
| `debug crypto ipsec` | R, F | có | Negotiations with VPN peers as they happen |
| `debug crypto ipsec <1-255>` | F | có | Negotiations with VPN peers as they happen |
| `debug crypto isakmp` | R | có | IKEv1 negotiation |
| `debug dhcp` | R, S, F | có | DHCP client activity |
| `debug dhcp detail` | R, S, F | có | DHCP client activity |
| `debug dot1x` | S | có | IEEE 802.1X |
| `debug dot1x all` | S | có | IEEE 802.1X |
| `debug eigrp packets` | R, S, F | có | EIGRP packets |
| `debug etherchannel` | R, S, F | có | Ports that join and leave a channel |
| `debug etherchannel all` | R, S, F | có | Ports that join and leave a channel |
| `debug glbp` | R, S | có | GLBP hellos and state changes |
| `debug icmp trace` | F | có | Pings to and from the firewall |
| `debug icmp trace <level>` | F | có | Pings to and from the firewall |
| `debug ip bgp` | R, S, F | có | BGP neighbors and their state |
| `debug ip bgp events` | R, S, F | có | BGP events |
| `debug ip bgp updates` | R, S, F | có | BGP updates |
| `debug ip dhcp server events` | R, S, F | có | Leases given and taken back |
| `debug ip dhcp server packet` | R, S, F | có | DHCP server packets |
| `debug ip eigrp` | R, S, F | có | EIGRP routes in updates |
| `debug ip icmp` | R, S, F | có | ICMP transactions |
| `debug ip igmp` | R, S | có | IGMP reports and leaves |
| `debug ip msdp` | R, S | có | MSDP peers and the sources they tell of |
| `debug ip nat` | R, S | có | NAT events |
| `debug ip ospf adj` | R, S, F | có | OSPF adjacency events |
| `debug ip ospf events` | R, S, F | có | OSPF events: neighbors, elections, link state changes |
| `debug ip ospf hello` | R, S, F | có | OSPF hello events |
| `debug ip ospf packet` | R, S, F | có | OSPF packets received |
| `debug ip ospf spf` | R, S, F | có | Shortest path calculations |
| `debug ip packet` | R, S, F | có | General IP debugging and IPSO security transactions |
| `debug ip pim` | R, S | có | PIM joins, prunes and registers |
| `debug ip policy` | R, S | có | Policy routing |
| `debug ip rip` | R, S, F | có | RIP protocol transactions |
| `debug ip routing` | R, S | có | Routes added to and removed from the table |
| `debug ip ssh` | R, S, F | có | SSH sessions to this device |
| `debug ip ssh client` | R, S, F | có | SSH sessions to this device |
| `debug ipv6 icmp` | R, S, F | có | ICMPv6 |
| `debug ipv6 mld` | R, S | có | MLD reports and leaves |
| `debug ipv6 nd` | R, S, F | có | IPv6 neighbor discovery |
| `debug ipv6 packet` | R, S, F | có | IPv6 packets |
| `debug ipv6 pim` | R, S | có | PIM for IPv6 |
| `debug isis adj-packets` | R, S | có | IS-IS adjacency related packets |
| `debug isis update-packets` | R, S | có | IS-IS update related packets |
| `debug lacp` | R, S, F | có | LACP packets |
| `debug lldp packets` | R, S, F | có | LLDP packets |
| `debug ntp all` | R, S, F | có | NTP events and packets |
| `debug ntp events` | R, S, F | có | NTP events and packets |
| `debug ntp packet` | R, S, F | có | NTP packets |
| `debug ntp packets` | R, S, F | có | NTP packets |
| `debug pagp` | S | có | PAgP packets |
| `debug ppp authentication` | R | có | CHAP and PAP |
| `debug ppp negotiation` | R | có | PPP link setup (LCP, IPCP) |
| `debug pppoe events` | R | có | PPPoE discovery |
| `debug radius` | R, S, F | có | RADIUS packets and their attributes |
| `debug radius authentication` | R, S, F | có | RADIUS packets and their attributes |
| `debug spanning-tree events` | S | có | Spanning tree topology events |
| `debug standby` | R, S | có | HSRP hellos and state changes |
| `debug standby events` | R, S | có | HSRP hellos and state changes |
| `debug sw-vlan vtp events` | R, S, F | có | VTP advertisements and changes |
| `debug tacacs` | R, S, F | có | TACACS+ requests and answers |
| `debug vrrp` | R, S | có | VRRP advertisements and state changes |
| `debug vrrp all` | R, S | có | VRRP advertisements and state changes |
| `undebug aaa authentication` | R, S, F |  | Logins and the methods that checked them |
| `undebug aaa authorization` | R, S, F |  | What users may do |
| `undebug all` | R, S, F |  | Turn all debugging off |
| `undebug arp` | R, S, F |  | IP ARP and HP Probe transactions |
| `undebug cdp packets` | R, S, F |  | CDP packets |
| `undebug crypto ikev2` | R |  | IKEv2 negotiation |
| `undebug crypto ipsec` | R |  | IPsec security associations |
| `undebug crypto isakmp` | R |  | IKEv1 negotiation |
| `undebug dhcp` | R, S, F |  | DHCP client activity |
| `undebug dhcp detail` | R, S, F |  | DHCP client activity |
| `undebug dot1x` | S |  | IEEE 802.1X |
| `undebug dot1x all` | S |  | IEEE 802.1X |
| `undebug eigrp packets` | R, S, F |  | EIGRP packets |
| `undebug etherchannel` | R, S, F |  | Ports that join and leave a channel |
| `undebug etherchannel all` | R, S, F |  | Ports that join and leave a channel |
| `undebug glbp` | R, S |  | GLBP hellos and state changes |
| `undebug ip bgp` | R, S, F |  | BGP neighbors and their state |
| `undebug ip bgp events` | R, S, F |  | BGP events |
| `undebug ip bgp updates` | R, S, F |  | BGP updates |
| `undebug ip dhcp server events` | R, S, F |  | Leases given and taken back |
| `undebug ip dhcp server packet` | R, S, F |  | DHCP server packets |
| `undebug ip eigrp` | R, S, F |  | EIGRP routes in updates |
| `undebug ip icmp` | R, S, F |  | ICMP transactions |
| `undebug ip igmp` | R, S |  | IGMP reports and leaves |
| `undebug ip msdp` | R, S |  | MSDP peers and the sources they tell of |
| `undebug ip nat` | R, S |  | NAT events |
| `undebug ip ospf adj` | R, S, F |  | OSPF adjacency events |
| `undebug ip ospf events` | R, S, F |  | OSPF events: neighbors, elections, link state changes |
| `undebug ip ospf hello` | R, S, F |  | OSPF hello events |
| `undebug ip ospf packet` | R, S, F |  | OSPF packets received |
| `undebug ip ospf spf` | R, S, F |  | Shortest path calculations |
| `undebug ip packet` | R, S, F |  | General IP debugging and IPSO security transactions |
| `undebug ip pim` | R, S |  | PIM joins, prunes and registers |
| `undebug ip policy` | R, S |  | Policy routing |
| `undebug ip rip` | R, S, F |  | RIP protocol transactions |
| `undebug ip routing` | R, S |  | Routes added to and removed from the table |
| `undebug ip ssh` | R, S, F |  | SSH sessions to this device |
| `undebug ip ssh client` | R, S, F |  | SSH sessions to this device |
| `undebug ipv6 icmp` | R, S, F |  | ICMPv6 |
| `undebug ipv6 mld` | R, S |  | MLD reports and leaves |
| `undebug ipv6 nd` | R, S, F |  | IPv6 neighbor discovery |
| `undebug ipv6 packet` | R, S, F |  | IPv6 packets |
| `undebug ipv6 pim` | R, S |  | PIM for IPv6 |
| `undebug isis adj-packets` | R, S |  | IS-IS adjacency related packets |
| `undebug isis update-packets` | R, S |  | IS-IS update related packets |
| `undebug lacp` | R, S, F |  | LACP packets |
| `undebug lldp packets` | R, S, F |  | LLDP packets |
| `undebug ntp all` | R, S, F |  | NTP events and packets |
| `undebug ntp events` | R, S, F |  | NTP events and packets |
| `undebug ntp packet` | R, S, F |  | NTP packets |
| `undebug ntp packets` | R, S, F |  | NTP packets |
| `undebug pagp` | S |  | PAgP packets |
| `undebug ppp authentication` | R |  | CHAP and PAP |
| `undebug ppp negotiation` | R |  | PPP link setup (LCP, IPCP) |
| `undebug pppoe events` | R |  | PPPoE discovery |
| `undebug radius` | R, S, F |  | RADIUS packets and their attributes |
| `undebug radius authentication` | R, S, F |  | RADIUS packets and their attributes |
| `undebug spanning-tree events` | S |  | Spanning tree topology events |
| `undebug standby` | R, S |  | HSRP hellos and state changes |
| `undebug standby events` | R, S |  | HSRP hellos and state changes |
| `undebug sw-vlan vtp events` | R, S, F |  | VTP advertisements and changes |
| `undebug tacacs` | R, S, F |  | TACACS+ requests and answers |
| `undebug vrrp` | R, S |  | VRRP advertisements and state changes |
| `undebug vrrp all` | R, S |  | VRRP advertisements and state changes |

## Tường lửa: chính sách, NAT, VPN, dự phòng

| Lệnh | Thiết bị | `no` | Tác dụng |
|---|---|---|---|
| `aaa accounting <access> console <group>` | F | có | ssh \| telnet \| serial \| enable: report logins to a server group |
| `aaa authentication <access> console` | F | có | Do not ask for a user name there |
| `aaa authentication <access> console <servers...>` | F | có | ssh \| telnet \| serial \| http \| enable, then server groups and LOCAL: who checks these logins: LOCAL |
| `aaa authentication login-history` | F | có | Keep the last logins (stored in the configuration; no effect in the simulation) |
| `aaa authentication secure-http-client` | F | có | Protect logins in the browser (stored in the configuration; no effect in the simulation) |
| `aaa authorization command` | F | có | Do not ask |
| `aaa authorization command <servers...>` | F | có | Ask before every command: a TACACS+ group, LOCAL: LOCAL |
| `aaa authorization exec` | F | có | Everybody starts at > |
| `aaa authorization exec <from> auto-enable` | F | có | Everybody starts at > |
| `aaa authorization exec LOCAL auto-enable` | F |  | Users start at # when their privilege level says so |
| `aaa authorization exec authentication-server auto-enable` | F |  | Users start at # when their privilege level says so |
| `aaa local authentication attempts max-fail` | F | có | Do not lock users |
| `aaa local authentication attempts max-fail <1-16>` | F |  | Lock a local user after this many wrong passwords |
| `aaa-server <group>` | F | có | Remove a group and its servers |
| `aaa-server <group> <(nameif)> host <ip>` | F | có | A server of the group, and the interface it is behind |
| `aaa-server <group> <(nameif)> host <ip> <key>` | F |  | A server of the group with its key |
| `aaa-server <group> host <ip>` | F | có | A server of the group |
| `aaa-server <group> protocol <protocol>` | F | có | radius \| tacacs+: a group of servers: radius, tacacs+ |
| `access-group <acl> <direction> interface <nameif>` | F | có | Check traffic entering (in) or leaving (out) an interface |
| `access-group <acl> global` | F | có | Check traffic entering any interface |
| `access-group <acl> in interface <nameif> control-plane` | F | có | Check traffic to the firewall itself |
| `access-group <acl> in interface <nameif> per-user-override` | F |  | Lists of users come before this one |
| `access-list <name>` | F | có | Remove the whole list |
| `access-list <name> extended <rule...>` | F | có | permit\|deny <protocol> <source> [ports] <destination> [ports] [log] [inactive] |
| `access-list <name> line <number> extended <rule...>` | F |  | Put a rule at this place in the list |
| `access-list <name> line <number> remark <text...>` | F |  | Put a comment at this place in the list |
| `access-list <name> remark <text...>` | F | có | A comment in the list |
| `access-list <name> rename <new>` | F |  | Give a list another name, wherever it is used |
| `access-list <name> standard <rule...>` | F | có | permit\|deny <network> <mask> \| host <ip> \| any: networks for split tunnelling |
| `access-list alert-interval` | F | có | Remove: seconds between messages about too many denied flows |
| `access-list alert-interval <1-3600>` | F | có | Seconds between messages about too many denied flows (stored in the configuration; no effect in the simulation) |
| `access-list deny-flow-max` | F | có | Remove: denied flows remembered |
| `access-list deny-flow-max <1-4096>` | F | có | Denied flows remembered (stored in the configuration; no effect in the simulation) |
| `accounting-server-group` | F | có | Remove: servers that keep the times users connect |
| `accounting-server-group <name>` | F | có | Servers that keep the times users connect (stored in the configuration; no effect in the simulation) |
| `address` | R | có | No address |
| `address <ip>` | R |  | Address of the peer |
| `address <ip> <mask>` | R |  | Peers in this network |
| `address-pool` | F | có | Remove the pool |
| `address-pool (<nameif>) <name>` | F |  | Pool for users of one interface |
| `address-pool <name>` | F |  | Pool the users get an address from |
| `arp <nameif> <ip> <mac>` | F | có | An address that never has to be asked for |
| `arp permit-nonconnected` | F | có | Keep ARP entries of other networks (stored in the configuration; no effect in the simulation) |
| `arp rate-limit` | F | có | Remove: arp messages per second |
| `arp rate-limit <0-32768>` | F | có | ARP messages per second (stored in the configuration; no effect in the simulation) |
| `arp timeout` | F | có | Remove: seconds an arp entry lasts |
| `arp timeout <60-4294967>` | F | có | Seconds an ARP entry lasts (stored in the configuration; no effect in the simulation) |
| `as-path access-list <rule...>` | F | có | As on a router |
| `asdm history enable` | F | có | Remember graphs (stored in the configuration; no effect in the simulation) |
| `asdm image` | F | có | Remove: image of the graphical manager |
| `asdm image <file>` | F | có | Image of the graphical manager (stored in the configuration; no effect in the simulation) |
| `authentication` | F | có | Back to a name and password |
| `authentication <methods...>` | F |  | aaa (name and password) \| certificate \| aaa certificate (both) |
| `authentication local` | R | có | No method |
| `authentication local <method>` | R | có | How we prove who we are: pre-share, rsa-sig |
| `authentication remote` | R | có | No method |
| `authentication remote <method>` | R | có | How the peer proves who it is: pre-share, rsa-sig |
| `authentication-server-group` | F | có | Local users |
| `authentication-server-group <name>` | F |  | LOCAL, or a AAA server group (RADIUS) |
| `authentication-server-group <name> <fallback>` | F |  | LOCAL: local users when the servers do not answer: LOCAL |
| `authorization-required` | F | có | Users without an answer from those servers stay out (stored in the configuration; no effect in the simulation) |
| `authorization-server-group` | F | có | Remove: servers that say what users may do |
| `authorization-server-group <name>` | F | có | Servers that say what users may do (stored in the configuration; no effect in the simulation) |
| `banner asdm` | F | có | Remove: text of the graphical manager |
| `banner asdm <text...>` | F | có | Text of the graphical manager (stored in the configuration; no effect in the simulation) |
| `bba-group pppoe <name>` | R |  | Broadband access group: what PPPoE users get |
| `chain` | F | có | Send the whole chain of certificates (stored in the configuration; no effect in the simulation) |
| `checkheaps check-interval` | F | có | Remove: seconds between memory checks |
| `checkheaps check-interval <1-2147483>` | F | có | Seconds between memory checks (stored in the configuration; no effect in the simulation) |
| `class <name>` | F | có | A class map, inspection_default or class-default |
| `class-map <name>` | F | có | Pick traffic for a policy map |
| `class-map type inspect http <name>` | F | có | Delete the class |
| `class-map type inspect http match-all <name>` | F | có | Web requests that fit every condition |
| `class-map type inspect http match-any <name>` | F | có | Web requests that fit one condition |
| `class-map type regex match-any <name>` | F | có | A group of patterns |
| `community-list <rule...>` | F | có | As on a router |
| `console timeout <0-60>` | F |  | Minutes a quiet console stays open (0: for ever) |
| `crypto ca authenticate <trustpoint>` | F |  | Fetch the certificate of the authority |
| `crypto ca certificate chain <trustpoint>` | F | có | The certificates themselves |
| `crypto ca crl request <trustpoint>` | F |  | Fetch the revocation list now |
| `crypto ca enroll <trustpoint>` | F |  | Ask the authority for our certificate |
| `crypto ca server` | F | có | Make this device a certificate authority |
| `crypto ca trustpoint <name>` | F | có | An authority: our own, or one that signs our certificate |
| `crypto ca trustpool policy` | F | có | Public authorities (stored in the configuration; no effect in the simulation) |
| `crypto dynamic-map <map> <number>` | F | có | Remove an entry |
| `crypto dynamic-map <map> <number> set ikev2 ipsec-proposal <names...>` | F | có | Proposals for computers that connect from anywhere |
| `crypto engine large-mod-accel` | F | có | Large keys in hardware (stored in the configuration; no effect in the simulation) |
| `crypto ikev1 enable <nameif>` | F | có | Answer and start IKEv1 on this interface |
| `crypto ikev1 policy <1-65535>` | F | có | Phase 1 of IKEv1; the lowest number is tried first |
| `crypto ikev2 cookie-challenge` | F | có | Remove: when half-open negotiations have to prove their address |
| `crypto ikev2 cookie-challenge <0-100>` | F | có | When half-open negotiations have to prove their address (stored in the configuration; no effect in the simulation) |
| `crypto ikev2 enable <nameif>` | F | có | Answer and start negotiations on this interface |
| `crypto ikev2 enable <nameif> client-services port <1-65535>` | F | có | IKEv2 here, for computers as well (port 443) |
| `crypto ikev2 keyring <name>` | R |  | Pre-shared keys by peer |
| `crypto ikev2 limit max-in-negotiation-sa` | F | có | Remove: negotiations at once |
| `crypto ikev2 limit max-in-negotiation-sa <1-100>` | F | có | Negotiations at once (stored in the configuration; no effect in the simulation) |
| `crypto ikev2 notify invalid-selectors` | F | có | Tell the peer about traffic that does not belong (stored in the configuration; no effect in the simulation) |
| `crypto ikev2 policy <name>` | R |  | Which proposals to use |
| `crypto ikev2 policy <number>` | F | có | Encryption of the negotiation |
| `crypto ikev2 profile <name>` | R |  | Who the peers are, and how each side proves itself |
| `crypto ikev2 proposal <name>` | R |  | Algorithms to offer |
| `crypto ipsec df-bit` | F | có | Remove: the do-not-fragment bit outside |
| `crypto ipsec df-bit <clear-df\|copy-df\|set-df> <nameif>` | F | có | The do-not-fragment bit outside (stored in the configuration; no effect in the simulation) |
| `crypto ipsec fragmentation` | F | có | Remove: where long packets are split |
| `crypto ipsec fragmentation <before-encryption\|after-encryption> <nameif>` | F | có | Where long packets are split (stored in the configuration; no effect in the simulation) |
| `crypto ipsec ikev1 transform-set <name>` | F | có | Remove the transform set |
| `crypto ipsec ikev1 transform-set <name> <transforms...>` | F | có | esp-aes[-192 \| -256] or esp-3des, with esp-sha[256 \| 384 \| 512]-hmac: esp-aes-256, esp-aes-192, esp-aes, esp-3des, esp-sha-hmac, esp-sha256-hmac, esp-sha512-hmac |
| `crypto ipsec ikev2 ipsec-proposal <name>` | F | có | Encryption of the traffic itself |
| `crypto ipsec profile <name>` | R, F | có | Protection for tunnel interfaces |
| `crypto ipsec security-association lifetime seconds` | F | có | Eight hours |
| `crypto ipsec security-association lifetime seconds <120-2147483647>` | F |  | How long the keys of the traffic last (28800) |
| `crypto ipsec security-association lifetime seconds <n>` | F | có | Eight hours |
| `crypto ipsec security-association pmtu-aging infinite` | F | có | Remember the path MTU (stored in the configuration; no effect in the simulation) |
| `crypto ipsec security-association replay window-size` | F | có | Remove: packets that may arrive out of order |
| `crypto ipsec security-association replay window-size <64\|128\|256\|512\|1024>` | F | có | Packets that may arrive out of order (stored in the configuration; no effect in the simulation): 64, 128, 256, 512, 1024 |
| `crypto ipsec transform-set <name> <transforms...>` | R |  | esp-aes [128 \| 192 \| 256] or esp-3des, with esp-sha[256 \| 384 \| 512]-hmac: esp-aes, esp-3des, esp-sha-hmac, esp-sha256-hmac, esp-sha384-hmac, esp-sha512-hmac |
| `crypto isakmp disconnect-notify` | F | có | Tell the peer when we leave (stored in the configuration; no effect in the simulation) |
| `crypto isakmp identity` | F | có | Remove: who we say we are |
| `crypto isakmp identity <address\|hostname\|auto\|key-id>` | F | có | Who we say we are (stored in the configuration; no effect in the simulation): address, hostname, auto, key-id |
| `crypto isakmp nat-traversal` | F | có | Remove: seconds between keepalives through nat |
| `crypto isakmp nat-traversal <10-3600>` | F | có | Seconds between keepalives through NAT (stored in the configuration; no effect in the simulation) |
| `crypto isakmp policy <1-10000>` | R |  | Phase 1 policy; the lowest number is tried first |
| `crypto key generate ecdsa label <label>` | F |  | Make a key pair for a certificate |
| `crypto key generate rsa` | F |  | Keys for SSH, 2048 bits |
| `crypto key generate rsa modulus <bits>` | F |  | 1024 \| 2048 \| 3072 \| 4096: 2048, 3072, 4096 |
| `crypto key import ecdsa label <label>` | F | có | Destroy a key pair |
| `crypto key import ecdsa label <label> <private-key>` | F | có | Put a key pair back, or copy one from another device |
| `crypto key zeroize ecdsa label <label>` | F |  | Destroy a key pair |
| `crypto map <map> <1-65535>` | R |  | An entry of a crypto map: which traffic goes to which peer |
| `crypto map <map> <1-65535> ipsec-isakmp` | R |  | An entry of a crypto map: which traffic goes to which peer |
| `crypto map <map> <number>` | F | có | Remove an entry, or one line of it |
| `crypto map <map> <number> <part...>` | F | có | Remove an entry, or one line of it |
| `crypto map <map> <number> ipsec-isakmp dynamic <name>` | F |  | Let computers connect with IPsec, as this dynamic map says |
| `crypto map <map> <number> match address <acl>` | F |  | The traffic that belongs in the tunnel |
| `crypto map <map> <number> set connection-type` | F | có | Remove this setting |
| `crypto map <map> <number> set connection-type <originate-only\|answer-only\|bidirectional>` | F |  | Who may start the tunnel: originate-only, answer-only, bidirectional |
| `crypto map <map> <number> set connection-type <type>` | F | có | Remove this setting |
| `crypto map <map> <number> set ikev1 <rest...>` | F | có | Remove this setting |
| `crypto map <map> <number> set ikev1 transform-set <names...>` | F |  | IKEv1 for this peer: transform sets to offer, best first |
| `crypto map <map> <number> set ikev2 ipsec-proposal <names...>` | F |  | Proposals to offer, best first |
| `crypto map <map> <number> set nat-t-disable` | F | có | ESP stays outside UDP 4500, even behind a NAT |
| `crypto map <map> <number> set peer <addresses...>` | F |  | The other end of the tunnel: its address, then the ones to fall back to (up to 10) |
| `crypto map <map> <number> set pfs` | F | có | A key exchange of its own for each tunnel (group14) |
| `crypto map <map> <number> set pfs <group>` | F | có | A key exchange of its own for each tunnel: group1 \| group2 \| group5 \| group14 \| group15 \| group16 \| group19 \| group20 \| group21: group1, group2, group5, group14, group15, group16, group19, group20, group21 |
| `crypto map <map> <number> set reverse-route` | F | có | Static routes to the networks behind the peer |
| `crypto map <map> <number> set reverse-route static` | F |  | Static routes to the networks behind the peer |
| `crypto map <map> <number> set security-association lifetime` | F | có | Remove this setting |
| `crypto map <map> <number> set security-association lifetime seconds <120-2147483647>` | F |  | How long the keys of the traffic last |
| `crypto map <map> <number> set security-association lifetime seconds <n>` | F | có | Remove this setting |
| `crypto map <map> <number> set trustpoint` | F | có | Remove this setting |
| `crypto map <map> <number> set trustpoint <name>` | F | có | Certificate for IKEv1 with this peer |
| `crypto map <map> interface <nameif>` | F | có | Use the map on this interface |
| `crypto pki certificate chain <trustpoint>` | R, S |  | The certificates themselves |
| `crypto pki server <name>` | R, S |  | Make this device a certificate authority |
| `crypto pki trustpoint <name>` | R, S |  | An authority: our own, or one that signs our certificate |
| `customization` | F | có | Remove: look of the login page |
| `customization <name>` | F | có | Look of the login page (stored in the configuration; no effect in the simulation) |
| `default deny` | F | có | What happens to sites that are not listed |
| `default interface <name...>` | R, S, F |  | Give a port its factory settings back |
| `default interface range <list...>` | R, S, F |  | Give several ports their factory settings back |
| `default permit` | F | có | What happens to sites that are not listed |
| `default-group-policy` | F | có | The default policy |
| `default-group-policy <name>` | F | có | Policy for this tunnel group |
| `deny domain <domain>` | F | có | A domain and everything under it (* for every site) |
| `deny url <address>` | F | có | One part of a site: <domain>/<path> and everything under it, /ad* for a beginning. HTTPS has to be decrypted (ssl-policy) |
| `description` | F | có | Remove the note |
| `description <text...>` | F |  | What this object is for |
| `dhcp-server` | F | có | Remove: addresses from a dhcp server |
| `dhcp-server <address>` | F | có | Addresses from a DHCP server (stored in the configuration; no effect in the simulation) |
| `dhcpd address <from-to> <nameif>` | F | có | Addresses to lease on an interface: 10.0.0.10-10.0.0.99 inside |
| `dhcpd auto_config` | F | có | Remove: hand out what the provider told this interface |
| `dhcpd auto_config <nameif>` | F | có | Hand out what the provider told this interface (stored in the configuration; no effect in the simulation) |
| `dhcpd dns` | F | có | Back to the default |
| `dhcpd dns <servers...>` | F |  | Name servers for the clients |
| `dhcpd dns <value...>` | F | có | Back to the default |
| `dhcpd domain` | F | có | Back to the default |
| `dhcpd domain <name>` | F |  | Domain for the clients |
| `dhcpd domain <value...>` | F | có | Back to the default |
| `dhcpd enable <nameif>` | F | có | Answer DHCP on this interface |
| `dhcpd lease` | F | có | Back to the default |
| `dhcpd lease <300-1048575>` | F |  | Seconds a lease lasts (3600) |
| `dhcpd lease <value...>` | F | có | Back to the default |
| `dhcpd option <1-255>` | F | có | Remove an option |
| `dhcpd option <1-255> <value...>` | F | có | ip <address> [<address>] \| ascii <text> \| hex <digits>: 3 is the gateway, 66 and 150 the TFTP server: ip, ascii, hex |
| `dhcpd ping_timeout` | F | có | Remove: milliseconds to check that an address is free |
| `dhcpd ping_timeout <100-10000>` | F | có | Milliseconds to check that an address is free (stored in the configuration; no effect in the simulation) |
| `dhcprelay enable <nameif>` | F | có | Take DHCP questions on this interface to the servers |
| `dhcprelay server <ip> <nameif>` | F | có | Where DHCP questions are sent |
| `dhcprelay setroute <nameif>` | F | có | Name the firewall as the gateway (stored in the configuration; no effect in the simulation) |
| `dhcprelay timeout` | F | có | Remove: seconds to wait for a server |
| `dhcprelay timeout <1-3600>` | F | có | Seconds to wait for a server (stored in the configuration; no effect in the simulation) |
| `dns domain-lookup <nameif>` | F | có | Look up names through this interface |
| `dns name-server <servers...>` | F | có | Name servers to ask |
| `dns server-group <name>` | F |  | Name servers, as a group (DefaultDNS) |
| `dns-group` | F | có | Remove: dns servers of this group |
| `dns-group <name>` | F | có | DNS servers of this group (stored in the configuration; no effect in the simulation) |
| `domain-name` | F | có | Remove the domain |
| `domain-name <name>` | F |  | Domain of the firewall |
| `dpd` | R | có | No dead peer detection |
| `dpd <10-3600> <2-60> <mode>` | R |  | Notice a peer that is gone: on-demand, periodic |
| `encryption <algorithms...>` | R, F |  | aes-256 \| aes-192 \| aes \| 3des \| aes-gcm-256 \| aes-gcm-192 \| aes-gcm |
| `end` | R, S, F |  | Exit to privileged EXEC mode |
| `established <rule...>` | F | có | Connections back that belong to one that is open (stored in the configuration; no effect in the simulation) |
| `exit` | R, S, F |  | Exit from the current mode |
| `failover` | F | có | Turn failover on |
| `failover interface ip <name> <ip> <mask> standby <ip>` | F |  | Addresses of the failover link |
| `failover interface ip <name> <rest...>` | F | có | Remove the addresses of the failover link |
| `failover interface-policy` | F | có | Remove: failed interfaces before the other unit takes over |
| `failover interface-policy <1-100>` | F | có | Failed interfaces before the other unit takes over (stored in the configuration; no effect in the simulation) |
| `failover ipsec pre-shared-key` | F | có | Remove: ipsec between the units |
| `failover ipsec pre-shared-key <key>` | F | có | IPsec between the units (stored in the configuration; no effect in the simulation) |
| `failover key` | F | có | Remove: protect what the units say to each other |
| `failover key <key>` | F | có | Protect what the units say to each other (stored in the configuration; no effect in the simulation) |
| `failover lan interface <name> <interface>` | F | có | The link to the other unit |
| `failover lan unit <unit>` | F | có | primary \| secondary: primary, secondary |
| `failover link <name> <interface>` | F | có | The link the connection table is copied over |
| `failover mac address <interface>` | F | có | Remove: mac addresses of the pair |
| `failover mac address <interface> <active> <standby>` | F | có | MAC addresses of the pair (stored in the configuration; no effect in the simulation) |
| `failover polltime <time...>` | F | có | unit \| interface, and seconds between hellos (stored in the configuration; no effect in the simulation) |
| `failover replication http` | F | có | Copy web connections too (stored in the configuration; no effect in the simulation) |
| `failover replication rate` | F | có | Remove: connections copied per second |
| `failover replication rate <rate>` | F | có | Connections copied per second (stored in the configuration; no effect in the simulation) |
| `failover timeout` | F | có | Remove: how long asymmetric connections are kept |
| `failover timeout <hh:mm:ss>` | F | có | How long asymmetric connections are kept (stored in the configuration; no effect in the simulation) |
| `flow-export delay flow-create` | F | có | Remove: seconds before a flow is reported |
| `flow-export delay flow-create <1-180>` | F | có | Seconds before a flow is reported (stored in the configuration; no effect in the simulation) |
| `flow-export destination <nameif> <ip>` | F | có | Remove: netflow collector |
| `flow-export destination <nameif> <ip> <1-65535>` | F | có | NetFlow collector (stored in the configuration; no effect in the simulation) |
| `flow-export template timeout-rate` | F | có | Remove: minutes between templates |
| `flow-export template timeout-rate <1-3600>` | F | có | Minutes between templates (stored in the configuration; no effect in the simulation) |
| `fqdn` | F | có | Remove the name |
| `fqdn <name>` | F |  | Whatever addresses this name has in DNS (needs dns name-server) |
| `fqdn v4 <name>` | F |  | Whatever addresses this name has in DNS (needs dns name-server) |
| `fqdn v6 <name>` | F |  | Whatever addresses this name has in DNS (needs dns name-server) |
| `fragment chain` | F | có | Remove: fragments of one packet |
| `fragment chain <1-8200> <nameif>` | F | có | Fragments of one packet (stored in the configuration; no effect in the simulation) |
| `fragment size` | F | có | Remove: packets waiting for fragments |
| `fragment size <1-30000>` | F | có | Packets waiting for fragments (stored in the configuration; no effect in the simulation) |
| `fragment timeout` | F | có | Remove: seconds to wait for them |
| `fragment timeout <1-30>` | F | có | Seconds to wait for them (stored in the configuration; no effect in the simulation) |
| `ftp mode passive` | F | có | How the firewall itself fetches files (stored in the configuration; no effect in the simulation) |
| `group <numbers...>` | R, F |  | Diffie-Hellman groups, best first: 1 \| 2 \| 5 \| 14 \| 15 \| 16 \| 19 \| 20 \| 21 |
| `group-alias <name>` | F | có | Remove a name |
| `group-alias <name> enable` | F | có | Name users see for this profile |
| `group-object <name>` | F | có | Everything in another group |
| `group-policy <name>` | F | có | Remove a group policy |
| `group-policy <name> attributes` | F | có | Change a group policy |
| `group-policy <name> internal` | F |  | Settings for a group of VPN users |
| `group-url <url>` | F | có | Remove: an address that chooses this group |
| `group-url <url> enable` | F | có | An address that chooses this group (stored in the configuration; no effect in the simulation) |
| `host <ip>` | F | có | One address, IPv4 or IPv6 |
| `hpm topN enable` | F | có | Remember the busiest hosts (stored in the configuration; no effect in the simulation) |
| `http <network> <mask> <nameif>` | F | có | Hosts that may manage the firewall with HTTP |
| `http <prefix> <nameif>` | F | có | IPv6 hosts (X:X::/<0-128>) that may manage the firewall with HTTP |
| `http redirect <nameif>` | F | có | Remove: send http to https |
| `http redirect <nameif> <1-65535>` | F | có | Send HTTP to HTTPS (stored in the configuration; no effect in the simulation) |
| `http server enable` | F | có | HTTPS for the graphical manager |
| `http server enable <1-65535>` | F |  | HTTPS for the graphical manager; only 443 is served |
| `icmp <action> <source...>` | F | có | permit\|deny any\|host <ip>\|<network> <mask> <nameif>: who may ping the firewall |
| `icmp unreachable rate-limit` | F | có | Remove: icmp errors the firewall sends |
| `icmp unreachable rate-limit <1-100> burst-size <1-10>` | F | có | ICMP errors the firewall sends (stored in the configuration; no effect in the simulation) |
| `ikev1 pre-shared-key` | F | có | Forget the key |
| `ikev1 pre-shared-key <key...>` | F | có | The key both sides know, for IKEv1 |
| `ikev1 radius-sdi-xauth` | F | có | One-time passwords (stored in the configuration; no effect in the simulation) |
| `ikev1 trust-point` | F | có | No certificate |
| `ikev1 trust-point <name>` | F | có | Certificates instead of a key, for IKEv1 |
| `ikev1 user-authentication` | F | có | Remove: login of users with ikev1 |
| `ikev1 user-authentication <xauth\|hybrid\|none>` | F | có | Login of users with IKEv1 (stored in the configuration; no effect in the simulation): xauth, hybrid, none |
| `ikev2 local-authentication certificate` | F | có | Do not use the certificate |
| `ikev2 local-authentication certificate <trustpoint>` | F | có | Prove ourselves with a certificate |
| `ikev2 local-authentication pre-shared-key` | F | có | Remove the key |
| `ikev2 local-authentication pre-shared-key <key>` | F | có | The key we prove ourselves with |
| `ikev2 pre-shared-key` | F | có | Remove the key |
| `ikev2 pre-shared-key <key>` | F | có | The same key on both sides; for users, the key their computers know the firewall by |
| `ikev2 remote-authentication certificate` | F | có | The peer shows a certificate that one of our authorities signed |
| `ikev2 remote-authentication eap` | F | có | Users log in with a name and password |
| `ikev2 remote-authentication eap query-identity` | F | có | Users log in with a name and password |
| `ikev2 remote-authentication pre-shared-key` | F | có | Remove the key of the peer |
| `ikev2 remote-authentication pre-shared-key <key>` | F | có | The key the peer has to know; it may differ from ours |
| `inspect <protocol...>` | F | có | dns \| ftp \| icmp \| icmp error \| tftp \| snmp \| http \| esmtp \| h323 h225 \| h323 ras \| ip-options \| ipsec-pass-thru \| netbios \| pptp \| rsh \| rtsp \| sip \| skinny \| sqlnet \| sunrpc \| xdmcp; http <url-filter or HTTP map>: dns, ftp, icmp, icmp error, tftp, snmp, http, esmtp, h323 h225, h323 ras, ip-options, ipsec-pass-thru, netbios, pptp, rsh, rtsp, sip, skinny, sqlnet, sunrpc, xdmcp |
| `inspect file` | F | có | Stop checking files |
| `inspect file <mode>` | F | có | Send unknown files to the sandbox: block known malware, hold until the verdict, or only monitor: block, hold, monitor |
| `inspect tls` | F | có | Stop reading HTTPS |
| `inspect tls <policy>` | F | có | Decrypt HTTPS as this ssl-policy says, so that IPS can read it |
| `integrity <algorithms...>` | R, F |  | sha512 \| sha384 \| sha256 \| sha \| null (with aes-gcm) |
| `interface <name...>` | R, S, F | có | Select an interface to configure |
| `interface range <list...>` | R, S, F |  | Configure several interfaces at once (g0/1 - 4) |
| `ip local pool <name>` | F | có | Remove the pool |
| `ip local pool <name> <range> mask <mask>` | F | có | Addresses for VPN users: <first>-<last> |
| `ip sla <1-2147483647>` | R, S |  | A probe that measures a path |
| `ip verify reverse-path interface <nameif>` | F | có | Drop packets whose source is not reached through the interface they came in by |
| `ip vrf <name>` | R, S |  | VRF for IPv4 (older form of vrf definition) |
| `ips` | F | có | Stop looking for attacks |
| `ips <mode> fail-open` | F |  | inline blocks attacks in web traffic, promiscuous only reports them: inline, promiscuous |
| `ips signature <id> disable` | F | có | Ignore one signature |
| `ipv6 dhcp pool <name>` | R, S |  | DHCPv6 pool: addresses, DNS, prefixes to delegate |
| `ipv6 icmp <action> <source...>` | F | có | permit\|deny any\|host <ipv6>\|<prefix> <nameif>: who may ping the firewall over IPv6 |
| `ipv6 local pool <name>` | F | có | Remove the pool |
| `ipv6 local pool <name> <first/prefix> <count>` | F |  | IPv6 addresses for VPN users: the first one, and how many |
| `ipv6 route <nameif> <prefix> <gateway>` | F | có | IPv6 static route out of a named interface (::/0 for the default route) |
| `ipv6 route <nameif> <prefix> <gateway> <distance>` | F | có | IPv6 static route with an administrative distance |
| `ipv6-address-pool` | F | có | No IPv6 addresses |
| `ipv6-address-pool <name>` | F | có | IPv6 addresses for the users as well |
| `isakmp keepalive` | F | có | Back to the default |
| `isakmp keepalive <rest...>` | F | có | Back to the default |
| `isakmp keepalive disable` | F |  | Do not ask whether the peer is there |
| `isakmp keepalive threshold <10-3600> retry <2-10>` | F |  | Notice a peer that is gone |
| `keyring local` | R | có | No keyring |
| `keyring local <name>` | R | có | Where the pre-shared keys are |
| `lifetime` | R, F | có | One day |
| `lifetime <120-86400>` | R |  | Seconds |
| `lifetime seconds <seconds>` | F |  | How long a tunnel lives before it is negotiated again |
| `logging asdm` | F | có | Remove: messages for the graphical manager |
| `logging asdm <level>` | F | có | Messages for the graphical manager (stored in the configuration; no effect in the simulation) |
| `logging asdm-buffer-size` | F | có | Remove: how many of them |
| `logging asdm-buffer-size <100-512>` | F | có | How many of them (stored in the configuration; no effect in the simulation) |
| `logging buffer-size` | F | có | The default size |
| `logging buffer-size <4096-1048576>` | F |  | Bytes of the log in memory |
| `logging class <class>` | F | có | Remove: messages of one kind |
| `logging class <class> <where...>` | F | có | Messages of one kind (stored in the configuration; no effect in the simulation) |
| `logging debug-trace` | F | có | Debug output to the log (stored in the configuration; no effect in the simulation) |
| `logging device-id hostname` | F |  | Put the name of the firewall in each message |
| `logging enable` | F | có | Turn logging on |
| `logging facility <16-23>` | F |  | Facility of messages to servers (20 is local4) |
| `logging flash-bufferwrap` | F | có | Copy the buffer to flash when it is full (stored in the configuration; no effect in the simulation) |
| `logging from-address` | F | có | Remove: sender of those |
| `logging from-address <address>` | F | có | Sender of those (stored in the configuration; no effect in the simulation) |
| `logging host <nameif> <server...>` | F | có | <ip> [udp/514 \| tcp/1470]: a syslog server and the interface it is behind |
| `logging list <name>` | F | có | Remove the set |
| `logging list <name> level <level>` | F |  | A set of messages by severity: emergencies, alerts, critical, errors, warnings, notifications, informational, debugging |
| `logging list <name> message <id-id>` | F |  | A set of messages by number: 302013 or 302013-302016 |
| `logging mail` | F | có | Remove: messages by e-mail |
| `logging mail <level>` | F | có | Messages by e-mail (stored in the configuration; no effect in the simulation) |
| `logging message <100000-999999>` | F | có | Log this message again |
| `logging message <100000-999999> level <level>` | F | có | Another severity for this message: emergencies, alerts, critical, errors, warnings, notifications, informational, debugging |
| `logging permit-hostdown` | F | có | Go on when a TCP syslog server is down (stored in the configuration; no effect in the simulation) |
| `logging queue` | F | có | Remove: messages that may wait |
| `logging queue <0-8192>` | F | có | Messages that may wait (stored in the configuration; no effect in the simulation) |
| `logging rate-limit <rate...>` | F | có | Messages per interval (stored in the configuration; no effect in the simulation) |
| `logging recipient-address <address>` | F | có | Who gets them (stored in the configuration; no effect in the simulation) |
| `logging standby` | F | có | The unit in reserve logs too (stored in the configuration; no effect in the simulation) |
| `logging timestamp` | F | có | Put the time before each message |
| `mac-address auto` | F | có | Addresses for shared interfaces (stored in the configuration; no effect in the simulation) |
| `management-access` | F | có | Only from its own network |
| `management-access <nameif>` | F | có | An interface that may be managed from inside a VPN tunnel |
| `match identity remote address <ip>` | R | có | Peers this profile is for |
| `match identity remote address <ip> <mask>` | R | có | Peers this profile is for |
| `monitor-interface <nameif>` | F | có | A failure here counts for failover (default) |
| `mtu <nameif>` | F | có | 1500 bytes |
| `mtu <nameif> <64-9198>` | F |  | Largest packet on an interface |
| `name <ip>` | F | có | Remove a name |
| `name <ip> <name>` | F | có | A name to type instead of an address |
| `names` | F | có | Use names for addresses |
| `nat` | F | có | Remove the translation of this object |
| `nat <pair> <1-2147483647> source <rule...>` | F |  | Put a rule at this place among the manual rules |
| `nat <pair> after-auto <1-2147483647> source <rule...>` | F |  | A rule at this place after object NAT |
| `nat <pair> after-auto source <rule...>` | F | có | A rule tried after object NAT |
| `nat <pair> dynamic <mapped...>` | F |  | (real,mapped) dynamic interface [ipv6]\|<object> |
| `nat <pair> source <rule...>` | F | có | (real,mapped) source static\|dynamic <object> <object\|interface\|pat-pool <object>> [destination static <mapped> <real>] [service <object> <object>] [dns] [unidirectional] [inactive] |
| `nat <pair> static <mapped...>` | F |  | (real,mapped) static <address\|object\|interface> [service tcp\|udp <real port> <mapped port>] |
| `nat <rule...>` | F | có | Remove the translation of this object |
| `nat-assigned-to-public-ip` | F | có | Remove: translate users to their public address |
| `nat-assigned-to-public-ip <nameif>` | F | có | Translate users to their public address (stored in the configuration; no effect in the simulation) |
| `nbns-server <address>` | F | có | Names of Windows computers (stored in the configuration; no effect in the simulation) |
| `network-object <address...>` | F | có | host <ip> \| <network> <mask> \| <ipv6 prefix> \| object <name> |
| `object network <name>` | F | có | A named host, subnet or range |
| `object service <name>` | F | có | A named service |
| `object-group icmp-type <name>` | F | có | A group of ICMP messages |
| `object-group network <name>` | F | có | A group of hosts and networks |
| `object-group protocol <name>` | F | có | A group of protocols |
| `object-group service <name>` | F | có | A group of services |
| `object-group service <name> <protocol>` | F | có | A group of ports of tcp, udp or both: tcp, udp, tcp-udp |
| `object-group-search access-control` | F | có | Search groups instead of expanding them (stored in the configuration; no effect in the simulation) |
| `override-account-disable` | F | có | Let accounts in that are switched off (stored in the configuration; no effect in the simulation) |
| `override-svc-download enable` | F | có | No client download (stored in the configuration; no effect in the simulation) |
| `pager lines` | F | có | Remove: lines before a pause |
| `pager lines <0-2147483647>` | F | có | Lines before a pause (stored in the configuration; no effect in the simulation) |
| `passwd` | F | có | No telnet password |
| `passwd <password>` | F |  | Password of telnet logins |
| `password <password>` | F |  | Password of telnet logins |
| `password encryption aes` | F | có | Encrypt keys in the configuration (stored in the configuration; no effect in the simulation) |
| `password-management` | F | có | Tell users that a password runs out (stored in the configuration; no effect in the simulation) |
| `password-management password-expire-in-days <0-180>` | F | có | Tell users that a password runs out (stored in the configuration; no effect in the simulation) |
| `password-policy lifetime` | F | có | Remove: days a password lasts |
| `password-policy lifetime <0-65536>` | F | có | Days a password lasts (stored in the configuration; no effect in the simulation) |
| `password-policy minimum-changes` | F | có | Remove: characters to change |
| `password-policy minimum-changes <0-32>` | F | có | Characters to change (stored in the configuration; no effect in the simulation) |
| `password-policy minimum-length` | F | có | Any length |
| `password-policy minimum-length <3-32>` | F |  | Shortest password accepted |
| `password-policy minimum-lowercase` | F | có | Remove: small letters in a password |
| `password-policy minimum-lowercase <0-32>` | F | có | Small letters in a password (stored in the configuration; no effect in the simulation) |
| `password-policy minimum-numeric` | F | có | Remove: digits in a password |
| `password-policy minimum-numeric <0-32>` | F | có | Digits in a password (stored in the configuration; no effect in the simulation) |
| `password-policy minimum-special` | F | có | Remove: signs in a password |
| `password-policy minimum-special <0-32>` | F | có | Signs in a password (stored in the configuration; no effect in the simulation) |
| `password-policy minimum-uppercase` | F | có | Remove: capitals in a password |
| `password-policy minimum-uppercase <0-32>` | F | có | Capitals in a password (stored in the configuration; no effect in the simulation) |
| `peer <name>` | R | có | A peer, by any name |
| `peer-id-validate` | F | có | Remove: whether the name of the peer has to fit its certificate |
| `peer-id-validate <req\|cert\|nocheck>` | F | có | Whether the name of the peer has to fit its certificate (stored in the configuration; no effect in the simulation): req, cert, nocheck |
| `permit domain <domain>` | F | có | A domain and everything under it (* for every site) |
| `permit url <address>` | F | có | One part of a site: <domain>/<path> and everything under it, /ad* for a beginning. HTTPS has to be decrypted (ssl-policy) |
| `pki trustpoint` | R | có | Any certificate we have |
| `pki trustpoint <name>` | R | có | The certificate to show |
| `police input` | F | có | No limit |
| `police input <8000-2000000000>` | F |  | Bits per second; more is dropped |
| `police input <8000-2000000000> <1000-512000000>` | F |  | Bits per second and a burst in bytes |
| `police input <8000-2000000000> <1000-512000000> conform-action transmit exceed-action drop` | F |  | The same, written in full |
| `police output` | F | có | No limit |
| `police output <8000-2000000000>` | F |  | Bits per second; more is dropped |
| `police output <8000-2000000000> <1000-512000000>` | F |  | Bits per second and a burst in bytes |
| `police output <8000-2000000000> <1000-512000000> conform-action transmit exceed-action drop` | F |  | The same, written in full |
| `policy-map <name>` | F | có | What happens to each class of traffic; global_policy is there from the start |
| `policy-map type inspect dns <name>` | F |  | Settings of DNS inspection |
| `policy-map type inspect http <name>` | F | có | What happens to web requests |
| `port-object <ports...>` | F | có | eq <port> \| range <first> <last> |
| `pre-shared-key` | R | có | Forget the keys |
| `pre-shared-key <key...>` | R |  | [local \| remote] key; without either it is used both ways |
| `pre-shared-key <which>` | R | có | Forget the local or the remote key: local, remote |
| `prefix-list <rule...>` | F | có | As on a router |
| `prf` | F | có | The same as the integrity algorithm |
| `prf <algorithm>` | F | có | What keys are made with: sha512 \| sha384 \| sha256 \| sha: sha512, sha384, sha256, sha |
| `priority` | F | có | Send this class first when an interface is busy |
| `priority-queue <nameif>` | F | có | A queue for priority classes (stored in the configuration; no effect in the simulation) |
| `privilege <what...>` | F | có | cmd \| show \| clear level <n> mode exec command <word> (stored in the configuration; no effect in the simulation) |
| `prompt` | F | có | Only the name |
| `prompt <words...>` | F |  | hostname \| domain \| priority \| state \| context: hostname, domain, priority, state, context |
| `proposal <name>` | R, S, F | có | Offer this proposal |
| `protocol esp encryption <algorithms...>` | F |  | aes-256 \| aes-192 \| aes \| 3des \| aes-gcm-256 \| aes-gcm-192 \| aes-gcm: aes-256, aes-192, aes, 3des, aes-gcm-256, aes-gcm-192, aes-gcm |
| `protocol esp integrity <algorithms...>` | F |  | sha512 \| sha384 \| sha256 \| sha \| null (with aes-gcm): sha512, sha384, sha256, sha, null |
| `proxy-auth sdi` | F | có | One-time passwords (stored in the configuration; no effect in the simulation) |
| `quota management-session` | F | có | Remove: management sessions at once |
| `quota management-session <0-15>` | F | có | Management sessions at once (stored in the configuration; no effect in the simulation) |
| `radius-reject-message` | F | có | Show why a login was refused (stored in the configuration; no effect in the simulation) |
| `range <low> <high>` | F | có | First and last address |
| `regex <name>` | F | có | Delete a pattern |
| `regex <name> <pattern...>` | F |  | A pattern for HTTP inspection, in quotes |
| `route <nameif> <network> <mask> <gateway>` | F | có | Static route out of a named interface (0 0 for the default route) |
| `route <nameif> <network> <mask> <gateway> <distance>` | F | có | Static route with an administrative distance |
| `route <nameif> <network> <mask> <gateway> <distance> track <1-1000>` | F | có | Static route that goes away when a track object is down |
| `route null0 <network> <mask>` | F | có | Drop what goes there |
| `same-security-traffic permit <scope>` | F | có | inter-interface \| intra-interface: inter-interface, intra-interface |
| `scep-enrollment enable` | F | có | Users get certificates here (stored in the configuration; no effect in the simulation) |
| `secondary-authentication-server-group` | F | có | Remove: a second login |
| `secondary-authentication-server-group <name>` | F | có | A second login (stored in the configuration; no effect in the simulation) |
| `service <service...>` | F |  | tcp\|udp [source <ports>] [destination <ports>] \| icmp [type] |
| `service resetinbound` | F | có | Answer refused connections with a reset (stored in the configuration; no effect in the simulation) |
| `service resetoutbound` | F | có | Answer refused connections to the outside with a reset (stored in the configuration; no effect in the simulation) |
| `service resetoutside` | F | có | Answer refused connections from outside with a reset (stored in the configuration; no effect in the simulation) |
| `service sw-reset-button` | F | có | The reset button (stored in the configuration; no effect in the simulation) |
| `service-object <service...>` | F | có | tcp\|udp destination eq <port> \| icmp \| object <name> |
| `service-policy <map> interface <nameif>` | F | có | Apply a policy map to one interface |
| `service-policy global_policy global` | F |  | Apply the global policy (always on) |
| `set connection <options...>` | F | có | conn-max \| embryonic-conn-max \| per-client-max <n> \| decrement-ttl \| timeout idle\|half-closed\|embryonic <hh:mm:ss> \| advanced-options tcp-state-bypass |
| `sla monitor <1-2147483647>` | F | có | A probe that watches a provider |
| `sla monitor schedule <1-2147483647>` | F | có | Stop the probe |
| `sla monitor schedule <1-2147483647> life forever start-time now` | F |  | Start the probe |
| `snmp-server enable` | F |  | Answer SNMP |
| `snmp-server host <nameif> <options...>` | F | có | <ip> community <text> [version 2c] \| <ip> version 3 <user>: where traps go: community, version, poll, trap |
| `ssh <network> <mask> <nameif>` | F | có | Hosts that may manage the firewall with SSH |
| `ssh <prefix> <nameif>` | F | có | IPv6 hosts (X:X::/<0-128>) that may manage the firewall with SSH |
| `ssh cipher encryption` | F | có | Remove: ciphers of ssh |
| `ssh cipher encryption <level>` | F | có | Ciphers of SSH (stored in the configuration; no effect in the simulation) |
| `ssh cipher integrity` | F | có | Remove: integrity of ssh |
| `ssh cipher integrity <level>` | F | có | Integrity of SSH (stored in the configuration; no effect in the simulation) |
| `ssh key-exchange group` | F | có | Remove: key exchange of ssh |
| `ssh key-exchange group <group>` | F | có | Key exchange of SSH (stored in the configuration; no effect in the simulation) |
| `ssh timeout <1-60>` | F |  | Minutes a quiet SSH or telnet session stays open |
| `ssh version` | F | có | Both versions |
| `ssh version <1-2>` | F |  | Version of SSH |
| `ssl cipher <version>` | F | có | Remove: ciphers by tls version |
| `ssl cipher <version> <level>` | F | có | Ciphers by TLS version (stored in the configuration; no effect in the simulation) |
| `ssl client-version` | F | có | Remove: oldest tls version used |
| `ssl client-version <tlsv1\|tlsv1.1\|tlsv1.2>` | F | có | Oldest TLS version used (stored in the configuration; no effect in the simulation): tlsv1, tlsv1.1, tlsv1.2 |
| `ssl dh-group` | F | có | Remove: diffie-hellman group |
| `ssl dh-group <group14\|group19\|group20\|group21\|group24>` | F | có | Diffie-Hellman group (stored in the configuration; no effect in the simulation): group14, group19, group20, group21, group24 |
| `ssl ecdh-group` | F | có | Remove: elliptic curve group |
| `ssl ecdh-group <group19\|group20\|group21>` | F | có | Elliptic curve group (stored in the configuration; no effect in the simulation): group19, group20, group21 |
| `ssl server-version` | F | có | Remove: oldest tls version accepted |
| `ssl server-version <tlsv1\|tlsv1.1\|tlsv1.2\|dtlsv1\|dtlsv1.2>` | F | có | Oldest TLS version accepted (stored in the configuration; no effect in the simulation): tlsv1, tlsv1.1, tlsv1.2, dtlsv1, dtlsv1.2 |
| `ssl trust-point` | F | có | Show a temporary certificate again |
| `ssl trust-point <trustpoint>` | F | có | The certificate VPN users are shown |
| `ssl-policy <name>` | F | có | Which HTTPS connections the firewall reads |
| `stack-mac persistent timer` | R, S | có | Take the MAC address of a new active switch after 4 minutes |
| `stack-mac persistent timer <0-60>` | R, S |  | Minutes until the stack changes its MAC address, 0 for never |
| `strip-group` | F | có | Leave the group out of the name (stored in the configuration; no effect in the simulation) |
| `strip-realm` | F | có | an@corp.vn logs in as an |
| `subnet <network> <mask>` | F | có | A network and its mask |
| `subnet <prefix>` | F | có | An IPv6 network: X:X::/<0-128> |
| `switch <1-9> priority <1-15>` | R, S |  | Priority in the election of the active switch |
| `switch <1-9> provision` | R, S | có | Stop expecting a switch under this number |
| `switch <1-9> provision <type>` | R, S |  | Expect a switch of a type under this number |
| `switch <1-9> renumber <1-9>` | R, S |  | New number for a member, from its next boot |
| `sysopt connection permit-vpn` | F | có | Traffic from a tunnel skips the interface access lists (default) |
| `sysopt connection preserve-vpn-flows` | F | có | Keep connections when a tunnel drops (stored in the configuration; no effect in the simulation) |
| `sysopt connection reclassify-vpn` | F | có | Look at old connections when a tunnel comes up (stored in the configuration; no effect in the simulation) |
| `sysopt connection tcpmss` | F | có | Leave the segment size alone |
| `sysopt connection tcpmss <500-1460>` | F |  | Largest TCP segment for connections through the firewall |
| `sysopt connection timewait` | F | có | Hold closed connections a while (stored in the configuration; no effect in the simulation) |
| `sysopt noproxyarp <nameif>` | F | có | Do not answer ARP for translated addresses |
| `telnet <network> <mask> <nameif>` | F | có | Hosts that may manage the firewall with TELNET |
| `telnet <prefix> <nameif>` | F | có | IPv6 hosts (X:X::/<0-128>) that may manage the firewall with TELNET |
| `telnet timeout <1-1440>` | F |  | Minutes a quiet telnet session stays open |
| `terminal width` | F | có | Remove: width of the terminal |
| `terminal width <0-511>` | F | có | Width of the terminal (stored in the configuration; no effect in the simulation) |
| `threat-detection basic-threat` | F | có | Count refused packets by reason (stored in the configuration; no effect in the simulation) |
| `threat-detection rate <rate...>` | F | có | Limits before a message (stored in the configuration; no effect in the simulation) |
| `threat-detection scanning-threat` | F | có | Notice hosts that scan addresses and ports |
| `threat-detection scanning-threat shun` | F |  | Notice scanners and shut them out |
| `threat-detection scanning-threat shun duration` | F | có | Back to one hour |
| `threat-detection scanning-threat shun duration <30-2592000>` | F |  | Seconds a scanner stays shut out |
| `threat-detection scanning-threat shun except ip-address <network> <mask>` | F | có | Never shut these addresses out |
| `threat-detection statistics` | F | có | Count traffic of rules and hosts (stored in the configuration; no effect in the simulation) |
| `threat-detection statistics <access-list\|host\|port\|protocol\|tcp-intercept>` | F | có | Count traffic of one kind (stored in the configuration; no effect in the simulation): access-list, host, port, protocol, tcp-intercept |
| `time-range <name>` | R, S, F | có | When access list entries apply |
| `timeout conn` | F | có | Back to the default |
| `timeout conn <hh:mm:ss>` | F | có | How long an idle connection is kept |
| `timeout conn-holddown` | F | có | Remove: when the route of a connection is gone |
| `timeout conn-holddown <hh:mm:ss>` | F | có | When the route of a connection is gone (stored in the configuration; no effect in the simulation) |
| `timeout embryonic` | F | có | Back to the default |
| `timeout embryonic <hh:mm:ss>` | F | có | How long an idle connection is kept |
| `timeout floating-conn` | F | có | Remove: when a better route appears |
| `timeout floating-conn <hh:mm:ss>` | F | có | When a better route appears (stored in the configuration; no effect in the simulation) |
| `timeout h225` | F | có | Remove: h.225 signalling |
| `timeout h225 <hh:mm:ss>` | F | có | H.225 signalling (stored in the configuration; no effect in the simulation) |
| `timeout h323` | F | có | Remove: h.323 calls |
| `timeout h323 <hh:mm:ss>` | F | có | H.323 calls (stored in the configuration; no effect in the simulation) |
| `timeout half-closed` | F | có | Back to the default |
| `timeout half-closed <hh:mm:ss>` | F | có | How long an idle connection is kept |
| `timeout icmp` | F | có | Back to the default |
| `timeout icmp <hh:mm:ss>` | F | có | How long an idle connection is kept |
| `timeout mgcp` | F | có | Remove: mgcp |
| `timeout mgcp <hh:mm:ss>` | F | có | MGCP (stored in the configuration; no effect in the simulation) |
| `timeout pat-xlate` | F | có | The default |
| `timeout pat-xlate <hh:mm:ss>` | F | có | How long an unused port translation is kept (0:00:30) |
| `timeout sctp` | F | có | Remove: sctp |
| `timeout sctp <hh:mm:ss>` | F | có | SCTP (stored in the configuration; no effect in the simulation) |
| `timeout sip` | F | có | Remove: sip calls |
| `timeout sip <hh:mm:ss>` | F | có | SIP calls (stored in the configuration; no effect in the simulation) |
| `timeout sip_media` | F | có | Remove: voice of sip calls |
| `timeout sip_media <hh:mm:ss>` | F | có | Voice of SIP calls (stored in the configuration; no effect in the simulation) |
| `timeout sunrpc` | F | có | Remove: sun rpc |
| `timeout sunrpc <hh:mm:ss>` | F | có | Sun RPC (stored in the configuration; no effect in the simulation) |
| `timeout tcp-proxy-reassembly` | F | có | Remove: segments waiting to be put in order |
| `timeout tcp-proxy-reassembly <hh:mm:ss>` | F | có | Segments waiting to be put in order (stored in the configuration; no effect in the simulation) |
| `timeout uauth` | F | có | Remove: how long a login lasts |
| `timeout uauth <hh:mm:ss> <absolute\|inactivity>` | F | có | How long a login lasts (stored in the configuration; no effect in the simulation): absolute, inactivity |
| `timeout udp` | F | có | Back to the default |
| `timeout udp <hh:mm:ss>` | F | có | How long an idle connection is kept |
| `timeout xlate` | F | có | The default |
| `timeout xlate <hh:mm:ss>` | F | có | How long an unused address translation is kept (3:00:00) |
| `track <1-1000>` | R, S, F | có | Open a track object |
| `track <1-1000> interface <name> ip routing` | R, S, F |  | Up while the interface is up and has an address |
| `track <1-1000> interface <name> line-protocol` | R, S, F |  | Follow the state of an interface |
| `track <1-1000> ip route <network> <mask> reachability` | R, S |  | Up while the route is in the table |
| `track <1-1000> ip sla <1-2147483647>` | R, S |  | Follow a probe: up while it answers in time |
| `track <1-1000> ip sla <1-2147483647> state` | R, S |  | Follow a probe: up while it answers in time |
| `track <1-1000> list boolean <how>` | R, S, F |  | Up when all (and) or one (or) of its objects are |
| `track <1-1000> list threshold <how>` | R, S, F |  | Up when enough of its objects are |
| `track <1-1000> rtr <1-2147483647> reachability` | F |  | Follow a probe |
| `tunnel-group <ip>` | F | có | Remove the peer or the connection profile |
| `tunnel-group <ip> <part...>` | F | có | Remove the peer, or only some of its settings (ipsec-attributes, general-attributes, webvpn-attributes) |
| `tunnel-group <ip> type ipsec-l2l` | F |  | A site-to-site VPN peer |
| `tunnel-group <name> general-attributes` | F |  | Policy of another site; for users also pool and login servers |
| `tunnel-group <name> ipsec-attributes` | F |  | The key shared with this peer, or IKEv2 for the users of a profile |
| `tunnel-group <name> type remote-access` | F |  | A connection profile for VPN users |
| `tunnel-group <name> webvpn-attributes` | F |  | The names users pick from |
| `tunnel-group-map default-group` | F | có | Remove: the group when nothing fits |
| `tunnel-group-map default-group <name>` | F | có | The group when nothing fits (stored in the configuration; no effect in the simulation) |
| `tunnel-group-map enable <rules\|ou\|ike-id\|peer-ip>` | F | có | How a certificate picks a tunnel group (stored in the configuration; no effect in the simulation): rules, ou, ike-id, peer-ip |
| `url-filter <name>` | F | có | A list of web sites to allow or block |
| `username <name>` | F | có | Delete a local user |
| `username <name> attributes` | F | có | What is different for one user |
| `username-from-certificate` | F | có | Remove: which part of the certificate is the name |
| `username-from-certificate <fields...>` | F | có | Which part of the certificate is the name (stored in the configuration; no effect in the simulation) |
| `vpdn group <name>` | F | có | Remove the provider |
| `vpdn group <name> localname <username>` | F | có | The subscriber name at the provider |
| `vpdn group <name> ppp authentication <method>` | F | có | pap \| chap: pap, chap |
| `vpdn group <name> request dialout pppoe` | F | có | A provider to dial with PPPoE |
| `vpdn username <name>` | F | có | Remove a subscriber name |
| `vpdn username <name> password <password>` | F |  | Password of a subscriber name |
| `vpn-sessiondb max-anyconnect-premium-or-essentials-limit` | F | có | Remove: users at once |
| `vpn-sessiondb max-anyconnect-premium-or-essentials-limit <1-10000>` | F | có | Users at once (stored in the configuration; no effect in the simulation) |
| `vpn-sessiondb max-other-vpn-limit` | F | có | Remove: site-to-site tunnels at once |
| `vpn-sessiondb max-other-vpn-limit <1-10000>` | F | có | Site-to-site tunnels at once (stored in the configuration; no effect in the simulation) |
| `vrf definition <name>` | R, S |  | VRF: a routing table, and a router, of its own |
| `webvpn` | F | có | VPN over TLS for users |
| `without-csd` | F | có | No host scan (stored in the configuration; no effect in the simulation) |
| `xlate per-session <rule...>` | F | có | permit \| deny, and the traffic whose translation ends with the connection (stored in the configuration; no effect in the simulation) |

## EXEC khác

| Lệnh | Thiết bị | `no` | Tác dụng |
|---|---|---|---|
| `archive config` | R, S, F |  | Archive the running configuration now |
| `capture <name>` | F | có | Stop and forget a capture |
| `capture <name> <options...>` | F |  | interface <nameif> \| match <protocol> <source> <destination> \| access-list <acl> \| type asp-drop [all\|<reason>] \| buffer <bytes> \| circular-buffer: keep a copy of packets: type, interface, match, access-list, buffer, circular-buffer, stop |
| `capture <name> stop` | F | có | Go on capturing |
| `cd` | R, S, F |  | flash:<folder>: change folder |
| `cd <folder>` | R, S, F |  | flash:<folder>: change folder |
| `clock set <time> <day> <month> <year>` | R, S, F |  | hh:mm:ss day month year (local time) |
| `configure confirm` | R, S, F |  | Keep the changes: cancel the pending rollback |
| `configure memory` | R, S, F |  | Add the saved configuration to the running one |
| `configure replace <url>` | R, S, F |  | Replace the running-config with a file (asks to confirm) |
| `configure replace <url> <options...>` | R, S, F |  | [list] [force] [time <minutes>]: list the commands, skip the question, or roll back unless confirmed |
| `configure revert now` | R, S, F |  | Roll back to the archived configuration at once |
| `configure revert timer <minutes>` | R, S, F |  | Restart the rollback timer |
| `configure terminal` | R, S, F |  | Enter configuration mode |
| `configure terminal revert timer <minutes>` | R, S, F |  | Configure with a safety net: roll back unless "configure confirm" within the time |
| `configure terminal revert timer idle <minutes>` | R, S, F |  | Roll back if nothing is typed for the time |
| `copy /pcap <source> <destination>` | F |  | capture:<name> disk0:<file>: keep a capture as text |
| `copy <source> <destination>` | R, S, F |  | running-config \| startup-config \| flash:[file] \| tftp: \| ftp: \| scp: \| sftp: (URLs such as tftp://10.0.0.100/r1-confg work too) |
| `crypto ca server grant <request>` | F |  | Sign a waiting request: its number, or all |
| `crypto ca server reject <request>` | F |  | Turn a waiting request down |
| `crypto ca server revoke <serial>` | F |  | Take a certificate back |
| `crypto pki server <name> grant <request>` | R, S |  | Sign a waiting request: its number, or all |
| `crypto pki server <name> reject <request>` | R, S |  | Turn a waiting request down |
| `crypto pki server <name> revoke <serial>` | R, S |  | Take a certificate back |
| `delete /force /recursive <file>` | R, S, F |  | Delete a folder and all in it |
| `delete /force <file>` | R, S, F |  | Delete without asking |
| `delete /recursive /force <file>` | R, S, F |  | Delete a folder and all in it |
| `delete /recursive <file>` | R, S, F |  | Delete a folder and all in it |
| `delete <file>` | R, S, F |  | flash:<file>: delete a file |
| `dir` | R, S, F |  | Files in flash |
| `dir <filesystem>` | R, S, F |  | flash:[folder] |
| `dir all` | R, S, F |  | Files of every file system |
| `dir nvram:` | R, S, F |  | Files in NVRAM |
| `disable` | R, S, F |  | Turn off privileged commands |
| `disable <0-15>` | R, S, F |  | Go down to a privilege level |
| `disconnect` | R, S, F |  | Close a suspended connection |
| `disconnect <connection>` | R, S, F |  | Close a suspended connection |
| `enable` | R, S, F |  | Turn on privileged commands |
| `enable <1-15>` | R, S, F |  | Go to a privilege level |
| `enable view` | R, S |  | Go into the root view, to define views |
| `enable view <name>` | R, S |  | See only what a view includes |
| `erase nvram:` | R, S, F |  | Erase the startup configuration |
| `erase startup-config` | R, S, F |  | Erase the startup configuration |
| `event manager run <name>` | R, S |  | Run an applet now (event none) |
| `failover active` | F | có | Make this unit the active one |
| `failover exec <unit> <command...>` | F |  | active \| standby \| mate: run a command on that unit: active, standby, mate |
| `failover reload-standby` | F |  | Restart the unit in reserve |
| `failover reset` | F |  | Look at the other unit and the interfaces afresh |
| `hw-module beacon switch` | R, S, F | có | Remove: on\|off: the blue locator light |
| `hw-module beacon switch <1-9> <state>` | R, S, F | có | on\|off: the blue locator light (stored in the configuration; no effect in the simulation) |
| `logout` | R, S, F |  | Exit from the EXEC |
| `mkdir <folder>` | R, S, F |  | Make a folder in flash |
| `monitor capture <name>` | S | có | Remove a capture |
| `monitor capture <name> <what...>` | S |  | interface <if> in\|out\|both \| match ipv4 any any \| buffer size <MB> \| limit \| start \| stop \| clear \| export flash:<file>: interface, match, access-list, buffer, limit, start, stop, clear, export |
| `more <file>` | R, S, F |  | flash:<file>: show a file |
| `packet-tracer input <nameif> <protocol> <packet...>` | F |  | tcp\|udp <source> <port> <destination> <port> \| icmp <source> 8 0 <destination>: what would happen to this packet |
| `ping` | R, S, F |  | Send echo messages |
| `ping <host>` | R, S, F |  | Send echo messages |
| `ping <host> <options...>` | R, S, F |  | Echo options: repeat, size, source, timeout, df-bit |
| `ping ip <host>` | R, S, F |  | IP echo |
| `ping ipv6 <host>` | R, S, F |  | IPv6 echo |
| `ping ipv6 <host> <options...>` | R, S, F |  | IPv6 echo options: repeat, size, source, timeout |
| `ping tcp <host> <port>` | F |  | Does a TCP port answer? |
| `ping vrf <vrf> <host>` | R, S |  | Send echo messages, in a VRF |
| `ping vrf <vrf> <host> <options...>` | R, S |  | Echo options, in a VRF: repeat, size, source, timeout, df-bit |
| `pwd` | R, S, F |  | The folder you are in |
| `redundancy force-switchover` | R, S |  | Hand over to the standby switch |
| `reload` | R, S, F |  | Halt and perform a cold restart |
| `reload at <hh:mm>` | R, S, F |  | Reload at a specific time |
| `reload at <hh:mm> <day-month-reason...>` | R, S, F |  | Reload at a time and date, with a reason |
| `reload cancel` | R, S, F |  | Cancel a scheduled reload |
| `reload in <mmm\|hhh:mm>` | R, S, F |  | Reload after a time interval |
| `reload in <mmm\|hhh:mm> <reason...>` | R, S, F |  | Reload after a time interval, with a reason |
| `reload noconfirm` | F |  | Restart without questions |
| `reload slot <1-9>` | R, S, F |  | Reload one member of the stack |
| `rename <from> <to>` | R, S, F |  | Rename a file in flash |
| `resume` | R, S, F |  | Go back to a suspended connection (Ctrl+Shift+6, then x, suspends one) |
| `resume <connection>` | R, S, F |  | Go back to a suspended connection (Ctrl+Shift+6, then x, suspends one) |
| `rmdir <folder>` | R, S, F |  | Remove an empty folder |
| `send <line...>` | R, S, F |  | Message to other terminals: * \| <line number> \| console 0 \| vty <n>: *, console, vty |
| `send log <text...>` | R, S, F |  | Put a line in the log |
| `session switch <1-9>` | R, S, F |  | Console of a member that lost touch with this stack and runs on by itself |
| `shun <ip>` | F | có | Drop everything from a host at once |
| `ssh <args...>` | R, S, F |  | -l <user> <ip>: open an SSH session |
| `switch <1-9> stack port <1-2> <enable\|disable>` | R, S |  | Enable or disable a stack port: enable, disable |
| `systat` | R, S, F |  | Who is on the console and the VTY lines |
| `telnet <host>` | R, S, F |  | Open a telnet connection (address or name) |
| `telnet <host> <port>` | R, S, F |  | Open a TCP connection to a port |
| `terminal history size <lines>` | R, S, F |  | Set history buffer size |
| `terminal length <lines>` | R, S, F |  | Set number of lines on a screen (0 = no paging) |
| `terminal monitor` | R, S, F |  | Copy debug output to the current terminal line |
| `terminal no monitor` | R, S, F |  | Stop copying debug output to this line |
| `terminal pager <lines>` | F |  | Lines shown before a pause (0: no pause) |
| `terminal width <columns>` | R, S, F |  | Set width of the display terminal |
| `test aaa group <group> <user> <password> legacy` | R, S, F |  | Ask the servers in a group to authenticate a user |
| `test aaa-server authentication <group> host <ip> username <user> password <password>` | F |  | Ask a server to check a login |
| `test cable-diagnostics tdr interface <name...>` | R, S, F |  | Measure the cable on a port |
| `test regex <text> <pattern>` | F |  | Try a pattern |
| `traceroute <host>` | R, S, F |  | Trace route to destination |
| `traceroute <host> <options...>` | R, S, F |  | [source <address\|interface>] [probe <n>] [timeout <s>] [ttl <min> <max>] [numeric]: source, numeric, probe, timeout, ttl |
| `traceroute <host> source <nameif>` | F |  | The way to a host from a named interface |
| `traceroute vrf <vrf> <host>` | R, S |  | Trace route to destination, in a VRF |
| `traceroute vrf <vrf> <host> <options...>` | R, S |  | [source <address\|interface>] [probe <n>] [timeout <s>] [ttl <min> <max>] [numeric], in a VRF: source, numeric, probe, timeout, ttl |
| `udld reset` | S |  | Bring back the ports UDLD shut |
| `verify /md5 <file>` | R, S, F |  | MD5 of a file in flash, to compare with the one published |
| `verify /md5 <file> <expected>` | R, S, F |  | MD5 of a file in flash, to compare with the one published |
| `vpn-sessiondb logoff all` | F |  | Disconnect every user |
| `vpn-sessiondb logoff ipaddress <ip>` | F |  | Take the tunnel of one site down |
| `vpn-sessiondb logoff l2l` | F |  | Take every site-to-site tunnel down |
| `vpn-sessiondb logoff name <name>` | F |  | Disconnect one user |
| `vpn-sessiondb logoff tunnel-group <name>` | F |  | Disconnect everybody of one tunnel group |
| `vtp primary` | S |  | Become the server that may change the VLANs (version 3) |
| `where` | R, S, F |  | Telnet and SSH connections opened from here |
| `who` | R, S, F |  | Who is on the console and the VTY lines |
| `write` | R, S, F |  | Save the configuration |
| `write erase` | R, S, F |  | Erase the startup configuration |
| `write memory` | R, S, F |  | Save the configuration |
| `write standby` | F |  | Copy the configuration to the other unit again |
| `write terminal` | R, S, F |  | Show the running configuration |

## Định tuyến

| Lệnh | Thiết bị | `no` | Tác dụng |
|---|---|---|---|
| `address-family ipv4` | R, S, F |  | IPv4 unicast |
| `address-family ipv4 autonomous-system <as>` | R, S |  | EIGRP for IPv4 in this instance |
| `address-family ipv4 unicast` | R, S, F |  | IPv4 unicast |
| `address-family ipv4 unicast autonomous-system <as>` | R, S | có | EIGRP for IPv4 in this instance |
| `address-family ipv4 unicast vrf <vrf> autonomous-system <as>` | R, S |  | EIGRP in a VRF |
| `address-family ipv4 vrf <vrf>` | R, S | có | BGP in a VRF, IPv4 |
| `address-family ipv4 vrf <vrf> autonomous-system <as>` | R, S |  | EIGRP in a VRF |
| `address-family ipv6` | R, S, F | có | IPv6 unicast |
| `address-family ipv6 autonomous-system <as>` | R, S |  | EIGRP for IPv6 in this instance |
| `address-family ipv6 unicast` | R, S, F | có | IPv6 unicast |
| `address-family ipv6 unicast autonomous-system <as>` | R, S | có | EIGRP for IPv6 in this instance |
| `address-family ipv6 vrf <vrf>` | R, S | có | BGP in a VRF, IPv6 |
| `address-family vpnv4` | R, S | có | Routes of the VRFs, to the other provider edge routers |
| `address-family vpnv4 unicast` | R, S |  | Routes of the VRFs, to the other provider edge routers |
| `address-family vpnv6` | R, S | có | IPv6 routes of the VRFs, to the other provider edge routers |
| `address-family vpnv6 unicast` | R, S |  | IPv6 routes of the VRFs, to the other provider edge routers |
| `adjacency stagger` | R, S, F | có | Remove: neighbors brought up at one time |
| `adjacency stagger <1-1000> <1-1000>` | R, S, F | có | Neighbors brought up at one time (stored in the configuration; no effect in the simulation) |
| `af-interface <name...>` | R, S |  | default, or an interface: timers, authentication, summaries: default |
| `aggregate-address <ip> <mask>` | R, S, F | có | Configure BGP aggregate entries |
| `aggregate-address <ip> <mask> <options...>` | R, S, F | có | [as-set] [summary-only] [suppress-map <map>] [attribute-map <map>]: as-set, summary-only, suppress-map, attribute-map |
| `aggregate-address <prefix>` | R, S, F | có | IPv6: configure BGP aggregate entries |
| `aggregate-address <prefix> summary-only` | R, S, F |  | IPv6: filter more specific routes from updates |
| `area <area> authentication` | R, S, F | có | Simple password authentication in the area |
| `area <area> authentication ipsec spi <spi> md5 <key>` | R, S, F | có | IPv6: authenticate the area with IPsec |
| `area <area> authentication message-digest` | R, S, F | có | Message digest authentication in the area |
| `area <area> default-cost` | R, S, F | có | Metric 1 |
| `area <area> default-cost <0-16777215>` | R, S, F | có | Metric of the default route sent into a stub area |
| `area <area> filter-list prefix <name> <direction>` | R, S, F | có | Filter the networks that pass between areas |
| `area <area> nssa` | R, S, F | có | Not-so-stubby area: external routes may start here |
| `area <area> nssa default-information-originate` | R, S, F | có | NSSA with a default route from the border router |
| `area <area> nssa no-redistribution` | R, S, F | có | NSSA that hears nothing this border router redistributes |
| `area <area> nssa no-summary` | R, S, F | có | Totally NSSA: only a default route comes in |
| `area <area> nssa translate` | R, S, F | có | Remove: always translate type 7 lsas here |
| `area <area> nssa translate type7 always` | R, S, F | có | Always translate type 7 LSAs here (stored in the configuration; no effect in the simulation) |
| `area <area> range <ip> <mask>` | R, S, F | có | Summarize routes between areas |
| `area <area> range <ip> <mask> not-advertise` | R, S, F | có | Hide these networks from other areas |
| `area <area> range <prefix>` | R, S, F | có | IPv6: summarize routes between areas |
| `area <area> range <prefix> not-advertise` | R, S, F | có | IPv6: hide these networks from other areas |
| `area <area> stub` | R, S, F | có | Stub area: no external routes, a default route instead |
| `area <area> stub no-summary` | R, S, F | có | Totally stubby area: only a default route comes in |
| `area <area> virtual-link <router-id>` | R, S, F | có | Reach the backbone across this area |
| `area <area> virtual-link <router-id> authentication` | R, S, F | có | Remove: authenticate the virtual link with md5 |
| `area <area> virtual-link <router-id> authentication message-digest` | R, S, F | có | Authenticate the virtual link with MD5 (stored in the configuration; no effect in the simulation) |
| `area-password` | R, S | có | No password |
| `area-password <password>` | R, S | có | Clear text password in level 1 link state packets |
| `authentication key-chain` | R, S | có | Remove the key chain |
| `authentication key-chain <chain>` | R, S | có | Key chain with the authentication keys |
| `authentication key-chain <chain> <level>` | R, S | có | The keys, for one level |
| `authentication mode` | R, S | có | No authentication |
| `authentication mode <mode>` | R, S | có | md5 or text, for both levels: md5, text |
| `authentication mode <mode> <level>` | R, S | có | For one level |
| `authentication mode hmac-sha-256 <0-7> <password>` | R, S |  | 0: the password as it is |
| `authentication mode hmac-sha-256 <password>` | R, S |  | HMAC-SHA-256 with this password |
| `authentication mode md5` | R, S |  | Keyed message digest |
| `auto-cost reference-bandwidth` | R, S, F | có | Back to 100 Mbps |
| `auto-cost reference-bandwidth <mbps>` | R, S, F |  | Bandwidth that gets cost 1, in Mbps |
| `auto-summary` | R, S, F | có | Summarize at classful boundaries |
| `bfd all-interfaces` | R, S | có | Watch every neighbor with BFD |
| `bfd interface <name...>` | R, S | có | Watch the neighbors on one interface |
| `bgp always-compare-med` | R, S, F | có | Compare MED between different neighbor ASes |
| `bgp bestpath as-path ignore` | R, S, F | có | Change how the best path is chosen |
| `bgp bestpath as-path multipath-relax` | R, S, F | có | Change how the best path is chosen |
| `bgp bestpath compare-routerid` | R, S, F | có | Change how the best path is chosen |
| `bgp bestpath med confed` | R, S, F | có | Change how the best path is chosen |
| `bgp bestpath med missing-as-worst` | R, S, F | có | Change how the best path is chosen |
| `bgp cluster-id` | R, S, F | có | Use the router ID |
| `bgp cluster-id <ip>` | R, S, F |  | Configure Route-Reflector Cluster-id |
| `bgp confederation identifier` | R, S, F | có | No confederation |
| `bgp confederation identifier <as>` | R, S, F |  | The AS the confederation is to the outside |
| `bgp confederation peers <as...>` | R, S, F | có | Other member ASes |
| `bgp dampening` | R, S, F | có | Hold back routes that flap |
| `bgp dampening <1-45> <1-20000> <1-20000> <1-255>` | R, S, F |  | Half-life, reuse and suppress penalties, maximum minutes |
| `bgp default ipv4-unicast` | R, S, F | có | New neighbors are active for IPv4 |
| `bgp default local-preference` | R, S, F | có | Back to 100 |
| `bgp default local-preference <value>` | R, S, F |  | Local preference of routes from other ASes |
| `bgp deterministic-med` | R, S, F | có | Compare MED per neighbor AS first (paths are always compared that way here) (stored in the configuration; no effect in the simulation) |
| `bgp enforce-first-as` | R, S, F | có | The neighbor must be first in the path (stored in the configuration; no effect in the simulation) |
| `bgp fast-external-fallover` | R, S, F | có | Close eBGP sessions when the link goes down (stored in the configuration; no effect in the simulation) |
| `bgp graceful-restart` | R, S, F | có | Graceful restart capability (stored in the configuration; no effect in the simulation) |
| `bgp graceful-restart restart-time` | R, S, F | có | Remove: longest restart of ours |
| `bgp graceful-restart restart-time <1-3600>` | R, S, F | có | Longest restart of ours (stored in the configuration; no effect in the simulation) |
| `bgp graceful-restart stalepath-time` | R, S, F | có | Remove: how long stale paths are kept |
| `bgp graceful-restart stalepath-time <1-3600>` | R, S, F | có | How long stale paths are kept (stored in the configuration; no effect in the simulation) |
| `bgp listen limit <1-5000>` | R, S, F |  | How many such neighbors |
| `bgp listen range <prefix> peer-group <name>` | R, S, F | có | Accept neighbors from a subnet, with the settings of a group |
| `bgp log-neighbor-changes` | R, S, F |  | Log neighbor up/down (always on) |
| `bgp maxas-limit` | R, S, F | có | Remove: longest as path |
| `bgp maxas-limit <1-254>` | R, S, F | có | Longest AS path (stored in the configuration; no effect in the simulation) |
| `bgp nexthop trigger delay` | R, S, F | có | Remove: next hop tracking delay |
| `bgp nexthop trigger delay <0-100>` | R, S, F | có | Next hop tracking delay (stored in the configuration; no effect in the simulation) |
| `bgp router-id` | R, S, F | có | Choose the router ID automatically |
| `bgp router-id <ip>` | R, S, F |  | Override the configured router ID |
| `bgp scan-time` | R, S, F | có | Remove: background scan interval |
| `bgp scan-time <5-60>` | R, S, F | có | Background scan interval (stored in the configuration; no effect in the simulation) |
| `capability vrf-lite` | R, S | có | Skip the provider edge checks in a VRF (stored in the configuration; no effect in the simulation) |
| `compatible rfc1583` | R, S, F | có | Choose external paths as RFC 1583 says (stored in the configuration; no effect in the simulation) |
| `continue` | R, S, F | có | Go on with the next entry after this one |
| `continue <1-65535>` | R, S, F | có | Go on with that entry after this one |
| `default-information originate` | R, S, F | có | Advertise a default route in level 2 |
| `default-information originate <options...>` | R, S, F | có | always \| metric <n> \| metric-type 1\|2 \| route-map <name>: always, metric, metric-type, route-map |
| `default-metric` | R, S, F | có | Metric 20, or 1 for BGP routes |
| `default-metric <1-16>` | R, S, F |  | Metric of redistributed routes |
| `default-metric <bandwidth> <delay> <reliability> <load> <mtu>` | R, S, F |  | Metric of redistributed routes |
| `default-metric <value>` | R, S, F |  | Metric of redistributed routes |
| `description` | R, S, F | có | Remove the comment |
| `description <text...>` | R, S, F |  | Route-map comment |
| `discard-route external` | R, S, F | có | Remove: distance of the discard route of external summaries |
| `discard-route external <1-254>` | R, S, F | có | Distance of the discard route of external summaries (stored in the configuration; no effect in the simulation) |
| `discard-route internal` | R, S, F | có | Remove: distance of the discard route of area summaries |
| `discard-route internal <1-254>` | R, S, F | có | Distance of the discard route of area summaries (stored in the configuration; no effect in the simulation) |
| `distance` | R, S, F | có | Back to 110 |
| `distance <1-255>` | R, S, F | có | Administrative distance |
| `distance <1-255> <router-id> <wildcard>` | R, S, F | có | Distance of the routes one router advertises (stored in the configuration; no effect in the simulation) |
| `distance bgp` | R, S, F | có | Back to 20, 200 and 200 |
| `distance bgp <external> <internal> <local>` | R, S, F |  | Administrative distances |
| `distance eigrp` | R, S, F | có | Back to 90 and 170 |
| `distance eigrp <internal> <external>` | R, S, F |  | Administrative distances |
| `distance ospf` | R, S, F | có | One distance for every kind of route |
| `distance ospf <options...>` | R, S, F |  | external \| inter-area \| intra-area, each with its distance: external, inter-area, intra-area |
| `distribute-list <list...>` | R, S, F | có | Filter networks: [prefix \| route-map] <list> in\|out [<interface> \| <source>] |
| `domain-id` | R, S, F | có | Remove: domain of this process for mpls vpns |
| `domain-id <id>` | R, S, F | có | Domain of this process for MPLS VPNs (stored in the configuration; no effect in the simulation) |
| `domain-password` | R, S | có | No password |
| `domain-password <password>` | R, S | có | Clear text password in level 2 link state packets |
| `eigrp event-log-size` | R, S, F | có | Remove: lines kept in the event log |
| `eigrp event-log-size <0-443604>` | R, S, F | có | Lines kept in the event log (stored in the configuration; no effect in the simulation) |
| `eigrp log-neighbor-changes` | R, S, F | có | Log neighbors coming and going (stored in the configuration; no effect in the simulation) |
| `eigrp log-neighbor-warnings` | R, S, F | có | Log warnings about neighbors (stored in the configuration; no effect in the simulation) |
| `eigrp router-id` | R, S, F | có | Choose the router ID automatically |
| `eigrp router-id <ip>` | R, S, F |  | Router ID for this EIGRP process |
| `eigrp stub` | R, S, F | có | A stub router: advertises its connected and summary routes only |
| `eigrp stub <kinds...>` | R, S, F |  | connected \| summary \| static \| redistributed \| receive-only: connected, summary, static, redistributed, receive-only |
| `exit-address-family` | R, S, F |  | Exit from address family configuration mode |
| `exit-af-interface` | R, S |  | Back to the address family |
| `exit-af-topology` | R, S |  | Back to the address family |
| `fast-reroute per-prefix enable prefix-priority` | R, S, F | có | Remove: keep a loop-free backup path |
| `fast-reroute per-prefix enable prefix-priority <low\|high>` | R, S, F | có | Keep a loop-free backup path (stored in the configuration; no effect in the simulation): low, high |
| `flash-update-threshold` | R, S, F | có | Remove: no triggered update this close to a regular one |
| `flash-update-threshold <0-30>` | R, S, F | có | No triggered update this close to a regular one (stored in the configuration; no effect in the simulation) |
| `graceful-restart` | R, S, F | có | Keep forwarding while the process restarts (stored in the configuration; no effect in the simulation) |
| `hello-interval` | R, S | có | Default hello time |
| `hello-interval <seconds>` | R, S |  | EIGRP hello interval |
| `hold-time` | R, S | có | Default hold time |
| `hold-time <seconds>` | R, S |  | EIGRP hold time |
| `ip prefix-list <name>` | R, S, F | có | Remove a prefix list |
| `ip prefix-list <name> <rule...>` | R, S, F |  | [seq n] permit\|deny <network/length> [ge n] [le n] |
| `ip prefix-list <name> description` | R, S, F | có | Remove the description |
| `ip prefix-list <name> description <text...>` | R, S, F |  | Describe a prefix list |
| `ip prefix-list <name> seq <n>` | R, S, F | có | Remove one entry |
| `ip prefix-list <name> seq <n> <rule...>` | R, S, F | có | Remove one entry |
| `ip route <network> <mask> <via...>` | R, S, F | có | Static route: next hop and/or exit interface [distance] |
| `ip route static bfd <interface> <ip>` | R, S, F | có | Static routes to this next hop follow BFD |
| `ip route vrf <vrf> <network> <mask> <via...>` | R, S | có | Static route: next hop and/or exit interface [distance], in a VRF |
| `ip route-cache` | R, S | có | Fast switching (stored in the configuration; no effect in the simulation) |
| `ip route-cache flow` | R, S |  | Old form of ip flow ingress |
| `ip router isis` | R, S | có | IS-IS for IPv4 on this interface |
| `ip router isis <tag>` | R, S | có | IS-IS for IPv4 on this interface, with a name |
| `ipv6 route <prefix> <via...>` | R, S | có | Static route: exit interface and/or next hop [distance] |
| `ipv6 route vrf <vrf> <prefix> <via...>` | R, S | có | Static route: exit interface and/or next hop [distance], in a VRF |
| `ipv6 router eigrp <as>` | R, S | có | EIGRP for IPv6 |
| `ipv6 router isis` | R, S | có | IS-IS for IPv6 on this interface |
| `ipv6 router isis <tag>` | R, S | có | IS-IS for IPv6 on this interface, with a name |
| `ipv6 router ospf <pid>` | R, S, F | có | OSPFv3 routing process |
| `ipv6 router rip <name>` | R, S | có | RIP for IPv6 (RIPng) process |
| `is-type` | R, S | có | Both levels |
| `is-type <type>` | R, S |  | The levels this router takes part in: level-1, level-1-2, level-2-only |
| `ispf` | R, S, F | có | Recalculate only the changed part of the tree (stored in the configuration; no effect in the simulation) |
| `log-adj-changes` | F | có | Log neighbors coming and going (on by default) |
| `log-adj-changes detail` | F |  | Log every change of state |
| `log-adjacency-changes` | R, S, F | có | Log neighbors coming and going (on by default) |
| `log-adjacency-changes detail` | R, S, F |  | Log every change of state |
| `match as-path` | R, S, F | có | Undo: match a bgp as path list |
| `match as-path <lists...>` | R, S, F | có | Match a BGP AS path list |
| `match community` | R, S, F | có | Match any community |
| `match community <list>` | R, S, F |  | Match BGP community list |
| `match interface` | R, S, F | có | Undo: match the first hop interface of a route |
| `match interface <names...>` | R, S, F | có | Match the first hop interface of a route |
| `match ip address` | R, S, F | có | Match everything |
| `match ip address <lists...>` | R, S, F |  | Match any of several access lists |
| `match ip address prefix-list <name>` | R, S, F |  | Match a prefix list |
| `match ip next-hop` | R, S, F | có | Undo: match the next hop of a route, by access or prefix list |
| `match ip next-hop <lists...>` | R, S, F | có | Match the next hop of a route, by access or prefix list |
| `match ipv6 address` | R, S, F | có | Match everything |
| `match ipv6 address prefix-list <name>` | R, S, F |  | Match an IPv6 prefix list |
| `match length` | R, S, F | có | Any length |
| `match length <min> <max>` | R, S, F |  | Packet length, for policy routing |
| `match local-preference` | R, S, F | có | Undo: match bgp local preference |
| `match local-preference <values...>` | R, S, F | có | Match BGP local preference |
| `match metric` | R, S, F | có | Undo: match the metric of a route |
| `match metric <values...>` | R, S, F | có | Match the metric of a route |
| `match route-type` | R, S, F | có | Undo: match the route type |
| `match route-type <type...>` | R, S, F | có | Match the route type: internal, external, local, level-1, level-2 |
| `match tag` | R, S, F | có | Undo: match the tag of a route |
| `match tag <tags...>` | R, S, F | có | Match the tag of a route |
| `max-lsa` | R, S, F | có | Remove: most lsas taken from others |
| `max-lsa <1-4294967294>` | R, S, F | có | Most LSAs taken from others (stored in the configuration; no effect in the simulation) |
| `max-metric router-lsa` | R, S, F | có | Be the last way through for other routers |
| `max-metric router-lsa <options...>` | R, S, F |  | on-startup <seconds> \| include-stub \| external-lsa \| summary-lsa: on-startup, include-stub, external-lsa, summary-lsa |
| `maximum-paths` | R, S, F | có | Four paths |
| `maximum-paths <1-32>` | R, S, F |  | Equal-cost paths |
| `maximum-paths ibgp` | R, S, F | có | The best path only |
| `maximum-paths ibgp <1-32>` | R, S, F |  | Forward packets over multiple internal paths |
| `metric` | R, S | có | Metric 10 |
| `metric <1-16777214>` | R, S | có | Default metric of every interface |
| `metric maximum-hops` | R, S, F | có | Remove: networks further away are unreachable |
| `metric maximum-hops <1-255>` | R, S, F | có | Networks further away are unreachable (stored in the configuration; no effect in the simulation) |
| `metric weights` | R, S, F | có | K1 and K3 only |
| `metric weights <tos> <k1> <k2> <k3> <k4> <k5>` | R, S, F |  | Modify metric coefficients |
| `metric-style` | R, S | có | Narrow metrics |
| `metric-style <style>` | R, S | có | narrow (up to 63 a link), wide, or transition (both): narrow, wide, transition |
| `mpls ldp autoconfig` | R | có | Run LDP wherever OSPF runs (stored in the configuration; no effect in the simulation) |
| `mpls ldp sync` | R | có | Wait for LDP before using a link (stored in the configuration; no effect in the simulation) |
| `multi-topology` | R, S | có | Compute IPv6 paths apart from IPv4 |
| `neighbor <ip>` | R, S, F | có | Send updates straight to this router |
| `neighbor <ip> <interface...>` | R, S, F | có | A neighbor spoken to by unicast |
| `neighbor <ip> <options...>` | R, S, F |  | cost \| poll-interval \| priority: cost, poll-interval, priority |
| `neighbor <ip> activate` | R, S, F | có | Exchange routes of this address family with this neighbor |
| `neighbor <ip> advertise-map <map> <condition> <map2>` | R, S, F |  | exist-map \| non-exist-map: advertise some routes only while another route is there, or is not |
| `neighbor <ip> advertise-map <rest...>` | R, S, F | có | Advertise them always |
| `neighbor <ip> advertisement-interval` | R, S, F | có | Remove: shortest time between updates |
| `neighbor <ip> advertisement-interval <0-600>` | R, S, F | có | Shortest time between updates (stored in the configuration; no effect in the simulation) |
| `neighbor <ip> allowas-in` | R, S | có | Accept paths with our own AS in them, up to three times |
| `neighbor <ip> allowas-in <1-10>` | R, S |  | Accept paths with our own AS in them |
| `neighbor <ip> as-override` | R, S | có | Put our AS in place of the neighbor's own in paths (sites with the same AS) |
| `neighbor <ip> capability orf prefix-list both` | R, S, F | có | Outbound route filter capability (stored in the configuration; no effect in the simulation) |
| `neighbor <ip> default-originate` | R, S, F | có | Originate default route to this neighbor |
| `neighbor <ip> default-originate route-map <name>` | R, S, F |  | Only while a route passes the map |
| `neighbor <ip> description` | R, S, F | có | Remove the description |
| `neighbor <ip> description <text...>` | R, S, F |  | Neighbor specific description |
| `neighbor <ip> disable-connected-check` | R, S, F | có | An eBGP neighbor one hop away by its loopback |
| `neighbor <ip> distribute-list <name> <direction>` | R, S, F | có | Filter by an access list: in or out: in, out |
| `neighbor <ip> dmzlink-bw` | R, S, F | có | Carry link bandwidth (stored in the configuration; no effect in the simulation) |
| `neighbor <ip> ebgp-multihop` | R, S, F | có | Allow EBGP neighbors not on directly connected networks |
| `neighbor <ip> ebgp-multihop <1-255>` | R, S, F |  | Maximum hop count |
| `neighbor <ip> fall-over` | R, S, F | có | Close the session when the route to the neighbor goes |
| `neighbor <ip> fall-over bfd` | R, S, F | có | Close the session when BFD loses the neighbor |
| `neighbor <ip> filter-list <name> <direction>` | R, S, F | có | Filter by an AS path access list: in or out: in, out |
| `neighbor <ip> interface <nameif>` | F |  | A neighbor on a network without broadcast |
| `neighbor <ip> local-as` | R, S, F | có | Our own AS |
| `neighbor <ip> local-as <as>` | R, S, F |  | Be another AS towards this neighbor (migrations) |
| `neighbor <ip> local-as <as> <options...>` | R, S, F |  | no-prepend [replace-as]: no-prepend, no-prepend replace-as |
| `neighbor <ip> maximum-prefix` | R, S, F | có | No limit |
| `neighbor <ip> maximum-prefix <options...>` | R, S, F | có | <limit> [threshold %] [warning-only \| restart <minutes>] |
| `neighbor <ip> next-hop-self` | R, S, F | có | Disable the next hop calculation for this neighbor |
| `neighbor <ip> next-hop-self all` | R, S, F |  | For reflected routes too |
| `neighbor <ip> next-hop-unchanged` | R, S, F | có | Leave the next hop of eBGP routes as it is |
| `neighbor <ip> password` | R, S, F | có | Undo: set a password (tcp md5) |
| `neighbor <ip> password <string>` | R, S, F |  | Set a password (TCP MD5) |
| `neighbor <ip> peer-group <name>` | R, S, F | có | Put a neighbor in a peer group |
| `neighbor <ip> prefix-list <name> <direction>` | R, S, F | có | Filter updates to or from this neighbor by prefix: in or out: in, out |
| `neighbor <ip> remote-as <as>` | R, S, F | có | Specify a BGP neighbor |
| `neighbor <ip> remove-private-as` | R, S, F | có | Take private AS numbers out of paths sent |
| `neighbor <ip> remove-private-as all` | R, S, F |  | Out of mixed paths too |
| `neighbor <ip> remove-private-as all replace-as` | R, S, F |  | Put our AS in their place |
| `neighbor <ip> route-map <map> <direction>` | R, S, F | có | Apply route map to neighbor: in or out: in, out |
| `neighbor <ip> route-reflector-client` | R, S, F | có | Configure a neighbor as Route Reflector client |
| `neighbor <ip> send-community` | R, S, F | có | Send Community attribute to this neighbor |
| `neighbor <ip> send-community <kind>` | R, S, F |  | both \| extended \| standard: both, extended, standard |
| `neighbor <ip> shutdown` | R, S, F | có | Administratively shut down this neighbor |
| `neighbor <ip> soft-reconfiguration inbound` | R, S, F | có | Keep routes as received, for received-routes |
| `neighbor <ip> timers` | R, S, F | có | Undo: keepalive and hold time of this neighbor |
| `neighbor <ip> timers <0-65535> <0-65535>` | R, S, F |  | Keepalive and hold time of this neighbor |
| `neighbor <ip> transport connection-mode` | R, S, F | có | Undo: active \| passive: who opens the tcp connection |
| `neighbor <ip> transport connection-mode <mode>` | R, S, F |  | active \| passive: who opens the TCP connection |
| `neighbor <ip> transport path-mtu-discovery` | R, S, F | có | Path MTU discovery of the session (stored in the configuration; no effect in the simulation) |
| `neighbor <ip> ttl-security` | R, S, F | có | Any distance |
| `neighbor <ip> ttl-security hops` | R, S, F | có | Undo: accept packets from at most so many hops away; both ends send ttl 255 |
| `neighbor <ip> ttl-security hops <1-254>` | R, S, F |  | Accept packets from at most so many hops away; both ends send TTL 255 |
| `neighbor <ip> update-source` | R, S, F | có | Use the outgoing interface |
| `neighbor <ip> update-source <name...>` | R, S, F |  | Source of routing updates |
| `neighbor <ip> version` | R, S, F | có | Remove: bgp version |
| `neighbor <ip> version 4` | R, S, F | có | BGP version (stored in the configuration; no effect in the simulation) |
| `neighbor <ip> weight` | R, S, F | có | Undo: default weight for routes from this neighbor |
| `neighbor <ip> weight <0-65535>` | R, S, F |  | Default weight for routes from this neighbor |
| `neighbor <name> peer-group` | R, S, F | có | Create a peer group: settings that neighbors share |
| `net <net>` | R, S | có | Network entity title: area, system ID and 00, as 49.0001.1921.6800.1001.00 |
| `network <ip>` | R, S, F | có | Announce a classful network from the routing table |
| `network <ip> <wildcard>` | R, S, F | có | Enable EIGRP on interfaces matching a wildcard |
| `network <ip> <wildcard> area <area>` | R, S | có | Enable OSPF on interfaces matching the address and wildcard |
| `network <ip> mask <mask>` | R, S, F | có | Announce a network from the routing table |
| `network <ip> mask <mask> backdoor` | R, S, F |  | Prefer the route an IGP has |
| `network <ip> mask <mask> route-map <name>` | R, S, F | có | Announce a network with attributes from a route map |
| `network <ip> route-map <name>` | R, S, F |  | The same for a classful network or an IPv6 prefix |
| `network <network> <mask> area <area>` | F | có | Enable OSPF on interfaces in this network (mask or wildcard) |
| `next-hop-self` | R, S | có | Announce this router as the next hop (the default) |
| `nsf` | R, S, F | có | Keep forwarding while the process restarts (stored in the configuration; no effect in the simulation) |
| `nsf <cisco\|ietf>` | R, S, F | có | Keep forwarding while the process restarts (stored in the configuration; no effect in the simulation): cisco, ietf |
| `nsr` | R, S, F | có | Hand the process to a standby supervisor (stored in the configuration; no effect in the simulation) |
| `offset-list <list...>` | R, S, F | có | Make routes look further away: <acl> in\|out <offset> [<interface>] |
| `output-delay` | R, S, F | có | Remove: milliseconds between packets of one update |
| `output-delay <8-50>` | R, S, F | có | Milliseconds between packets of one update (stored in the configuration; no effect in the simulation) |
| `passive-interface` | R, S | có | Suppress address family hellos here |
| `passive-interface <name...>` | R, S, F | có | Suppress routing updates on an interface (or "default") |
| `prefix-suppression` | R, S, F | có | Do not announce the networks of links between routers |
| `queue-depth hello` | R, S, F | có | Remove: hello packets waiting |
| `queue-depth hello <1-2147483647>` | R, S, F | có | Hello packets waiting (stored in the configuration; no effect in the simulation) |
| `queue-depth update` | R, S, F | có | Remove: other packets waiting |
| `queue-depth update <1-2147483647>` | R, S, F | có | Other packets waiting (stored in the configuration; no effect in the simulation) |
| `redistribute <protocol...>` | R, S, F | có | Redistribute information from another routing protocol |
| `redistribute isis ip level-2 into level-1` | R, S | có | Let level 2 routes into the area (route leaking) |
| `redistribute isis ip level-2 into level-1 distribute-list <acl>` | R, S | có | Those an access list permits |
| `redistribute isis ip level-2 into level-1 route-map <name>` | R, S | có | Those a route map permits |
| `redistribute maximum-prefix` | R, S, F | có | Remove: most routes taken from other protocols |
| `redistribute maximum-prefix <1-4294967295>` | R, S, F | có | Most routes taken from other protocols (stored in the configuration; no effect in the simulation) |
| `route-map <name>` | R, S, F | có | Create route-map or enter route-map command mode |
| `route-map <name> <action> <0-65535>` | R, S, F | có | permit \| deny, and its place in the list |
| `router bgp <as>` | R, S, F | có | Border Gateway Protocol (BGP) |
| `router eigrp <as>` | R, S, F | có | EIGRP: an autonomous system number, or a name for named mode |
| `router isis` | R, S | có | IS-IS routing process |
| `router isis <tag>` | R, S | có | IS-IS routing process, with a name |
| `router ospf <pid>` | R, S, F | có | Start an OSPF routing process |
| `router ospf <pid> vrf <vrf>` | R, S | có | OSPF process of a VRF |
| `router ospfv3 <pid>` | R, S, F | có | OSPFv3 process for IPv6 (the same process as ipv6 router ospf) |
| `router rip` | R, S, F | có | Routing Information Protocol (RIP) |
| `router-id` | R, S, F | có | Choose the router ID automatically |
| `router-id <ip>` | R, S, F |  | Set the OSPF router ID |
| `set <what...>` | R, S, F | có | Remove a set clause |
| `set as-path prepend <as...>` | R, S, F |  | Prepend to the AS path |
| `set comm-list <list> delete` | R, S, F |  | Take the communities on a list off the route |
| `set community <values...>` | R, S, F |  | BGP community: 65001:100 \| no-export \| no-advertise [additive] |
| `set default interface <name...>` | R, S, F |  | Output interface when the routing table has only a default route |
| `set global` | R, S, F |  | Look the destination up in the global table |
| `set interface <name...>` | R, S, F |  | Output interface |
| `set ip default next-hop <addresses...>` | R, S, F |  | Next hop when the routing table has only a default route |
| `set ip df <0-1>` | R, S, F |  | The Don't Fragment bit: 0, 1 |
| `set ip dscp <value>` | R, S, F |  | Mark the packet: 0-63, ef, af31, cs5 ... |
| `set ip next-hop <addresses...>` | R, S, F |  | Next hop address; several are tried in order (policy routing) |
| `set ip next-hop recursive <ip>` | R, S, F |  | A next hop that is not a neighbor; the routing table leads to it |
| `set ip next-hop verify-availability` | R, S, F |  | Use the next hop only while it answers |
| `set ip next-hop verify-availability <ip> <1-65535> track <1-1000>` | R, S, F |  | A next hop that is used while a track object is up |
| `set ip precedence <value>` | R, S, F |  | Mark the packet: 0-7 or a name |
| `set ipv6 next-hop <address>` | R, S, F |  | IPv6 next hop address |
| `set local-preference <value>` | R, S, F |  | BGP local preference |
| `set metric <sign> <value>` | R, S, F |  | Add to (+) or take from (-) the metric |
| `set metric <value>` | R, S, F |  | Metric value (MED for BGP); +10 and -10 change it by that much |
| `set metric-type <type>` | R, S, F |  | OSPF external type: type-1, type-2 |
| `set origin <origin>` | R, S, F |  | BGP origin code: igp, incomplete |
| `set tag <0-4294967295>` | R, S, F |  | Tag value for the destination routing protocol |
| `set vrf <name>` | R, S |  | Look the destination up in a VRF |
| `set weight <value>` | R, S, F |  | BGP weight |
| `set-overload-bit` | R, S | có | Ask the others not to send traffic through this router |
| `shutdown` | R, S, F | có | Leave this interface out of the address family |
| `snmp-server context` | R, S, F | có | Remove: snmp context |
| `snmp-server context <name>` | R, S, F | có | SNMP context (stored in the configuration; no effect in the simulation) |
| `split-horizon` | R, S | có | Do not send routes back where they came from (the default) |
| `summary-address <ip> <mask>` | R, S, F | có | Summarize redistributed routes |
| `summary-address <ip> <mask> <options...>` | R, S, F |  | not-advertise \| tag <n>: not-advertise, tag |
| `summary-address <network>` | R, S | có | Summarize, as X:X::/n |
| `summary-address <network> <mask>` | R, S | có | Summarize, with a mask |
| `summary-address <network> <mask> <level>` | R, S | có | In these levels: level-1, level-2, level-1-2 |
| `summary-prefix <prefix>` | R, S, F | có | One prefix instead of its parts, in level 2 |
| `summary-prefix <prefix> <level>` | R, S | có | In these levels: level-1, level-2, level-1-2 |
| `synchronization` | R, S, F | có | Do not wait for the IGP (the default) |
| `table-map` | R, S, F | có | Remove: route map for the routing table |
| `table-map <name>` | R, S, F | có | Route map for the routing table (stored in the configuration; no effect in the simulation) |
| `timers active-time` | R, S, F | có | Remove: minutes to wait for answers to a query |
| `timers active-time <1-65535>` | R, S, F | có | Minutes to wait for answers to a query (stored in the configuration; no effect in the simulation) |
| `timers active-time disabled` | R, S, F | có | Wait for ever (stored in the configuration; no effect in the simulation) |
| `timers basic` | R, S, F | có | Remove: update, invalid, hold-down and flush timers |
| `timers basic <0-4294967295> <1-4294967295> <0-4294967295> <1-4294967295>` | R, S, F | có | Update, invalid, hold-down and flush timers (stored in the configuration; no effect in the simulation) |
| `timers bgp` | R, S, F | có | Back to 60 and 180 |
| `timers bgp <0-65535> <0-65535>` | R, S, F |  | Keepalive and hold time |
| `timers bgp <0-65535> <0-65535> <0-65535>` | F |  | Keepalive, hold time and the least hold time to accept |
| `timers graceful-restart purge-time` | R, S, F | có | Remove: seconds to keep routes of a restarting neighbor |
| `timers graceful-restart purge-time <20-300>` | R, S, F | có | Seconds to keep routes of a restarting neighbor (stored in the configuration; no effect in the simulation) |
| `timers lsa arrival` | R, S, F | có | Remove: shortest time between two copies of an lsa, in ms |
| `timers lsa arrival <0-600000>` | R, S, F | có | Shortest time between two copies of an LSA, in ms (stored in the configuration; no effect in the simulation) |
| `timers pacing flood` | R, S, F | có | Remove: time between flooded packets, in ms |
| `timers pacing flood <5-100>` | R, S, F | có | Time between flooded packets, in ms (stored in the configuration; no effect in the simulation) |
| `timers throttle lsa` | R, S, F | có | Remove: delay between lsas, in ms |
| `timers throttle lsa <0-600000> <1-600000> <1-600000>` | R, S, F | có | Delay between LSAs, in ms (stored in the configuration; no effect in the simulation) |
| `timers throttle lsa all` | R, S, F | có | Remove: delay between lsas, in ms (older spelling) |
| `timers throttle lsa all <0-600000> <1-600000> <1-600000>` | R, S, F | có | Delay between LSAs, in ms (older spelling) (stored in the configuration; no effect in the simulation) |
| `timers throttle spf` | R, S, F | có | Remove: delay between route calculations, in ms |
| `timers throttle spf <1-600000> <1-600000> <1-600000>` | R, S, F | có | Delay between route calculations, in ms (stored in the configuration; no effect in the simulation) |
| `topology base` | R, S |  | Metrics, redistribution and load balancing |
| `traffic-share` | R, S | có | Remove: share traffic by metric |
| `traffic-share balanced` | R, S | có | Share traffic by metric (stored in the configuration; no effect in the simulation) |
| `traffic-share min across-interfaces` | R, S | có | Use only the cheapest of the paths (stored in the configuration; no effect in the simulation) |
| `ttl-security all-interfaces` | R, S, F | có | Only believe packets sent with TTL 255 (stored in the configuration; no effect in the simulation) |
| `validate-update-source` | R, S, F | có | Only believe updates from the same network (stored in the configuration; no effect in the simulation) |
| `variance` | R, S, F | có | Equal-cost paths only |
| `variance <1-128>` | R, S, F |  | Control load balancing variance |
| `version` | R, S, F | có | Send version 1, receive both |
| `version <version>` | R, S, F |  | RIP version: 1 or 2: 1, 2 |
| `vrf <name>` | R, S |  | Run the process in a VRF |

## Cổng, sub-interface, SVI

| Lệnh | Thiết bị | `no` | Tác dụng |
|---|---|---|---|
| `arp timeout` | R, S, F | có | Remove: seconds an arp entry is kept (14400 by default) |
| `arp timeout <0-2147483>` | R, S, F | có | Seconds an ARP entry is kept (14400 by default) |
| `authentication control-direction` | S | có | Remove: both\|in: which way an unauthorized port is shut |
| `authentication control-direction <direction>` | S | có | both\|in: which way an unauthorized port is shut (stored in the configuration; no effect in the simulation) |
| `authentication event fail` | S | có | Back to the default |
| `authentication event fail action authorize vlan` | S | có | Back to the default |
| `authentication event fail action authorize vlan <1-4094>` | S |  | Where a device with a wrong password goes |
| `authentication event fail action next-method` | S | có | Go on with the next method (always done) (stored in the configuration; no effect in the simulation) |
| `authentication event fail retry <0-5> action authorize vlan <1-4094>` | S |  | The same, after so many tries |
| `authentication event no-response` | S | có | Back to the default |
| `authentication event no-response action authorize vlan` | S | có | Back to the default |
| `authentication event no-response action authorize vlan <1-4094>` | S |  | Where a device without 802.1X goes (guest VLAN) |
| `authentication event server alive` | S | có | Back to the default |
| `authentication event server alive action reinitialize` | S | có | Check them once a server is back |
| `authentication event server dead` | S | có | Back to the default |
| `authentication event server dead action authorize vlan` | S | có | Back to the default |
| `authentication event server dead action authorize vlan <1-4094>` | S |  | Where devices go while no server answers (critical VLAN) |
| `authentication host-mode` | S | có | Back to the default |
| `authentication host-mode <mode>` | S |  | How many devices the port takes: single-host, multi-host, multi-domain, multi-auth |
| `authentication open` | S | có | Let traffic through while still checking (monitor mode) |
| `authentication order` | S | có | Back to the default |
| `authentication order <methods...>` | S |  | dot1x, mab: which to try first |
| `authentication periodic` | S | có | Check again from time to time |
| `authentication port-control` | S | có | Let everything in |
| `authentication port-control <mode>` | S |  | auto asks each device for proof: auto, force-authorized, force-unauthorized |
| `authentication priority` | S | có | Back to the default |
| `authentication priority <methods...>` | S |  | Which method may take over from the other |
| `authentication timer inactivity` | S | có | Remove: forget a silent device |
| `authentication timer inactivity <seconds>` | S | có | Forget a silent device (stored in the configuration; no effect in the simulation) |
| `authentication timer reauthenticate` | S | có | Back to the default |
| `authentication timer reauthenticate <seconds>` | S |  | 1-65535, or server: as the RADIUS server says |
| `authentication timer restart` | S | có | Back to the default |
| `authentication timer restart <1-65535>` | S |  | Seconds before a failed device may try again |
| `authentication violation` | S | có | Back to the default |
| `authentication violation <action>` | S |  | What a device too many does to the port: shutdown, restrict, protect, replace |
| `auto qos` | S | có | Take automatic QoS off |
| `auto qos trust` | S |  | Keep the marking that arrives |
| `auto qos trust dscp` | S |  | Keep the marking that arrives |
| `auto qos voip <what>` | S |  | cisco-phone \| cisco-softphone \| trust: marking and queues for voice: cisco-phone, cisco-softphone, trust |
| `autostate` | R, S, F | có | The SVI follows the ports of its VLAN |
| `bandwidth` | R, S, F | có | Bandwidth from the port speed |
| `bandwidth <kbps>` | R, S, F |  | Bandwidth in kbps (used for the OSPF cost) |
| `bfd echo` | R, S | có | Echo packets (stored in the configuration; no effect in the simulation) |
| `bfd interval` | R, S | có | No BFD on this interface |
| `bfd interval <50-9999> min_rx <50-9999> multiplier <3-50>` | R, S |  | Notice a dead neighbor within milliseconds |
| `bfd interval <rest...>` | R, S | có | No BFD on this interface |
| `carrier-delay` | R, S, F | có | Remove: seconds before a lost link counts |
| `carrier-delay <0-60>` | R, S, F | có | Seconds before a lost link counts (stored in the configuration; no effect in the simulation) |
| `carrier-delay msec <0-1000>` | R, S, F | có | Milliseconds before a lost link counts (stored in the configuration; no effect in the simulation) |
| `cdp enable` | R, S, F | có | Run CDP on this port |
| `channel-group` | R, S, F | có | Leave the EtherChannel |
| `channel-group <1-64>` | R, S, F |  | Bundle this port into a port-channel, without a protocol |
| `channel-group <n>` | R, S, F | có | Leave the EtherChannel |
| `channel-group <n> mode <mode>` | R, S, F | có | Bundle this port into a port-channel: active \| passive (LACP) \| on |
| `channel-protocol <protocol>` | R, S, F |  | lacp \| pagp: lacp, pagp |
| `crypto map` | R | có | No encryption on this interface |
| `crypto map <map>` | R | có | Encrypt what leaves by this interface as the map says |
| `delay` | R, S, F | có | Delay from the port speed |
| `delay <tens-of-microseconds>` | R, S, F |  | Throughput delay, used for the EIGRP metric |
| `description` | R, S, F | có | Remove the description |
| `description <text...>` | R, S, F |  | Interface description |
| `device-tracking` | S | có | Remember who is behind this port |
| `dialer pool` | R | có | Leave the dialer pool |
| `dialer pool <1-255>` | R |  | The dialer pool this interface uses |
| `dialer-group` | R | có | Remove the dialer group |
| `dialer-group <1-255>` | R |  | Interesting traffic list (a PPPoE dialer stays connected) |
| `dot1x max-reauth-req` | S | có | Back to the default |
| `dot1x max-reauth-req <1-10>` | S |  | How often to ask again before giving up |
| `dot1x pae` | S | có | Do not ask |
| `dot1x pae authenticator` | S | có | Ask for 802.1X on this port |
| `dot1x timeout quiet-period` | S | có | Back to the default |
| `dot1x timeout quiet-period <1-65535>` | S |  | Seconds before a failed device may try again |
| `dot1x timeout tx-period` | S | có | Back to the default |
| `dot1x timeout tx-period <1-65535>` | S |  | Seconds between two questions |
| `duplex` | R, S, F | có | Back to auto |
| `duplex <mode>` | R, S, F |  | auto \| full \| half: auto, full, half |
| `encapsulation dot1q <vlan>` | R, F |  | IEEE 802.1Q VLAN tag for this sub-interface |
| `encapsulation dot1q <vlan> native` | R, F |  | Untagged (native) VLAN for this sub-interface |
| `encapsulation ppp` | R | có | Point-to-Point Protocol |
| `fair-queue` | R, S, F | có | Weighted fair queueing (stored in the configuration; no effect in the simulation) |
| `flowcontrol receive` | R, S | có | Remove: obey pause frames |
| `flowcontrol receive <on\|off\|desired>` | R, S | có | Obey pause frames (stored in the configuration; no effect in the simulation): on, off, desired |
| `flowcontrol send on` | F | có | Pause frames (stored in the configuration; no effect in the simulation) |
| `glbp <args...>` | R, S | có | <group> ip [vip] \| priority <n> \| preempt \| weighting <n> [lower <n> upper <n>] \| weighting track <object> decrement <n> \| authentication [md5 key-string] <key> \| timers <hello> <hold> \| load-balancing <mode> |
| `hello-interval eigrp <setting...>` | F | có | As on a router |
| `hold-queue` | R, S, F | có | Remove: size of the hold queue |
| `hold-queue <0-65535> <in\|out>` | R, S, F | có | Size of the hold queue (stored in the configuration; no effect in the simulation): in, out |
| `hold-time eigrp <setting...>` | F | có | As on a router |
| `if-state nhrp` | R, S | có | The line protocol follows the hub: down while no next hop server answers |
| `interface range macro <name>` | R, S, F |  | Configure a named group of ports |
| `ip access-group <acl> <direction>` | R, S | có | Filter packets in \| out with an ACL: in, out |
| `ip accounting` | R, S, F | có | Count packets per address pair |
| `ip accounting output-packets` | R, S, F | có | Count packets per address pair (stored in the configuration; no effect in the simulation) |
| `ip address` | R, S, F | có | Remove the IPv4 address |
| `ip address <ip> <mask>` | R, S, F | có | Set the IPv4 address and mask |
| `ip address <ip> <mask> secondary` | R, S, F | có | Another subnet on the same link |
| `ip address <ip> <mask> standby <ip>` | F |  | Addresses of the active and the standby unit |
| `ip address dhcp` | R, S, F | có | Get this interface address from a DHCP server |
| `ip address dhcp setroute` | F |  | Address and default route from a DHCP server |
| `ip address negotiated` | R | có | Take the address the provider gives (IPCP) |
| `ip address pppoe` | F | có | Address from the provider over PPPoE |
| `ip address pppoe setroute` | F | có | Address and default route from the provider |
| `ip arp inspection limit` | S | có | Back to the default limit |
| `ip arp inspection limit none` | S |  | No ARP rate limit |
| `ip arp inspection limit rate <pps>` | S |  | ARP packets per second before the port is err-disabled (default 15) |
| `ip arp inspection limit rate <pps> burst interval <seconds>` | S |  | Allow <pps> per second, averaged over <seconds> |
| `ip arp inspection trust` | S | có | Trust this port: ARP is not inspected here |
| `ip authentication key-chain eigrp <as> <chain>` | R, S, F | có | Key chain with the authentication keys |
| `ip authentication mode eigrp <as>` | R, S, F | có | No authentication |
| `ip authentication mode eigrp <as> <mode>` | R, S, F | có | Keyed message digest: md5 |
| `ip bandwidth-percent eigrp <1-65535>` | R, S, F | có | Remove: share of the bandwidth eigrp may use |
| `ip bandwidth-percent eigrp <1-65535> <1-999999>` | R, S, F | có | Share of the bandwidth EIGRP may use (stored in the configuration; no effect in the simulation) |
| `ip device tracking maximum` | S | có | Remove: hosts tracked on this port |
| `ip device tracking maximum <0-65535>` | S | có | Hosts tracked on this port (stored in the configuration; no effect in the simulation) |
| `ip dhcp client lease` | R, S, F | có | Remove: days to ask for |
| `ip dhcp client lease <0-365>` | R, S, F | có | Days to ask for (stored in the configuration; no effect in the simulation) |
| `ip dhcp relay information trusted` | R, S, F | có | Accept DHCP option 82 from a snooping switch on this interface |
| `ip dhcp snooping limit rate` | S | có | No rate limit |
| `ip dhcp snooping limit rate <pps>` | S |  | DHCP packets per second allowed in |
| `ip dhcp snooping trust` | S | có | Trust this port (it leads to a DHCP server) |
| `ip directed-broadcast` | R, S, F | có | Pass broadcasts for this subnet (stored in the configuration; no effect in the simulation) |
| `ip flow egress` | R, S | có | Count flows going out here (NetFlow) |
| `ip flow ingress` | R, S | có | Count flows coming in here (NetFlow) |
| `ip flow monitor <name> <direction>` | R, S | có | input \| output: count flows with a flow monitor: input, output |
| `ip hello-interval eigrp <as>` | R, S, F | có | Default EIGRP hello time |
| `ip hello-interval eigrp <as> <seconds>` | R, S, F | có | EIGRP hello interval |
| `ip helper-address` | R, S, F | có | Stop relaying |
| `ip helper-address <ip>` | R, S, F | có | Relay DHCP broadcasts to this server |
| `ip hold-time eigrp <as>` | R, S, F | có | Default EIGRP hold time |
| `ip hold-time eigrp <as> <seconds>` | R, S, F | có | EIGRP hold time |
| `ip igmp access-group` | R, S | có | Any group |
| `ip igmp access-group <acl>` | R, S | có | Groups hosts here may join (standard access list) |
| `ip igmp join-group <group>` | R, S | có | The device itself joins, and answers pings to the group |
| `ip igmp join-group <group> source <ip>` | R, S | có | Join for one sender only (IGMPv3) |
| `ip igmp limit` | R, S | có | No limit |
| `ip igmp limit <n>` | R, S | có | Most groups on the interface |
| `ip igmp snooping tcn flood` | S | có | Flood multicast after a topology change (stored in the configuration; no effect in the simulation) |
| `ip igmp static-group <group>` | R, S | có | Always send the group here, asked or not |
| `ip igmp version` | R, S | có | IGMP version 2 |
| `ip igmp version <n>` | R, S |  | IGMP version: 2 (default), or 3 for source-specific groups: 2, 3 |
| `ip local-proxy-arp` | R, S, F | có | Answer ARP for hosts on this very subnet too (private VLANs) |
| `ip mask-reply` | R, S, F | có | Answer address mask requests (stored in the configuration; no effect in the simulation) |
| `ip mtu` | R, S, F | có | Default IP MTU |
| `ip mtu <bytes>` | R, S, F |  | Set IP Maximum Transmission Unit |
| `ip multicast boundary` | R, S | có | No boundary |
| `ip multicast boundary <acl>` | R, S | có | Only the groups of a standard access list may pass |
| `ip nat <side>` | R, S | có | inside \| outside: inside, outside |
| `ip next-hop-self eigrp <as>` | R, S, F | có | Announce this router as the next hop (the default) |
| `ip nhrp authentication` | R, S | có | No shared word |
| `ip nhrp authentication <text>` | R, S |  | A word that hub and spokes share (at most 8 characters) |
| `ip nhrp holdtime` | R, S | có | 7200 seconds |
| `ip nhrp holdtime <1-65535>` | R, S |  | Seconds others remember our address |
| `ip nhrp map <ip> <nbma>` | R, S | có | Outside address of a tunnel address |
| `ip nhrp map multicast <nbma>` | R, S | có | Outside address that multicast (routing protocols) goes to, or dynamic: every registered spoke: dynamic |
| `ip nhrp network-id` | R, S | có | Turn NHRP off |
| `ip nhrp network-id <1-4294967295>` | R, S |  | Turn NHRP on for this tunnel |
| `ip nhrp network-id <n>` | R, S | có | Turn NHRP off |
| `ip nhrp nhs <ip>` | R, S | có | Tunnel address of the hub |
| `ip nhrp nhs <ip> nbma <nbma>` | R, S | có | The hub, with its outside address |
| `ip nhrp nhs <ip> nbma <nbma> multicast` | R, S | có | The hub, with its outside address, which also gets multicast |
| `ip nhrp redirect` | R, S | có | Hub: tell spokes that there is a shorter way (phase 3) |
| `ip nhrp registration no-unique` | R, S | có | Our outside address may change: let the hub replace it |
| `ip nhrp shortcut` | R, S | có | Spoke: follow redirects and install shortcuts (phase 3) |
| `ip ospf <pid> area <area>` | R, S, F | có | Enable OSPF on this interface |
| `ip ospf authentication` | R, S, F | có | Simple password authentication |
| `ip ospf authentication <type>` | R, S, F |  | message-digest \| null: message-digest, null |
| `ip ospf authentication key-chain` | R, S, F | có | As the area says |
| `ip ospf authentication key-chain <name>` | R, S, F |  | Keys from a key chain |
| `ip ospf authentication-key` | R, S, F | có | Remove the password |
| `ip ospf authentication-key <key>` | R, S, F |  | Authentication password (key), up to 8 characters |
| `ip ospf bfd` | R, S, F | có | Watch the OSPF neighbors here with BFD |
| `ip ospf bfd disable` | R, S, F |  | No BFD here, whatever the process says |
| `ip ospf cost` | R, S, F | có | Cost from bandwidth |
| `ip ospf cost <cost>` | R, S, F |  | Interface cost |
| `ip ospf database-filter all out` | R, S, F | có | Send no LSAs out of this interface |
| `ip ospf dead-interval` | R, S, F | có | Four hello intervals |
| `ip ospf dead-interval <seconds>` | R, S, F |  | Seconds before a silent neighbor is declared down |
| `ip ospf dead-interval minimal hello-multiplier <3-20>` | R, S, F |  | Dead after one second: this many hellos in it |
| `ip ospf demand-circuit` | R, S, F | có | Stay quiet once the neighbors agree (stored in the configuration; no effect in the simulation) |
| `ip ospf flood-reduction` | R, S, F | có | Do not repeat LSAs that did not change (stored in the configuration; no effect in the simulation) |
| `ip ospf hello-interval` | R, S, F | có | Hello every 10 seconds |
| `ip ospf hello-interval <seconds>` | R, S, F |  | Seconds between hellos |
| `ip ospf message-digest-key <1-255>` | R, S, F | có | Remove a key |
| `ip ospf message-digest-key <1-255> md5 <key>` | R, S, F |  | Message digest authentication key |
| `ip ospf mtu-ignore` | R, S, F | có | Exchange databases even when the MTUs differ |
| `ip ospf network` | R, S, F | có | Network type from the interface |
| `ip ospf network <type>` | R, S, F |  | broadcast \| non-broadcast \| point-to-multipoint \| point-to-point: broadcast, non-broadcast, point-to-multipoint, point-to-point |
| `ip ospf prefix-suppression` | R, S, F | có | Do not announce the network of this link |
| `ip ospf prefix-suppression disable` | R, S, F |  | Announce it whatever the process says |
| `ip ospf priority` | R, S, F | có | Priority 1 |
| `ip ospf priority <0-255>` | R, S, F |  | DR election priority (0 = never DR) |
| `ip ospf resync-timeout` | R, S, F | có | Remove: time to resynchronise after a restart |
| `ip ospf resync-timeout <1-65535>` | R, S, F | có | Time to resynchronise after a restart (stored in the configuration; no effect in the simulation) |
| `ip ospf retransmit-interval` | R, S, F | có | Five seconds |
| `ip ospf retransmit-interval <1-65535>` | R, S, F |  | Seconds between retransmissions |
| `ip ospf transmit-delay` | R, S, F | có | One second |
| `ip ospf transmit-delay <1-65535>` | R, S, F |  | Seconds added to the age of LSAs sent here |
| `ip ospf ttl-security hops` | R, S, F | có | Remove: how far a neighbor may be |
| `ip ospf ttl-security hops <1-254>` | R, S, F | có | How far a neighbor may be (stored in the configuration; no effect in the simulation) |
| `ip pim dense-mode` | R, S | có | Send everywhere until told to stop |
| `ip pim dr-priority` | R, S | có | Priority 1 |
| `ip pim dr-priority <n>` | R, S | có | Highest becomes the designated router (default 1) |
| `ip pim passive` | R, S | có | Hosts only: no PIM neighbors here |
| `ip pim sparse-dense-mode` | R, S | có | Sparse for groups with a rendezvous point, dense for the rest |
| `ip pim sparse-mode` | R, S | có | Send only where asked, by a rendezvous point |
| `ip policy route-map` | R, S | có | Go by the routing table again |
| `ip policy route-map <name>` | R, S | có | Policy routing of packets that come in here |
| `ip proxy-arp` | R, S, F | có | Answer ARP for networks we route to (the default) |
| `ip redirects` | S | có | Tell hosts about a better gateway (stored in the configuration; no effect in the simulation) |
| `ip rip advertise` | R, S, F | có | Remove: seconds between updates here |
| `ip rip advertise <1-300>` | R, S, F | có | Seconds between updates here (stored in the configuration; no effect in the simulation) |
| `ip rip authentication key-chain` | R, S, F | có | No authentication |
| `ip rip authentication key-chain <chain>` | R, S, F |  | Key chain with the authentication keys (RIP version 2) |
| `ip rip authentication mode` | R, S, F | có | Clear text |
| `ip rip authentication mode <mode>` | R, S, F |  | text \| md5: text, md5 |
| `ip rip receive version` | R, S, F | có | As the process says |
| `ip rip receive version <versions...>` | R, S, F |  | 1 \| 2 \| 1 2: 1, 2 |
| `ip rip send version` | R, S, F | có | As the process says |
| `ip rip send version <versions...>` | R, S, F |  | 1 \| 2 \| 1 2: 1, 2 |
| `ip rip triggered` | R, S, F | có | Updates only when something changes (stored in the configuration; no effect in the simulation) |
| `ip rip v2-broadcast` | R, S, F | có | Send version 2 updates as broadcasts (stored in the configuration; no effect in the simulation) |
| `ip split-horizon` | R, S, F | có | Do not send RIP routes back where they came from (the default) |
| `ip split-horizon eigrp <as>` | R, S, F | có | Do not send routes back where they came from (the default) |
| `ip summary-address eigrp <as> <ip> <mask>` | R, S, F | có | Perform address summarization |
| `ip summary-address eigrp <as> <ip> <mask> <1-255>` | R, S, F |  | Summary with its own administrative distance |
| `ip summary-address rip <ip> <mask>` | R, S, F | có | Perform address summarization |
| `ip tcp adjust-mss` | R, S | có | Leave the segment size alone |
| `ip tcp adjust-mss <500-1460>` | R, S | có | Lower the segment size of TCP connections through here (1452 for PPPoE) |
| `ip unnumbered` | R | có | Stop borrowing an address |
| `ip unnumbered <name...>` | R |  | Borrow the address of another interface |
| `ip unreachables` | R, S, F | có | Send ICMP unreachables for packets dropped here (default) |
| `ip verify source` | S | có | IP Source Guard: filter on the source IP |
| `ip verify source <options...>` | S |  | port-security: filter on the source IP and MAC |
| `ip verify unicast <options...>` | R, S | có | Do not check sources |
| `ip verify unicast reverse-path` | R, S |  | The same as source reachable-via rx |
| `ip verify unicast reverse-path <acl>` | R, S |  | With an access list of exceptions |
| `ip verify unicast source reachable-via <options...>` | R, S |  | rx \| any [allow-default] [<acl>]: drop packets whose source is not reachable (uRPF): rx, any |
| `ip virtual-reassembly` | R, S, F | có | Put fragments together before inspection (stored in the configuration; no effect in the simulation) |
| `ip vrf forwarding` | R, S | có | Back to the global routing table (its address goes) |
| `ip vrf forwarding <name>` | R, S | có | Put the interface in a VRF (its address goes) |
| `ipv6 address` | R, S, F | có | Remove every IPv6 address |
| `ipv6 address <address> link-local` | R, S, F |  | Set the link-local address (FE80::/10) |
| `ipv6 address <name> <rest>` | R, S |  | An address in the prefix DHCPv6 delegates to us: <prefix name> ::1/64 |
| `ipv6 address <prefix...>` | R, S, F | có | Remove one IPv6 address |
| `ipv6 address <prefix>` | R, S, F |  | Global address, as X:X:X:X::X/<0-128> |
| `ipv6 address <prefix> eui-64` | R, S, F |  | Global address with an EUI-64 interface ID |
| `ipv6 address autoconfig` | R, S, F | có | An address from router advertisements (SLAAC) |
| `ipv6 address autoconfig default` | R, S, F | có | Also a default route to the router that advertises |
| `ipv6 address dhcp` | R, S | có | An address from a DHCPv6 server |
| `ipv6 authentication key-chain eigrp <as> <chain>` | R, S | có | Key chain with the authentication keys |
| `ipv6 authentication mode eigrp <as> md5` | R, S | có | Keyed message digest |
| `ipv6 dhcp client pd` | R, S | có | Give the prefix back |
| `ipv6 dhcp client pd <name>` | R, S | có | Ask the provider for a prefix, and call it this |
| `ipv6 dhcp guard attach-policy` | S | có | No DHCPv6 guard |
| `ipv6 dhcp guard attach-policy <name>` | S |  | DHCPv6 guard on this port |
| `ipv6 dhcp relay destination <address>` | R, S | có | Pass requests on to a server elsewhere |
| `ipv6 dhcp server` | R, S | có | Stop serving here |
| `ipv6 dhcp server <name>` | R, S | có | Answer DHCPv6 clients here from this pool |
| `ipv6 eigrp <as>` | R, S | có | Run EIGRP for IPv6 on this interface |
| `ipv6 enable` | R, S, F | có | Link-local address only |
| `ipv6 hello-interval eigrp <as>` | R, S | có | Default EIGRP hello time |
| `ipv6 hello-interval eigrp <as> <seconds>` | R, S |  | EIGRP hello interval |
| `ipv6 hold-time eigrp <as>` | R, S | có | Default EIGRP hold time |
| `ipv6 hold-time eigrp <as> <seconds>` | R, S |  | EIGRP hold time |
| `ipv6 mld access-group` | R, S | có | Any group |
| `ipv6 mld access-group <acl>` | R, S | có | Groups hosts here may join (IPv6 access list) |
| `ipv6 mld join-group <group>` | R, S | có | The device itself joins, and answers pings to the group |
| `ipv6 mld join-group <group> <source>` | R, S | có | Join for one sender only |
| `ipv6 mld limit` | R, S | có | No limit |
| `ipv6 mld limit <1-64000>` | R, S | có | Most groups on the interface |
| `ipv6 mld static-group <group>` | R, S | có | Always send the group here, asked or not |
| `ipv6 mld version` | R, S | có | MLD version 2 |
| `ipv6 mld version <1-2>` | R, S | có | MLD version: 2 (default) knows source-specific joins: 1, 2 |
| `ipv6 mtu` | R, S, F | có | As the interface has it |
| `ipv6 mtu <1280-9216>` | R, S, F |  | Largest IPv6 packet of this interface; hosts are told |
| `ipv6 nd dad attempts` | R, S, F | có | The usual value |
| `ipv6 nd dad attempts <0-600>` | R, S, F |  | How often to ask whether an address is taken; 0: not at all |
| `ipv6 nd managed-config-flag` | R, S, F | có | Hosts should use DHCPv6 for addresses |
| `ipv6 nd ns-interval` | R, S, F | có | The usual value |
| `ipv6 nd ns-interval <1000-3600000>` | R, S, F |  | Milliseconds between two solicitations; hosts are told |
| `ipv6 nd other-config-flag` | R, S, F | có | Hosts should use DHCPv6 for DNS and the domain |
| `ipv6 nd prefix <prefix> no-advertise` | R, S, F | có | Leave this prefix (or "default": every one) out of the advertisements |
| `ipv6 nd prefix <prefix> no-autoconfig` | R, S, F | có | Hosts build no address from this prefix (or "default": from any) |
| `ipv6 nd ra interval` | R, S, F | có | The usual value |
| `ipv6 nd ra interval <4-1800>` | R, S, F |  | Seconds between advertisements, as `show ipv6 interface` gives them |
| `ipv6 nd ra lifetime` | R, S, F | có | The usual value |
| `ipv6 nd ra lifetime <0-9000>` | R, S, F |  | Seconds hosts may use us as default router; 0: not at all |
| `ipv6 nd ra suppress` | R, S, F | có | Send no router advertisements here |
| `ipv6 nd ra suppress all` | R, S, F | có | Send no router advertisements here |
| `ipv6 nd raguard attach-policy` | S | có | RA guard with the default (host) policy |
| `ipv6 nd raguard attach-policy <name>` | S | có | RA guard with a named policy |
| `ipv6 nd reachable-time` | R, S, F | có | The usual value |
| `ipv6 nd reachable-time <0-3600000>` | R, S, F |  | Milliseconds a neighbor counts as reachable; hosts are told |
| `ipv6 nd router-preference` | R, S, F | có | The usual value |
| `ipv6 nd router-preference <preference>` | R, S, F |  | high \| medium \| low: which of several routers hosts choose: high, medium, low |
| `ipv6 ospf <pid> area <area>` | R, S, F | có | Enable OSPFv3 on this interface |
| `ipv6 ospf authentication` | R, S, F | có | As the area says |
| `ipv6 ospf authentication ipsec spi <spi> md5 <key>` | R, S, F |  | Authenticate with IPsec; the same SPI and key at both ends |
| `ipv6 ospf cost` | R, S, F | có | Default cost |
| `ipv6 ospf cost <1-65535>` | R, S, F |  | Interface cost |
| `ipv6 ospf dead-interval` | R, S, F | có | Default dead-interval |
| `ipv6 ospf dead-interval <1-65535>` | R, S, F |  | Seconds before a silent neighbor is declared down |
| `ipv6 ospf hello-interval` | R, S, F | có | Default hello-interval |
| `ipv6 ospf hello-interval <1-65535>` | R, S, F |  | Seconds between hellos |
| `ipv6 ospf network` | R, S, F | có | Network type from the interface |
| `ipv6 ospf network <type>` | R, S, F |  | broadcast \| point-to-point: broadcast, point-to-point |
| `ipv6 ospf priority` | R, S, F | có | Default priority |
| `ipv6 ospf priority <0-255>` | R, S, F |  | DR election priority (0 = never DR) |
| `ipv6 pim` | R, S | có | PIM for IPv6 here (on with ipv6 multicast-routing) |
| `ipv6 pim dr-priority` | R, S | có | Priority 1 |
| `ipv6 pim dr-priority <0-4294967295>` | R, S | có | Highest becomes the designated router (default 1) |
| `ipv6 pim passive` | R, S | có | Hosts only: no PIM neighbors here |
| `ipv6 redirects` | R, S, F | có | Send ICMPv6 redirects (stored in the configuration; no effect in the simulation) |
| `ipv6 rip <name> enable` | R, S | có | Run RIPng on this interface |
| `ipv6 summary-address eigrp <as> <prefix>` | R, S | có | Perform address summarization |
| `ipv6 traffic-filter <acl> <direction>` | R, S | có | Filter IPv6 packets in \| out with an access list: in, out |
| `ipv6 unnumbered` | R, S, F | có | An address of its own again |
| `ipv6 unnumbered <name...>` | R, S, F |  | No address here: our packets carry the one of another interface |
| `ipv6 unreachables` | R, S, F | có | Tell senders that a packet could not be delivered (default) |
| `ipv6 verify unicast source reachable-via` | R, S, F | có | Do not check sources |
| `ipv6 verify unicast source reachable-via <mode>` | R, S, F | có | rx \| any: drop packets whose source is not reachable (out of this interface): rx, any |
| `isis authentication key-chain` | R, S | có | No keys |
| `isis authentication key-chain <chain>` | R, S | có | The keys for hellos |
| `isis authentication mode` | R, S | có | No authentication mode |
| `isis authentication mode <mode>` | R, S | có | md5 or text, in hellos: md5, text |
| `isis circuit-type` | R, S | có | Both levels |
| `isis circuit-type <type>` | R, S | có | Levels of the neighbors here: level-1, level-1-2, level-2-only |
| `isis hello padding` | R, S | có | Pad hellos to the MTU (default) |
| `isis hello-interval` | R, S | có | 10 seconds |
| `isis hello-interval <seconds>` | R, S | có | Time between hellos (default 10) |
| `isis hello-multiplier` | R, S | có | 3 |
| `isis hello-multiplier <n>` | R, S | có | Hellos that may be missed (default 3) |
| `isis metric` | R, S | có | Back to the default |
| `isis metric <1-16777214>` | R, S | có | Metric of the link (default 10) |
| `isis metric <1-16777214> <level>` | R, S | có | Metric of the link (default 10), for one level: level-1, level-2 |
| `isis network point-to-point` | R, S | có | Two routers only on this link: no designated system |
| `isis password` | R, S | có | No password |
| `isis password <password>` | R, S | có | Clear text password in hellos |
| `isis priority` | R, S | có | Back to the default |
| `isis priority <0-127>` | R, S | có | Highest becomes the designated system of the LAN (default 64) |
| `isis priority <0-127> <level>` | R, S | có | Highest becomes the designated system of the LAN (default 64), for one level: level-1, level-2 |
| `keepalive` | R | có | Take a GRE tunnel down when the far end does not answer |
| `keepalive <1-32767>` | R |  | Take a GRE tunnel down when the far end does not answer |
| `keepalive <1-32767> <1-255>` | R |  | Take a GRE tunnel down when the far end does not answer |
| `l2protocol-tunnel <protocol>` | S | có | Carry cdp, stp or vtp of a customer (stored in the configuration; no effect in the simulation) |
| `lacp max-bundle` | R, S, F | có | Default |
| `lacp max-bundle <1-8>` | R, S, F |  | Links that carry traffic; the others stand by |
| `lacp port-priority` | R, S, F | có | 32768 |
| `lacp port-priority <0-65535>` | R, S, F |  | Lower ports carry traffic first |
| `lacp rate` | R, S, F | có | Every 30 seconds |
| `lacp rate <rate>` | R, S, F |  | normal (30 seconds) \| fast (1 second): normal, fast |
| `link state group` | S | có | Leave the group |
| `link state group <1-10>` | S | có | Leave the group |
| `link state group <1-10> <side>` | S |  | upstream \| downstream: downstream ports go down with the last upstream one: upstream, downstream |
| `lldp med-tlv-select <tlv>` | R, S, F | có | What LLDP-MED says (stored in the configuration; no effect in the simulation) |
| `lldp receive` | R, S, F | có | Accept LLDP on this port |
| `lldp transmit` | R, S, F | có | Send LLDP on this port |
| `load-interval` | R, S, F | có | Remove: seconds the interface rates are averaged over |
| `load-interval <30-600>` | R, S, F | có | Seconds the interface rates are averaged over (stored in the configuration; no effect in the simulation) |
| `logging event link-status` | R, S, F | có | Log link changes (stored in the configuration; no effect in the simulation) |
| `mab` | S | có | Take the MAC address as the name of a device without 802.1X |
| `mab eap` | S |  | The same, carried in EAP |
| `mac access-group <name> in` | S | có | Filter what is not IPv4 with a MAC access list |
| `mac-address` | F | có | Remove: another mac address |
| `mac-address <mac>` | F | có | Another MAC address (stored in the configuration; no effect in the simulation) |
| `mac-address <mac> standby <mac>` | F | có | MAC addresses of the pair (stored in the configuration; no effect in the simulation) |
| `macro description` | R, S, F | có | Remove: name of the macro used here |
| `macro description <text...>` | R, S, F | có | Name of the macro used here (stored in the configuration; no effect in the simulation) |
| `management-only` | F | có | Traffic to the firewall only, never through it |
| `max-reserved-bandwidth` | R, S, F | có | Remove: percent of the bandwidth queues may reserve |
| `max-reserved-bandwidth <1-100>` | R, S, F | có | Percent of the bandwidth queues may reserve (stored in the configuration; no effect in the simulation) |
| `mdix auto` | R, S | có | Detect the cable type and swap pairs automatically (default) |
| `media-type` | R, S, F | có | Remove: connector of a combo port |
| `media-type <rj45\|sfp\|auto-select>` | R, S, F | có | Connector of a combo port (stored in the configuration; no effect in the simulation): rj45, sfp, auto-select |
| `mls qos trust` | S | có | Stop trusting markings on this port |
| `mls qos trust <what>` | S |  | dscp \| cos: keep the marking that arrives on this port: dscp, cos |
| `mls qos trust device cisco-phone` | S | có | Trust the marking only from a phone (stored in the configuration; no effect in the simulation) |
| `mpls ip` | R | có | LDP and labelled packets on this interface |
| `mpls label protocol ldp` | R |  | Label Distribution Protocol (the only one here, and the default) |
| `mpls mtu` | R | có | Remove: largest labelled packet |
| `mpls mtu <64-9216>` | R | có | Largest labelled packet (stored in the configuration; no effect in the simulation) |
| `mtu` | R, S, F | có | Default MTU (1500) |
| `mtu <bytes>` | R, S, F |  | Set the interface Maximum Transmission Unit |
| `nameif` | F | có | Take the interface out of use |
| `nameif <name>` | F |  | Name the interface: policies know it by this name |
| `negotiation auto` | R, S, F | có | Negotiate speed and duplex (stored in the configuration; no effect in the simulation) |
| `ntp broadcast client` | R, S, F | có | Listen to broadcast time servers (stored in the configuration; no effect in the simulation) |
| `ntp disable` | R, S, F | có | Ignore NTP packets that arrive here |
| `ospf <setting...>` | F | có | cost \| priority \| network \| authentication \| message-digest-key \| hello-interval \| dead-interval … |
| `ospfv3 <pid> ipv6 area <area>` | R, S, F | có | Run OSPFv3 on this interface |
| `pagp port-priority` | S | có | Remove: which port pagp prefers |
| `pagp port-priority <0-255>` | S | có | Which port PAgP prefers (stored in the configuration; no effect in the simulation) |
| `peer default ip address` | R | có | Give users no address |
| `peer default ip address pool <name>` | R |  | Addresses for the users |
| `peer default ipv6 pool` | R | có | Give users no IPv6 prefix |
| `peer default ipv6 pool <name>` | R |  | A prefix for each user, from an "ipv6 local pool" |
| `policy-route route-map` | F | có | Use the routing table |
| `policy-route route-map <name>` | F | có | Send packets from here where a route map says |
| `port-channel min-links` | R, S, F | có | Default |
| `port-channel min-links <1-8>` | R, S, F |  | Fewer working links than this take the channel down |
| `power inline` | S | có | Automatic power |
| `power inline <mode>` | S |  | Inline power (PoE) configuration: auto, never |
| `power inline <mode> max <4000-30000>` | S |  | auto \| static: the most power this port gives, in milliwatts: auto, static |
| `power inline police` | S | có | Watch how much power a device draws (stored in the configuration; no effect in the simulation) |
| `ppp authentication` | R | có | Let anyone in without a password |
| `ppp authentication <methods...>` | R |  | chap \| pap, in order of preference [callin]: chap, pap, chap pap, pap chap, chap callin, pap callin, chap pap callin |
| `ppp chap hostname` | R | có | Use the host name |
| `ppp chap hostname <name>` | R |  | User name for CHAP (default: the host name) |
| `ppp chap password` | R | có | Do not answer CHAP |
| `ppp chap password <password...>` | R |  | [0] <password>: password for CHAP |
| `ppp ipcp dns` | R | có | No DNS servers for the users |
| `ppp ipcp dns <ip>` | R |  | DNS server for the users |
| `ppp ipcp dns <ip> <ip>` | R |  | DNS servers for the users |
| `ppp ipcp dns request` | R | có | Ask the provider for DNS servers |
| `ppp ipcp route default` | R | có | Install a default route to the provider |
| `ppp pap sent-username` | R | có | Do not use PAP |
| `ppp pap sent-username <name> password <password...>` | R |  | User name and password for PAP (sent in clear text) |
| `pppoe client vpdn group` | F | có | Remove the provider group |
| `pppoe client vpdn group <name>` | F |  | Dial with this provider group |
| `pppoe enable` | R | có | Serve PPPoE clients on this port with the group "global" |
| `pppoe enable group <name>` | R | có | Serve PPPoE clients on this port |
| `pppoe-client dial-pool-number` | R | có | Stop dialling through this port |
| `pppoe-client dial-pool-number <1-255>` | R | có | Dial PPPoE through this port for a dialer pool |
| `priority-queue out` | R, S, F | có | Queue 1 is served first (stored in the configuration; no effect in the simulation) |
| `private-vlan mapping` | S | có | Route for no secondary VLAN |
| `private-vlan mapping <list>` | S |  | Secondary VLANs this SVI routes for |
| `security-level <0-100>` | F |  | Trust: 0 for the Internet, 100 for the inside |
| `service-policy <direction> <name>` | R, S | có | input \| output <policy-map> |
| `shutdown` | R, S, F | có | Shut down the interface |
| `spanning-tree bpdufilter` | S | có | Use the global default |
| `spanning-tree bpdufilter <state>` | S |  | enable \| disable: neither send nor hear BPDUs (loops become possible): enable, disable |
| `spanning-tree bpduguard` | S | có | Use the global BPDU guard default |
| `spanning-tree bpduguard <state>` | S |  | enable \| disable: err-disable the port if a BPDU arrives: enable, disable |
| `spanning-tree cost` | S | có | Cost from the link speed |
| `spanning-tree cost <n>` | S |  | Port path cost |
| `spanning-tree guard` | S | có | Remove the guard |
| `spanning-tree guard <kind>` | S |  | root (block a port that would lead to a new root) \| loop (block a port whose BPDUs stop) \| none: root, loop, none |
| `spanning-tree guard root` | S | có | Remove root guard |
| `spanning-tree link-type` | S | có | From the duplex setting |
| `spanning-tree link-type <type>` | S |  | point-to-point \| shared: point-to-point, shared |
| `spanning-tree mst <list> cost` | S | có | Default cost |
| `spanning-tree mst <list> cost <1-200000000>` | S |  | Port cost in one instance |
| `spanning-tree mst <list> port-priority` | S | có | Default priority (128) |
| `spanning-tree mst <list> port-priority <0-240>` | S |  | Port priority, in steps of 16 |
| `spanning-tree port-priority` | S | có | Default port priority (128) |
| `spanning-tree port-priority <n>` | S |  | Port priority (0-240, in steps of 16) |
| `spanning-tree portfast` | S | có | Edge port: forward at once, for hosts only |
| `spanning-tree portfast disable` | S |  | Never an edge port, even with portfast default |
| `spanning-tree portfast edge` | S |  | Edge port (newer IOS syntax) |
| `spanning-tree portfast edge trunk` | S |  | Edge port on a trunk, for a server or a router |
| `spanning-tree portfast network` | S | có | A port to another switch, watched by bridge assurance |
| `spanning-tree portfast trunk` | S |  | Edge port on a trunk, for a server or a router |
| `spanning-tree vlan <list> cost` | S | có | Default cost |
| `spanning-tree vlan <list> cost <1-200000000>` | S |  | Port cost in one VLAN |
| `spanning-tree vlan <list> port-priority` | S | có | Default priority (128) |
| `spanning-tree vlan <list> port-priority <0-240>` | S |  | Port priority, in steps of 16 |
| `speed` | R, S, F | có | Back to auto |
| `speed <value>` | R, S, F |  | 10 \| 100 \| 1000 \| auto: port speed in Mbps: 10, 100, 1000, auto |
| `split-horizon eigrp <setting...>` | F | có | As on a router |
| `srr-queue bandwidth <kind>` | R, S, F | có | Remove: weights of the four queues |
| `srr-queue bandwidth <kind> <weights...>` | R, S, F | có | Weights of the four queues (stored in the configuration; no effect in the simulation) |
| `standby <args...>` | R, S | có | [group] ip <vip> \| priority <n> \| preempt [delay minimum <s> reload <s>] \| timers [msec] <hello> [msec] <hold> \| authentication [md5 key-string] <key> \| name <name> \| track <if> [decrement n] \| version 1\|2 |
| `standby delay` | R, S | có | Remove: seconds to wait after the interface comes up |
| `standby delay minimum <0-10000>` | R, S | có | Seconds to wait after the interface comes up (stored in the configuration; no effect in the simulation) |
| `standby delay minimum <0-10000> reload <0-10000>` | R, S | có | Wait before HSRP starts (stored in the configuration; no effect in the simulation) |
| `standby use-bia` | R, S | có | Use the address of the port for the virtual router (stored in the configuration; no effect in the simulation) |
| `storm-control <args...>` | S | có | Remove a storm-control threshold or action |
| `storm-control <class> level <args...>` | S |  | broadcast\|multicast\|unicast level <rising %> [falling %] \| level pps <rising> [falling] |
| `storm-control action <action>` | S |  | shutdown \| trap (the default only drops the excess): shutdown, trap |
| `summary-address eigrp <setting...>` | F | có | As on a router |
| `switchport` | S | có | Make this a switchport again |
| `switchport access vlan` | S | có | Back to VLAN 1 |
| `switchport access vlan <id>` | S | có | Set the access VLAN |
| `switchport access vlan name <name>` | S |  | The VLAN with this name |
| `switchport backup interface` | S | có | No backup port |
| `switchport backup interface <name>` | S | có | Another port that takes over when this one fails (FlexLinks) |
| `switchport backup interface <name> preemption delay <1-300>` | S |  | Seconds to wait before coming back |
| `switchport backup interface <name> preemption mode forced` | S |  | Come back as soon as this port is up again |
| `switchport block multicast` | S | có | Do not flood unknown multicast here |
| `switchport block unicast` | S | có | Do not flood unknown unicast here |
| `switchport host` | S |  | Access port with PortFast and no channel, for a computer |
| `switchport mode <mode>` | S |  | access \| trunk \| dynamic \| private-vlan \| dot1q-tunnel: access, trunk, dynamic, private-vlan, dot1q-tunnel |
| `switchport mode dot1q-tunnel` | S |  | Carry the tags of a customer inside our VLAN (QinQ) |
| `switchport mode dynamic <how>` | S |  | auto \| desirable: let DTP decide: auto, desirable |
| `switchport mode private-vlan <kind>` | S |  | host \| promiscuous: host, promiscuous |
| `switchport nonegotiate` | S | có | Device will not engage in negotiation protocol (DTP) on this interface |
| `switchport port-security` | S | có | Enable port security |
| `switchport port-security aging static` | S | có | Static addresses age too |
| `switchport port-security aging time` | S | có | Keep learned addresses |
| `switchport port-security aging time <0-1440>` | S |  | Minutes a learned address is kept; 0 for good |
| `switchport port-security aging type` | S | có | Absolute aging |
| `switchport port-security aging type absolute` | S |  | Forget addresses this long after they were learned |
| `switchport port-security aging type inactivity` | S |  | Forget addresses that are silent this long |
| `switchport port-security mac-address <mac>` | S | có | A static secure address (H.H.H) |
| `switchport port-security mac-address sticky` | S | có | Keep learned addresses in the running config |
| `switchport port-security mac-address sticky <mac>` | S |  | A sticky address (as saved in the config) |
| `switchport port-security maximum` | S | có | Back to one address |
| `switchport port-security maximum <n>` | S |  | Secure MAC addresses allowed (default 1) |
| `switchport port-security maximum <n> vlan <kind>` | S | có | access \| voice: the most addresses in that VLAN: access, voice |
| `switchport port-security violation` | S | có | Back to shutdown |
| `switchport port-security violation <mode>` | S |  | shutdown \| restrict \| protect: shutdown, restrict, protect |
| `switchport port-security violation shutdown vlan` | S |  | Shut only the VLAN the violation was in |
| `switchport priority extend` | S | có | Remove: what a phone does with the marking of the pc behind it |
| `switchport priority extend <cos\|trust>` | S | có | What a phone does with the marking of the PC behind it (stored in the configuration; no effect in the simulation): cos, trust |
| `switchport priority extend cos <0-7>` | S | có | Marking for the PC behind a phone (stored in the configuration; no effect in the simulation) |
| `switchport private-vlan host-association` | S | có | No private VLANs |
| `switchport private-vlan host-association <primary> <secondary>` | S |  | The private VLANs of a host port |
| `switchport private-vlan mapping` | S | có | No private VLANs |
| `switchport private-vlan mapping <primary> <list>` | S |  | The private VLANs a promiscuous port talks to |
| `switchport protected` | S | có | No traffic to other protected ports |
| `switchport trunk allowed vlan` | S | có | Allow every VLAN |
| `switchport trunk allowed vlan <list>` | S | có | Set allowed VLANs (e.g. 10,20-30 \| all \| none) |
| `switchport trunk allowed vlan add <list>` | S |  | Add VLANs to the allowed list |
| `switchport trunk allowed vlan except <list>` | S |  | All VLANs but these |
| `switchport trunk allowed vlan remove <list>` | S |  | Remove VLANs from the allowed list |
| `switchport trunk encapsulation <type>` | S |  | Trunking encapsulation when interface is in trunking mode: dot1q, negotiate |
| `switchport trunk native vlan` | S | có | Back to VLAN 1 |
| `switchport trunk native vlan <id>` | S | có | Set the native VLAN |
| `switchport trunk pruning vlan` | S | có | Remove: vlans that may be pruned |
| `switchport trunk pruning vlan <list>` | S | có | VLANs that may be pruned (stored in the configuration; no effect in the simulation) |
| `switchport voice vlan` | S | có | Remove the voice VLAN |
| `switchport voice vlan <vlan>` | S |  | Voice VLAN for an attached IP phone |
| `switchport voice vlan dot1p` | S |  | The phone tags its frames with priority only, in the access VLAN (stored in the configuration; no effect in the simulation) |
| `switchport voice vlan none` | S |  | Tell the phone nothing (stored in the configuration; no effect in the simulation) |
| `switchport voice vlan untagged` | S |  | The phone sends untagged frames (stored in the configuration; no effect in the simulation) |
| `tunnel destination` | R, F | có | No destination |
| `tunnel destination <ip>` | R, F | có | Address of the far end |
| `tunnel key` | R | có | No key |
| `tunnel key <0-4294967295>` | R |  | Tells tunnels between the same two addresses apart; the same at both ends |
| `tunnel mode` | R | có | Back to GRE |
| `tunnel mode gre ip` | R |  | GRE over IPv4 (default): carries IPv4, IPv6 and routing protocols |
| `tunnel mode gre multipoint` | R |  | GRE with many far ends, found by NHRP (DMVPN) |
| `tunnel mode ipip` | R |  | IPv4 right inside IPv4 |
| `tunnel mode ipsec ipv4` | R, F |  | IPsec without anything between (the only mode) |
| `tunnel mode ipv6ip` | R |  | IPv6 right inside IPv4 (a manual tunnel) |
| `tunnel path-mtu-discovery` | R | có | Find the largest packet for the tunnel (stored in the configuration; no effect in the simulation) |
| `tunnel protection` | R | có | No encryption |
| `tunnel protection ipsec profile` | F | có | No protection: the tunnel goes down |
| `tunnel protection ipsec profile <profile>` | R, F | có | Encrypt with this profile |
| `tunnel protection ipsec profile <profile> shared` | R |  | Encrypt; several tunnels from the same source share the protection |
| `tunnel source` | R | có | No source |
| `tunnel source <source...>` | R |  | Interface or address the tunnel starts at |
| `tunnel source interface` | F | có | No source |
| `tunnel source interface <nameif>` | F | có | The named interface the tunnel starts at |
| `tunnel vrf` | R | có | The global routing table |
| `tunnel vrf <vrf>` | R |  | VRF the packets outside the tunnel travel in |
| `udld port` | S | có | Enable UDLD on this port |
| `udld port aggressive` | S | có | UDLD on this port, shutting it when the neighbor goes silent |
| `vlan <vlan>` | F |  | 802.1Q VLAN of this sub-interface |
| `vrf forwarding` | R, S | có | Back to the global routing table (its address goes) |
| `vrf forwarding <name>` | R, S | có | Put the interface in a VRF (its address goes) |
| `vrrp <args...>` | R, S | có | <group> ip <vip> \| priority <n> \| preempt \| track <object> decrement <n> \| authentication [md5 key-string] <key> \| timers advertise <s> \| description <text> |
| `zone-member security` | R | có | Take the interface out of its zone |
| `zone-member security <zone>` | R | có | Put the interface in a security zone |

## Cấu hình chung

| Lệnh | Thiết bị | `no` | Tác dụng |
|---|---|---|---|
| `aaa accounting commands <0-15> <list>` | R, S, F | có | Stop telling them |
| `aaa accounting commands <0-15> <list> <mode> <methods...>` | R, S, F |  | Tell the servers every command of this level |
| `aaa accounting connection default` | R, S, F | có | Remove: record outgoing sessions |
| `aaa accounting connection default start-stop <methods...>` | R, S, F | có | Record outgoing sessions (stored in the configuration; no effect in the simulation) |
| `aaa accounting dot1x default` | R, S, F | có | Remove: record 802.1x sessions |
| `aaa accounting dot1x default start-stop <methods...>` | R, S, F | có | Record 802.1X sessions (stored in the configuration; no effect in the simulation) |
| `aaa accounting exec <list>` | R, S, F | có | Stop EXEC accounting |
| `aaa accounting exec <list> <mode> <methods...>` | R, S, F |  | start-stop\|stop-only group <group>: record EXEC sessions |
| `aaa accounting network default` | R, S, F | có | Remove: record network sessions |
| `aaa accounting network default start-stop <methods...>` | R, S, F | có | Record network sessions (stored in the configuration; no effect in the simulation) |
| `aaa accounting system default` | R, S, F | có | Remove: record restarts |
| `aaa accounting system default start-stop <methods...>` | R, S, F | có | Record restarts (stored in the configuration; no effect in the simulation) |
| `aaa accounting update newinfo` | R, S, F | có | Send a record when something changes (stored in the configuration; no effect in the simulation) |
| `aaa accounting update periodic` | R, S, F | có | Remove: send records regularly |
| `aaa accounting update periodic <1-71582>` | R, S, F | có | Send records regularly (stored in the configuration; no effect in the simulation) |
| `aaa authentication dot1x default` | R, S, F | có | Nobody |
| `aaa authentication dot1x default <methods...>` | R, S, F |  | Who checks devices on 802.1X ports |
| `aaa authentication enable default` | R, S, F | có | The enable secret |
| `aaa authentication enable default <methods...>` | R, S, F |  | Who checks the password of enable |
| `aaa authentication login <list>` | R, S, F | có | Delete a login method list |
| `aaa authentication login <list> <methods...>` | R, S, F |  | default\|<name> then group radius\|tacacs+\|<group>, local, line, enable, none |
| `aaa authentication ppp <list>` | R | có | Delete the list |
| `aaa authentication ppp <list> <methods...>` | R |  | default then group radius, local: who checks dial-up users |
| `aaa authorization commands <0-15> <list>` | R, S, F | có | Stop asking |
| `aaa authorization commands <0-15> <list> <methods...>` | R, S, F |  | Ask whether a user may run each command of this level |
| `aaa authorization config-commands` | R, S, F | có | Authorize configuration commands too (stored in the configuration; no effect in the simulation) |
| `aaa authorization console` | R, S, F | có | Apply EXEC authorization on the console too |
| `aaa authorization exec <list>` | R, S, F | có | Delete an authorization list |
| `aaa authorization exec <list> <methods...>` | R, S, F |  | Where the EXEC privilege level comes from |
| `aaa authorization network <list>` | R, S, F | có | Remove: authorize network services |
| `aaa authorization network <list> <methods...>` | R, S, F | có | Authorize network services (stored in the configuration; no effect in the simulation) |
| `aaa group server <protocol> <name>` | R, S, F | có | radius\|tacacs+ <name>: a named list of servers |
| `aaa local authentication attempts max-fail` | R, S, F | có | Never lock |
| `aaa local authentication attempts max-fail <1-65535>` | R, S |  | Lock a local user after so many wrong passwords |
| `aaa new-model` | R, S, F | có | Enable AAA (method lists for login, authorization and accounting) |
| `aaa session-id <type>` | R, S, F |  | common \| unique: common, unique |
| `access-list <number>` | R, S | có | Delete a numbered ACL |
| `access-list <number> <entry...>` | R, S | có | Numbered ACL entry: permit\|deny\|remark ... |
| `alias <mode> <name>` | R, S | có | Remove an alias |
| `alias <mode> <name> <command...>` | R, S |  | A short word for a command |
| `archive` | R, S, F | có | Archive the configuration (path, maximum, write-memory, time-period, log config) |
| `arp <ip>` | R, S, F | có | Ask for it again |
| `arp <ip> <mac> arpa` | R, S, F | có | An address that never has to be asked for |
| `arp access-list <name>` | S | có | Define an ARP ACL (IP-to-MAC pairs for static hosts) |
| `authentication critical recovery delay` | S | có | Remove: milliseconds between devices once a server is back |
| `authentication critical recovery delay <1-10000>` | S | có | Milliseconds between devices once a server is back (stored in the configuration; no effect in the simulation) |
| `authentication mac-move permit` | S | có | A device may move to another port (stored in the configuration; no effect in the simulation) |
| `auto qos srnd4` | S | có | Four-class model for auto qos (stored in the configuration; no effect in the simulation) |
| `banner exec` | R, S, F | có | Remove the EXEC banner |
| `banner exec <text...>` | R, S, F |  | Set EXEC process creation banner |
| `banner login` | R, S, F | có | Remove the login banner |
| `banner login <text...>` | R, S, F |  | Set login banner |
| `banner motd` | R, S, F | có | Remove the MOTD banner |
| `banner motd <text...>` | R, S, F |  | Set Message of the Day banner |
| `bba-group pppoe <name>` | R | có | Remove the group and end its sessions |
| `bfd slow-timers` | R, S | có | Remove: timer of the control packets while echo runs |
| `bfd slow-timers <1000-30000>` | R, S | có | Timer of the control packets while echo runs (stored in the configuration; no effect in the simulation) |
| `boot system` | R, S, F | có | Boot the first image in flash |
| `boot system <file>` | R, S, F |  | flash:<file>: the system image to boot |
| `boot system flash <file>` | R, S, F |  | The system image to boot from flash |
| `boot-end-marker` | R, S | có | End of the boot commands (stored in the configuration; no effect in the simulation) |
| `boot-start-marker` | R, S | có | Start of the boot commands (stored in the configuration; no effect in the simulation) |
| `cdp advertise-v2` | R, S, F | có | CDP version 2 (stored in the configuration; no effect in the simulation) |
| `cdp holdtime` | R, S, F | có | Remove: seconds neighbors remember this device |
| `cdp holdtime <10-255>` | R, S, F | có | Seconds neighbors remember this device |
| `cdp log mismatch duplex` | R, S, F | có | Log duplex mismatches (stored in the configuration; no effect in the simulation) |
| `cdp run` | R, S, F | có | Enable CDP (on by default) |
| `cdp timer` | R, S, F | có | Remove: seconds between cdp messages, as `show cdp` gives them |
| `cdp timer <5-254>` | R, S, F | có | Seconds between CDP messages, as `show cdp` gives them |
| `class-map <args...>` | R, S | có | Delete a class map |
| `class-map <name>` | R, S, F |  | Create a class map (match-all) |
| `class-map match-all <name>` | R, S |  | Every match line must match |
| `class-map match-any <name>` | R, S |  | Any match line may match |
| `class-map type inspect <args...>` | R | có | Delete a class map |
| `class-map type inspect <name>` | R |  | Traffic to inspect (match-all) |
| `class-map type inspect match-all <name>` | R |  | Every match line must match |
| `class-map type inspect match-any <name>` | R |  | Any match line may match |
| `clock calendar-valid` | R, S, F | có | Trust the hardware clock (stored in the configuration; no effect in the simulation) |
| `clock summer-time` | R, S, F | có | Remove: daylight saving time |
| `clock summer-time <name> recurring` | R, S, F | có | Daylight saving time (stored in the configuration; no effect in the simulation) |
| `clock summer-time <name> recurring <when...>` | R, S, F | có | Daylight saving time (stored in the configuration; no effect in the simulation) |
| `clock timezone` | R, S, F | có | Back to UTC |
| `clock timezone <name> <hours>` | R, S, F |  | Time zone name and offset from UTC |
| `clock timezone <name> <hours> <minutes>` | R, S, F |  | Time zone name and offset from UTC |
| `config-register <value>` | R, S, F |  | 0x2102 loads the startup-config, 0x2142 ignores it (password recovery) |
| `control-plane` | R, S |  | Policy for packets to the device itself |
| `control-plane host` | R, S |  | Policy for packets to the device itself |
| `crypto ikev2 keyring <name>` | R | có | Remove the keyring |
| `crypto ikev2 policy <name>` | R | có | Remove the policy |
| `crypto ikev2 profile <name>` | R | có | Remove the profile |
| `crypto ikev2 proposal <name>` | R | có | Remove the proposal |
| `crypto ipsec df-bit` | R, F | có | Remove: the df bit of tunnel packets |
| `crypto ipsec df-bit <clear\|set\|copy>` | R | có | The DF bit of tunnel packets (stored in the configuration; no effect in the simulation): clear, set, copy |
| `crypto ipsec profile <name>` | R, F | có | Remove the profile |
| `crypto ipsec security-association lifetime seconds` | R, F | có | One hour |
| `crypto ipsec security-association lifetime seconds <120-86400>` | R |  | How long the keys of a tunnel last |
| `crypto ipsec transform-set <name>` | R | có | Remove the transform set |
| `crypto ipsec transform-set <name> <transforms...>` | R | có | Remove the transform set |
| `crypto isakmp enable` | R | có | Turn on ISAKMP (default) |
| `crypto isakmp keepalive` | R | có | No dead peer detection |
| `crypto isakmp keepalive <10-3600>` | R | có | Notice a peer that is gone (dead peer detection) |
| `crypto isakmp keepalive <10-3600> <2-60>` | R | có | Notice a peer that is gone (dead peer detection) |
| `crypto isakmp keepalive <10-3600> <2-60> periodic` | R |  | Notice a peer that is gone (dead peer detection) |
| `crypto isakmp key 0 <key> address <ip>` | R |  | Pre-shared key for a peer (0.0.0.0 0.0.0.0 for any) |
| `crypto isakmp key 0 <key> address <ip> <mask>` | R |  | Pre-shared key for a peer (0.0.0.0 0.0.0.0 for any) |
| `crypto isakmp key <key> address <ip>` | R | có | Pre-shared key for a peer (0.0.0.0 0.0.0.0 for any) |
| `crypto isakmp key <key> address <ip> <mask>` | R | có | Pre-shared key for a peer (0.0.0.0 0.0.0.0 for any) |
| `crypto isakmp nat keepalive` | R | có | Remove: seconds between nat keepalives |
| `crypto isakmp nat keepalive <5-3600>` | R | có | Seconds between NAT keepalives (stored in the configuration; no effect in the simulation) |
| `crypto isakmp policy <1-10000>` | R | có | Remove the policy |
| `crypto key generate ecdsa label <label>` | R, S, F |  | Make a key pair for a certificate |
| `crypto key generate rsa` | R, S, F |  | Generate RSA keys (turns on SSH) |
| `crypto key generate rsa general-keys modulus <bits>` | R, S, F |  | Generate RSA keys of this size |
| `crypto key generate rsa modulus <bits>` | R, S, F |  | Generate RSA keys of this size |
| `crypto key import ecdsa label <label>` | R, S, F | có | Destroy a key pair |
| `crypto key import ecdsa label <label> <private-key>` | R, S, F | có | Put a key pair back, or copy one from another device |
| `crypto key zeroize ecdsa label <label>` | R, S, F |  | Destroy a key pair |
| `crypto key zeroize rsa` | R, S, F |  | Delete the RSA keys (turns off SSH) |
| `crypto map <map>` | R | có | Remove an entry, or the whole map |
| `crypto map <map> <1-65535>` | R | có | Remove an entry, or the whole map |
| `crypto map <map> <1-65535> ipsec-isakmp` | R | có | Remove an entry, or the whole map |
| `crypto map <map> local-address` | R | có | The address of the interface |
| `crypto map <map> local-address <interface>` | R | có | The address the tunnels of this map start from |
| `crypto pki authenticate <trustpoint>` | R, S |  | Fetch the certificate of the authority |
| `crypto pki certificate chain <trustpoint>` | R, S | có | Remove the certificates |
| `crypto pki crl request <trustpoint>` | R, S |  | Fetch the revocation list now |
| `crypto pki enroll <trustpoint>` | R, S |  | Ask the authority for our certificate |
| `crypto pki server <name>` | R, S | có | Stop being an authority |
| `crypto pki trustpoint <name>` | R, S | có | Remove it, and its certificates |
| `define interface-range <name>` | S | có | Forget the group |
| `define interface-range <name> <list...>` | S |  | Name a group of ports |
| `device-tracking tracking` | S | có | Remember who is behind every port |
| `dot1x critical eapol` | S | có | Tell devices in the critical VLAN that they are in (stored in the configuration; no effect in the simulation) |
| `dot1x system-auth-control` | S | có | Turn 802.1X on for the switch |
| `enable algorithm-type <type> secret <password...>` | R, S, F |  | md5 \| scrypt \| sha256: how the secret is stored |
| `enable password` | R, S, F | có | Remove the enable password |
| `enable password <password...>` | R, S, F |  | Clear-text password for privileged EXEC |
| `enable password level <1-15> <password...>` | R, S, F |  | Password of a privilege level |
| `enable secret` | R, S, F | có | Remove the enable secret |
| `enable secret <password...>` | R, S, F |  | Hashed password for privileged EXEC |
| `enable secret <rest...>` | R, S, F | có | Remove the enable secret |
| `enable secret level <1-15>` | R, S, F | có | Remove it |
| `enable secret level <1-15> <password...>` | R, S, F |  | Password of a privilege level |
| `ephone <tag>` | R |  | Phone definition |
| `ephone-dn <tag>` | R |  | Directory number |
| `errdisable detect cause <cause>` | S | có | Shut a port for this: arp-inspection \| bpduguard \| channel-misconfig \| dhcp-rate-limit \| link-flap \| psecure-violation \| security-violation \| storm-control \| udld \| all |
| `errdisable recovery cause <cause>` | S | có | Recover on a timer: arp-inspection \| bpduguard \| channel-misconfig \| dhcp-rate-limit \| link-flap \| psecure-violation \| security-violation \| storm-control \| udld \| all |
| `errdisable recovery interval` | S | có | Back to 300 seconds |
| `errdisable recovery interval <seconds>` | S |  | Seconds before recovery (30-86400, default 300) |
| `event manager applet <name>` | R, S | có | Actions the device takes by itself (EEM) |
| `event manager applet <name> authorization bypass` | R, S |  | Do not ask AAA about its commands |
| `event manager environment <name>` | R, S | có | Remove a variable |
| `event manager environment <name> <value...>` | R, S |  | A variable for applets |
| `exception memory minimum` | R, S | có | Remove: restart when memory runs out |
| `exception memory minimum <1-4294967295>` | R, S | có | Restart when memory runs out (stored in the configuration; no effect in the simulation) |
| `file prompt` | R, S, F | có | Remove: how much file commands ask |
| `file prompt <alert\|noisy\|quiet>` | R, S, F | có | How much file commands ask (stored in the configuration; no effect in the simulation): alert, noisy, quiet |
| `flow exporter <name>` | R, S | có | Where flows are sent |
| `flow monitor <name>` | R, S | có | A cache: a record, and exporters |
| `flow record <name>` | R, S | có | What tells flows apart, and what to count |
| `hostname` | R, S, F | có | Back to the default name |
| `hostname <name>` | R, S, F |  | Set system name |
| `ip access-list <type> <name>` | R, S | có | standard \| extended <name or number> |
| `ip access-list log-update threshold` | R, S | có | Remove: matches between two log lines |
| `ip access-list log-update threshold <0-2147483647>` | R, S | có | Matches between two log lines (stored in the configuration; no effect in the simulation) |
| `ip access-list logging interval` | R, S | có | Remove: milliseconds between acl log lines |
| `ip access-list logging interval <0-2147483647>` | R, S | có | Milliseconds between ACL log lines (stored in the configuration; no effect in the simulation) |
| `ip access-list resequence <acl> <1-2147483647> <1-2147483647>` | R, S |  | Number the entries of an access list again: first number, step |
| `ip arp inspection filter <acl> vlan <list>` | S | có | Check ARP against an ARP ACL first |
| `ip arp inspection filter <acl> vlan <list> static` | S |  | Check ARP against the ARP ACL only (implicit deny) |
| `ip arp inspection log-buffer entries` | S | có | Remove: denied packets kept |
| `ip arp inspection log-buffer entries <0-1024>` | S | có | Denied packets kept (stored in the configuration; no effect in the simulation) |
| `ip arp inspection validate` | S | có | Turn off the extra validation checks |
| `ip arp inspection validate <checks...>` | S | có | src-mac \| dst-mac \| ip (all in one command: each one replaces the last) |
| `ip arp inspection vlan <list>` | S | có | Inspect ARP in these VLANs |
| `ip arp proxy disable` | R, S, F | có | No proxy ARP on any interface |
| `ip as-path access-list <1-500>` | R, S, F | có | Remove an AS path filter |
| `ip as-path access-list <1-500> <action> <regexp...>` | R, S, F | có | AS path filter: permit \| deny, and a regular expression (_ is a separator) |
| `ip bootp server` | R, S, F | có | Answer BOOTP clients (stored in the configuration; no effect in the simulation) |
| `ip cef` | R, S, F | có | Cisco Express Forwarding (stored in the configuration; no effect in the simulation) |
| `ip cef load-sharing algorithm` | R, S, F | có | Remove: how flows are spread over equal paths |
| `ip cef load-sharing algorithm <original\|tunnel\|universal\|include-ports>` | R, S, F | có | How flows are spread over equal paths (stored in the configuration; no effect in the simulation): original, tunnel, universal, include-ports |
| `ip classless` | R, S, F | có | Use the best route for a packet, whatever its class (always so here) (stored in the configuration; no effect in the simulation) |
| `ip community-list <name>` | R, S, F | có | Remove a community list |
| `ip community-list <name> <action> <values...>` | R, S, F | có | <1-99> or a name, permit \| deny, and the communities |
| `ip community-list expanded <name>` | R, S, F | có | Remove a community list |
| `ip community-list expanded <name> <action> <pattern...>` | R, S, F |  | Match the communities of a route with a regular expression |
| `ip community-list expanded <name> <action> <values...>` | R, S, F | có | Remove one line of a community list |
| `ip community-list standard <name>` | R, S, F | có | Remove a community list |
| `ip community-list standard <name> <action> <values...>` | R, S, F | có | Named community list: permit \| deny, and the communities |
| `ip default-gateway` | S | có | Remove the default gateway |
| `ip default-gateway <ip>` | S |  | Default gateway when not routing |
| `ip device tracking` | S | có | Remember who is behind every port |
| `ip device tracking probe delay` | S | có | Remove: seconds before the first probe |
| `ip device tracking probe delay <1-120>` | S | có | Seconds before the first probe (stored in the configuration; no effect in the simulation) |
| `ip dhcp bootp ignore` | R, S, F | có | Do not answer BOOTP (never answered here) (stored in the configuration; no effect in the simulation) |
| `ip dhcp conflict logging` | R, S, F | có | Remember address conflicts (stored in the configuration; no effect in the simulation) |
| `ip dhcp excluded-address <low...>` | R, S, F | có | Remove an excluded range |
| `ip dhcp excluded-address <low>` | R, S, F |  | Never lease this address |
| `ip dhcp excluded-address <low> <high>` | R, S, F |  | Never lease addresses in this range |
| `ip dhcp excluded-address vrf <vrf> <low...>` | R, S | có | Remove an excluded range, in a VRF |
| `ip dhcp excluded-address vrf <vrf> <low>` | R, S |  | Never lease this address, in a VRF |
| `ip dhcp excluded-address vrf <vrf> <low> <high>` | R, S |  | Never lease addresses in this range, in a VRF |
| `ip dhcp ping packets` | R, S, F | có | Remove: pings before an address is offered |
| `ip dhcp ping packets <0-10>` | R, S, F | có | Pings before an address is offered (stored in the configuration; no effect in the simulation) |
| `ip dhcp ping timeout` | R, S, F | có | Remove: how long to wait for them |
| `ip dhcp ping timeout <100-10000>` | R, S, F | có | How long to wait for them (stored in the configuration; no effect in the simulation) |
| `ip dhcp pool <name>` | R, S, F | có | Create or edit a DHCP pool |
| `ip dhcp relay information option` | R, S, F | có | Add option 82 when relaying (stored in the configuration; no effect in the simulation) |
| `ip dhcp relay information trust-all` | R, S, F | có | Accept DHCP option 82 on every interface |
| `ip dhcp snooping` | S | có | Enable DHCP snooping globally |
| `ip dhcp snooping database` | S | có | Bindings are lost with a reload |
| `ip dhcp snooping database <file>` | S |  | flash:<file>: keep the bindings over a reload |
| `ip dhcp snooping information option` | S | có | Insert option 82 into client requests (default) |
| `ip dhcp snooping verify mac-address` | S | có | The client address must be the source of the frame (default) |
| `ip dhcp snooping vlan <list>` | S | có | Snoop DHCP in these VLANs |
| `ip dns server` | R, S, F | có | Answer DNS queries from the host table, forwarding the rest |
| `ip domain lookup` | R, S, F | có | Enable DNS name lookup (on by default) |
| `ip domain lookup source-interface` | R, S, F | có | Remove: address dns questions come from |
| `ip domain lookup source-interface <name...>` | R, S, F | có | Address DNS questions come from |
| `ip domain name` | R, S, F | có | Remove the domain name |
| `ip domain name <name>` | R, S, F |  | Default domain name (needed for RSA keys) |
| `ip domain retry` | R, S, F | có | Remove: tries for a name server |
| `ip domain retry <0-100>` | R, S, F | có | Tries for a name server |
| `ip domain round-robin` | R, S, F | có | Take turns among addresses (stored in the configuration; no effect in the simulation) |
| `ip domain timeout` | R, S, F | có | Remove: seconds to wait for a name server |
| `ip domain timeout <1-3600>` | R, S, F | có | Seconds to wait for a name server |
| `ip domain-lookup` | R, S, F | có | Enable DNS name lookup (on by default) |
| `ip domain-name` | R, S, F | có | Remove the domain name |
| `ip domain-name <name>` | R, S, F |  | Default domain name (needed for RSA keys) |
| `ip flow-cache timeout active` | R, S | có | 30 minutes |
| `ip flow-cache timeout active <1-60>` | R, S |  | Minutes after which a long flow is exported |
| `ip flow-cache timeout inactive` | R, S | có | 15 seconds |
| `ip flow-cache timeout inactive <10-600>` | R, S |  | Seconds of silence that end a flow |
| `ip flow-export destination <ip> <1-65535>` | R, S | có | Send finished flows to a collector |
| `ip flow-export source` | R, S | có | The interface it leaves by |
| `ip flow-export source <name...>` | R, S |  | Address the export comes from |
| `ip flow-export version` | R, S | có | Version 5 |
| `ip flow-export version <1-9>` | R, S |  | Format: 1, 5 or 9 |
| `ip flow-top-talkers` | R, S | có | The busiest flows |
| `ip forward-protocol nd` | R, S, F | có | Forward Network Disk broadcasts (stored in the configuration; no effect in the simulation) |
| `ip ftp passive` | R, S | có | Passive FTP (stored in the configuration; no effect in the simulation) |
| `ip ftp password` | R, S | có | Remove the FTP password |
| `ip ftp password <password>` | R, S |  | Password for FTP copies |
| `ip ftp source-interface` | R, S | có | Remove: address ftp transfers come from |
| `ip ftp source-interface <name...>` | R, S | có | Address FTP transfers come from |
| `ip ftp username` | R, S | có | Use anonymous FTP |
| `ip ftp username <name>` | R, S |  | User name for FTP copies |
| `ip gratuitous-arps` | R, S, F | có | Send gratuitous ARP (stored in the configuration; no effect in the simulation) |
| `ip host <name...>` | R, S, F | có | Remove a static host entry |
| `ip host <name> <addresses...>` | R, S, F |  | Static name-to-address mapping (up to 8 addresses) |
| `ip http access-class` | R, S | có | Remove: who may use the web server |
| `ip http access-class <acl>` | R, S | có | Who may use the web server (stored in the configuration; no effect in the simulation) |
| `ip http access-class ipv4` | R, S | có | Remove: who may use the web server |
| `ip http access-class ipv4 <acl>` | R, S | có | Who may use the web server (stored in the configuration; no effect in the simulation) |
| `ip http authentication` | R, S | có | Back to the enable password |
| `ip http authentication local` | R, S |  | Check web and API logins against the local users |
| `ip http client source-interface` | R, S | có | Remove: address web requests come from |
| `ip http client source-interface <name...>` | R, S | có | Address web requests come from |
| `ip http max-connections` | R, S | có | Remove: web sessions at one time |
| `ip http max-connections <1-16>` | R, S | có | Web sessions at one time (stored in the configuration; no effect in the simulation) |
| `ip http port` | R, S | có | Remove: port of the web server |
| `ip http port <1-65535>` | R, S | có | Port of the web server (stored in the configuration; no effect in the simulation) |
| `ip http secure-port` | R, S | có | Remove: port of the secure web server |
| `ip http secure-port <1-65535>` | R, S | có | Port of the secure web server (stored in the configuration; no effect in the simulation) |
| `ip http secure-server` | R, S | có | Run the HTTPS server (TCP 443), needed for RESTCONF |
| `ip http server` | R, S | có | Run the HTTP server (TCP 80) |
| `ip http timeout-policy idle` | R, S | có | Remove: when web sessions close |
| `ip http timeout-policy idle <1-600> life <1-86400> requests <1-86400>` | R, S | có | When web sessions close (stored in the configuration; no effect in the simulation) |
| `ip igmp snooping` | S | có | Send groups only to the ports that asked (on by default) |
| `ip igmp snooping querier` | S | có | Ask the hosts where there is no multicast router (needs an address in the VLAN) |
| `ip igmp snooping vlan` | S | có | Remove: a port leaves a group with the first leave message (always done) |
| `ip igmp snooping vlan <id>` | S | có | Snooping in one VLAN |
| `ip igmp snooping vlan <id> immediate-leave` | S | có | A port leaves a group with the first leave message (always done) (stored in the configuration; no effect in the simulation) |
| `ip igmp snooping vlan <id> mrouter interface <name...>` | S | có | A port with a multicast router behind it |
| `ip igmp snooping vlan <id> static <group> interface <name...>` | S | có | A port that always gets the group |
| `ip igmp snooping vlan <vlan> querier` | S | có | Ask the hosts of one VLAN (needs an address in it) |
| `ip inspect log drop-pkt` | R | có | Log every packet the zone policy drops |
| `ip local policy route-map` | R, S | có | Go by the routing table again |
| `ip local policy route-map <name>` | R, S | có | Policy routing of packets this device sends itself |
| `ip local pool <name>` | R, F | có | Remove the pool |
| `ip local pool <name> <low> <high>` | R | có | Addresses for dial-up users: first and last |
| `ip mroute <network> <mask> <next-hop>` | R, S | có | Where packets from these sources should come in (RPF) |
| `ip mroute <network> <mask> <next-hop> <distance>` | R, S | có | Where packets from these sources should come in (RPF) |
| `ip mroute vrf <vrf> <network> <mask> <next-hop>` | R, S | có | Where packets from these sources should come in (RPF), in a VRF |
| `ip mroute vrf <vrf> <network> <mask> <next-hop> <distance>` | R, S | có | Where packets from these sources should come in (RPF), in a VRF |
| `ip msdp cache-rejected-sa` | R, S | có | Remove: remember refused sources |
| `ip msdp cache-rejected-sa <1-32766>` | R, S | có | Remember refused sources (stored in the configuration; no effect in the simulation) |
| `ip msdp cache-sa-state` | R, S |  | Remember sources (always on) |
| `ip msdp default-peer <peer>` | R, S | có | Take everything from this peer, without looking where it comes from |
| `ip msdp description <peer>` | R, S | có | Remove the note |
| `ip msdp description <peer> <text...>` | R, S |  | A note |
| `ip msdp keepalive <peer>` | R, S | có | Remove: keepalive and hold time |
| `ip msdp keepalive <peer> <1-60> <1-75>` | R, S | có | Keepalive and hold time (stored in the configuration; no effect in the simulation) |
| `ip msdp mesh-group <name> <peer>` | R, S | có | Peers that all speak with each other: news from one is not passed on to the others |
| `ip msdp originator-id` | R, S | có | The address of the rendezvous point |
| `ip msdp originator-id <interface...>` | R, S | có | The address our sources are told with (needed with Anycast RP) |
| `ip msdp password peer <peer>` | R, S | có | No signature |
| `ip msdp password peer <peer> <password>` | R, S |  | MD5 signature; both ends need the same |
| `ip msdp peer <peer>` | R, S | có | Another rendezvous point to exchange sources with |
| `ip msdp peer <peer> <rest...>` | R, S | có | Remove the peer |
| `ip msdp peer <peer> connect-source <interface>` | R, S |  | Speak from the address of this interface |
| `ip msdp peer <peer> connect-source <interface> remote-as <as>` | R, S |  | Our address, and the AS of the peer |
| `ip msdp peer <peer> remote-as <as>` | R, S |  | The AS the peer is in |
| `ip msdp redistribute` | R, S | có | Tell none of our own sources |
| `ip msdp redistribute list <acl>` | R, S | có | Tell only the sources an extended access list permits |
| `ip msdp sa-filter in <peer>` | R, S | có | Take no sources from this peer |
| `ip msdp sa-filter in <peer> list <acl>` | R, S | có | Only the (source, group) pairs an extended access list permits |
| `ip msdp sa-filter out <peer>` | R, S | có | Tell no sources to this peer |
| `ip msdp sa-filter out <peer> list <acl>` | R, S | có | Only the (source, group) pairs an extended access list permits |
| `ip msdp sa-limit <peer>` | R, S | có | No limit |
| `ip msdp sa-limit <peer> <1-2147483646>` | R, S | có | Most sources to take from a peer |
| `ip msdp shutdown <peer>` | R, S | có | Close the session and keep the settings |
| `ip msdp timer` | R, S | có | Remove: seconds between attempts to connect |
| `ip msdp timer <1-60>` | R, S | có | Seconds between attempts to connect (stored in the configuration; no effect in the simulation) |
| `ip msdp ttl-threshold <peer>` | R, S | có | Remove: least ttl of data inside sa messages |
| `ip msdp ttl-threshold <peer> <0-255>` | R, S | có | Least TTL of data inside SA messages (stored in the configuration; no effect in the simulation) |
| `ip multicast-routing` | R, S | có | Forward multicast |
| `ip multicast-routing distributed` | R, S |  | Forward multicast (Layer 3 switches) |
| `ip multicast-routing vrf <vrf>` | R, S | có | Forward multicast, in a VRF |
| `ip name-server` | R, S, F | có | Remove every name server |
| `ip name-server <servers...>` | R, S, F | có | DNS servers to ask (up to 6) |
| `ip nat <rest...>` | R, S | có | inside source static\|list\|route-map ... \| outside source ... \| inside destination list ... \| pool ... \| translation ...: inside, outside, pool, translation |
| `ip nat log translations syslog` | R, S | có | Log every translation (stored in the configuration; no effect in the simulation) |
| `ip nat service <name...>` | R, S | có | Protocols whose payload NAT also changes (stored in the configuration; no effect in the simulation) |
| `ip options` | R, S, F | có | Remove: what to do with ip options |
| `ip options <drop\|ignore>` | R, S, F | có | What to do with IP options (stored in the configuration; no effect in the simulation): drop, ignore |
| `ip pim autorp listener` | R, S | có | Pass Auto-RP on through sparse-mode interfaces |
| `ip pim bsr-candidate` | R, S | có | Do not offer to be the bootstrap router |
| `ip pim bsr-candidate <interface>` | R, S |  | Offer to be the bootstrap router, which tells everybody the rendezvous points |
| `ip pim bsr-candidate <interface> <hash>` | R, S |  | Offer to be the bootstrap router, which tells everybody the rendezvous points |
| `ip pim bsr-candidate <interface> <hash> <priority>` | R, S |  | Offer to be the bootstrap router, which tells everybody the rendezvous points |
| `ip pim bsr-candidate <rest...>` | R, S | có | Do not offer to be the bootstrap router |
| `ip pim rp-address <ip>` | R, S | có | The rendezvous point for all groups |
| `ip pim rp-address <ip> <acl>` | R, S |  | The rendezvous point for the groups of an access list |
| `ip pim rp-address <ip> <acl> override` | R, S |  | For these groups, whatever the bootstrap router says |
| `ip pim rp-address <ip> <rest...>` | R, S | có | Remove a rendezvous point |
| `ip pim rp-address <ip> override` | R, S |  | Prefer it to what the bootstrap router says |
| `ip pim rp-candidate <interface>` | R, S | có | Offer to be a rendezvous point |
| `ip pim rp-candidate <interface> <options...>` | R, S |  | [group-list <acl>] [priority <0-255>], lowest first |
| `ip pim rp-candidate <interface> <rest...>` | R, S | có | Do not offer to be a rendezvous point |
| `ip pim send-rp-announce <interface>` | R, S | có | Auto-RP: do not offer to be a rendezvous point |
| `ip pim send-rp-announce <interface> <rest...>` | R, S | có | Auto-RP: do not offer to be a rendezvous point |
| `ip pim send-rp-announce <interface> scope <ttl>` | R, S |  | Auto-RP: offer to be a rendezvous point |
| `ip pim send-rp-announce <interface> scope <ttl> group-list <acl>` | R, S |  | Auto-RP: offer to be a rendezvous point |
| `ip pim send-rp-discovery` | R, S | có | Auto-RP: do not be the mapping agent |
| `ip pim send-rp-discovery <interface> scope <ttl>` | R, S |  | Auto-RP: be the mapping agent, with the address of this interface |
| `ip pim send-rp-discovery <rest...>` | R, S | có | Auto-RP: do not be the mapping agent |
| `ip pim send-rp-discovery scope <ttl>` | R, S |  | Auto-RP: be the mapping agent, which tells everybody the rendezvous points |
| `ip pim spt-threshold` | R, S | có | Leave the shared tree at the first packet |
| `ip pim spt-threshold <when>` | R, S | có | When to leave the shared tree: 0 (first packet) or infinity (never): 0, infinity |
| `ip pim ssm` | R, S | có | No source-specific range |
| `ip pim ssm default` | R, S | có | Source-specific multicast for 232.0.0.0/8 |
| `ip pim ssm range <acl>` | R, S | có | Source-specific multicast for the groups of an access list |
| `ip pim vrf <vrf> autorp listener` | R, S | có | Pass Auto-RP on through sparse-mode interfaces, in a VRF |
| `ip pim vrf <vrf> bsr-candidate` | R, S | có | Do not offer to be the bootstrap router, in a VRF |
| `ip pim vrf <vrf> bsr-candidate <interface>` | R, S |  | Offer to be the bootstrap router, which tells everybody the rendezvous points, in a VRF |
| `ip pim vrf <vrf> bsr-candidate <interface> <hash>` | R, S |  | Offer to be the bootstrap router, which tells everybody the rendezvous points, in a VRF |
| `ip pim vrf <vrf> bsr-candidate <interface> <hash> <priority>` | R, S |  | Offer to be the bootstrap router, which tells everybody the rendezvous points, in a VRF |
| `ip pim vrf <vrf> bsr-candidate <rest...>` | R, S | có | Do not offer to be the bootstrap router, in a VRF |
| `ip pim vrf <vrf> rp-address <ip>` | R, S | có | The rendezvous point for all groups, in a VRF |
| `ip pim vrf <vrf> rp-address <ip> <acl>` | R, S |  | The rendezvous point for the groups of an access list, in a VRF |
| `ip pim vrf <vrf> rp-address <ip> <acl> override` | R, S |  | For these groups, whatever the bootstrap router says, in a VRF |
| `ip pim vrf <vrf> rp-address <ip> <rest...>` | R, S | có | Remove a rendezvous point, in a VRF |
| `ip pim vrf <vrf> rp-address <ip> override` | R, S |  | Prefer it to what the bootstrap router says, in a VRF |
| `ip pim vrf <vrf> rp-candidate <interface>` | R, S | có | Offer to be a rendezvous point, in a VRF |
| `ip pim vrf <vrf> rp-candidate <interface> <options...>` | R, S |  | [group-list <acl>] [priority <0-255>], lowest first, in a VRF |
| `ip pim vrf <vrf> rp-candidate <interface> <rest...>` | R, S | có | Do not offer to be a rendezvous point, in a VRF |
| `ip pim vrf <vrf> send-rp-announce <interface>` | R, S | có | Auto-RP: do not offer to be a rendezvous point, in a VRF |
| `ip pim vrf <vrf> send-rp-announce <interface> <rest...>` | R, S | có | Auto-RP: do not offer to be a rendezvous point, in a VRF |
| `ip pim vrf <vrf> send-rp-announce <interface> scope <ttl>` | R, S |  | Auto-RP: offer to be a rendezvous point, in a VRF |
| `ip pim vrf <vrf> send-rp-announce <interface> scope <ttl> group-list <acl>` | R, S |  | Auto-RP: offer to be a rendezvous point, in a VRF |
| `ip pim vrf <vrf> send-rp-discovery` | R, S | có | Auto-RP: do not be the mapping agent, in a VRF |
| `ip pim vrf <vrf> send-rp-discovery <interface> scope <ttl>` | R, S |  | Auto-RP: be the mapping agent, with the address of this interface, in a VRF |
| `ip pim vrf <vrf> send-rp-discovery <rest...>` | R, S | có | Auto-RP: do not be the mapping agent, in a VRF |
| `ip pim vrf <vrf> send-rp-discovery scope <ttl>` | R, S |  | Auto-RP: be the mapping agent, which tells everybody the rendezvous points, in a VRF |
| `ip pim vrf <vrf> spt-threshold` | R, S | có | Leave the shared tree at the first packet, in a VRF |
| `ip pim vrf <vrf> spt-threshold <when>` | R, S | có | When to leave the shared tree: 0 (first packet) or infinity (never), in a VRF: 0, infinity |
| `ip pim vrf <vrf> ssm` | R, S | có | No source-specific range, in a VRF |
| `ip pim vrf <vrf> ssm default` | R, S | có | Source-specific multicast for 232.0.0.0/8, in a VRF |
| `ip pim vrf <vrf> ssm range <acl>` | R, S | có | Source-specific multicast for the groups of an access list, in a VRF |
| `ip radius source-interface` | R, S | có | Remove: address radius packets come from |
| `ip radius source-interface <name...>` | R, S | có | Address RADIUS packets come from |
| `ip routing` | R, S | có | Enable IP routing |
| `ip scp server enable` | R, S | có | Take files over SSH (stored in the configuration; no effect in the simulation) |
| `ip sla <1-2147483647>` | R, S | có | Remove a probe |
| `ip sla enable reaction-alerts` | R, S | có | Send reactions as alerts (stored in the configuration; no effect in the simulation) |
| `ip sla logging traps` | R, S | có | Log reactions as traps (stored in the configuration; no effect in the simulation) |
| `ip sla reaction-configuration <1-2147483647>` | R, S | có | Remove the reactions |
| `ip sla reaction-configuration <1-2147483647> <options...>` | R, S |  | react timeout\|rtt [threshold-value <up> <down>] action-type trapOnly: log when it goes wrong: react |
| `ip sla responder` | R, S | có | Answer the UDP operations of other routers |
| `ip sla schedule <1-2147483647>` | R, S | có | Stop the probe |
| `ip sla schedule <1-2147483647> life forever start-time now` | R, S |  | Start the probe |
| `ip sla schedule <1-2147483647> start-time now` | R, S |  | Start the probe |
| `ip sla schedule <1-2147483647> start-time now life forever` | R, S |  | Start the probe |
| `ip source binding <mac> vlan <id> <ip> interface <name...>` | S | có | A static binding for a host with a fixed address |
| `ip source-route` | R, S, F | có | Obey source routes in packets (stored in the configuration; no effect in the simulation) |
| `ip ssh authentication-retries` | R, S, F | có | Remove: tries to log in |
| `ip ssh authentication-retries <0-5>` | R, S, F | có | Tries to log in |
| `ip ssh dh min size` | R, S | có | Remove: smallest diffie-hellman key |
| `ip ssh dh min size <1024\|2048\|4096>` | R, S | có | Smallest Diffie-Hellman key (stored in the configuration; no effect in the simulation): 1024, 2048, 4096 |
| `ip ssh logging events` | R, S | có | Log SSH sessions (stored in the configuration; no effect in the simulation) |
| `ip ssh maxstartups` | R, S | có | Remove: logins at one time |
| `ip ssh maxstartups <2-128>` | R, S | có | Logins at one time (stored in the configuration; no effect in the simulation) |
| `ip ssh server algorithm encryption` | R, S | có | Remove: ciphers of the server |
| `ip ssh server algorithm encryption <list...>` | R, S | có | Ciphers of the server (stored in the configuration; no effect in the simulation) |
| `ip ssh server algorithm kex` | R, S | có | Remove: key exchange of the server |
| `ip ssh server algorithm kex <list...>` | R, S | có | Key exchange of the server (stored in the configuration; no effect in the simulation) |
| `ip ssh server algorithm mac` | R, S | có | Remove: integrity checks of the server |
| `ip ssh server algorithm mac <list...>` | R, S | có | Integrity checks of the server (stored in the configuration; no effect in the simulation) |
| `ip ssh source-interface` | R, S, F | có | Remove: address ssh sessions come from |
| `ip ssh source-interface <name...>` | R, S, F | có | Address SSH sessions come from |
| `ip ssh time-out` | R, S, F | có | Remove: seconds to log in |
| `ip ssh time-out <1-120>` | R, S, F | có | Seconds to log in (stored in the configuration; no effect in the simulation) |
| `ip ssh version` | R, S, F | có | Accept both SSH versions (1.99) |
| `ip ssh version <n>` | R, S, F |  | 1 \| 2 |
| `ip tacacs source-interface` | R, S | có | Remove: address tacacs+ packets come from |
| `ip tacacs source-interface <name...>` | R, S | có | Address TACACS+ packets come from |
| `ip tcp mss` | R, S, F | có | Remove: mss for our own connections |
| `ip tcp mss <68-10000>` | R, S, F | có | MSS for our own connections (stored in the configuration; no effect in the simulation) |
| `ip tcp path-mtu-discovery` | R, S, F | có | Find the path MTU for our own connections (stored in the configuration; no effect in the simulation) |
| `ip tcp selective-ack` | R, S, F | có | Selective acknowledgements (stored in the configuration; no effect in the simulation) |
| `ip tcp synwait-time` | R, S, F | có | Back to 30 seconds |
| `ip tcp synwait-time <seconds>` | R, S, F |  | How long an outgoing connection waits for a SYN-ACK (5-300, default 30) |
| `ip tcp window-size` | R, S, F | có | Remove: tcp window for our own connections |
| `ip tcp window-size <0-1073741823>` | R, S, F | có | TCP window for our own connections (stored in the configuration; no effect in the simulation) |
| `ip telnet source-interface` | R, S | có | Remove: address telnet sessions come from |
| `ip telnet source-interface <name...>` | R, S | có | Address telnet sessions come from |
| `ip tftp source-interface` | R, S | có | Remove: address tftp transfers come from |
| `ip tftp source-interface <name...>` | R, S | có | Address TFTP transfers come from |
| `ip vrf <name>` | R, S | có | Remove a VRF |
| `ipv6 access-list <name>` | R, S | có | IPv6 access list, by name |
| `ipv6 dhcp guard policy <name>` | S | có | Which ports may offer IPv6 addresses |
| `ipv6 dhcp pool <name>` | R, S | có | Delete a DHCPv6 pool |
| `ipv6 local pool <name>` | R, S, F | có | Remove the pool |
| `ipv6 local pool <name> <prefix> <length>` | R, S | có | Prefixes to give away: from this one, each of this length |
| `ipv6 mld snooping` | S | có | Send IPv6 groups only to the ports that asked (off by default) |
| `ipv6 mld snooping querier` | S | có | Ask the hosts where there is no multicast router |
| `ipv6 mld snooping vlan <1-4094>` | S | có | MLD snooping in one VLAN |
| `ipv6 mld snooping vlan <1-4094> mrouter interface <name...>` | S | có | A port with a multicast router behind it |
| `ipv6 mld snooping vlan <1-4094> static <group> interface <name...>` | S | có | A port that always gets the group |
| `ipv6 multicast-routing` | R, S | có | Forward IPv6 multicast: PIM and MLD start on every interface with IPv6 |
| `ipv6 nd raguard policy <name>` | S | có | Create or edit an RA guard policy |
| `ipv6 pim bsr candidate bsr` | R, S | có | Do not offer to be the bootstrap router |
| `ipv6 pim bsr candidate bsr <ipv6>` | R, S |  | Offer to be the bootstrap router, with this address of ours |
| `ipv6 pim bsr candidate bsr <ipv6> <hash>` | R, S |  | Offer to be the bootstrap router, with this address of ours |
| `ipv6 pim bsr candidate bsr <ipv6> <hash> priority <0-255>` | R, S |  | Offer to be the bootstrap router, with this address of ours |
| `ipv6 pim bsr candidate bsr <rest...>` | R, S | có | Do not offer to be the bootstrap router |
| `ipv6 pim bsr candidate rp <ipv6>` | R, S | có | Offer to be a rendezvous point: [group-list <acl>] [priority <0-255>] |
| `ipv6 pim bsr candidate rp <ipv6> <options...>` | R, S |  | Offer to be a rendezvous point: [group-list <acl>] [priority <0-255>] |
| `ipv6 pim bsr candidate rp <ipv6> <rest...>` | R, S | có | Do not offer to be a rendezvous point |
| `ipv6 pim rp embedded` | R, S | có | Read the rendezvous point out of FF7x: groups (on by default) |
| `ipv6 pim rp-address <ipv6>` | R, S | có | The rendezvous point for all groups |
| `ipv6 pim rp-address <ipv6> <acl>` | R, S | có | The rendezvous point for the groups an IPv6 access list permits as destination |
| `ipv6 pim spt-threshold infinity` | R, S | có | Stay on the shared tree |
| `ipv6 prefix-list <name>` | R, S, F | có | Remove a prefix list |
| `ipv6 prefix-list <name> <rule...>` | R, S, F |  | [seq n] permit\|deny <network/length> [ge n] [le n] |
| `ipv6 unicast-routing` | R, S | có | Forward IPv6 and send router advertisements |
| `key chain <name>` | R, S, F | có | Key-chain management |
| `kron occurrence <name>` | R, S | có | Remove it |
| `kron occurrence <name> <when...>` | R, S |  | in <hh:mm> \| at <hh:mm> [day], then oneshot \| recurring: in, at |
| `kron policy-list <name>` | R, S | có | Commands to run on a schedule |
| `l2protocol-tunnel cos` | S | có | Remove: priority of tunneled control frames |
| `l2protocol-tunnel cos <0-7>` | S | có | Priority of tunneled control frames (stored in the configuration; no effect in the simulation) |
| `lacp system-priority` | R, S, F | có | 32768 |
| `lacp system-priority <0-65535>` | R, S, F |  | Which switch decides |
| `license accept end user agreement` | R, S, F | có | Accept the license terms (stored in the configuration; no effect in the simulation) |
| `license boot level` | R, S | có | Remove: feature set |
| `license boot level <name...>` | R, S | có | Feature set (stored in the configuration; no effect in the simulation) |
| `license smart enable` | R, S | có | Smart licensing (stored in the configuration; no effect in the simulation) |
| `line aux 0` | R, S, F |  | The auxiliary port |
| `line console <n>` | R, S, F |  | The console port |
| `line vty <first> <last>` | R, S, F |  | Virtual terminal lines (telnet and SSH) |
| `link state track` | S |  | Turn on a link-state group |
| `link state track <1-10>` | S | có | Turn on a link-state group |
| `lldp holdtime` | R, S, F | có | Remove: seconds neighbors remember this device |
| `lldp holdtime <0-65535>` | R, S, F | có | Seconds neighbors remember this device |
| `lldp reinit` | R, S, F | có | Remove: seconds to wait after a restart |
| `lldp reinit <2-5>` | R, S, F | có | Seconds to wait after a restart (stored in the configuration; no effect in the simulation) |
| `lldp run` | R, S, F | có | Enable LLDP (off by default) |
| `lldp timer` | R, S, F | có | Remove: seconds between lldp messages, as `show lldp` gives them |
| `lldp timer <5-65534>` | R, S, F | có | Seconds between LLDP messages, as `show lldp` gives them |
| `logging <ip>` | R, S, F |  | Syslog server IP address (same as logging host) |
| `logging buffered` | R, S, F | có | Copy logging messages to an internal buffer |
| `logging buffered <size> <level>` | R, S, F |  | Buffer size and severity level |
| `logging buffered <size\|level>` | R, S, F |  | Buffer size (4096-2147483647) or severity level |
| `logging console` | R, S, F | có | Send log messages to the console |
| `logging console <level>` | R, S, F |  | Console logging severity level |
| `logging count` | R, S, F | có | Count each kind of message (stored in the configuration; no effect in the simulation) |
| `logging facility` | R, S, F | có | local7 |
| `logging facility <name>` | R, S |  | Facility of messages to syslog servers: kern, user, mail, daemon, auth, syslog, lpr, news, uucp, sys9, sys10, sys11, sys12, sys13, sys14, cron, local0, local1, local2, local3, local4, local5, local6, local7 |
| `logging history` | R, S, F | có | Remove: messages kept for snmp |
| `logging history <level>` | R, S, F | có | Messages kept for SNMP (stored in the configuration; no effect in the simulation) |
| `logging host <ip>` | R, S, F | có | Set syslog server IP address |
| `logging host <ip> <options...>` | R, S | có | transport udp\|tcp port <n> \| vrf <name>: transport, vrf, discriminator |
| `logging monitor` | R, S, F | có | Set terminal line (monitor) logging level |
| `logging monitor <level>` | R, S, F |  | Set terminal line (monitor) logging level: emergencies, alerts, critical, errors, warnings, notifications, informational, debugging |
| `logging on` | R, S, F | có | Enable logging to all enabled destinations |
| `logging origin-id` | R, S, F | có | Nothing |
| `logging origin-id <kind...>` | R, S, F |  | hostname \| ip \| ipv6 \| string <text>: put before each message to a server: hostname, ip, ipv6, string |
| `logging persistent url` | R, S, F | có | Remove: keep messages in flash |
| `logging persistent url <url>` | R, S, F | có | Keep messages in flash (stored in the configuration; no effect in the simulation) |
| `logging queue-limit` | R, S, F | có | Remove: messages waiting |
| `logging queue-limit <100-2147483647>` | R, S, F | có | Messages waiting (stored in the configuration; no effect in the simulation) |
| `logging rate-limit` | R, S, F | có | Remove: messages for each second |
| `logging rate-limit <1-10000>` | R, S, F | có | Messages for each second (stored in the configuration; no effect in the simulation) |
| `logging rate-limit console` | R, S, F | có | Remove: messages on the console for each second |
| `logging rate-limit console <1-10000>` | R, S, F | có | Messages on the console for each second (stored in the configuration; no effect in the simulation) |
| `logging source-interface` | R, S, F | có | Use the outgoing interface address |
| `logging source-interface <name...>` | R, S, F |  | Interface whose address syslog packets carry |
| `logging trap` | R, S, F | có | Reset the syslog server level |
| `logging trap <level>` | R, S, F |  | Set syslog server logging level: emergencies, alerts, critical, errors, warnings, notifications, informational, debugging |
| `logging userinfo` | R, S, F | có | Log users going to a privilege level |
| `login block-for` | R, S, F | có | Remove login blocking |
| `login block-for <seconds> attempts <tries> within <seconds>` | R, S, F |  | Block logins after repeated failures |
| `login delay` | R, S | có | One second |
| `login delay <1-10>` | R, S |  | Seconds between two logins |
| `login on-failure log` | R, S, F | có | Log failed logins |
| `login on-success log` | R, S, F | có | Log successful logins |
| `login quiet-mode access-class` | R, S | có | Nobody |
| `login quiet-mode access-class <acl>` | R, S |  | Who may still log in while logins are blocked |
| `mac access-list extended <name>` | S | có | MAC access list |
| `mac address-table aging-time` | S | có | 300 seconds |
| `mac address-table aging-time <0-1000000>` | S |  | Seconds an address is kept; 0 keeps it for good |
| `mac address-table aging-time <0-1000000> vlan <id>` | S |  | The same for one VLAN |
| `mac address-table learning vlan <vlan>` | S | có | Learn addresses in a VLAN (on by default) |
| `mac address-table notification change` | S | có | Report new addresses over SNMP (stored in the configuration; no effect in the simulation) |
| `mac address-table notification mac-move` | S | có | Report addresses that move (stored in the configuration; no effect in the simulation) |
| `mac address-table static <mac> vlan <vlan>` | S | có | Remove a static MAC address entry |
| `mac address-table static <mac> vlan <vlan> drop` | S |  | Drop everything from and to this address |
| `mac address-table static <mac> vlan <vlan> interface <name...>` | S | có | Static MAC address entry |
| `memory free low-watermark processor` | R, S | có | Remove: warn when memory runs low |
| `memory free low-watermark processor <1-4294967295>` | R, S | có | Warn when memory runs low (stored in the configuration; no effect in the simulation) |
| `memory reserve critical` | R, S | có | Remove: memory kept for logging |
| `memory reserve critical <1-4294967295>` | R, S | có | Memory kept for logging (stored in the configuration; no effect in the simulation) |
| `mls qos` | S | có | Enable QoS (untrusted ports then reset DSCP to 0) |
| `mls qos map <map>` | S | có | Remove: tables between cos, dscp and queues |
| `mls qos map <map> <values...>` | S | có | Tables between CoS, DSCP and queues (stored in the configuration; no effect in the simulation) |
| `mls qos srr-queue <dir> <settings...>` | S | có | Queues of the ports (stored in the configuration; no effect in the simulation) |
| `monitor session <id>` | S | có | Remove a SPAN session |
| `monitor session <id> destination interface <name>` | S | có | SPAN destination interface |
| `monitor session <id> destination interface <name> encapsulation replicate` | S |  | Keep the VLAN tags in the copies |
| `monitor session <id> destination interface <name> encapsulation replicate ingress` | S |  | Keep the VLAN tags in the copies |
| `monitor session <id> destination interface <name> ingress` | S |  | The analyzer may send too |
| `monitor session <id> destination remote` | S | có | Do not send copies there |
| `monitor session <id> destination remote vlan <vlan>` | S | có | Send the copies into a remote SPAN VLAN |
| `monitor session <id> filter vlan` | S | có | Every VLAN |
| `monitor session <id> filter vlan <list>` | S |  | Only these VLANs of a trunk |
| `monitor session <id> source interface <name>` | S | có | SPAN source interface |
| `monitor session <id> source interface <name> <direction>` | S | có | SPAN source interface and direction |
| `monitor session <id> source remote` | S | có | Take no copies from there |
| `monitor session <id> source remote vlan <vlan>` | S | có | Take copies another switch sent (RSPAN) |
| `monitor session <id> source vlan <list>` | S | có | Copy what passes these VLANs |
| `monitor session <id> source vlan <list> <direction>` | S |  | Copy what passes these VLANs |
| `mpls ip` | R | có | Label switching on this router (the default) |
| `mpls ldp router-id` | R | có | Highest loopback address |
| `mpls ldp router-id <interface>` | R | có | The address LDP goes by: usually Loopback0 |
| `mpls ldp router-id <interface> force` | R | có | The address LDP goes by: usually Loopback0 |
| `multilink bundle-name authenticated` | R, S | có | Name of multilink bundles (stored in the configuration; no effect in the simulation) |
| `netconf-yang` | R, S, F | có | Enable NETCONF over SSH on TCP 830 (logins need aaa new-model) |
| `ntp access-group <kind>` | R, S, F | có | Anybody |
| `ntp access-group <kind> <acl>` | R, S, F |  | peer \| query-only \| serve \| serve-only: who may ask for the time: peer, query-only, serve, serve-only |
| `ntp authenticate` | R, S, F | có | Only believe servers that know a trusted key |
| `ntp authentication-key <1-65535>` | R, S, F | có | Remove a key |
| `ntp authentication-key <1-65535> md5 <key>` | R, S, F |  | A key, by its number |
| `ntp authentication-key <1-65535> md5 <key> 7` | R, S, F |  | A key, as saved |
| `ntp logging` | R, S, F | có | Log NTP messages (stored in the configuration; no effect in the simulation) |
| `ntp master` | R, S, F | có | Serve this clock as the reference (stratum 8) |
| `ntp master <stratum>` | R, S, F |  | Serve this clock as the reference at this stratum |
| `ntp max-associations` | R, S, F | có | Remove: servers and clients at one time |
| `ntp max-associations <1-4294967295>` | R, S, F | có | Servers and clients at one time (stored in the configuration; no effect in the simulation) |
| `ntp peer <ip>` | R, S, F | có | Agree on the time with another device |
| `ntp peer <ip> <options...>` | R, S, F |  | prefer \| key <n> \| source <interface>: prefer, key, source |
| `ntp server <ip>` | R, S, F | có | Synchronize the clock from this server |
| `ntp server <ip> <options...>` | R, S, F | có | prefer \| key <n> \| source <interface> \| version <n>: prefer, key, source, version, iburst |
| `ntp source` | R, S, F | có | The interface they leave by |
| `ntp source <name...>` | R, S, F |  | Address NTP packets come from |
| `ntp trusted-key <1-65535>` | R, S, F | có | Trust servers that know this key |
| `ntp update-calendar` | R, S, F | có | Set the hardware clock too (stored in the configuration; no effect in the simulation) |
| `object-group network <name>` | R, S, F | có | A group of addresses for access lists |
| `object-group service <name>` | R, S, F | có | A group of protocols and ports for access lists |
| `parameter-map type inspect <name>` | R | có | Timeouts and limits for inspected sessions |
| `parser view <name>` | R, S | có | A set of commands for one kind of user (needs aaa new-model) |
| `policy-map <name>` | R, S, F | có | Create or edit a policy map |
| `policy-map type inspect <name>` | R | có | What to do with each class: inspect, pass or drop |
| `port-channel load-balance` | R, S, F | có | By source MAC address |
| `port-channel load-balance <method>` | R, S, F |  | src-mac \| dst-mac \| src-dst-mac \| src-ip \| dst-ip \| src-dst-ip: src-mac, dst-mac, src-dst-mac, src-ip, dst-ip, src-dst-ip |
| `power inline consumption default` | S | có | Remove: power planned for a device |
| `power inline consumption default <4000-30000>` | S | có | Power planned for a device (stored in the configuration; no effect in the simulation) |
| `privilege <mode> <rule...>` | R, S | có | exec\|configure\|interface\|line\|router [all] level <n> <command>: who may use a command: level, all |
| `privilege <mode> reset <command...>` | R, S |  | Back to the level the command came with |
| `process cpu statistics limit entry-percentage` | R, S | có | Remove: processes kept in the statistics |
| `process cpu statistics limit entry-percentage <1-100>` | R, S | có | Processes kept in the statistics (stored in the configuration; no effect in the simulation) |
| `process cpu threshold type total rising` | R, S | có | Remove: warn when the processor is busy |
| `process cpu threshold type total rising <1-100> interval <5-86400>` | R, S | có | Warn when the processor is busy (stored in the configuration; no effect in the simulation) |
| `radius server <name>` | R, S, F | có | Define a RADIUS server |
| `radius-server attribute 6 on-for-login-auth` | R, S, F | có | Send the service type (stored in the configuration; no effect in the simulation) |
| `radius-server deadtime` | R, S, F | có | Remove: minutes to leave a dead server alone |
| `radius-server deadtime <0-1440>` | R, S, F | có | Minutes to leave a dead server alone |
| `radius-server host <ip>` | R, S, F | có | Legacy RADIUS server definition |
| `radius-server host <ip> <options...>` | R, S, F |  | [auth-port n] [acct-port n] [key secret] |
| `radius-server key <secret...>` | R, S, F |  | Shared secret for RADIUS servers without their own |
| `radius-server retransmit` | R, S, F | có | Remove: tries for each server |
| `radius-server retransmit <0-100>` | R, S, F | có | Tries for each server |
| `radius-server timeout` | R, S, F | có | Remove: seconds to wait for a server |
| `radius-server timeout <1-1000>` | R, S, F | có | Seconds to wait for a server |
| `radius-server vsa send authentication` | R, S, F | có | Send vendor attributes (stored in the configuration; no effect in the simulation) |
| `restconf` | R, S, F | có | Enable the RESTCONF API (needs ip http secure-server) |
| `scheduler allocate` | R, S | có | Remove: share of time for processes |
| `scheduler allocate <3000-60000> <1000-8000>` | R, S | có | Share of time for processes (stored in the configuration; no effect in the simulation) |
| `sdm prefer` | S | có | Default template |
| `sdm prefer <template>` | S |  | How the hardware tables are divided; counts after a reload: default, lanbase-routing, dual-ipv4-and-ipv6, qos, access, routing, vlan, advanced |
| `sdm prefer dual-ipv4-and-ipv6 <kind>` | S |  | default \| routing \| vlan: default, routing, vlan |
| `security passwords min-length` | R, S, F | có | Remove minimum password length |
| `security passwords min-length <length>` | R, S, F |  | Minimum length of passwords |
| `service compress-config` | R, S | có | Compress the startup configuration (stored in the configuration; no effect in the simulation) |
| `service config` | R, S | có | Load the configuration from the network (stored in the configuration; no effect in the simulation) |
| `service dhcp` | R, S | có | DHCP server and relay |
| `service finger` | R, S | có | Answer finger (stored in the configuration; no effect in the simulation) |
| `service internal` | R, S | có | Internal commands (stored in the configuration; no effect in the simulation) |
| `service nagle` | R, S | có | Gather small TCP packets (stored in the configuration; no effect in the simulation) |
| `service pad` | R, S | có | X.25 pad commands (stored in the configuration; no effect in the simulation) |
| `service password-encryption` | R, S, F | có | Hide clear-text passwords (type 7) |
| `service sequence-numbers` | R, S, F | có | Stamp logger messages with a sequence number |
| `service tcp-keepalives-in` | R, S | có | Notice dead incoming sessions (stored in the configuration; no effect in the simulation) |
| `service tcp-keepalives-out` | R, S | có | Notice dead outgoing sessions (stored in the configuration; no effect in the simulation) |
| `service tcp-small-servers` | R, S | có | Echo and similar services over TCP (stored in the configuration; no effect in the simulation) |
| `service timestamps` | R, S, F | có | Timestamp debug/log messages |
| `service timestamps debug` | R, S, F | có | Timestamp debug messages |
| `service timestamps debug <args...>` | R, S, F |  | uptime \| datetime [msec] [localtime] [show-timezone]: datetime, uptime |
| `service timestamps log` | R, S, F | có | Timestamp log messages |
| `service timestamps log <args...>` | R, S, F |  | uptime \| datetime [msec] [localtime] [show-timezone]: datetime, uptime |
| `service udp-small-servers` | R, S | có | Echo and similar services over UDP (stored in the configuration; no effect in the simulation) |
| `service unsupported-transceiver` | R, S | có | Accept third-party modules (stored in the configuration; no effect in the simulation) |
| `snmp-server` | R, S, F | có | Turn the SNMP agent off and clear its settings |
| `snmp-server chassis-id` | R, S, F | có | Remove: serial number for snmp |
| `snmp-server chassis-id <text...>` | R, S, F | có | Serial number for SNMP (stored in the configuration; no effect in the simulation) |
| `snmp-server community <name>` | R, S, F | có | Read-only community string (v1/v2c) |
| `snmp-server community <name> <access...>` | R, S, F |  | RO\|RW [acl]: community string and what it may do |
| `snmp-server contact` | R, S, F | có | Clear sysContact |
| `snmp-server contact <text...>` | R, S, F |  | sysContact |
| `snmp-server enable traps` | R, S, F | có | Send traps (linkUp and linkDown) to the trap hosts |
| `snmp-server enable traps <types...>` | R, S, F | có | snmp linkdown linkup ... |
| `snmp-server engineID local` | R, S, F | có | Remove: snmpv3 engine |
| `snmp-server engineID local <id>` | R, S, F | có | SNMPv3 engine (stored in the configuration; no effect in the simulation) |
| `snmp-server group <name> v3` | R, S, F | có | Delete a v3 group |
| `snmp-server group <name> v3 <level>` | R, S, F |  | SNMPv3 group: noauth \| auth \| priv: noauth, auth, priv |
| `snmp-server group <name> v3 <level> <views...>` | R, S, F |  | [read <view>] [write <view>] |
| `snmp-server host <ip>` | R, S, F | có | Stop sending traps to this host |
| `snmp-server host <ip> <options...>` | R, S | có | [traps] [version 1\|2c\|3 noauth\|auth\|priv] <community\|user> |
| `snmp-server ifindex persist` | R, S, F | có | Keep interface numbers over a restart (stored in the configuration; no effect in the simulation) |
| `snmp-server location` | R, S, F | có | Clear sysLocation |
| `snmp-server location <text...>` | R, S, F |  | sysLocation |
| `snmp-server packetsize` | R, S, F | có | Remove: largest snmp packet |
| `snmp-server packetsize <484-17940>` | R, S, F | có | Largest SNMP packet (stored in the configuration; no effect in the simulation) |
| `snmp-server queue-length` | R, S, F | có | Remove: traps waiting for each host |
| `snmp-server queue-length <1-5000>` | R, S, F | có | Traps waiting for each host (stored in the configuration; no effect in the simulation) |
| `snmp-server source-interface traps` | R, S, F | có | Remove: address traps come from |
| `snmp-server source-interface traps <name...>` | R, S, F | có | Address traps come from |
| `snmp-server system-shutdown` | R, S, F | có | Allow a restart over SNMP (stored in the configuration; no effect in the simulation) |
| `snmp-server tftp-server-list` | R, S, F | có | Remove: tftp servers snmp may use |
| `snmp-server tftp-server-list <acl>` | R, S, F | có | TFTP servers SNMP may use (stored in the configuration; no effect in the simulation) |
| `snmp-server trap-source` | R, S, F | có | Remove: address traps come from |
| `snmp-server trap-source <name...>` | R, S, F | có | Address traps come from |
| `snmp-server user <name> <group> v3` | R, S, F | có | SNMPv3 user without authentication |
| `snmp-server user <name> <group> v3 <security...>` | R, S, F |  | auth md5\|sha <password> [priv des\|aes 128 <password>] |
| `snmp-server view <name>` | R, S, F | có | Delete a view |
| `snmp-server view <name> <tree> <how>` | R, S, F |  | Subtree a view shows or hides: included \| excluded: included, excluded |
| `spanning-tree backbonefast` | S | có | Faster reaction to a failure elsewhere (stored in the configuration; no effect in the simulation) |
| `spanning-tree extend system-id` | S | có | The VLAN is part of the bridge priority (stored in the configuration; no effect in the simulation) |
| `spanning-tree logging` | S | có | Log spanning tree events (stored in the configuration; no effect in the simulation) |
| `spanning-tree loopguard default` | S | có | Loop guard on every point-to-point port |
| `spanning-tree mode <mode>` | S |  | pvst \| rapid-pvst \| mst: pvst, rapid-pvst, mst |
| `spanning-tree mst <list> priority` | S | có | Default priority |
| `spanning-tree mst <list> priority <n>` | S |  | Bridge priority in an instance (0-61440, in steps of 4096) |
| `spanning-tree mst <list> root <which>` | S |  | primary \| secondary: primary, secondary |
| `spanning-tree mst configuration` | S | có | Region name, revision and which VLANs share an instance |
| `spanning-tree mst forward-time` | S | có | Default timer |
| `spanning-tree mst forward-time <4-30>` | S |  | Seconds; the root bridge decides for everyone |
| `spanning-tree mst hello-time` | S | có | Default timer |
| `spanning-tree mst hello-time <1-10>` | S |  | Seconds; the root bridge decides for everyone |
| `spanning-tree mst max-age` | S | có | Default timer |
| `spanning-tree mst max-age <6-40>` | S |  | Seconds; the root bridge decides for everyone |
| `spanning-tree mst simulate pvst global` | S | có | Work with PVST+ neighbors (stored in the configuration; no effect in the simulation) |
| `spanning-tree pathcost method` | S | có | Short costs |
| `spanning-tree pathcost method <method>` | S |  | short (16 bits) \| long (32 bits): short, long |
| `spanning-tree portfast bpdufilter default` | S | có | Edge ports send no BPDUs |
| `spanning-tree portfast bpduguard default` | S | có | BPDU guard on every PortFast port |
| `spanning-tree portfast default` | S | có | PortFast on every access port |
| `spanning-tree portfast edge bpdufilter default` | S | có | Edge ports send no BPDUs |
| `spanning-tree portfast edge bpduguard default` | S | có | BPDU guard on every PortFast port |
| `spanning-tree portfast edge default` | S | có | PortFast on every access port |
| `spanning-tree transmit hold-count` | S | có | Remove: bpdus a second |
| `spanning-tree transmit hold-count <1-20>` | S | có | BPDUs a second (stored in the configuration; no effect in the simulation) |
| `spanning-tree uplinkfast` | S | có | Faster change of the root port (stored in the configuration; no effect in the simulation) |
| `spanning-tree vlan <list>` | S | có | Enable spanning tree on VLANs |
| `spanning-tree vlan <list> forward-time` | S | có | Default timer |
| `spanning-tree vlan <list> forward-time <4-30>` | S |  | Seconds; the root bridge decides for everyone |
| `spanning-tree vlan <list> hello-time` | S | có | Default timer |
| `spanning-tree vlan <list> hello-time <1-10>` | S |  | Seconds; the root bridge decides for everyone |
| `spanning-tree vlan <list> max-age` | S | có | Default timer |
| `spanning-tree vlan <list> max-age <6-40>` | S |  | Seconds; the root bridge decides for everyone |
| `spanning-tree vlan <list> priority` | S | có | Back to the default priority |
| `spanning-tree vlan <list> priority <n>` | S |  | Bridge priority (0-61440, in steps of 4096) |
| `spanning-tree vlan <list> root <which>` | S |  | primary \| secondary: primary, secondary |
| `spanning-tree vlan <list> root <which> diameter <2-7>` | S |  | Root macro that also sets the timers for a network this wide |
| `system mtu` | S | có | Remove: largest frame on 10/100 ports |
| `system mtu <1500-9198>` | S | có | Largest frame on 10/100 ports (stored in the configuration; no effect in the simulation) |
| `system mtu jumbo` | S | có | Remove: largest frame on gigabit ports |
| `system mtu jumbo <1500-9198>` | S | có | Largest frame on gigabit ports (stored in the configuration; no effect in the simulation) |
| `system mtu routing` | S | có | Remove: largest routed packet |
| `system mtu routing <1500-9198>` | S | có | Largest routed packet (stored in the configuration; no effect in the simulation) |
| `tacacs server <name>` | R, S, F | có | Define a TACACS+ server |
| `tacacs-server directed-request` | R, S, F | có | Take user@server names (stored in the configuration; no effect in the simulation) |
| `tacacs-server host <ip>` | R, S, F | có | Legacy TACACS+ server definition |
| `tacacs-server host <ip> <options...>` | R, S, F |  | [key secret] |
| `tacacs-server key <secret...>` | R, S, F |  | Shared secret for TACACS+ servers without their own |
| `tacacs-server timeout` | R, S, F | có | Remove: seconds to wait for a server |
| `tacacs-server timeout <1-1000>` | R, S, F | có | Seconds to wait for a server |
| `telephony-service` | R |  | Configure CME |
| `time-range <name>` | R, S, F | có | Remove a time range |
| `track <1-1000>` | R, S, F | có | Remove a track object |
| `track <1-1000> ip sla <1-2147483647> reachability` | R, S |  | Follow a probe |
| `udld aggressive` | S | có | UDLD on fiber ports, shutting a port that loses its neighbor |
| `udld enable` | S | có | Enable UDLD on fiber-optic ports |
| `udld message time` | S | có | Remove: seconds between udld messages |
| `udld message time <1-90>` | S | có | Seconds between UDLD messages (stored in the configuration; no effect in the simulation) |
| `username <name>` | R, S, F | có | Delete a local user |
| `username <name> <rest...>` | R, S, F |  | <name> [privilege <0-15>] secret\|password <password> |
| `vlan <id>` | S | có | Create or modify a VLAN |
| `vlan access-map <name>` | S | có | Filter for whole VLANs: what to match and what to do |
| `vlan access-map <name> <0-65535>` | S | có | Filter for whole VLANs: what to match and what to do |
| `vlan dot1q tag native` | S | có | Tag the native VLAN on trunks too |
| `vlan filter <map> vlan-list <list>` | S | có | Put an access map on VLANs |
| `vlan internal allocation policy` | S | có | Remove: where vlans for routed ports come from |
| `vlan internal allocation policy <ascending\|descending>` | S | có | Where VLANs for routed ports come from (stored in the configuration; no effect in the simulation): ascending, descending |
| `vrf definition <name>` | R, S | có | Remove a VRF; its interfaces go back to the global table |
| `vtp domain <name>` | S |  | Set the name of the VTP administrative domain |
| `vtp mode <mode>` | S |  | Configure VTP device mode: server, client, transparent, off |
| `vtp password <password>` | S |  | Set the password for the VTP administrative domain |
| `vtp pruning` | S | có | Keep floods off trunks nobody needs them on |
| `vtp version <version>` | S |  | Set the administrative domain VTP version |
| `warm-reboot` | R, S | có | Restart without loading the image again (stored in the configuration; no effect in the simulation) |
| `zone security <name>` | R | có | Security zone: a group of interfaces that trust each other |
| `zone-pair security <args...>` | R | có | Remove a zone pair |
| `zone-pair security <name>` | R |  | Edit a zone pair |
| `zone-pair security <name> source <zone> destination <zone>` | R |  | Policy for traffic from one zone to another; self is the router |

## Các chế độ con khác

| Lệnh | Thiết bị | `no` | Tác dụng |
|---|---|---|---|
| `<entry...>` | R, S | có | <seq> \| <entry>: delete an entry |
| `<network-address>` | R, S | có | A subnet, as 10.0.0.0/8 |
| `<network-address> <mask>` | R, S | có | A subnet and its mask |
| `<seq> <entry...>` | R, S |  | Insert an entry at a sequence number |
| `abort` | R, S, F |  | Leave without changes |
| `absolute` | R, S, F | có | Remove the dates |
| `absolute <when...>` | R, S, F |  | [start hh:mm day month year] [end hh:mm day month year] |
| `absolute-timeout` | R, S, F | có | Remove: close every session after so many minutes |
| `absolute-timeout <0-10000>` | R, S, F | có | Close every session after so many minutes (stored in the configuration; no effect in the simulation) |
| `ac name` | R, F | có | Use the host name |
| `ac name <name>` | R, F |  | Name of the access concentrator in its offers |
| `accept-lifetime` | R, S, F | có | Always |
| `accept-lifetime <start...>` | R, S, F | có | When this key may be accepted: hh:mm:ss <month> <day> <year> infinite \| duration <seconds> \| <end> |
| `access-class <acl> in` | R, S, F | có | Filter incoming VTY connections with an IP access list |
| `access-class <acl> in vrf-also` | R, S |  | Filter logins, also those from a VRF |
| `access-class <acl> out` | R, S, F | có | Where users of this line may connect to |
| `accounting-port <1-65535>` | F |  | RADIUS port for accounting (1646) |
| `action <label>` | R, S | có | Remove an action |
| `action <label> <what...>` | R, S | có | syslog msg "..." \| cli command "..." \| set \| if \| else \| end \| regexp \| puts \| mail \| reload \| exit: syslog, cli, mail, set, append, increment, decrement, regexp, info, puts, wait, reload, exit, if, else, end |
| `action <what>` | R, S, F |  | forward \| drop: forward, drop |
| `action drop log` | R, S, F |  | Drop and log |
| `activation-character` | R, S, F | có | Remove: character that wakes the line |
| `activation-character <0-127>` | R, S, F | có | Character that wakes the line (stored in the configuration; no effect in the simulation) |
| `address ipv4 <ip>` | R, S, F |  | The server address |
| `address ipv4 <ip> auth-port <port> acct-port <port>` | R, S, F |  | The server address and its RADIUS ports |
| `address prefix` | R, S | có | Give no addresses |
| `address prefix <prefix>` | R, S | có | Prefix to give addresses from |
| `address-family ipv4` | R, S, F | có | The VRF carries IPv4 |
| `address-family ipv6` | R, S, F | có | The VRF carries IPv6 |
| `address-family ipv6 unicast` | R, S, F |  | IPv6 is the address family of this process |
| `address-pools` | F | có | The pool of the tunnel group |
| `address-pools none` | F |  | The pool of the tunnel group |
| `address-pools value <names...>` | F | có | Pools instead of the one of the tunnel group |
| `any` | R, S | có | Every address |
| `anyconnect enable` | F | có | Allow tunnels from VPN clients |
| `anyconnect image <file>` | F | có | Remove: client offered for download |
| `anyconnect image <file> <1-65535>` | F | có | Client offered for download (stored in the configuration; no effect in the simulation) |
| `anyconnect image <file> <1-65535> regex <text...>` | F | có | Client offered for download (stored in the configuration; no effect in the simulation) |
| `anyconnect profiles <name>` | F | có | Remove: settings file for the clients |
| `anyconnect profiles <name> <file>` | F | có | Settings file for the clients (stored in the configuration; no effect in the simulation) |
| `anyconnect-custom` | F | có | Remove: settings of the client |
| `anyconnect-custom <rest...>` | F | có | Settings of the client (stored in the configuration; no effect in the simulation) |
| `anyconnect-essentials` | F | có | Clients only, no portal (stored in the configuration; no effect in the simulation) |
| `audit-trail <state>` | R |  | Log every session that starts and stops: on, off |
| `authentication <pre-share\|rsa-sig>` | F |  | pre-share (a key) \| rsa-sig (certificates): pre-share, rsa-sig |
| `authentication pre-share` | R |  | A key both sides know |
| `authentication rsa-sig` | R |  | Certificates (default) |
| `authentication-port <1-65535>` | F |  | RADIUS port for logins (1645) |
| `authorization exec` | R, S, F | có | Back to the default authorization list |
| `authorization exec <list>` | R, S, F |  | Use this AAA method list for EXEC authorization |
| `auto assign <first> to <last>` | R |  | Assign free DNs |
| `autocommand` | R, S, F | có | Remove: run this command at login, then close the session |
| `autocommand <line...>` | R, S, F | có | Run this command at login, then close the session |
| `automate-tester username` | R, S, F | có | Remove: ask regularly whether the server is there |
| `automate-tester username <name>` | R, S, F | có | Ask regularly whether the server is there (stored in the configuration; no effect in the simulation) |
| `backup-servers` | F | có | Remove: other servers for the clients |
| `backup-servers <rest...>` | F | có | Other servers for the clients (stored in the configuration; no effect in the simulation) |
| `bandwidth` | R, S, F | có | Remove the bandwidth guarantee |
| `bandwidth <args...>` | R, S |  | <kbps> \| percent <n> \| remaining percent <n>: guaranteed share (CBWFQ) |
| `banner` | F | có | Remove the text |
| `banner value <text...>` | F |  | Text users see after logging in |
| `bootfile` | R, S, F | có | No boot file |
| `bootfile <name>` | R, S, F |  | Boot file for clients that start from the network |
| `button <mapping>` | R |  | Line 1:DN |
| `bypass domain <domain>` | F | có | Never read this domain or anything under it |
| `ca-certificate` | R, S, F | có | Ask for a certificate that may sign others: an authority below another one |
| `cache` | F | có | Cache of the portal (stored in the configuration; no effect in the simulation) |
| `cache entries <16-1048576>` | R, S |  | Size of the cache |
| `cache timeout active <1-604800>` | R, S |  | Seconds after which a long flow is exported |
| `cache timeout inactive <1-604800>` | R, S |  | Seconds of silence that end a flow |
| `certificate <data>` | R, S, F |  | Our own certificate |
| `certificate ca <data>` | R, S, F |  | The authority; one line each, up to the root |
| `class <name>` | R, S, F | có | A class-map type inspect http |
| `class type inspect <name>` | R | có | Actions for a class map |
| `cli <command...>` | R, S | có | An EXEC command |
| `client-bypass-protocol` | F | có | Remove: ipv6 around the tunnel |
| `client-bypass-protocol <enable\|disable>` | F | có | IPv6 around the tunnel (stored in the configuration; no effect in the simulation): enable, disable |
| `client-identifier <id>` | R, S, F |  | The client of a manual binding: 01 and its MAC address |
| `client-name` | R, S, F | có | Remove: name of the client this address is for |
| `client-name <name>` | R, S, F | có | Name of the client this address is for (stored in the configuration; no effect in the simulation) |
| `collect <field...>` | R, S | có | What to keep about each flow: counter bytes, counter bytes long, counter packets, counter packets long, timestamp sys-uptime first, timestamp sys-uptime last, transport tcp flags, interface input, interface output, ipv4 source mask, ipv4 destination mask, routing source as, routing destination as, routing next-hop address ipv4, ipv4 dscp, ipv4 tos, ipv4 ttl minimum, ipv4 ttl maximum |
| `commands <mode> <kind> <command...>` | R, S | có | exec\|configure\|interface include\|exclude [all] <command> |
| `create cnf-files` | R |  | Serve SEP device profiles |
| `cryptographic-algorithm` | R, S, F | có | MD5 |
| `cryptographic-algorithm <algorithm>` | R, S, F |  | md5 \| hmac-sha-1 \| hmac-sha-256 \| hmac-sha-384 \| hmac-sha-512: md5, hmac-sha-1, hmac-sha-256, hmac-sha-384, hmac-sha-512 |
| `csd enable` | F | có | Secure desktop (stored in the configuration; no effect in the simulation) |
| `csd image` | F | có | Remove: secure desktop |
| `csd image <file>` | F | có | Secure desktop (stored in the configuration; no effect in the simulation) |
| `database entry <serial> <state> <expires> <subject...>` | R, S, F |  | A certificate that was issued (written by the device) |
| `databits` | R, S, F | có | Remove: data bits of the serial line |
| `databits <5-8>` | R, S, F | có | Data bits of the serial line (stored in the configuration; no effect in the simulation) |
| `deadtime` | R, S, F | có | Remove: minutes to leave a dead server alone |
| `deadtime <0-1440>` | R, S, F | có | Minutes to leave a dead server alone |
| `decrypt known-key <server...>` | F | có | host <ip> \| object <name> \| object-group <name>: one of our own servers, whose key the firewall holds |
| `decrypt resign` | F | có | Leave other sites alone |
| `decrypt resign <trustpoint>` | F | có | Read HTTPS to any other site, with a certificate signed again by this authority |
| `default-domain` | F | có | Remove the domain |
| `default-domain value <name>` | F |  | Domain added to short names |
| `default-idle-timeout` | F | có | Remove: idle time of the portal |
| `default-idle-timeout <60-86400>` | F | có | Idle time of the portal (stored in the configuration; no effect in the simulation) |
| `default-router` | R, S, F | có | Remove the default gateway |
| `default-router <ip...>` | R, S, F |  | Default gateways handed to clients, the first one used |
| `delay` | R, S, F | có | Change at once |
| `delay down <0-180>` | R, S, F |  | Seconds to stay up after it failed |
| `delay down <0-180> up <0-180>` | R, S, F |  | Both |
| `delay up <0-180>` | R, S, F |  | Seconds to stay down after it came back |
| `delay up <0-180> down <0-180>` | R, S, F |  | Both |
| `deny <entry...>` | R, S, F | có | ip host <ip> mac host <mac> |
| `description` | R, S, F | có | Remove the description |
| `description <text...>` | R, S, F |  | What this class is for |
| `destination <ip>` | R, S |  | Address of the collector |
| `device-role <role>` | S |  | host (drop RAs, the default) \| router (allow RAs) |
| `dhcp-network-scope` | F | có | Remove: network to ask the dhcp server for |
| `dhcp-network-scope <address>` | F | có | Network to ask the DHCP server for (stored in the configuration; no effect in the simulation) |
| `dns <name> name-server <ip>` | R, S |  | Time for a name server to answer |
| `dns-server` | R, S, F | có | Hand out no DNS server |
| `dns-server <address>` | R, S | có | DNS server for the clients |
| `dns-server <ip...>` | R, S, F |  | DNS servers handed to clients, the first one used |
| `dns-server value <ip>` | F |  | DNS server for the users |
| `dns-server value <ip> <ip>` | F |  | DNS servers for the users |
| `domain-name` | R, S, F | có | No DNS domain |
| `domain-name <name>` | R, S, F |  | Domain put after short names |
| `drop` | R, S | có | Drop every packet of the class |
| `drop log` | R | có | Drop it and write it to the log |
| `drop-connection` | F | có | Close the connection without a word |
| `drop-connection log` | F |  | The same, with a message in the log |
| `dscp <0-63>` | R, S |  | Marking of the export |
| `dtls port` | F | có | Remove: port of dtls |
| `dtls port <1-65535>` | F | có | Port of DTLS (stored in the configuration; no effect in the simulation) |
| `eigrp` | R, S | có | Protocol eigrp |
| `enable <nameif>` | F | có | Let VPN clients connect on this interface |
| `encryption <algorithm...>` | R |  | aes [128 \| 192 \| 256] or 3des: aes, 3des |
| `encryption <algorithm>` | F |  | aes-256 \| aes-192 \| aes \| 3des: aes-256, aes-192, aes, 3des |
| `enrollment self` | R, S, F |  | An authority that signs itself (a root) |
| `enrollment selfsigned` | R, S |  | An authority that signs itself (a root) |
| `enrollment terminal` | R, S, F |  | Certificates are typed in under certificate chain |
| `enrollment url <url>` | R, S, F |  | Ask the authority at http://<address> |
| `error-recovery disable` | F | có | No recovery (stored in the configuration; no effect in the simulation) |
| `escape-character` | R, S, F | có | Remove: the character that leaves a session |
| `escape-character <text>` | R, S, F | có | The character that leaves a session (stored in the configuration; no effect in the simulation) |
| `esp` | R, S | có | Protocol esp |
| `event` | R, S | có | No event |
| `event <what...>` | R, S | có | syslog pattern "..." \| track <n> state down \| timer watchdog time <s> \| timer cron cron-entry "..." \| cli pattern "..." sync yes \| none: syslog, track, timer, cli, none |
| `exec` | R, S, F | có | A command line on this line (stored in the configuration; no effect in the simulation) |
| `exec-character-bits` | R, S, F | có | Remove: character size |
| `exec-character-bits <7\|8>` | R, S, F | có | Character size (stored in the configuration; no effect in the simulation): 7, 8 |
| `exec-timeout` | R, S, F | có | Back to 10 minutes |
| `exec-timeout <minutes>` | R, S, F |  | Log idle sessions out |
| `exec-timeout <minutes> <seconds>` | R, S, F | có | Log idle sessions out |
| `exit-address-family` | R, S, F |  | Back to the VRF |
| `export-protocol <protocol>` | R, S |  | netflow-v5 \| netflow-v9 \| ipfix: netflow-v5, netflow-v9, ipfix |
| `exporter <name>` | R, S | có | Send finished flows there |
| `fair-queue` | R, S, F | có | Flow-based fair queuing |
| `flowcontrol` | R, S | có | Remove: flow control of the serial line |
| `flowcontrol <none\|software\|hardware>` | R, S | có | Flow control of the serial line (stored in the configuration; no effect in the simulation): none, software, hardware |
| `frequency <1-604800>` | R, S, F |  | Seconds between probes (a probe also runs each time the network changes) |
| `gateway-fqdn` | F | có | Remove: name of this firewall |
| `gateway-fqdn value <name>` | F | có | Name of this firewall (stored in the configuration; no effect in the simulation) |
| `grant auto` | R, S, F | có | Sign every request; those of other authorities still wait |
| `gre` | R, S | có | Protocol gre |
| `group <number>` | R, F |  | Diffie-Hellman group: 1 \| 2 \| 5 \| 14 \| 15 \| 16 \| 19 \| 20 \| 21 |
| `group-lock` | F | có | Any tunnel group |
| `group-lock <rest...>` | F | có | As the group policy says |
| `group-lock none` | F |  | Any tunnel group |
| `group-lock value <name>` | F | có | Only by this tunnel group |
| `group-object <name>` | R, S, F | có | Everything in another group of the same kind |
| `hardware-address <mac>` | R, S, F |  | The client of a manual binding, by MAC address |
| `hardware-address <mac> ethernet` | R, S, F |  | The client of a manual binding, by MAC address |
| `hash <algorithm>` | R, F |  | sha512 \| sha384 \| sha256 \| sha |
| `hidekeys` | R, S, F | có | Log passwords and keys as ***** |
| `history hours-of-statistics-kept` | R, S | có | Remove: hours of statistics kept |
| `history hours-of-statistics-kept <0-25>` | R, S | có | Hours of statistics kept (stored in the configuration; no effect in the simulation) |
| `history lives-kept` | R, S | có | Remove: history kept |
| `history lives-kept <0-2>` | R, S | có | History kept (stored in the configuration; no effect in the simulation) |
| `history size <0-256>` | R, S, F |  | Commands remembered |
| `host` | R, S, F | có | Drop the manual binding |
| `host <ip>` | R, S, F | có | One address |
| `host <ip> <mask>` | R, S, F |  | Keep this address for one client (manual binding) |
| `hostscan enable` | F | có | Check the computers of users (stored in the configuration; no effect in the simulation) |
| `hostscan image` | F | có | Remove: host scan |
| `hostscan image <file>` | F | có | Host scan (stored in the configuration; no effect in the simulation) |
| `http get <url>` | R, S |  | Time to open a connection to a web server |
| `http-headers` | F | có | Security headers (stored in the configuration; no effect in the simulation) |
| `icmp` | R, S | có | Protocol icmp |
| `icmp <type>` | R, S | có | One kind of ICMP message |
| `icmp idle-time` | R | có | Back to the default |
| `icmp idle-time <n>` | R |  | How long a silent ping session lasts |
| `icmp-echo <ip>` | R, S |  | Ping this address |
| `icmp-echo <ip> <options...>` | R, S |  | source-ip <ip> \| source-interface <name>: source-ip, source-interface |
| `icmp-object <type>` | F | có | echo \| echo-reply \| unreachable \| time-exceeded: echo, echo-reply, unreachable, time-exceeded |
| `igmp` | R, S | có | Protocol igmp |
| `import all` | R, S, F | có | Take options from the provider (stored in the configuration; no effect in the simulation) |
| `inspect` | R | có | Let it pass and remember the session, so the answers come back |
| `inspect <parameter-map>` | R | có | Inspect with the limits of a parameter map |
| `instance <id>` | R, S, F | có | Give the VLANs back to instance 0 |
| `instance <id> vlan <list>` | R, S, F |  | VLANs that follow this instance |
| `ip` | R, S | có | Protocol ip |
| `ip radius source-interface` | R, S | có | Remove: address packets to this group come from |
| `ip radius source-interface <name>` | R, S | có | Address packets to this group come from |
| `ip source-address <address> port 2000` | R |  | SCCP source address |
| `ip-comp` | F | có | Remove: compression |
| `ip-comp <enable\|disable>` | F | có | Compression (stored in the configuration; no effect in the simulation): enable, disable |
| `ipsec-udp` | F | có | Remove: ipsec in udp |
| `ipsec-udp <enable\|disable>` | F | có | IPsec in UDP (stored in the configuration; no effect in the simulation): enable, disable |
| `ipv6 access-class <acl> in` | R, S | có | Filter IPv6 logins with an IPv6 access list |
| `ipv6-vpn-tunnel-protocol` | F | có | Remove: how users may connect over ipv6 |
| `ipv6-vpn-tunnel-protocol <protocols...>` | F | có | How users may connect over IPv6 (stored in the configuration; no effect in the simulation) |
| `issuer-name <name...>` | R, S, F |  | The name of the authority: CN=... |
| `keepout` | F | có | Remove: text when the portal is closed |
| `keepout <text...>` | F | có | Text when the portal is closed (stored in the configuration; no effect in the simulation) |
| `key` | R, S, F | có | Remove the shared secret |
| `key <id>` | R, S, F | có | Configure a key |
| `key <key>` | F |  | Key shared with the server |
| `key <secret...>` | R, S, F |  | Shared secret (must match the server) |
| `key-string <text...>` | R, S, F |  | The password of this key |
| `keypair` | R, S, F | có | Forget the key pair |
| `keypair <label>` | R, S, F | có | The key pair to use (crypto key generate ecdsa label ...) |
| `lease` | R, S, F | có | Back to one day |
| `lease <0-365>` | R, S, F |  | Lease time in days, hours and minutes |
| `lease <0-365> <0-23>` | R, S, F |  | Lease time in days, hours and minutes |
| `lease <0-365> <0-23> <0-59>` | R, S, F |  | Lease time in days, hours and minutes |
| `lease infinite` | R, S, F |  | Leases that never end |
| `length` | R, S, F | có | 24 lines |
| `length <0-512>` | R, S, F |  | Lines on a screen (0: no pauses) |
| `lifetime` | R, F | có | One day |
| `lifetime <120-2147483647>` | F |  | Seconds before phase 1 is negotiated again |
| `lifetime <60-86400>` | R |  | Seconds |
| `lifetime certificate <days>` | R, S, F |  | How long certificates are good for (1 to 1825 days) |
| `location` | R, S, F | có | Remove: where the terminal is, for show line |
| `location <text...>` | R, S, F | có | Where the terminal is, for show line |
| `log` | F | có | Only write a message |
| `log config` | R, S, F | có | Configuration change logger |
| `logging enable` | R, S, F | có | Record every configuration command |
| `logging size <entries>` | R, S, F |  | Commands kept (1-1000, default 100) |
| `logging synchronous` | R, S, F | có | Do not let log messages break up typing |
| `login` | R, S, F | có | Ask for the line password |
| `login authentication` | R, S, F | có | Back to the default method list |
| `login authentication <list>` | R, S, F |  | Use this AAA method list for logins on the line |
| `login local` | R, S, F | có | Ask for a username and password from the local user database |
| `logout-warning` | R, S, F | có | Remove: seconds of warning before the line closes |
| `logout-warning <1-4294967295>` | R, S, F | có | Seconds of warning before the line closes (stored in the configuration; no effect in the simulation) |
| `mac-address <mac>` | R, F |  | Phone MAC |
| `match <args...>` | R, S | có | dscp <values> \| precedence <0-7> \| access-group [name] <acl> \| protocol <name> \| vlan <id> \| input-interface <name> \| class-map <name> \| not <match> \| any |
| `match <field...>` | R, S | có | A field that tells flows apart: ipv4 source address, ipv4 destination address, ipv4 protocol, ipv4 tos, ipv4 dscp, transport source-port, transport destination-port, interface input, interface output, flow direction |
| `match <what...>` | F | có | [not] request uri\|args\|body\|method\|header host\|header user-agent regex [class] <name>, request method <word> |
| `match address` | R | có | Protect nothing |
| `match address <acl>` | R | có | Extended access list: the traffic to protect |
| `match ip address <lists...>` | R, S, F | có | Traffic an IP access list permits |
| `match mac address <lists...>` | R, S, F | có | Traffic an MAC access list permits |
| `match regex <name>` | F | có | A pattern of the group |
| `max-dn <count>` | R |  | Directory capacity |
| `max-ephones <count>` | R |  | Phone capacity |
| `maximum` | R, S, F | có | Keep the default of 10 |
| `maximum <count>` | R, S, F |  | Archives kept on flash (1-14); the oldest is overwritten |
| `memberof` | F | có | Remove: groups of this user |
| `memberof <groups...>` | F | có | Groups of this user (stored in the configuration; no effect in the simulation) |
| `message-length maximum` | F | có | Any length |
| `message-length maximum <512-65535>` | F |  | The longest DNS message let through (stored in the configuration; no effect in the simulation) |
| `mode <mode>` | R |  | tunnel (default), or transport for GRE between the two routers: tunnel, transport |
| `modem` | R, S, F | có | Remove: modem control |
| `modem <InOut\|Dialin\|Host>` | R, S, F | có | Modem control (stored in the configuration; no effect in the simulation): InOut, Dialin, Host |
| `monitor` | S | có | Send log messages to this line (stored in the configuration; no effect in the simulation) |
| `msie-proxy` | F | có | Remove: proxy of the browser |
| `msie-proxy <rest...>` | F | có | Proxy of the browser (stored in the configuration; no effect in the simulation) |
| `mtu` | R, S, F | có | 1500 |
| `mtu <576-18190>` | R, S, F |  | Largest frame in the VLAN |
| `name` | R, S, F | có | No region name |
| `name <name>` | R, S, F |  | Name of the region |
| `name <text...>` | R |  | Display name |
| `name-server <servers...>` | F | có | Name servers to ask |
| `netbios-name-server` | R, S, F | có | Remove: wins servers |
| `netbios-name-server <ip...>` | R, S, F | có | WINS servers (stored in the configuration; no effect in the simulation) |
| `netbios-node-type` | R, S, F | có | Remove: netbios node type |
| `netbios-node-type <type>` | R, S, F | có | NetBIOS node type (stored in the configuration; no effect in the simulation) |
| `network <ip> <mask>` | R, S, F |  | Subnet this pool leases from |
| `next-server` | R, S, F | có | No boot server |
| `next-server <ip>` | R, S, F |  | Boot server for clients that start from the network |
| `notify` | R, S, F | có | Tell when another session has output (stored in the configuration; no effect in the simulation) |
| `notify syslog` | R, S, F | có | Also send each command to syslog |
| `notify syslog contenttype plaintext` | R, S, F |  | Also send each command to syslog |
| `num-packets` | F | có | Remove: packets for each probe |
| `num-packets <1-100>` | F | có | Packets for each probe (stored in the configuration; no effect in the simulation) |
| `number <digits>` | R |  | Extension |
| `object <1-1000>` | R, S, F | có | An object of this list |
| `object <1-1000> not` | R, S, F |  | An object that has to be down |
| `object <1-1000> weight <1-255>` | R, S, F |  | An object and what it counts for |
| `option 150` | R, S, F | có | Remove phone TFTP server |
| `option 150 ip <address>` | R, S, F |  | Phone TFTP server |
| `option 43` | R, S, F | có | Remove option 43 |
| `option 43 hex <hex>` | R, S, F |  | Vendor option 43: controller addresses for lightweight APs (f104 + the WLC IP in hex) |
| `option <n>` | R, S, F | có | Remove a DHCP option |
| `option <n> ascii <value...>` | R, S, F |  | DHCP option as ascii |
| `option <n> hex <value...>` | R, S, F |  | DHCP option as hex |
| `option <n> ip <value...>` | R, S, F |  | DHCP option as ip |
| `ospf` | R, S | có | Protocol ospf |
| `owner` | R, S | có | Remove: who runs this operation |
| `owner <text...>` | R, S | có | Who runs this operation (stored in the configuration; no effect in the simulation) |
| `parameters` | F |  | Settings of the inspection itself |
| `parity` | R, S, F | có | Remove: parity of the serial line |
| `parity <none\|even\|odd\|space\|mark>` | R, S, F | có | Parity of the serial line (stored in the configuration; no effect in the simulation): none, even, odd, space, mark |
| `pass` | R | có | Let it pass in this direction only |
| `password` | R, S, F | có | Remove the line password |
| `password <password...>` | R, S, F |  | Line password (used by `login`) |
| `password-storage` | F | có | Remove: clients may keep the password |
| `password-storage <enable\|disable>` | F | có | The client may keep the password (stored in the configuration; no effect in the simulation) |
| `path` | R, S, F | có | Stop archiving |
| `path <url>` | R, S, F |  | flash:$h-config \| tftp://<ip>/$h-config ($h hostname, $t time) |
| `periodic <when...>` | R, S, F | có | daily \| weekdays \| weekend \| <days> hh:mm to hh:mm |
| `periodic-authentication certificate` | F | có | Remove: check the certificate again every so many hours |
| `periodic-authentication certificate <1-168>` | F | có | Check the certificate again every so many hours (stored in the configuration; no effect in the simulation) |
| `permit <entry...>` | R, S, F | có | ip host <ip> mac host <mac> |
| `pfs` | F | có | Remove: a key exchange of its own for each tunnel |
| `pfs <enable\|disable>` | F | có | A key exchange of its own for each tunnel (stored in the configuration; no effect in the simulation): enable, disable |
| `pim` | R, S | có | Protocol pim |
| `police` | R, S | có | Remove the policer |
| `police <args...>` | R, S | có | [cir] <bps> [conform-action transmit] [exceed-action drop \| transmit \| set-dscp-transmit <dscp>] |
| `policy-list <name>` | R, S |  | The commands to run |
| `port` | F | có | Remove: port of the login page |
| `port <1-65535>` | F | có | Port of the login page (stored in the configuration; no effect in the simulation) |
| `prefix-delegation pool` | R, S | có | Delegate no prefixes |
| `prefix-delegation pool <name>` | R, S | có | Give whole prefixes to routers, from an "ipv6 local pool" |
| `priority` | R, S, F | có | Low-latency queue without a limit |
| `priority <args...>` | R, S |  | <kbps> \| percent <n>: low-latency queue (LLQ) |
| `priority level <1-2>` | R, S |  | Two low-latency queues: level 1 goes first |
| `priority level <1-2> <args...>` | R, S |  | <kbps> \| percent <n> |
| `private-vlan <type>` | S |  | primary \| isolated \| community: primary, isolated, community |
| `private-vlan association` | S | có | No secondary VLANs |
| `private-vlan association <list>` | S |  | Secondary VLANs of this primary VLAN |
| `private-vlan association add <list>` | S |  | Secondary VLANs of this primary VLAN |
| `private-vlan association remove <list>` | S |  | Secondary VLANs of this primary VLAN |
| `private-vlan community` | S | có | An ordinary VLAN |
| `private-vlan isolated` | S | có | An ordinary VLAN |
| `private-vlan primary` | S | có | An ordinary VLAN |
| `privilege level` | R, S, F | có | Level 1 |
| `privilege level <0-15>` | R, S, F |  | Privilege level of logins on this line |
| `protocol-object <protocol>` | F | có | ip \| tcp \| udp \| icmp \| icmp6 \| ospf \| eigrp \| esp \| gre \| ipip: ip, tcp, udp, icmp, icmp6, ospf, eigrp, esp, gre, ipip |
| `queue-limit` | R, S | có | Back to 64 packets |
| `queue-limit <args...>` | R, S | có | Back to 64 packets |
| `queue-limit <packets>` | R, S |  | Class queue depth in packets before tail drop (default 64) |
| `queue-limit <packets> packets` | R, S |  | Class queue depth in packets |
| `random-detect` | R, S | có | WRED by IP precedence |
| `random-detect dscp <value> <min> <max>` | R, S |  | Thresholds in packets for one DSCP |
| `random-detect dscp <value> <min> <max> <denominator>` | R, S |  | Thresholds and mark probability denominator |
| `random-detect dscp-based` | R, S |  | WRED by DSCP (AFx3 drops before AFx1) |
| `random-detect ecn` | R, S | có | Mark instead of drop (stored in the configuration; no effect in the simulation) |
| `random-detect precedence <value> <min> <max>` | R, S |  | Thresholds in packets for one precedence |
| `random-detect precedence <value> <min> <max> <denominator>` | R, S |  | Thresholds and mark probability denominator |
| `random-detect precedence-based` | R, S |  | WRED by IP precedence |
| `range <first> <last>` | R, S | có | Every address from one to another |
| `rd` | R, S | có | Remove the route distinguisher |
| `rd <rd>` | R, S | có | Route distinguisher, as <asn>:<n> |
| `re-xauth` | F | có | Remove: log in again when keys are renewed |
| `re-xauth <enable\|disable>` | F | có | Log in again when keys are renewed (stored in the configuration; no effect in the simulation): enable, disable |
| `record` | R, S | có | No record |
| `record <name>` | R, S |  | The record to use |
| `record netflow ipv4 original-input` | R, S |  | The seven fields of classic NetFlow |
| `record netflow-original` | R, S |  | The seven fields of classic NetFlow |
| `refuse-message` | R, S, F | có | Remove: text for a connection that is refused |
| `refuse-message <text...>` | R, S, F | có | Text for a connection that is refused (stored in the configuration; no effect in the simulation) |
| `remark <text...>` | R, S |  | Add a comment |
| `remote-span` | S | có | This VLAN carries copies of RSPAN |
| `request-data-size` | R, S, F | có | Remove: bytes in the packets |
| `request-data-size <0-16384>` | R, S, F | có | Bytes in the packets (stored in the configuration; no effect in the simulation) |
| `reset` | F | có | Close the connection and tell both ends |
| `reset log` | F |  | The same, with a message in the log |
| `responder-only` | F | có | Wait for the other side to start |
| `retransmit` | R, S, F | có | Remove: tries for this server |
| `retransmit <0-100>` | R, S, F | có | Tries for this server |
| `retry-interval` | F | có | The default |
| `retry-interval <1-10>` | F |  | Seconds to wait for this server (stored in the configuration; no effect in the simulation) |
| `revision` | R, S, F | có | Revision 0 |
| `revision <0-65535>` | R, S, F |  | Revision of the region |
| `revocation-check` | R, S, F | có | Do not check |
| `revocation-check <method>` | R, S, F | có | crl (ask the authority which certificates it took back) \| none |
| `rotary` | R, S, F | có | Remove: rotary group |
| `rotary <0-100>` | R, S, F | có | Rotary group (stored in the configuration; no effect in the simulation) |
| `route-target both <target>` | R, S | có | Export and import this community, as <asn>:<n> |
| `route-target export <target>` | R, S | có | Mark our routes with this community, as <asn>:<n> |
| `route-target import <target>` | R, S | có | Take in routes marked with this community, as <asn>:<n> |
| `secret <password...>` | R, S |  | The password of this view |
| `security-group-tag` | F | có | Remove: tag of these users |
| `security-group-tag value <2-65519>` | F | có | Tag of these users (stored in the configuration; no effect in the simulation) |
| `send-lifetime` | R, S, F | có | Always |
| `send-lifetime <start...>` | R, S, F | có | When this key may be sent: hh:mm:ss <month> <day> <year> infinite \| duration <seconds> \| <end> |
| `sequence <seq>` | R, S | có | Delete an entry by its sequence number |
| `sequence <seq> <entry...>` | R, S |  | An entry with its sequence number |
| `server name <name>` | R, S, F | có | Add a server (by name) to this group |
| `service name` | R | có | Remove the service name |
| `service name <name>` | R |  | Service clients may ask for |
| `service-policy <name>` | R, S | có | Child policy: queue inside this class (hierarchical QoS under a shaper) |
| `service-policy input <name>` | R, S | có | Limit what reaches the processor (CoPP) |
| `service-policy type inspect` | R | có | Remove the policy: nothing passes |
| `service-policy type inspect <name>` | R | có | The policy map that decides |
| `service-type` | F | có | As the group policy says |
| `service-type <admin\|nas-prompt\|remote-access>` | F |  | admin \| nas-prompt (command line) \| remote-access (VPN only): admin, nas-prompt, remote-access |
| `service-type <rest...>` | F | có | As the group policy says |
| `session-limit` | R, S, F | có | Remove: sessions at one time |
| `session-limit <0-4294967295>` | R, S, F | có | Sessions at one time (stored in the configuration; no effect in the simulation) |
| `session-timeout` | R, S, F | có | Remove: minutes an idle connection opened from this line is kept |
| `session-timeout <0-35791>` | R, S, F | có | Minutes an idle connection opened from this line is kept |
| `sessions maximum` | R | có | Back to the default |
| `sessions maximum <n>` | R |  | Most sessions of a class at a time |
| `sessions per-mac limit` | R, F | có | Default limit |
| `sessions per-mac limit <1-1000>` | R, F |  | Sessions one MAC address may open |
| `set <args...>` | R, S | có | Stop marking |
| `set dscp <value>` | R, S |  | Mark the class: ef \| af11-af43 \| cs1-cs7 \| default \| 0-63 |
| `set ikev1 transform-set` | F | có | Remove this setting |
| `set ikev1 transform-set <names...>` | F |  | Transform sets to offer with IKEv1 |
| `set ikev1 transform-set <rest...>` | F | có | Remove this setting |
| `set ikev2 ipsec-proposal` | F | có | Remove this setting |
| `set ikev2 ipsec-proposal <names...>` | F |  | Proposals to offer with IKEv2 |
| `set ikev2 ipsec-proposal <rest...>` | F | có | Remove this setting |
| `set ikev2-profile` | R | có | Use IKEv1 |
| `set ikev2-profile <name>` | R |  | Use IKEv2 with this profile |
| `set ip dscp <value>` | R, S, F |  | Mark the class with a DSCP |
| `set ip precedence <value>` | R, S, F |  | Mark the class with an IP precedence (0-7) |
| `set peer <ip>` | R | có | The far end; another one is a backup |
| `set pfs` | R, F | có | No second key exchange |
| `set pfs <group>` | R, F |  | A key exchange of its own for each tunnel |
| `set pfs <rest...>` | F | có | Remove this setting |
| `set precedence <value>` | R, S |  | Mark the class with an IP precedence (0-7) |
| `set security-association lifetime` | F | có | Remove this setting |
| `set security-association lifetime <rest...>` | F | có | Remove this setting |
| `set security-association lifetime seconds <120-2147483647>` | F |  | How long the keys of the traffic last |
| `set transform-set` | R | có | Offer nothing |
| `set transform-set <names...>` | R |  | Transform sets to offer, best first |
| `set trustpoint` | F | có | Remove this setting |
| `set trustpoint <name>` | F |  | Certificate for IKEv1 |
| `set trustpoint <rest...>` | F | có | Remove this setting |
| `shape` | R, S | có | Remove shaping |
| `shape average <args...>` | R, S | có | Remove shaping |
| `shape average <bps>` | R, S |  | Shape the class to an average rate |
| `shape average percent <1-100>` | R, S |  | Shape to a share of the link |
| `shape peak <args...>` | R, S | có | Remove shaping |
| `shape peak <bps>` | R, S |  | Shape to twice this rate, using the excess burst every interval |
| `shape peak percent <1-100>` | R, S |  | The same as a share of the link |
| `shutdown` | R, S, F | có | Stop answering |
| `single-connection` | R, S, F | có | Keep one connection open (stored in the configuration; no effect in the simulation) |
| `smartcard-removal-disconnect` | F | có | Remove: end the connection with the card |
| `smartcard-removal-disconnect <enable\|disable>` | F | có | End the connection with the card (stored in the configuration; no effect in the simulation): enable, disable |
| `sort-by <key>` | R, S |  | bytes \| packets: bytes, packets |
| `source <name...>` | R, S |  | Address the export comes from |
| `speed` | R, S, F | có | Remove: console speed |
| `speed <300-115200>` | R, S, F | có | Console speed (stored in the configuration; no effect in the simulation) |
| `split-dns` | F | có | Remove: domains asked through the tunnel |
| `split-dns value <names...>` | F | có | Domains asked through the tunnel (stored in the configuration; no effect in the simulation) |
| `split-tunnel-all-dns` | F | có | Remove: all names through the tunnel |
| `split-tunnel-all-dns <enable\|disable>` | F | có | All names through the tunnel (stored in the configuration; no effect in the simulation): enable, disable |
| `split-tunnel-network-list` | F | có | Remove the list |
| `split-tunnel-network-list value <name>` | F |  | Standard access list with the networks behind the VPN |
| `split-tunnel-policy <which>` | F |  | tunnelall \| tunnelspecified \| excludespecified: tunnelall, tunnelspecified, excludespecified |
| `ssh authentication` | F | có | Remove: public key for ssh |
| `ssh authentication <rest...>` | F | có | Public key for SSH (stored in the configuration; no effect in the simulation) |
| `state` | R, S, F | có | Active |
| `state <state>` | R, S, F |  | active \| suspend: active, suspend |
| `stopbits` | R, S, F | có | Remove: console stop bits |
| `stopbits <1\|1.5\|2>` | R, S, F | có | Console stop bits (stored in the configuration; no effect in the simulation): 1, 1.5, 2 |
| `subject-alt-name` | R, S, F | có | No other names |
| `subject-alt-name <names...>` | R, S, F | có | Other names and addresses the certificate is good for |
| `subject-name` | R, S, F | có | Back to the name of the trustpoint |
| `subject-name <name...>` | R, S, F | có | Who the certificate is for: CN=... |
| `summary-prefix <prefix>` | R, S, F | có | Summarize redistributed routes |
| `summary-prefix <prefix> <options...>` | R, S, F |  | not-advertise \| tag <n>: not-advertise, tag |
| `tag <text...>` | R, S |  | A note about this operation |
| `tcp` | R, S | có | Any tcp port |
| `tcp <ports...>` | R, S | có | [source] [eq \| gt \| lt \| range] <port> |
| `tcp finwait-time` | R | có | Back to the default |
| `tcp finwait-time <n>` | R |  | How long a TCP session lasts after a FIN |
| `tcp idle-time` | R | có | Back to the default |
| `tcp idle-time <n>` | R |  | How long a silent TCP session lasts, in seconds |
| `tcp synwait-time` | R | có | Back to the default |
| `tcp synwait-time <n>` | R |  | How long a TCP session may take to open |
| `tcp-connect <ip> <port>` | R, S |  | Time to open a TCP connection |
| `tcp-connect <ip> <port> <options...>` | R, S |  | Time to open a TCP connection: source-ip, source-port, control |
| `tcp-udp` | R, S | có | Any tcp-udp port |
| `tcp-udp <ports...>` | R, S | có | [source] [eq \| gt \| lt \| range] <port> |
| `template data timeout <1-86400>` | R, S |  | Seconds between templates |
| `threshold <0-2147483647>` | F |  | Milliseconds above which an answer is too slow |
| `threshold <0-60000>` | R, S |  | Milliseconds above which an answer is too slow |
| `threshold <kind> up <1-255> down <0-255>` | R, S, F |  | percentage \| weight: when the list goes up and down |
| `time-period` | R, S, F | có | Stop periodic archives |
| `time-period <minutes>` | R, S, F |  | Archive every so many minutes (1-525600) |
| `timeout` | R, S, F | có | Remove: seconds to wait for this server |
| `timeout <1-1000>` | R, S, F | có | Seconds to wait for this server |
| `timeout <1-300>` | F |  | Seconds to wait for this server (stored in the configuration; no effect in the simulation) |
| `timeout <1-604800000>` | R, S, F |  | Milliseconds to wait for the answer |
| `top <1-200>` | R, S |  | How many |
| `tos <0-255>` | R, S, F |  | Type of service of the packets |
| `transport input <list...>` | R, S, F |  | ssh \| telnet \| all \| none: ssh, telnet, all, none |
| `transport output` | R, S, F | có | Anything |
| `transport output <list...>` | R, S, F |  | What may be opened from here: ssh \| telnet \| all \| none: ssh, telnet, all, none |
| `transport preferred` | R, S, F | có | Remove: what a word that is no command is tried as; none stops the lookup of mistyped commands |
| `transport preferred <none\|telnet\|ssh>` | R, S, F | có | What a word that is no command is tried as; none stops the lookup of mistyped commands: none, telnet, ssh |
| `transport udp <1-65535>` | R, S |  | Port of the collector |
| `ttl <1-255>` | R, S |  | Hops of the export |
| `tunnel-group-list enable` | F |  | Let users pick their group |
| `type <model>` | R |  | Handset model |
| `type echo protocol ipicmpecho <ip> interface <nameif>` | F |  | Ping this address out of a named interface |
| `udp` | R, S | có | Any udp port |
| `udp <ports...>` | R, S | có | [source] [eq \| gt \| lt \| range] <port> |
| `udp idle-time` | R | có | Back to the default |
| `udp idle-time <n>` | R |  | How long a silent UDP session lasts |
| `udp-echo <ip> <port>` | R, S |  | One UDP packet to a router with ip sla responder |
| `udp-echo <ip> <port> <options...>` | R, S |  | One UDP packet to a router with ip sla responder: source-ip, source-port, control |
| `udp-jitter <ip> <port>` | R, S |  | Delay, jitter and loss to a router with ip sla responder |
| `udp-jitter <ip> <port> <options...>` | R, S |  | Delay, jitter and loss to a router with ip sla responder: source-ip, source-port, control, codec, num-packets, interval |
| `update arp` | R, S, F | có | Secure ARP entries for leases (stored in the configuration; no effect in the simulation) |
| `utilization mark high` | R, S, F | có | Remove: log when the pool is this full |
| `utilization mark high <1-100>` | R, S, F | có | Log when the pool is this full (stored in the configuration; no effect in the simulation) |
| `utilization mark low` | R, S, F | có | Remove: log when the pool is this empty again |
| `utilization mark low <1-100>` | R, S, F | có | Log when the pool is this empty again (stored in the configuration; no effect in the simulation) |
| `verify-data` | R, S | có | Check the contents of the answers (stored in the configuration; no effect in the simulation) |
| `virtual-template` | R, F | có | Remove the template |
| `virtual-template <1-200>` | R, F |  | Template for the interface each user gets |
| `vlan` | F | có | Remove: vlan of these users |
| `vlan <1-4094>` | F | có | VLAN of these users (stored in the configuration; no effect in the simulation) |
| `vpn-access-hours` | F | có | Remove: when users may connect |
| `vpn-access-hours value <name>` | F | có | When this user may connect (stored in the configuration; no effect in the simulation) |
| `vpn-filter` | F | có | No filter |
| `vpn-filter <rest...>` | F | có | As the group policy says |
| `vpn-filter none` | F |  | No filter |
| `vpn-filter value <name>` | F |  | Extended access list: what this user may reach |
| `vpn-framed-ip-address` | F | có | As the group policy says |
| `vpn-framed-ip-address <ip> <mask>` | F |  | This user always gets this address |
| `vpn-framed-ip-address <rest...>` | F | có | As the group policy says |
| `vpn-group-policy` | F | có | As the group policy says |
| `vpn-group-policy <name>` | F |  | Group policy of this user |
| `vpn-group-policy <rest...>` | F | có | As the group policy says |
| `vpn-idle-timeout` | F | có | As the group policy says |
| `vpn-idle-timeout <minutes>` | F |  | Minutes without traffic, or none |
| `vpn-idle-timeout <rest...>` | F | có | As the group policy says |
| `vpn-idle-timeout <time>` | F |  | Minutes without traffic before a user is disconnected, or none |
| `vpn-session-timeout` | F | có | As long as users like |
| `vpn-session-timeout <minutes>` | F | có | Longest connection in minutes |
| `vpn-session-timeout <rest...>` | F | có | As the group policy says |
| `vpn-simultaneous-logins` | F | có | As the group policy says |
| `vpn-simultaneous-logins <0-100>` | F |  | Connections at once |
| `vpn-simultaneous-logins <1-100>` | F |  | Connections one user may have |
| `vpn-simultaneous-logins <rest...>` | F | có | As the group policy says |
| `vpn-tunnel-protocol` | F | có | Back to ssl-client |
| `vpn-tunnel-protocol <protocols...>` | F | có | How this user may connect (stored in the configuration; no effect in the simulation) |
| `vrf` | R, S | có | Remove: vrf of the operation |
| `vrf <name>` | R, S | có | VRF of the operation (stored in the configuration; no effect in the simulation) |
| `width <0-512>` | R, S, F |  | Columns on a screen |
| `wins-server` | F | có | Remove: wins servers |
| `wins-server value <addresses...>` | F | có | WINS servers (stored in the configuration; no effect in the simulation) |
| `write-memory` | R, S, F | có | Archive every time the configuration is saved |
