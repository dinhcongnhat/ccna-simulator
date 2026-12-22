# Lệnh IOS được hỗ trợ

<!-- Tạo từ mã nguồn bởi packages/engine/test/commands-doc.test.ts. Đừng sửa tay. -->

CNETLAB có 729 lệnh cho router và switch. Lệnh trong bảng tác động lên mạng mô phỏng hoặc đọc trạng thái thật của nó; ngoại lệ ghi ở mục Mô phỏng một phần. Lệnh không có trong bảng bị từ chối với dấu `^` dưới từ sai, giống thiết bị thật.

- **Thiết bị**: R là router, S là switch.
- **`no`**: có dạng `no` để gỡ cấu hình.
- Gõ tắt, `?`, Tab, `do` và `| include`, `| exclude`, `| begin`, `| section`, `| count` dùng được như trên IOS.
- PC có lệnh kiểu Windows và thêm nhóm `show` (`show arp`, `show ip route`, `show interfaces`…). Gõ `help` để xem.

## Mô phỏng một phần

| Phần | Chưa có hoặc khác thiết bị thật |
|---|---|
| OSPF | Mạng ở vùng khác đi tới được nhưng hiện là `O`, không phải `O IA`. Không có vùng stub, NSSA hay virtual link |
| EIGRP | Không tự gộp mạng (`auto-summary` bị từ chối), không có `summary-address`, stub, xác thực, IPv6 |
| BGP | Mỗi mạng chỉ dùng một đường tốt nhất. Không có route reflector, community, VRF, IPv6. `clear ip bgp … soft` không làm gì thêm |
| RIP | IPv4, không xác thực |
| Switch | SVI chỉ có IPv4, không chạy OSPF/EIGRP/BGP hay HSRP. ACL chỉ áp trên router |
| `duplex` | Được nhận nhưng cổng luôn chạy full duplex |
| VTP | Tên miền đã đặt không xóa được, giống IOS |
| `show processes cpu` | Không có lịch sử CPU |

## Không hỗ trợ

MPLS, VRF, IS-IS, multicast, IPsec/VPN, zone-based firewall, StackWise, `show environment`. Các lệnh này bị từ chối, không in kết quả giả.

## show

