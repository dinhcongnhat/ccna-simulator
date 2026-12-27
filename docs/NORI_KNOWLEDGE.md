# What Nori knows besides networking theory

Read by the server only (`NoriKnowledge`), never sent to a browser. Each section starts with `## name | words`: the
words (a regular expression, case ignored) decide when a question gets the section. Sections named `site-…` are about
OneNetLab itself, the others are how faults of a topic are found.

## site-map | \b(onenetlab|trang (này|web)|website|this site|ở đâu|where (is|are|do|can)|menu|tính năng|features?|hướng dẫn sử dụng|cách dùng|how (do|to) .*(use|site)|bắt đầu (từ đâu|học)|where .*start)\b
Pages of OneNetLab (Vietnamese name / English name):
- Lộ trình CCNA / CCNA path: 8 stages from the CLI to automation, each with graded labs. The place to start for a beginner.
- Giáo trình / Textbooks: chapters in three terms, in Vietnamese and English, with a console beside the book. Needs a sign-in to read.
- Kho Lab / Labs: ready-made labs with a task, a diagram, a command line and automatic grading; guided, troubleshooting and challenge.
- Câu hỏi / Questions: practice by topic, every question explained; wrong ones can be done again. PBQ: matching, ordering, reading output, configuring.
- Thi thử / Practice exam: timed, weighted by the exam domains. Results by domain and an explanation of every question afterwards.
- Mô phỏng / Sandbox: an empty canvas for a network of one's own. Lab của tôi / My Lab: labs a signed-in user keeps.
- Trung tâm dữ liệu / Data center: a 3D server room with racks, desks, cables and PuTTY.
The header changes the language (Vietnamese, English) and the light or dark theme at any time.

## site-sandbox | sandbox|mô phỏng|canvas|sơ đồ|kéo thả|thêm thiết bị|add (a )?device|nối (cáp|dây)|cable tool|xóa thiết bị|chuột phải|right.click|xuất json|export|import|nhập json
Sandbox and diagrams:
- Add devices from "Thêm thiết bị / Add device" (network devices and end devices), then use "Cáp / Cable": pick a cable, click the first device and its port, then the second. "Mọi cáp / All cables" shows every kind.
- A click selects a device; opening it shows its console (CLI) and "Cấu hình / Configuration" with forms for the common settings. PCs, servers, printers, phones, cameras and wireless controllers have windows of their own.
- A computer has a desktop with a command prompt, a browser, PuTTY and its IP settings. "Xin IP từ DHCP" asks a DHCP server for an address.
- "Bắt gói tin / Capture" lists every frame that crossed a cable; a filter such as `icmp` or `arp` narrows it, a click opens the layers of a packet.
- Notes, coloured areas and shapes can be put on the diagram. The diagram can be exported and imported as a JSON file.
- The configuration is live at once. On a real device `write memory` is needed to survive a restart; here a device that is reloaded also starts from its startup-config.

## site-lab | kho lab|bài lab|\blabs?\b|chấm (điểm|bài)|kiểm tra bài làm|check my work|objective|mục tiêu|gợi ý|làm lại lab|reset lab
Labs:
- Left or beside the diagram is the task with its objectives. State objectives (VLANs, neighbors, addresses) are graded while typing; pings are tested with "Kiểm tra bài làm / Check my work".
- An objective that stays open says what the grader saw. "Xem gợi ý / Show hint" gives a hint for one objective.
- The grader reads the state of the devices, not the text typed: any configuration that has the right effect passes. Names, addresses and ports of the task have to be kept.
- Troubleshooting labs start broken: find the fault first, change as little as possible.

## site-mylab | lab của tôi|my ?labs?|lưu (lab|bài|sơ đồ)|save (a |my )?(lab|version)|phiên bản|versions?|khôi phục|restore|nhân bản|duplicate
My Lab:
- For signed-in users: labs of their own, saved while they work, with every version kept. "Lịch sử / History" restores an old version; "Lưu phiên bản / Save version" keeps one with a note.
- A new lab starts from an empty canvas, a template, the current sandbox, a catalogue lab or a JSON file (at most 16 MB). Labs are private: only the owner sees them.
- Objectives can be added so that a lab grades itself.
- Large examples are among the templates: a head office, three branches with BGP, two Internet lines with VPN, a firewall pair, an OSPF and MPLS network.

## site-exam | thi thử|kỳ thi|đề thi|practice exam|mock exam|nộp bài|điểm (thi|số)|pbq|passing score|thời gian thi|bao nhiêu câu
Exams:
- Quick 20 questions, half exam 50, full exam 100, with 72 seconds a question; a number of questions can be chosen too. There are also exams on the server that mix questions with CLI labs, some of them forward only (no way back to an earlier item).
- Nori is off while an exam is running. Afterwards the review shows every question with its explanation, and Nori can explain it.
- History keeps the attempts and the score by domain; "Làm lại đề này" repeats the same questions.

## site-books | giáo trình|sách|textbook|chapter|chương|dấu trang|bookmark|lật trang|đọc
Textbooks: three terms (network foundations; switching, routing and wireless; enterprise, security and automation), in Vietnamese and English. The reader has contents, search in the book, bookmarks (kept in this browser), one or two pages, scrolling or flipping, zoom and a background for the eyes. "Mở console" puts a device beside the page to try its commands on.

## site-room | 3d|phòng (máy|server)|data ?cent(er|re)|tủ rack|\brack\b|lắp (vào|thiết bị)|patch panel|console cable|cáp console|putty|\bpdu\b|nguồn|power (on|off)|khe u|\bu slot
Data center room:
- Devices are mounted in racks (42U) or stand on a desk; drag them to a free U slot, or use the menu of a device (right click or ⋯): power, move up or down, duplicate, enlarge ports, unmount.
- Cables: drag from port to port, or use the cable button, pick a cable, then two ports. Fiber needs matching optics in both ports. Port lights: green carries traffic, amber is blocked by STP, err-disabled or patched at one end only, dark is down or shut.
- To configure a new device like in real life: plug the console cable of the desk computer into its console port and open PuTTY (serial, 9600). A device without power shows nothing: check its power first.
- Undo and redo are in the bar of the room. Views: 3D, the front and rear of a rack in 2D, and the logical diagram. If 3D is slow, use "Đồ họa nhẹ / Low quality" or the 2D view.

## site-account | tài khoản|account|đăng (nhập|ký|xuất)|sign (in|up|out)|mật khẩu|password.*(site|account|quên)|quên mật khẩu|forgot|xóa tài khoản|tiến độ|progress
Account: sign in with email or Google to read the textbooks, keep labs, progress and exam history on every computer. A forgotten password is reset by an email link on the sign-in page. The account page changes the name and the password. Without an account, labs, questions and the sandbox work and progress stays in this browser.

## site-nori | nori|\bai\b.*(giới hạn|lượt|limit|key)|lượt (hỏi|miễn phí)|free (turns|questions)|api key
Nori: a number of free questions a day for signed-in users; it starts again at midnight in Vietnam. With an API key of their own (settings of the Nori panel) people ask without that limit; the key stays in their browser. Nori sees what is on the page: the network, the question, the page of the book. Nori tries commands on a copy of the network and never changes the learner's own.

## site-contact | liên hệ|contact|hỗ trợ|support|góp ý|feedback|báo lỗi|report (a )?(bug|problem)|(ai|người) .*(làm|phát triển|tạo|viết) .*(trang|web|onenetlab)|who .*(made|makes|built|develops?|created|owns?) .*(site|website|onenetlab)|tác giả|author
Contact: OneNetLab is developed by Công Nhất. Questions, feedback and reports of problems go to congnhat@onenetlab.com; the address and a link to the author are at the bottom of the home page.

## method | tìm (lỗi|chỗ sai)|troubleshoot|không (ping|kết nối|vào|thông|chạy)|sai ở đâu|lỗi|cannot|can't|does not|doesn't|fails?\b
Finding a fault in any network:
- Divide: does the host reach itself, its gateway, the far gateway, the far host? The first step that fails holds the fault. Same VLAN works but not the next subnet: gateway or routing. One host fails and its neighbors do not: that host or its port. A whole VLAN fails: the trunk, the SVI or the VLAN itself.
- Follow the packet both ways. A request that arrives and a reply that does not is a missing route back, a wrong gateway at the far host, an ACL inbound on the far side, or NAT.
- "no route" names the router that lacks it, not the culprit: find who should have advertised or configured it (neighbor down, network statement missing, redistribution, wrong area, wrong next hop).
- No ARP answer: the two are not in the same VLAN and subnet, a cable or port between them is down, or the address does not exist.
- An interface that owns the network but is shut takes its route away everywhere: look for shut SVIs, subinterfaces and loopbacks when a route is missing.
- After each fix measure again: a second fault often hides behind the first. Unrelated oddities that break nothing are mentioned in one line, not repaired silently.