| Lệnh | Thiết bị | `no` | Tác dụng |
|---|---|---|---|
| `show aaa method-lists all` | R, S |  | Configured method lists |
| `show aaa servers` | R, S |  | RADIUS and TACACS+ servers and their counters |
| `show access-lists` | R |  | Every ACL with match counters |
| `show access-lists <name>` | R |  | One ACL |
| `show adjacency` | R, S |  | Resolved next hops |
| `show archive` | R, S |  | Archived configurations |
| `show archive config differences` | R, S |  | startup-config compared with running-config |
| `show archive config differences <file>` | R, S |  | A file compared with running-config |
| `show archive config differences <file> <file2>` | R, S |  | Two files compared |
| `show archive config incremental-diffs <file>` | R, S |  | Lines in the file that running-config lacks |
| `show archive log config all` | R, S |  | Configuration commands typed, by session and user |
| `show arp` | R, S |  | ARP table |
| `show arp access-list` | S |  | ARP ACLs |
| `show banner login` | R, S |  | Display the login banner |
| `show banner motd` | R, S |  | Display the MOTD banner |
| `show boot` | R, S |  | Boot attributes |
| `show bootvar` | R, S |  | Boot attributes |
| `show cdp` | R, S |  | CDP timers and state |
| `show cdp neighbors` | R, S |  | Directly connected Cisco devices |
| `show cdp neighbors detail` | R, S |  | Neighbors with addresses, platform and version |
| `show class-map` | R |  | Class maps and their match lines |
| `show clock` | R, S |  | The time on this device |
| `show clock detail` | R, S |  | The time and where it came from |
| `show controllers <name...>` | R, S |  | Interface controller status |
| `show crypto key mypubkey rsa` | R, S |  | Show RSA public keys |
| `show debugging` | R, S |  | State of each debugging option |
| `show ephone` | R |  | Handsets |
| `show ephone registered` | R |  | Registered handsets |
| `show errdisable recovery` | S |  | Err-disable recovery causes and timers |
| `show etherchannel detail` | S |  | Detail of every channel group |
| `show etherchannel port-channel` | S |  | Port-channel information |
| `show etherchannel summary` | S |  | EtherChannels and their member ports |
| `show file systems` | R, S |  | List filesystems |
| `show flash` | R, S |  | Files in flash |
| `show flash:` | R, S |  | Files in flash |
| `show glbp` | R |  | GLBP groups and forwarders in detail |
| `show glbp brief` | R |  | GLBP gateways and forwarders, one line each |
| `show history` | R, S |  | Display the session command history |
| `show hosts` | R, S |  | Name lookup settings, static hosts and the DNS cache |
| `show interfaces` | R, S |  | Interface status and configuration |
| `show interfaces <name>` | R, S |  | Interface state, load and output queue |
| `show interfaces <name> capabilities` | R, S |  | What the port supports |
| `show interfaces <name> counters` | R, S |  | Octets and packets of one port |
| `show interfaces <name> switchport` | S |  | Switchport settings for one port |
| `show interfaces <type> <number>` | R, S |  | Interface state, load and output queue |
| `show interfaces capabilities` | R, S |  | What each port supports |
| `show interfaces counters` | R, S |  | Octets and packets per port |
| `show interfaces counters errors` | R, S |  | Error counters per port |
| `show interfaces description` | R, S |  | Show interface description |
| `show interfaces status` | S |  | Port status, VLAN, speed and duplex |
| `show interfaces status err-disabled` | S |  | Err-disabled ports and why |
| `show interfaces switchport` | S |  | Switchport settings for every port |
| `show interfaces transceiver` | R, S |  | Optical module inventory |
| `show interfaces trunk` | S |  | Trunk ports |
| `show inventory` | R, S |  | Show the physical inventory |
| `show ip access-lists` | R |  | Every IP ACL with match counters |
| `show ip arp` | R, S |  | ARP table |
| `show ip arp inspection` | S |  | DAI checks, VLANs and counters |
| `show ip arp inspection interfaces` | S |  | Trust state and rate limit per port |
| `show ip arp inspection vlan <list>` | S |  | DAI for some VLANs |
| `show ip bgp` | R |  | BGP table |
| `show ip bgp <prefix>` | R |  | One network and every path to it |
| `show ip bgp neighbors` | R |  | Detailed information on TCP and BGP neighbor connections |
| `show ip bgp neighbors <ip>` | R |  | One neighbor |
| `show ip bgp neighbors <ip> advertised-routes` | R |  | Routes advertised to a neighbor |
| `show ip bgp neighbors <ip> routes` | R |  | Routes accepted from a neighbor |
| `show ip bgp summary` | R |  | Summary of BGP neighbor status |
| `show ip cef` | R, S |  | Cisco Express Forwarding table |
| `show ip dhcp binding` | R |  | Addresses leased by this DHCP server |
| `show ip dhcp conflict` | R |  | Address conflicts found by the server |
| `show ip dhcp pool` | R |  | DHCP pools and their usage |
| `show ip dhcp server statistics` | R |  | Messages and bindings |
| `show ip dhcp snooping` | S |  | DHCP snooping state and trusted ports |
| `show ip dhcp snooping binding` | S |  | Leases DHCP snooping has seen |
| `show ip eigrp interfaces` | R |  | EIGRP interfaces |
| `show ip eigrp neighbors` | R |  | EIGRP neighbors |
| `show ip eigrp topology` | R |  | Topology table: successors and feasible successors |
| `show ip eigrp topology <prefix>` | R |  | One route, as 10.0.0.0/24 |
| `show ip eigrp topology all-links` | R |  | Every path, loop-free or not |
| `show ip eigrp traffic` | R |  | Packets sent and received |
| `show ip interface` | R, S |  | IP settings of every interface |
| `show ip interface <name...>` | R, S |  | brief \| <interface>: IP settings, ACLs and NAT: brief |
| `show ip nat statistics` | R |  | NAT counters and pools |
| `show ip nat translations` | R |  | NAT translation table |
| `show ip nat translations verbose` | R |  | Translations with their flags |
| `show ip ospf` | R |  | OSPF process summary |
| `show ip ospf border-routers` | R |  | Border and boundary router information |
| `show ip ospf database` | R |  | Link-state database |
| `show ip ospf database external` | R |  | External link states |
| `show ip ospf database network` | R |  | Network link states |
| `show ip ospf database router` | R |  | Router link states |
| `show ip ospf interface` | R |  | OSPF settings per interface |
| `show ip ospf interface <name...>` | R |  | brief \| <interface>: brief |
| `show ip ospf interface brief` | R |  | Summary of OSPF interfaces |
| `show ip ospf neighbor` | R |  | OSPF neighbors and adjacency state |
| `show ip ospf neighbor detail` | R |  | Detail of all neighbors |
| `show ip prefix-list` | R |  | List IP prefix lists |
| `show ip protocols` | R |  | IP routing protocol process parameters and statistics |
| `show ip rip database` | R |  | RIP routing database |
| `show ip route` | R, S |  | IP routing table |
| `show ip route <filter>` | R, S |  | connected \| static \| rip \| eigrp \| ospf \| bgp \| <address>: connected, static, rip, eigrp, ospf, bgp |
| `show ip route summary` | R, S |  | Summary of all routes |
| `show ip source binding` | S |  | DHCP snooping and static bindings |
| `show ip ssh` | R, S |  | SSH server state and version |
| `show ip traffic` | R, S |  | IP protocol statistics |
| `show ip verify source` | S |  | IP Source Guard filters per port |
| `show ipv6 interface <name...>` | R |  | brief \| <interface>: IPv6 addresses and groups: brief |
| `show ipv6 nd raguard policy` | S |  | RA guard policies and where they are attached |
| `show ipv6 nd raguard policy <name>` | S |  | One RA guard policy |
| `show ipv6 neighbors` | R |  | IPv6 neighbor cache (the ARP of IPv6) |
| `show ipv6 route` | R |  | IPv6 routing table |
| `show ipv6 route <filter>` | R |  | connected \| static \| local: connected, static, local |
| `show lacp neighbor` | S |  | Partners heard over LACP |
| `show license` | R, S |  | Show license information |
| `show line` | R, S |  | TTY line information |
| `show lldp` | R, S |  | LLDP timers and state |
| `show lldp neighbors` | R, S |  | Directly connected LLDP devices |
| `show lldp neighbors detail` | R, S |  | LLDP neighbors with addresses and capabilities |
| `show logging` | R, S |  | Show the contents of logging buffers |
| `show mac address-table` | S |  | MAC address table |
| `show mac address-table address <mac>` | S |  | Look up one MAC address |
| `show mac address-table count` | S |  | Number of MAC addresses per VLAN |
| `show mac address-table dynamic` | S |  | Dynamic MAC address entries |
| `show mac address-table interface <name...>` | S |  | MAC entries learned on one interface |
| `show mac address-table static` | S |  | Static MAC address entries |
| `show mac address-table vlan <vlan>` | S |  | MAC entries in one VLAN |
| `show memory` | R, S |  | Memory statistics |
| `show memory statistics` | R, S |  | Memory pool statistics |
| `show mls qos` | S |  | Whether QoS is enabled |
| `show mls qos interface` | S |  | Trust state of every port |
| `show mls qos interface <name...>` | S |  | Trust state of one port |
| `show monitor` | S |  | SPAN session information |
| `show monitor session <id>` | S |  | One SPAN session |
| `show netconf-yang sessions` | R, S |  | Open NETCONF sessions and datastore locks |
| `show netconf-yang status` | R, S |  | Whether NETCONF runs, and on which port |
| `show ntp associations` | R, S |  | NTP servers and their state |
| `show ntp associations detail` | R, S |  | Each NTP server in full |
| `show ntp status` | R, S |  | NTP synchronization and stratum |
| `show pagp neighbor` | S |  | Partners heard over PAgP |
| `show platform software yang-management process` | R, S |  | State of the model-driven programmability processes |
| `show policy-map` | R |  | Policy maps and their actions |
| `show policy-map <name>` | R |  | One policy map |
| `show policy-map interface` | R |  | Service policies with per-class counters |
| `show policy-map interface <name...>` | R |  | One interface: per-class counters |
| `show port-security` | S |  | Port security on every port |
| `show port-security address` | S |  | Secure MAC addresses |
| `show port-security interface <name>` | S |  | Port security on one port |
| `show power inline` | S |  | Inline power (PoE) status |
| `show privilege` | R, S |  | Show current privilege level |
| `show processes` | R, S |  | Active process statistics |
| `show processes cpu` | R, S |  | Show CPU use per process |
| `show processes cpu sorted` | R, S |  | Show CPU use per process, busiest first |
| `show protocols` | R, S |  | Active network routing protocols |
| `show reload` | R, S |  | Scheduled reload information |
| `show route-map` | R |  | Route map information |
| `show route-map <name>` | R |  | One route map |
| `show running-config` | R, S |  | Current operating configuration |
| `show running-config interface <name...>` | R, S |  | Show running-config for one interface |
| `show sessions` | R, S |  | Information about Telnet connections |
| `show snmp` | R, S |  | SNMP agent counters |
| `show snmp community` | R, S |  | Communities and their access |
| `show snmp group` | R, S |  | SNMPv3 groups |
| `show snmp host` | R, S |  | Where traps are sent |
| `show snmp user` | R, S |  | SNMPv3 users |
| `show spanning-tree` | S |  | Spanning tree state for every VLAN |
| `show spanning-tree blockedports` | S |  | Blocked ports of each VLAN |
| `show spanning-tree detail` | S |  | Detailed information |
| `show spanning-tree interface <name>` | S |  | Spanning tree on one port |
| `show spanning-tree interface <name> detail` | S |  | Detailed information |
| `show spanning-tree root` | S |  | Root bridge of each VLAN |
| `show spanning-tree summary` | S |  | Mode, root bridge and port counts |
| `show spanning-tree vlan <id>` | S |  | Spanning tree for one VLAN |
| `show standby` | R |  | HSRP groups in detail |
| `show standby brief` | R |  | One line per HSRP group |
| `show startup-config` | R, S |  | The saved configuration |
| `show storm-control` | S |  | Storm-control thresholds and state (broadcast) |
| `show storm-control <args...>` | S |  | [interface] [broadcast \| multicast \| unicast] |
| `show tacacs` | R, S |  | TACACS+ servers and their counters |
| `show tcp brief` | R, S |  | TCP connections: local and foreign address and state |
| `show tcp brief all` | R, S |  | TCP connections, plus the ports listening |
| `show tech-support` | R, S |  | Everything support asks for |
| `show telephony-service` | R |  | CME configuration |
| `show terminal` | R, S |  | Display terminal configuration parameters |
| `show users` | R, S |  | Display information about terminal lines |
| `show version` | R, S |  | System hardware and software status |
| `show vlan` | S |  | VTP VLAN status |
| `show vlan brief` | S |  | VLAN summary |
| `show vlan id <vlan>` | S |  | VTP VLAN status by VLAN id |
| `show vlan name <name>` | S |  | VTP VLAN status by VLAN name |
| `show vlan summary` | S |  | VLAN summary information |
| `show vrrp` | R |  | VRRP groups in detail |
| `show vrrp brief` | R |  | One line per VRRP group |
| `show vtp password` | S |  | VTP password |
| `show vtp status` | S |  | VTP domain status |