## vlan-trunk | vlan|trunk|802\.1q|native|access port|router.on.a.stick|dot1q|\bsvi\b
VLANs and trunks: the VLAN must exist on every switch on the way, the access port must be in it, and every trunk between must allow it at both ends. An SVI is up only when its VLAN exists and has a port that is up, and it is not shut. Router on a stick: the switch port is a trunk, each subinterface has `encapsulation dot1Q <vlan>` before its address, and the physical interface is not shut. `switchport trunk allowed vlan 20` replaces the list; `... allowed vlan add 20` extends it. A port that was made an access port keeps its trunk settings: `switchport mode trunk` alone brings them back. Check: `show vlan brief`, `show interfaces trunk`.

## stp-etherchannel | spanning|\bstp\b|root|portfast|bpdu|err-?disabled|etherchannel|port-channel|lacp|pagp|channel-group
Spanning tree and EtherChannel: a blocked port is normal in a loop; it is a fault only when the wrong switch is root. An err-disabled port needs its cause removed, then `shutdown` and `no shutdown`. EtherChannel members need the same mode, trunk list, native VLAN and speed at both ends, and modes that match (active with active or passive, desirable with desirable or auto, on with on). After a change of mode on a member, take it out with `no channel-group` and add it again. Settings of a bundle belong on the port-channel interface. Check: `show spanning-tree vlan <id>`, `show etherchannel summary` (P is bundled, s suspended, I alone).

## routing-ospf | ospf|router-id|\blsa\b|\babr\b|\basbr\b
OSPF: neighbors need the same area, subnet and mask, hello and dead timers, authentication, network type and MTU, different router IDs, and neither interface passive. The `network` statement takes a wildcard mask and must match the address of the interface. A shut or missing link shows as a missing neighbor. A default route is given out with `default-information originate`, which needs a default route of its own unless `always` is used. Check: `show ip ospf neighbor` (FULL, or 2WAY between DROTHERs), `show ip ospf interface brief`, `show ip route ospf`.

## routing-others | eigrp|\brip\b|\bbgp\b|is-?is|redistribut|static route|ip route|next.hop|default route|administrative distance|floating
Other routing: static routes are needed in both directions, and their next hop must be in a connected subnet and exist. A floating route has a higher distance. EIGRP needs the same AS and K values and matching subnets; `no auto-summary` with discontiguous networks. BGP: `remote-as` equals the AS of the peer, the peer address is reachable, loopback peers need `update-source` (and `ebgp-multihop` outside), `network` needs exactly that route in the table, inside peers need `next-hop-self` for outside routes. Redistribution needs a metric for EIGRP and RIP and `subnets` for OSPF. Check: `show ip route`, `show ip protocols`, `show ip bgp summary`.

## dhcp-dns | dhcp|169\.254|helper|snooping|\bdns\b|nslookup|tên miền|domain name
DHCP and DNS: DISCOVER is a broadcast and stays in its VLAN. A server elsewhere needs `ip helper-address` on the interface that is the gateway of the clients, a pool for that very subnet, a route back to that gateway, and free addresses outside `excluded-address`. The pool gives the gateway with `default-router`. 169.254.x.x means nobody answered. With DHCP snooping the port toward the server must be trusted on every switch on the way. A static address on the PC hides DHCP. After the repair ask again with `ipconfig /renew`. DNS: an address of the server reachable by ping, the service on, and a record for the name; `nslookup <name>`.

## nat-acl | \bnat\b|\bpat\b|overload|\bacl\b|access-list|access-group|bị chặn|denied|permit
NAT and ACLs: NAT needs `ip nat inside` on the LAN side (each subinterface or SVI), `ip nat outside` on the Internet side, and a rule whose access list permits the inside networks. Without translation the provider has no route back to private addresses: the request arrives and the reply is lost at the provider. ACLs are read from the top, the first match wins, the end denies everything. Standard lists see only the source and sit near the destination, extended ones near the source. Remember the direction (`in` is what enters the interface), wildcard masks, and that an outside interface needs `established` or inspection for replies. A new line goes before a deny with a sequence number in `ip access-list extended <name>`. An ACL that blocks what the task wants blocked is not a fault.