## debug, clear

| Lệnh | Thiết bị | `no` | Tác dụng |
|---|---|---|---|
| `clear access-list counters` | R |  | Reset ACL match counters |
| `clear arp-cache` | R, S |  | Clear the entire ARP cache |
| `clear arp-cache <ip>` | R, S |  | Clear one ARP entry |
| `clear counters` | R, S |  | Reset interface and QoS counters |
| `clear counters <name...>` | R, S |  | Reset one interface |
| `clear host <name>` | R, S |  | <name> \| *: remove names from the DNS cache |
| `clear ip arp inspection statistics` | S |  | Reset the DAI counters |
| `clear ip bgp <target>` | R |  | * \| <neighbor> \| <as> |
| `clear ip bgp <target> soft` | R |  | Reapply policy without dropping the session |
| `clear ip dhcp binding <which>` | R |  | * \| <address> |
| `clear ip eigrp neighbors` | R |  | Reset all EIGRP adjacencies |
| `clear ip nat translation <which>` | R |  | Clear dynamic translations (*) |
| `clear ip ospf process` | R |  | Restart OSPF (new router ID, new DR election) |
| `clear ip route *` | R |  | Delete all routes and learn them again |
| `clear logging` | R, S |  | Clear logging buffer |
| `clear mac address-table dynamic` | S |  | Clear learned addresses |
| `debug all` | R, S | có | Turn all debugging off |
| `debug arp` | R, S | có | IP ARP and HP Probe transactions |
| `debug eigrp packets` | R | có | EIGRP packets |
| `debug ip bgp events` | R | có | BGP events |
| `debug ip bgp updates` | R | có | BGP updates |
| `debug ip dhcp server packet` | R | có | DHCP server packets |
| `debug ip icmp` | R, S | có | ICMP transactions |
| `debug ip nat` | R | có | NAT events |
| `debug ip ospf adj` | R | có | OSPF adjacency events |
| `debug ip ospf hello` | R | có | OSPF hello events |
| `debug ip packet` | R, S | có | General IP debugging and IPSO security transactions |
| `debug ip rip` | R | có | RIP protocol transactions |
| `debug spanning-tree events` | S | có | Spanning tree topology events |
| `undebug all` | R, S |  | Turn all debugging off |
| `undebug arp` | R, S |  | IP ARP and HP Probe transactions |
| `undebug eigrp packets` | R |  | EIGRP packets |
| `undebug ip bgp events` | R |  | BGP events |
| `undebug ip bgp updates` | R |  | BGP updates |
| `undebug ip dhcp server packet` | R |  | DHCP server packets |
| `undebug ip icmp` | R, S |  | ICMP transactions |
| `undebug ip nat` | R |  | NAT events |
| `undebug ip ospf adj` | R |  | OSPF adjacency events |
| `undebug ip ospf hello` | R |  | OSPF hello events |
| `undebug ip packet` | R, S |  | General IP debugging and IPSO security transactions |
| `undebug ip rip` | R |  | RIP protocol transactions |
| `undebug spanning-tree events` | S |  | Spanning tree topology events |

## EXEC khác