## fhrp-ipv6 | hsrp|vrrp|glbp|standby|virtual ip|ipv6|slaac|eui-64|link-local|router advertisement
Gateways and IPv6: HSRP, VRRP and GLBP routers need the same group and virtual address in one VLAN; two active ones do not hear each other (VLAN, trunk, ACL, authentication, version). Hosts use the virtual address as gateway. The one with the higher priority takes over only with `preempt`; `track` lowers it when the way out fails. IPv6: `ipv6 unicast-routing` on every router and layer 3 switch, an address on each interface, routes in both directions, a next hop that is link-local needs the exit interface. SLAAC needs a /64 and router advertisements.

## security-l2 | port.security|sticky|violation|arp inspection|\bdai\b|source guard|802\.1x|dot1x|storm
Layer 2 security: port security counts MAC addresses; after a violation the port is err-disabled until the wrong address is gone and the port is shut and opened. Dynamic ARP inspection checks ARP against the DHCP snooping bindings: hosts with static addresses need an ARP ACL or a trusted port, and ports between switches and to routers must be trusted. IP source guard drops addresses without a binding. 802.1X ports stay closed until the RADIUS server says yes: check the server address, the key and the user.

## firewall-vpn | firewall|tường lửa|nameif|security-level|\bdmz\b|zone|inspect|\bvpn\b|ipsec|ikev|crypto|\bgre\b|tunnel|dmvpn|nhrp
Firewalls and tunnels: a firewall interface needs `nameif`, a security level and an address. Traffic goes by itself from a higher level to a lower one; the other way needs an access list on the outside interface and, for a server, static NAT. Pings through it need `inspect icmp` or a rule for the replies. Zone-based firewalls drop between zones without a pair and a policy. A tunnel needs a reachable source and destination, not learned through the tunnel itself, matching mode, and routes through it. IPsec: the same policy, key, transform set and mirrored access lists at both ends, traffic of the VPN exempt from NAT, and it comes up with the first matching packet. Check: `show crypto isakmp sa`, `show crypto ipsec sa`.

## wireless-voice | wi-?fi|wireless|ssid|\bwlc\b|\bwlan\b|\bap\b|capwap|điện thoại|phone|voip|voice|\bqos\b
Wireless and voice: an access point joins its controller first (address in the management VLAN, a way to the controller, option 43 or the address set on it), then the WLAN must be enabled, mapped to a VLAN that the trunk to the controller carries, with the same security and key as the client. A client without an address has a DHCP fault in that VLAN. Phones need the voice VLAN on their port, power, and the address of the call manager (option 150). QoS changes only who waits when a link is full; it never makes a ping fail.

## hardware | cáp|cable|fiber|quang|\bsfp\b|module|transceiver|poe|mdix|crossover|straight|down/down|line protocol
Cables and hardware: "administratively down" is `shutdown`; "down/down" is no signal: no cable, the far end shut or without power, the wrong cable, or optics that do not match. Both ends of a fiber need the same kind of module (wavelength, single or multimode) and a fiber of that kind, within its length. Copper with auto-MDIX takes either cable; without it unlike devices use straight-through and like devices crossover. Speed and duplex must agree.

## recovery-reload | rommon|rom monitor|confreg|config-register|0x2142|0x2102|khôi phục (mật khẩu|cấu hình)|quên (mật khẩu )?enable|password recovery|startup-config|copy (run|start)|\breload\b|khởi động lại|mất cấu hình
Recovery and restarts:
- Forgotten enable secret on a router, in this order: Break during the start > `rommon 1 >`; `confreg 0x2142` (skip the startup-config), `reset`; answer `no` to the dialog; `enable`; `copy startup-config running-config` (brings the old configuration back, never leave it out); `configure terminal`, new `enable secret`, `no shutdown` on every interface that was in use (they come back shut); `config-register 0x2102`; `end`; `copy running-config startup-config`.
- At `rommon` no IOS command is taken. A configuration typed there is refused, so the block for the device begins with `confreg 0x2142` and `reset`.
- Lost after a reload: it was never saved, or the register is still 0x2142 (`show version`, last line).