| Lệnh | Thiết bị | `no` | Tác dụng |
|---|---|---|---|
| `archive config` | R, S |  | Archive the running configuration now |
| `clock set <time> <day> <month> <year>` | R, S |  | hh:mm:ss day month year (local time) |
| `configure confirm` | R, S |  | Keep the changes: cancel the pending rollback |
| `configure replace <url>` | R, S |  | Replace the running-config with a file (asks to confirm) |
| `configure replace <url> <options...>` | R, S |  | [list] [force] [time <minutes>]: list the commands, skip the question, or roll back unless confirmed |
| `configure revert now` | R, S |  | Roll back to the archived configuration at once |
| `configure revert timer <minutes>` | R, S |  | Restart the rollback timer |
| `configure terminal` | R, S |  | Enter configuration mode |
| `configure terminal revert timer <minutes>` | R, S |  | Configure with a safety net: roll back unless "configure confirm" within the time |
| `configure terminal revert timer idle <minutes>` | R, S |  | Roll back if nothing is typed for the time |
| `copy <source> <destination>` | R, S |  | running-config \| startup-config \| flash:[file] \| tftp: \| ftp: \| scp: \| sftp: (URLs such as tftp://10.0.0.100/r1-confg work too) |
| `delete <file>` | R, S |  | flash:<file>: delete a file |
| `dir` | R, S |  | Files in flash |
| `dir <filesystem>` | R, S |  | flash: |
| `disable` | R, S |  | Turn off privileged commands |
| `enable` | R, S |  | Turn on privileged commands |
| `erase nvram:` | R, S |  | Erase the startup configuration |
| `erase startup-config` | R, S |  | Erase the startup configuration |
| `logout` | R, S |  | Exit from the EXEC |
| `more <file>` | R, S |  | flash:<file>: show a file |
| `ping` | R, S |  | Send echo messages |
| `ping <host>` | R, S |  | Send echo messages |
| `ping <host> <options...>` | R, S |  | Echo options: repeat, size, source, timeout, df-bit |
| `ping ip <host>` | R, S |  | IP echo |
| `ping ipv6 <host>` | R |  | IPv6 echo |
| `reload` | R, S |  | Halt and perform a cold restart |
| `reload at <hh:mm>` | R, S |  | Reload at a specific time |
| `reload at <hh:mm> <day-month-reason...>` | R, S |  | Reload at a time and date, with a reason |
| `reload cancel` | R, S |  | Cancel a scheduled reload |
| `reload in <mmm\|hhh:mm>` | R, S |  | Reload after a time interval |
| `reload in <mmm\|hhh:mm> <reason...>` | R, S |  | Reload after a time interval, with a reason |
| `ssh <args...>` | R, S |  | -l <user> <ip>: open an SSH session |
| `telnet <host>` | R, S |  | Open a telnet connection (address or name) |
| `telnet <host> <port>` | R, S |  | Open a TCP connection to a port |
| `terminal history size <lines>` | R, S |  | Set history buffer size |
| `terminal length <lines>` | R, S |  | Set number of lines on a screen (0 = no paging) |
| `terminal monitor` | R, S |  | Copy debug output to the current terminal line |
| `terminal no monitor` | R, S |  | Stop copying debug output to this line |
| `terminal width <columns>` | R, S |  | Set width of the display terminal |
| `test aaa group <group> <user> <password> legacy` | R, S |  | Ask the servers in a group to authenticate a user |
| `traceroute <host>` | R, S |  | Trace route to destination |
| `traceroute <host> <options...>` | R, S |  | Trace options: timeout, ttl |
| `write erase` | R, S |  | Erase the startup configuration |
| `write memory` | R, S |  | Save the configuration |

## Định tuyến

| Lệnh | Thiết bị | `no` | Tác dụng |
|---|---|---|---|
| `auto-cost reference-bandwidth` | R | có | Back to 100 Mbps |
| `auto-cost reference-bandwidth <mbps>` | R |  | Bandwidth that gets cost 1, in Mbps |
| `auto-summary` | R | có | Not simulated: subnets are always advertised |
| `bgp default local-preference` | R | có | Back to 100 |
| `bgp default local-preference <value>` | R |  | Local preference of routes from other ASes |
| `bgp log-neighbor-changes` | R |  | Log neighbor up/down (always on) |
| `bgp router-id` | R | có | Choose the router ID automatically |
| `bgp router-id <ip>` | R |  | Override the configured router ID |
| `default-information originate` | R | có | Advertise a default route |
| `default-information originate always` | R |  | Advertise a default route even without having one |
| `default-metric` | R | có | Metric 20, or 1 for BGP routes |
| `default-metric <1-16>` | R |  | Metric of redistributed routes |
| `default-metric <bandwidth> <delay> <reliability> <load> <mtu>` | R |  | Metric of redistributed routes |
| `default-metric <value>` | R |  | Metric of redistributed routes |
| `distance` | R | có | Back to 120 |
| `distance <1-255>` | R |  | Administrative distance |
| `distance bgp` | R | có | Back to 20, 200 and 200 |
| `distance bgp <external> <internal> <local>` | R |  | Administrative distances |
| `distance eigrp` | R | có | Back to 90 and 170 |
| `distance eigrp <internal> <external>` | R |  | Administrative distances |
| `eigrp router-id` | R | có | Choose the router ID automatically |
| `eigrp router-id <ip>` | R |  | Router ID for this EIGRP process |
| `end` | R, S |  | Exit to privileged EXEC mode |
| `exit` | R, S |  | Exit from the current mode |
| `interface <name...>` | R, S | có | Select an interface to configure |
| `interface range <list...>` | R, S |  | Configure several interfaces at once (g0/1 - 4) |
| `ip prefix-list <name>` | R | có | Remove a prefix list |
| `ip prefix-list <name> <rule...>` | R |  | [seq n] permit\|deny <network/length> [ge n] [le n] |
| `ip prefix-list <name> seq <n>` | R | có | Remove one entry |
| `ip prefix-list <name> seq <n> <rule...>` | R | có | Remove one entry |
| `ip route <network> <mask> <via...>` | R, S | có | Static route: next hop and/or exit interface [distance] |
| `ipv6 route <prefix> <via...>` | R | có | Static route: exit interface and/or next hop [distance] |
| `match ip address` | R | có | Match everything |
| `match ip address <acl>` | R |  | Match an access list |
| `match ip address prefix-list <name>` | R |  | Match a prefix list |
| `maximum-paths` | R | có | Four paths |
| `maximum-paths <1-32>` | R |  | Forward packets over multiple paths |
| `metric weights` | R | có | K1 and K3 only |
| `metric weights <tos> <k1> <k2> <k3> <k4> <k5>` | R |  | Modify metric coefficients |
| `neighbor <ip>` | R | có | Remove a neighbor |
| `neighbor <ip> default-originate` | R | có | Originate default route to this neighbor |
| `neighbor <ip> description` | R | có | Remove the description |
| `neighbor <ip> description <text...>` | R |  | Neighbor specific description |
| `neighbor <ip> ebgp-multihop` | R | có | Allow EBGP neighbors not on directly connected networks |
| `neighbor <ip> ebgp-multihop <1-255>` | R |  | Maximum hop count |
| `neighbor <ip> next-hop-self` | R | có | Disable the next hop calculation for this neighbor |
| `neighbor <ip> remote-as <as>` | R | có | Specify a BGP neighbor |
| `neighbor <ip> route-map <map> <direction>` | R | có | Apply route map to neighbor: in or out: in, out |
| `neighbor <ip> shutdown` | R | có | Administratively shut down this neighbor |
| `neighbor <ip> update-source` | R | có | Use the outgoing interface |
| `neighbor <ip> update-source <name...>` | R |  | Source of routing updates |
| `neighbor <ip> weight` | R | có | Undo: default weight for routes from this neighbor |
| `neighbor <ip> weight <0-65535>` | R |  | Default weight for routes from this neighbor |
| `network <ip>` | R | có | Announce a classful network from the routing table |
| `network <ip> <wildcard>` | R | có | Enable EIGRP on interfaces matching a wildcard |
| `network <ip> <wildcard> area <area>` | R | có | Enable OSPF on interfaces matching the address and wildcard |
| `network <ip> mask <mask>` | R | có | Announce a network from the routing table |
| `passive-interface <name...>` | R | có | Suppress routing updates on an interface (or "default") |
| `redistribute <protocol...>` | R | có | Redistribute information from another routing protocol |
| `route-map <name>` | R | có | Create route-map or enter route-map command mode |
| `route-map <name> <action> <0-65535>` | R | có | permit \| deny, and its place in the list |
| `router bgp <as>` | R | có | Border Gateway Protocol (BGP) |
| `router eigrp <as>` | R | có | Enhanced Interior Gateway Routing Protocol (EIGRP) |
| `router ospf <pid>` | R | có | Start an OSPF routing process |
| `router rip` | R | có | Routing Information Protocol (RIP) |
| `router-id` | R | có | Choose the router ID automatically |
| `router-id <ip>` | R |  | Set the OSPF router ID |
| `set <what...>` | R | có | Remove a set clause |
| `set as-path prepend <as...>` | R |  | Prepend to the AS path |
| `set ip next-hop <ip>` | R |  | Next hop address |
| `set local-preference <value>` | R |  | BGP local preference |
| `set metric <value>` | R |  | Metric value (MED for BGP) |
| `set metric-type <type>` | R |  | OSPF external type: type-1, type-2 |
| `set origin <origin>` | R |  | BGP origin code: igp, incomplete |
| `set weight <value>` | R |  | BGP weight |
| `synchronization` | R | có | Do not wait for the IGP (the default) |
| `variance` | R | có | Equal-cost paths only |
| `variance <1-128>` | R |  | Control load balancing variance |
| `version` | R | có | Send version 1, receive both |
| `version <version>` | R |  | RIP version: 1 or 2: 1, 2 |

## Cổng, sub-interface, SVI

| Lệnh | Thiết bị | `no` | Tác dụng |
|---|---|---|---|
| `bandwidth` | R, S | có | Bandwidth from the port speed |
| `bandwidth <kbps>` | R, S |  | Bandwidth in kbps (used for the OSPF cost) |
| `cdp enable` | R, S | có | Run CDP on this port |
| `channel-group` | S | có | Leave the EtherChannel |
| `channel-group <n> mode <mode>` | S |  | on \| active \| passive \| desirable \| auto: on, active, passive, desirable, auto |
| `delay` | R, S | có | Delay from the port speed |
| `delay <tens-of-microseconds>` | R, S |  | Throughput delay, used for the EIGRP metric |
| `description` | R, S | có | Remove the description |
| `description <text...>` | R, S |  | Interface description |
| `duplex <mode>` | R, S |  | auto \| full \| half: auto, full, half |
| `encapsulation dot1q <vlan>` | R |  | IEEE 802.1Q VLAN tag for this sub-interface |
| `encapsulation dot1q <vlan> native` | R |  | Untagged (native) VLAN for this sub-interface |
| `glbp <args...>` | R | có | <group> ip [vip] \| priority <n> \| preempt \| weighting <n> \| load-balancing <mode> |
| `ip access-group <acl> <direction>` | R | có | Filter packets in \| out with an ACL: in, out |
| `ip address` | R, S | có | Remove the IPv4 address |
| `ip address <ip> <mask>` | R, S |  | Set the IPv4 address and mask |
| `ip address dhcp` | R, S | có | Get this interface address from a DHCP server |
| `ip arp inspection limit` | S | có | Back to the default limit |
| `ip arp inspection limit none` | S |  | No ARP rate limit |
| `ip arp inspection limit rate <pps>` | S |  | ARP packets per second before the port is err-disabled (default 15) |
| `ip arp inspection limit rate <pps> burst interval <seconds>` | S |  | Allow <pps> per second, averaged over <seconds> |
| `ip arp inspection trust` | S | có | Trust this port: ARP is not inspected here |
| `ip dhcp relay information trusted` | R | có | Accept DHCP option 82 from a snooping switch on this interface |
| `ip dhcp snooping limit rate` | S | có | No rate limit |
| `ip dhcp snooping limit rate <pps>` | S |  | DHCP packets per second allowed in |
| `ip dhcp snooping trust` | S | có | Trust this port (it leads to a DHCP server) |
| `ip hello-interval eigrp <as>` | R | có | Default EIGRP hello time |
| `ip hello-interval eigrp <as> <seconds>` | R | có | EIGRP hello interval |
| `ip helper-address` | R, S | có | Stop relaying |
| `ip helper-address <ip>` | R, S | có | Relay DHCP broadcasts to this server |
| `ip hold-time eigrp <as>` | R | có | Default EIGRP hold time |
| `ip hold-time eigrp <as> <seconds>` | R | có | EIGRP hold time |
| `ip mtu` | R, S | có | Default IP MTU |
| `ip mtu <bytes>` | R, S |  | Set IP Maximum Transmission Unit |
| `ip nat <side>` | R | có | inside \| outside: inside, outside |
| `ip ospf <pid> area <area>` | R | có | Enable OSPF on this interface |
| `ip ospf cost` | R | có | Cost from bandwidth |
| `ip ospf cost <cost>` | R |  | Interface cost |
| `ip ospf dead-interval` | R | có | Four hello intervals |
| `ip ospf dead-interval <seconds>` | R |  | Seconds before a silent neighbor is declared down |
| `ip ospf hello-interval` | R | có | Hello every 10 seconds |
| `ip ospf hello-interval <seconds>` | R |  | Seconds between hellos |
| `ip ospf network` | R | có | Network type from the interface |
| `ip ospf network <type>` | R |  | broadcast \| point-to-point: broadcast, point-to-point |
| `ip ospf priority` | R | có | Priority 1 |
| `ip ospf priority <0-255>` | R |  | DR election priority (0 = never DR) |
| `ip unreachables` | R, S | có | Send ICMP unreachables for packets dropped here (default) |
| `ip verify source` | S | có | IP Source Guard: filter on the source IP |
| `ip verify source <options...>` | S |  | port-security: filter on the source IP and MAC |
| `ipv6 address` | R | có | Remove every IPv6 address |
| `ipv6 address <address> link-local` | R |  | Set the link-local address (FE80::/10) |
| `ipv6 address <prefix...>` | R | có | Remove one IPv6 address |
| `ipv6 address <prefix>` | R |  | Global address, as X:X:X:X::X/<0-128> |
| `ipv6 address <prefix> eui-64` | R |  | Global address with an EUI-64 interface ID |
| `ipv6 enable` | R | có | Link-local address only |
| `ipv6 nd raguard attach-policy` | S | có | RA guard with the default (host) policy |
| `ipv6 nd raguard attach-policy <name>` | S | có | RA guard with a named policy |
| `lldp receive` | R, S | có | Accept LLDP on this port |
| `lldp transmit` | R, S | có | Send LLDP on this port |
| `mdix auto` | R, S | có | Detect the cable type and swap pairs automatically (default) |
| `mls qos trust` | S | có | Stop trusting markings on this port |
| `mls qos trust <what>` | S |  | dscp \| cos: keep the marking that arrives on this port: dscp, cos |
| `mtu` | R, S | có | Default MTU (1500) |
| `mtu <bytes>` | R, S |  | Set the interface Maximum Transmission Unit |
| `power inline <mode>` | S |  | Inline power (PoE) configuration: auto, never |
| `service-policy <direction> <name>` | R | có | input \| output <policy-map> |
| `shutdown` | R, S | có | Shut down the interface |
| `spanning-tree bpduguard` | S | có | Use the global BPDU guard default |
| `spanning-tree bpduguard <state>` | S |  | enable \| disable: err-disable the port if a BPDU arrives: enable, disable |
| `spanning-tree cost` | S | có | Cost from the link speed |
| `spanning-tree cost <n>` | S |  | Port path cost |
| `spanning-tree guard` | S | có | Remove root guard |
| `spanning-tree guard <kind>` | S |  | root \| none: block the port if it would lead to a new root: root, none |
| `spanning-tree guard root` | S | có | Remove root guard |
| `spanning-tree port-priority` | S | có | Default port priority (128) |
| `spanning-tree port-priority <n>` | S |  | Port priority (0-240, in steps of 16) |
| `spanning-tree portfast` | S | có | Edge port: forward at once, for hosts only |
| `spanning-tree portfast disable` | S |  | Never an edge port, even with portfast default |
| `spanning-tree portfast edge` | S |  | Edge port (newer IOS syntax) |
| `speed` | R, S | có | Back to auto |
| `speed <value>` | R, S |  | 10 \| 100 \| 1000 \| auto: port speed in Mbps: 10, 100, 1000, auto |
| `standby <args...>` | R | có | [group] ip <vip> \| priority <n> \| preempt \| track <if> [decrement n] \| version 1\|2 |
| `storm-control <args...>` | S | có | Remove a storm-control threshold or action |
| `storm-control <class> level <args...>` | S |  | broadcast\|multicast\|unicast level <rising %> [falling %] \| level pps <rising> [falling] |
| `storm-control action <action>` | S |  | shutdown \| trap (the default only drops the excess): shutdown, trap |
| `switchport access vlan` | S | có | Back to VLAN 1 |
| `switchport access vlan <id>` | S | có | Set the access VLAN |
| `switchport mode <mode>` | S |  | access \| trunk: access, trunk |
| `switchport nonegotiate` | S | có | Device will not engage in negotiation protocol (DTP) on this interface |
| `switchport port-security` | S | có | Enable port security |
| `switchport port-security mac-address <mac>` | S | có | A static secure address (H.H.H) |
| `switchport port-security mac-address sticky` | S | có | Keep learned addresses in the running config |
| `switchport port-security mac-address sticky <mac>` | S |  | A sticky address (as saved in the config) |
| `switchport port-security maximum` | S | có | Back to one address |
| `switchport port-security maximum <n>` | S |  | Secure MAC addresses allowed (default 1) |
| `switchport port-security violation` | S | có | Back to shutdown |
| `switchport port-security violation <mode>` | S |  | shutdown \| restrict \| protect: shutdown, restrict, protect |
| `switchport trunk allowed vlan` | S | có | Allow every VLAN |
| `switchport trunk allowed vlan <list>` | S | có | Set allowed VLANs (e.g. 10,20-30 \| all \| none) |
| `switchport trunk allowed vlan add <list>` | S |  | Add VLANs to the allowed list |
| `switchport trunk allowed vlan remove <list>` | S |  | Remove VLANs from the allowed list |
| `switchport trunk encapsulation <type>` | S |  | Trunking encapsulation when interface is in trunking mode: dot1q, negotiate |
| `switchport trunk native vlan` | S | có | Back to VLAN 1 |
| `switchport trunk native vlan <id>` | S | có | Set the native VLAN |
| `switchport voice vlan` | S | có | Remove the voice VLAN |
| `switchport voice vlan <vlan>` | S |  | Voice VLAN for an attached IP phone |
| `udld port` | R, S | có | Enable UDLD on this port |
| `vrrp <args...>` | R | có | <group> ip <vip> \| priority <n> \| preempt \| description <text> |

## Cấu hình chung

| Lệnh | Thiết bị | `no` | Tác dụng |
|---|---|---|---|
| `aaa accounting exec <list>` | R, S | có | Stop EXEC accounting |
| `aaa accounting exec <list> <mode> <methods...>` | R, S |  | start-stop\|stop-only group <group>: record EXEC sessions |
| `aaa authentication login <list>` | R, S | có | Delete a login method list |
| `aaa authentication login <list> <methods...>` | R, S |  | default\|<name> then group radius\|tacacs+\|<group>, local, line, enable, none |
| `aaa authorization console` | R, S | có | Apply EXEC authorization on the console too |
| `aaa authorization exec <list>` | R, S | có | Delete an authorization list |
| `aaa authorization exec <list> <methods...>` | R, S |  | Where the EXEC privilege level comes from |
| `aaa group server <protocol> <name>` | R, S | có | radius\|tacacs+ <name>: a named list of servers |
| `aaa new-model` | R, S | có | Enable AAA (method lists for login, authorization and accounting) |
| `aaa session-id <type>` | R, S |  | common \| unique: common, unique |
| `access-list <number>` | R | có | Delete a numbered ACL |
| `access-list <number> <entry...>` | R | có | Numbered ACL entry: permit\|deny\|remark ... |
| `archive` | R, S | có | Archive the configuration (path, maximum, write-memory, time-period, log config) |
| `arp access-list <name>` | S | có | Define an ARP ACL (IP-to-MAC pairs for static hosts) |
| `banner exec` | R, S | có | Remove the EXEC banner |
| `banner exec <text...>` | R, S |  | Set EXEC process creation banner |
| `banner login` | R, S | có | Remove the login banner |
| `banner login <text...>` | R, S |  | Set login banner |
| `banner motd` | R, S | có | Remove the MOTD banner |
| `banner motd <text...>` | R, S |  | Set Message of the Day banner |
| `boot system` | R, S | có | Boot the first image in flash |
| `boot system <file>` | R, S |  | flash:<file>: the system image to boot |
| `boot system flash <file>` | R, S |  | The system image to boot from flash |
| `cdp run` | R, S | có | Enable CDP (on by default) |
| `class-map <args...>` | R | có | Delete a class map |
| `class-map <name>` | R |  | Create a class map (match-all) |
| `class-map match-all <name>` | R |  | Every match line must match |
| `class-map match-any <name>` | R |  | Any match line may match |
| `clock timezone` | R, S | có | Back to UTC |
| `clock timezone <name> <hours>` | R, S |  | Time zone name and offset from UTC |
| `clock timezone <name> <hours> <minutes>` | R, S |  | Time zone name and offset from UTC |
| `config-register <value>` | R, S |  | 0x2102 loads the startup-config, 0x2142 ignores it (password recovery) |
| `crypto key generate rsa` | R, S |  | Generate RSA keys (turns on SSH) |
| `crypto key generate rsa general-keys modulus <bits>` | R, S |  | Generate RSA keys of this size |
| `crypto key generate rsa modulus <bits>` | R, S |  | Generate RSA keys of this size |
| `crypto key zeroize rsa` | R, S |  | Delete the RSA keys (turns off SSH) |
| `enable password` | R, S | có | Remove the enable password |
| `enable password <password...>` | R, S |  | Clear-text password for privileged EXEC |
| `enable secret` | R, S | có | Remove the enable secret |
| `enable secret <password...>` | R, S |  | Hashed password for privileged EXEC |
| `enable secret <rest...>` | R, S | có | Remove the enable secret |
| `ephone <tag>` | R |  | Phone definition |
| `ephone-dn <tag>` | R |  | Directory number |
| `errdisable recovery cause <cause>` | S | có | Recover on a timer: arp-inspection \| bpduguard \| channel-misconfig \| dhcp-rate-limit \| link-flap \| psecure-violation \| storm-control \| all |
| `errdisable recovery interval` | S | có | Back to 300 seconds |
| `errdisable recovery interval <seconds>` | S |  | Seconds before recovery (30-86400, default 300) |
| `hostname` | R, S | có | Back to the default name |
| `hostname <name>` | R, S |  | Set system name |
| `ip access-list <type> <name>` | R | có | standard \| extended <name or number> |
| `ip arp inspection filter <acl> vlan <list>` | S | có | Check ARP against an ARP ACL first |
| `ip arp inspection filter <acl> vlan <list> static` | S |  | Check ARP against the ARP ACL only (implicit deny) |
| `ip arp inspection validate` | S | có | Turn off the extra validation checks |
| `ip arp inspection validate <checks...>` | S | có | src-mac \| dst-mac \| ip (all in one command: each one replaces the last) |
| `ip arp inspection vlan <list>` | S | có | Inspect ARP in these VLANs |
| `ip default-gateway` | S | có | Remove the default gateway |
| `ip default-gateway <ip>` | S |  | Default gateway when not routing |
| `ip dhcp excluded-address <low...>` | R | có | Remove an excluded range |
| `ip dhcp excluded-address <low>` | R |  | Never lease this address |
| `ip dhcp excluded-address <low> <high>` | R |  | Never lease addresses in this range |
| `ip dhcp pool <name>` | R | có | Create or edit a DHCP pool |
| `ip dhcp relay information trust-all` | R | có | Accept DHCP option 82 on every interface |
| `ip dhcp snooping` | S | có | Enable DHCP snooping globally |
| `ip dhcp snooping information option` | S | có | Insert option 82 into client requests (default) |
| `ip dhcp snooping vlan <list>` | S | có | Snoop DHCP in these VLANs |
| `ip dns server` | R, S | có | Answer DNS queries from the host table, forwarding the rest |
| `ip domain lookup` | R, S | có | Enable DNS name lookup (on by default) |
| `ip domain name` | R, S | có | Remove the domain name |
| `ip domain name <name>` | R, S |  | Default domain name (needed for RSA keys) |
| `ip domain-lookup` | R, S | có | Enable DNS name lookup (on by default) |
| `ip domain-name` | R, S | có | Remove the domain name |
| `ip domain-name <name>` | R, S |  | Default domain name (needed for RSA keys) |
| `ip ftp password` | R, S | có | Remove the FTP password |
| `ip ftp password <password>` | R, S |  | Password for FTP copies |
| `ip ftp username` | R, S | có | Use anonymous FTP |
| `ip ftp username <name>` | R, S |  | User name for FTP copies |
| `ip host <name...>` | R, S | có | Remove a static host entry |
| `ip host <name> <addresses...>` | R, S |  | Static name-to-address mapping (up to 8 addresses) |
| `ip http authentication` | R, S | có | Back to the enable password |
| `ip http authentication local` | R, S |  | Check web and API logins against the local users |
| `ip http secure-server` | R, S | có | Run the HTTPS server (TCP 443), needed for RESTCONF |
| `ip http server` | R, S | có | Run the HTTP server (TCP 80) |
| `ip name-server` | R, S | có | Remove every name server |
| `ip name-server <servers...>` | R, S | có | DNS servers to ask (up to 6) |
| `ip nat <rest...>` | R | có | inside source static\|list ... \| pool <name> <start> <end> netmask <mask> |
| `ip routing` | S | có | Enable IP routing (Layer 3 switch) |
| `ip source binding <mac> vlan <id> <ip> interface <name...>` | S | có | A static binding for a host with a fixed address |
| `ip ssh version` | R, S | có | Accept both SSH versions (1.99) |
| `ip ssh version <n>` | R, S |  | 1 \| 2 |
| `ip tcp synwait-time` | R, S | có | Back to 30 seconds |
| `ip tcp synwait-time <seconds>` | R, S |  | How long an outgoing connection waits for a SYN-ACK (5-300, default 30) |
| `ipv6 nd raguard policy <name>` | S | có | Create or edit an RA guard policy |
| `ipv6 unicast-routing` | R | có | Forward IPv6 and send router advertisements |
| `line console <n>` | R, S |  | The console port |
| `line vty <first> <last>` | R, S |  | Virtual terminal lines (telnet and SSH) |
| `lldp run` | R, S | có | Enable LLDP (off by default) |
| `logging <ip>` | R, S |  | Syslog server IP address (same as logging host) |
| `logging buffered` | R, S | có | Copy logging messages to an internal buffer |
| `logging buffered <size> <level>` | R, S |  | Buffer size and severity level |
| `logging buffered <size\|level>` | R, S |  | Buffer size (4096-2147483647) or severity level |
| `logging console` | R, S | có | Send log messages to the console |
| `logging console <level>` | R, S |  | Console logging severity level |
| `logging host <ip>` | R, S | có | Set syslog server IP address |
| `logging monitor` | R, S | có | Set terminal line (monitor) logging level |
| `logging monitor <level>` | R, S |  | Set terminal line (monitor) logging level: emergencies, alerts, critical, errors, warnings, notifications, informational, debugging |
| `logging on` | R, S | có | Enable logging to all enabled destinations |
| `logging source-interface` | R, S | có | Use the outgoing interface address |
| `logging source-interface <name...>` | R, S |  | Interface whose address syslog packets carry |
| `logging trap` | R, S | có | Reset the syslog server level |
| `logging trap <level>` | R, S |  | Set syslog server logging level: emergencies, alerts, critical, errors, warnings, notifications, informational, debugging |
| `login block-for` | R, S | có | Remove login blocking |
| `login block-for <seconds> attempts <tries> within <seconds>` | R, S |  | Block logins after repeated failures |
| `login on-failure log` | R, S | có | Log failed logins |
| `login on-success log` | R, S | có | Log successful logins |
| `mac address-table static <mac> vlan <vlan>` | S | có | Remove a static MAC address entry |
| `mac address-table static <mac> vlan <vlan> interface <name...>` | S |  | Static MAC address entry |
| `mls qos` | S | có | Enable QoS (untrusted ports then reset DSCP to 0) |
| `monitor session <id>` | S | có | Remove a SPAN session |
| `monitor session <id> destination interface <name>` | S | có | SPAN destination interface |
| `monitor session <id> source interface <name>` | S | có | SPAN source interface |
| `monitor session <id> source interface <name> <direction>` | S | có | SPAN source interface and direction |
| `netconf-yang` | R, S | có | Enable NETCONF over SSH on TCP 830 (logins need aaa new-model) |
| `ntp master` | R, S | có | Serve this clock as the reference (stratum 8) |
| `ntp master <stratum>` | R, S |  | Serve this clock as the reference at this stratum |
| `ntp server <ip>` | R, S | có | Synchronize the clock from this server |
| `policy-map <name>` | R | có | Create or edit a policy map |
| `radius server <name>` | R, S | có | Define a RADIUS server |
| `radius-server host <ip>` | R, S | có | Legacy RADIUS server definition |
| `radius-server host <ip> <options...>` | R, S |  | [auth-port n] [acct-port n] [key secret] |
| `radius-server key <secret...>` | R, S |  | Shared secret for RADIUS servers without their own |
| `restconf` | R, S | có | Enable the RESTCONF API (needs ip http secure-server) |
| `security passwords min-length` | R, S | có | Remove minimum password length |
| `security passwords min-length <length>` | R, S |  | Minimum length of passwords |
| `service password-encryption` | R, S | có | Hide clear-text passwords (type 7) |
| `service sequence-numbers` | R, S | có | Stamp logger messages with a sequence number |
| `service timestamps` | R, S | có | Timestamp debug/log messages |
| `service timestamps debug` | R, S | có | Timestamp debug messages |
| `service timestamps debug <args...>` | R, S |  | uptime \| datetime [msec] [localtime] [show-timezone]: datetime, uptime |
| `service timestamps log` | R, S | có | Timestamp log messages |
| `service timestamps log <args...>` | R, S |  | uptime \| datetime [msec] [localtime] [show-timezone]: datetime, uptime |
| `snmp-server` | R, S | có | Turn the SNMP agent off and clear its settings |
| `snmp-server community <name>` | R, S | có | Read-only community string (v1/v2c) |
| `snmp-server community <name> <access...>` | R, S |  | RO\|RW [acl]: community string and what it may do |
| `snmp-server contact` | R, S | có | Clear sysContact |
| `snmp-server contact <text...>` | R, S |  | sysContact |
| `snmp-server enable traps` | R, S | có | Send traps (linkUp and linkDown) to the trap hosts |
| `snmp-server enable traps <types...>` | R, S | có | snmp linkdown linkup ... |
| `snmp-server group <name> v3` | R, S | có | Delete a v3 group |
| `snmp-server group <name> v3 <level>` | R, S |  | SNMPv3 group: noauth \| auth \| priv: noauth, auth, priv |
| `snmp-server group <name> v3 <level> <views...>` | R, S |  | [read <view>] [write <view>] |
| `snmp-server host <ip>` | R, S | có | Stop sending traps to this host |
| `snmp-server host <ip> <options...>` | R, S | có | [traps] [version 1\|2c\|3 noauth\|auth\|priv] <community\|user> |
| `snmp-server location` | R, S | có | Clear sysLocation |
| `snmp-server location <text...>` | R, S |  | sysLocation |
| `snmp-server user <name> <group> v3` | R, S | có | SNMPv3 user without authentication |
| `snmp-server user <name> <group> v3 <security...>` | R, S |  | auth md5\|sha <password> [priv des\|aes 128 <password>] |
| `spanning-tree mode <mode>` | S |  | pvst \| rapid-pvst: pvst, rapid-pvst |
| `spanning-tree portfast bpduguard default` | S | có | BPDU guard on every PortFast port |
| `spanning-tree portfast default` | S | có | PortFast on every access port |
| `spanning-tree vlan <list>` | S | có | Enable spanning tree on VLANs |
| `spanning-tree vlan <list> priority` | S | có | Back to the default priority |
| `spanning-tree vlan <list> priority <n>` | S |  | Bridge priority (0-61440, in steps of 4096) |
| `spanning-tree vlan <list> root <which>` | S |  | primary \| secondary: primary, secondary |
| `tacacs server <name>` | R, S | có | Define a TACACS+ server |
| `tacacs-server host <ip>` | R, S | có | Legacy TACACS+ server definition |
| `tacacs-server host <ip> <options...>` | R, S |  | [key secret] |
| `tacacs-server key <secret...>` | R, S |  | Shared secret for TACACS+ servers without their own |
| `telephony-service` | R |  | Configure CME |
| `udld enable` | R, S | có | Enable UDLD on fiber-optic ports |
| `username <name>` | R, S | có | Delete a local user |
| `username <name> <rest...>` | R, S |  | <name> [privilege <0-15>] secret\|password <password> |
| `vlan <id>` | S | có | Create or modify a VLAN |
| `vtp domain <name>` | S |  | Set the name of the VTP administrative domain |
| `vtp mode <mode>` | S |  | Configure VTP device mode: server, client, transparent, off |
| `vtp password <password>` | S |  | Set the password for the VTP administrative domain |
| `vtp version <version>` | S |  | Set the administrative domain VTP version |

## Các chế độ con khác

| Lệnh | Thiết bị | `no` | Tác dụng |
|---|---|---|---|
| `<entry...>` | R, S | có | <seq> \| <entry>: delete an entry |
| `<seq> <entry...>` | R, S |  | Insert an entry at a sequence number |
| `access-class <acl> in` | R, S | có | Filter incoming VTY connections with an IP access list |
| `address ipv4 <ip>` | R, S |  | The server address |
| `address ipv4 <ip> auth-port <port> acct-port <port>` | R, S |  | The server address and its RADIUS ports |
| `authorization exec` | R, S | có | Back to the default authorization list |
| `authorization exec <list>` | R, S |  | Use this AAA method list for EXEC authorization |
| `auto assign <first> to <last>` | R |  | Assign free DNs |
| `bandwidth` | R | có | Remove the bandwidth guarantee |
| `bandwidth <args...>` | R |  | <kbps> \| percent <n> \| remaining percent <n>: guaranteed share (CBWFQ) |
| `button <mapping>` | R |  | Line 1:DN |
| `class <name>` | R | có | Actions for a class map (or class-default) |
| `create cnf-files` | R |  | Serve SEP device profiles |
| `default-router` | R | có | Remove the default gateway |
| `default-router <ip>` | R |  | Default gateway handed to clients |
| `deny <entry...>` | R, S | có | ip host <ip> mac host <mac> |
| `device-role <role>` | S |  | host (drop RAs, the default) \| router (allow RAs): host, router |
| `dns-server <ip>` | R |  | DNS server handed to clients |
| `domain-name <name>` | R |  | DNS domain handed to clients |
| `exec-timeout` | R, S | có | Back to 10 minutes |
| `exec-timeout <minutes>` | R, S |  | Log idle sessions out |
| `exec-timeout <minutes> <seconds>` | R, S | có | Log idle sessions out |
| `fair-queue` | R | có | Flow-based fair queuing |
| `hidekeys` | R, S | có | Log passwords and keys as ***** |
| `ip source-address <address> port 2000` | R |  | SCCP source address |
| `key` | R, S | có | Remove the shared secret |
| `key <secret...>` | R, S |  | Shared secret (must match the server) |
| `lease <days>` | R |  | Lease time in days |
| `log config` | R, S | có | Configuration change logger |
| `logging enable` | R, S | có | Record every configuration command |
| `logging size <entries>` | R, S |  | Commands kept (1-1000, default 100) |
| `logging synchronous` | R, S | có | Do not let log messages break up typing |
| `login` | R, S | có | Ask for the line password |
| `login authentication` | R, S | có | Back to the default method list |
| `login authentication <list>` | R, S |  | Use this AAA method list for logins on the line |
| `login local` | R, S | có | Ask for a username and password from the local user database |
| `mac-address <mac>` | R |  | Phone MAC |
| `match <args...>` | R, S | có | dscp <values> \| ip precedence <values> \| access-group [name] <acl> \| protocol <name> \| any |
| `max-dn <count>` | R |  | Directory capacity |
| `max-ephones <count>` | R |  | Phone capacity |
| `maximum` | R, S | có | Keep the default of 10 |
| `maximum <count>` | R, S |  | Archives kept on flash (1-14); the oldest is overwritten |
| `name <name>` | R, S |  | Name the VLAN |
| `name <text...>` | R |  | Display name |
| `network <ip> <mask>` | R |  | Subnet this pool leases from |
| `notify syslog` | R, S | có | Also send each command to syslog |
| `notify syslog contenttype plaintext` | R, S |  | Also send each command to syslog |
| `number <digits>` | R |  | Extension |
| `option 150` | R | có | Remove phone TFTP server |
| `option 150 ip <address>` | R |  | Phone TFTP server |
| `option 43` | R | có | Remove option 43 |
| `option 43 hex <hex>` | R |  | Vendor option 43: controller addresses for lightweight APs (f104 + the WLC IP in hex) |
| `password` | R, S | có | Remove the line password |
| `password <password...>` | R, S |  | Line password (used by `login`) |
| `path` | R, S | có | Stop archiving |
| `path <url>` | R, S |  | flash:$h-config \| tftp://<ip>/$h-config ($h hostname, $t time) |
| `permit <entry...>` | R, S | có | ip host <ip> mac host <mac> |
| `police` | R | có | Remove the policer |
| `police <args...>` | R | có | [cir] <bps> [conform-action transmit] [exceed-action drop \| transmit \| set-dscp-transmit <dscp>] |
| `priority` | R | có | Remove the priority queue |
| `priority <args...>` | R |  | <kbps> \| percent <n>: low-latency queue (LLQ) |
| `queue-limit` | R | có | Back to 64 packets |
| `queue-limit <args...>` | R | có | Back to 64 packets |
| `queue-limit <packets>` | R |  | Class queue depth in packets before tail drop (default 64) |
| `queue-limit <packets> packets` | R |  | Class queue depth in packets |
| `random-detect` | R | có | WRED by IP precedence |
| `random-detect dscp <value> <min> <max>` | R |  | Thresholds in packets for one DSCP |
| `random-detect dscp <value> <min> <max> <denominator>` | R |  | Thresholds and mark probability denominator |
| `random-detect dscp-based` | R |  | WRED by DSCP (AFx3 drops before AFx1) |
| `random-detect precedence <value> <min> <max>` | R |  | Thresholds in packets for one precedence |
| `random-detect precedence <value> <min> <max> <denominator>` | R |  | Thresholds and mark probability denominator |
| `random-detect precedence-based` | R |  | WRED by IP precedence |
| `remark <text...>` | R, S |  | Add a comment |
| `server name <name>` | R, S | có | Add a server (by name) to this group |
| `service-policy <name>` | R | có | Child policy: queue inside this class (hierarchical QoS under a shaper) |
| `set <args...>` | R | có | Stop marking |
| `set dscp <value>` | R |  | Mark the class: ef \| af11-af43 \| cs1-cs7 \| default \| 0-63 |
| `set ip dscp <value>` | R |  | Mark the class with a DSCP |
| `set ip precedence <value>` | R |  | Mark the class with an IP precedence (0-7) |
| `shape average <args...>` | R | có | Remove shaping |
| `shape average <bps>` | R |  | Shape the class to an average rate |
| `time-period` | R, S | có | Stop periodic archives |
| `time-period <minutes>` | R, S |  | Archive every so many minutes (1-525600) |
| `transport input <list...>` | R, S |  | ssh \| telnet \| all \| none: ssh, telnet, all, none |
| `type <model>` | R |  | Handset model |
| `write-memory` | R, S | có | Archive every time the configuration is saved |
