import type { ImportQuestionItem } from '@ccna-sim/contracts';

export interface AcademyLesson {
  id: string;
  chapterId: string;
  chapterTitleVi: string;
  chapterTitleEn: string;
  domainCode: '1.0' | '2.0' | '3.0' | '4.0' | '5.0';
  blueprintTag: string;
  titleVi: string;
  titleEn: string;
  durationMin: number;
  linkedLabId?: string;
  linkedDatacenter?: boolean;
  sections: {
    headingVi: string;
    headingEn: string;
    bodyVi: string;
    bodyEn: string;
    cliSnippet?: string;
  }[];
  checkQuiz: {
    questionVi: string;
    questionEn: string;
    options: { id: string; textVi: string; textEn: string }[];
    correctId: string;
    explainVi: string;
    explainEn: string;
  };
  rightsStatus: 'original-academy';
}

export const BLUEPRINT_VERSIONS = [
  { id: 'ccna-200-301-v2', label: 'CCNA 200-301 v2.0 (Configurable Blueprint)' },
  { id: 'ccna-200-301-v1.1', label: 'CCNA 200-301 v1.1 (Legacy Mapping)' },
] as const;

export const ORIGINAL_LESSONS: AcademyLesson[] = [
  {
    id: 'lesson-physical-rack-cabling',
    chapterId: 'ch-1',
    chapterTitleVi: 'Chương 1: Hạ tầng vật lý & Đấu nối tủ Rack',
    chapterTitleEn: 'Chapter 1: Physical Infrastructure & Rack Cabling',
    domainCode: '1.0',
    blueprintTag: '1.3 / 1.4',
    titleVi: 'Chuẩn tủ Rack 19-inch, Patch Panel thụ động và cáp đồng Straight/Crossover',
    titleEn: '19-inch Rack Standards, Passive Patch Panels & Copper Cabling',
    durationMin: 15,
    linkedDatacenter: true,
    sections: [
      {
        headingVi: '1. Kích thước chuẩn 19-inch và đơn vị U',
        headingEn: '1. Standard 19-inch Mounting and Rack Units (U)',
        bodyVi:
          'Tủ rack tiêu chuẩn có khoảng cách thanh ray lắp thiết bị danh định 19 inch (482.6 mm). Mỗi đơn vị chiều cao 1U tương đương 44.45 mm, đánh số tăng dần từ dưới đáy (U1) lên đỉnh tủ (ví dụ U42). Thiết bị nặng như UPS/Server thường đặt thấp; Switch và Patch Panel đặt phía trên để tối ưu luồng cáp.',
        bodyEn:
          'Standard cabinets provide nominal 19-inch (482.6 mm) mounting rails. One rack unit (1U) equals 44.45 mm, numbered bottom-up from U1 to top U42. Heavy servers/PDUs sit lower while switches and patch panels mount higher for clean horizontal cable routing.',
      },
      {
        headingVi: '2. Patch Panel thụ động không phải là Switch',
        headingEn: '2. Passive Patch Panels Are Not Switches',
        bodyVi:
          'Patch panel nối trực tiếp cổng mặt trước (front) với cổng mặt sau (rear) theo cặp 1-1 hoàn toàn thụ động về điện. Nó không có địa chỉ MAC, không học bảng MAC, không chạy STP và không tạo thêm hop Layer 2/3. Chỉ khi cả dây mặt trước và dây mặt sau được cắm đủ vào hai thiết bị mạng đang bật nguồn thì đường liên kết vật lý mới thông suốt.',
        bodyEn:
          'A patch panel passively pairs each front RJ45 jack 1-to-1 with a rear punch-down/jack port. It has no MAC address, runs no STP, and introduces zero L2/L3 hops. An active Ethernet link forms only when both front and rear segments complete a continuous valid path between two active interfaces.',
        cliSnippet: `SW1# show interfaces status
SW1# show interfaces GigabitEthernet0/1
! Kiểm tra Auto-MDIX khi dùng cáp thẳng/chéo:
SW1(config-if)# mdix auto`,
      },
    ],
    checkQuiz: {
      questionVi: 'Khi rút dây cáp mặt sau nối từ Patch Panel PP1 đến Router R1, điều gì xảy ra với liên kết giữa SW1 và R1?',
      questionEn: 'When unplugging the rear cable from Patch Panel PP1 to Router R1, what happens to the SW1–R1 link?',
      options: [
        { id: 'a', textVi: 'Liên kết vẫn up vì dây mặt trước từ SW1 đến PP1 vẫn còn cắm.', textEn: 'Link stays up because SW1 to PP1 front cord is still plugged.' },
        { id: 'b', textVi: 'Đường vật lý bị đứt, cả hai interface SW1 và R1 chuyển xuống down và mất kết nối end-to-end.', textEn: 'Physical path breaks, both SW1 and R1 interfaces drop to down, and end-to-end traffic fails.' },
        { id: 'c', textVi: 'Patch Panel tự định tuyến gói tin sang cổng khác.', textEn: 'The patch panel reroutes packets to another port.' },
      ],
      correctId: 'b',
      explainVi: 'Patch panel chỉ là thiết bị đấu nối thụ động 1-1. Rút bất kỳ đoạn cáp nào trên chuỗi đều làm mất thông mạch vật lý end-to-end.',
      explainEn: 'A patch panel is purely passive 1-to-1 copper pass-through; unplugging any segment breaks end-to-end continuity.',
    },
    rightsStatus: 'original-academy',
  },
  {
    id: 'lesson-vlan-roas',
    chapterId: 'ch-2',
    chapterTitleVi: 'Chương 2: VLAN, 802.1Q Trunk và Inter-VLAN Routing',
    chapterTitleEn: 'Chapter 2: VLANs, 802.1Q Trunking & Inter-VLAN Routing',
    domainCode: '2.0',
    blueprintTag: '2.1 / 2.2',
    titleVi: 'Phân tách Broadcast Domain bằng VLAN và định tuyến Router-on-a-Stick',
    titleEn: 'Segmenting Broadcast Domains with VLANs & Router-on-a-Stick',
    durationMin: 20,
    linkedLabId: 'router-on-a-stick',
    linkedDatacenter: true,
    sections: [
      {
        headingVi: '1. Access Port vs 802.1Q Trunk Port',
        headingEn: '1. Access Ports vs 802.1Q Trunk Ports',
        bodyVi:
          'Cổng Access chỉ thuộc một VLAN duy nhất cho thiết bị đầu cuối (PC/Printer). Cổng Trunk sử dụng gắn thẻ IEEE 802.1Q (4 byte tag) để mang đồng thời nhiều VLAN trên một liên kết vật lý duy nhất giữa Switch–Switch hoặc Switch–Router.',
        bodyEn:
          'An access port belongs to a single VLAN for end hosts. An IEEE 802.1Q trunk carries multiple VLANs over one physical cable by inserting a 4-byte VLAN tag (except for the untagged native VLAN).',
        cliSnippet: `SW1(config)# vlan 10
SW1(config-vlan)# name SALES
SW1(config)# vlan 20
SW1(config-vlan)# name ENG
SW1(config)# interface GigabitEthernet0/1
SW1(config-if)# switchport mode trunk
SW1(config-if)# switchport trunk allowed vlan 10,20
SW1(config)# interface GigabitEthernet0/2
SW1(config-if)# switchport mode access
SW1(config-if)# switchport access vlan 10`,
      },
      {
        headingVi: '2. Sub-interface 802.1Q trên Router (Router-on-a-Stick)',
        headingEn: '2. Router 802.1Q Sub-interfaces (Router-on-a-Stick)',
        bodyVi:
          'Trên Router, cổng vật lý phải được bật (`no shutdown`), sau đó tạo từng sub-interface (ví dụ `Gi0/0.10`, `Gi0/0.20`), khai báo `encapsulation dot1Q <vlan>` trước khi gán địa chỉ IP làm Default Gateway cho từng VLAN.',
        bodyEn:
          'On the router, enable the parent physical interface with `no shutdown`, then create logical sub-interfaces (e.g. `Gi0/0.10`, `Gi0/0.20`), bind each with `encapsulation dot1Q <vlan>`, and assign the subnet default gateway IP.',
        cliSnippet: `R1(config)# interface GigabitEthernet0/0
R1(config-if)# no shutdown
R1(config)# interface GigabitEthernet0/0.10
R1(config-subif)# encapsulation dot1Q 10
R1(config-subif)# ip address 192.168.10.1 255.255.255.0
R1(config)# interface GigabitEthernet0/0.20
R1(config-subif)# encapsulation dot1Q 20
R1(config-subif)# ip address 192.168.20.1 255.255.255.0`,
      },
    ],
    checkQuiz: {
      questionVi: 'Lỗi phổ biến nhất khiến toàn bộ sub-interface Gi0/0.10 và Gi0/0.20 đều ở trạng thái down/down là gì?',
      questionEn: 'What is the most common reason all sub-interfaces Gi0/0.10 and Gi0/0.20 remain down/down?',
      options: [
        { id: 'a', textVi: 'Chưa cấu hình OSPF trên Router.', textEn: 'OSPF is not configured on the router.' },
        { id: 'b', textVi: 'Cổng vật lý cha Gi0/0 vẫn đang bị shutdown (mặc định trên Router IOS).', textEn: 'The parent physical interface Gi0/0 is still administratively shut down.' },
        { id: 'c', textVi: 'Chưa bật ip routing trên Router.', textEn: 'ip routing was not enabled on the router.' },
      ],
      correctId: 'b',
      explainVi: 'Mọi sub-interface đều kế thừa trạng thái lớp vật lý từ cổng cha. Nếu cổng vật lý Gi0/0 chưa chạy `no shutdown`, tất cả sub-interface đều không thể lên up.',
      explainEn: 'Sub-interfaces inherit physical layer status from their parent interface; without `no shutdown` on Gi0/0, no sub-interface can come up.',
    },
    rightsStatus: 'original-academy',
  },
  {
    id: 'lesson-subnetting-vlsm',
    chapterId: 'ch-3',
    chapterTitleVi: 'Chương 3: Chia Subnet IPv4/VLSM & Định tuyến OSPF',
    chapterTitleEn: 'Chapter 3: IPv4 Subnetting/VLSM & Single-Area OSPFv2',
    domainCode: '3.0',
    blueprintTag: '1.6 / 3.4',
    titleVi: 'Tính toán nhanh Subnet /24–/30 và hội tụ láng giềng OSPFv2',
    titleEn: 'Fast /24–/30 Subnetting & OSPFv2 Neighbor Adjacency',
    durationMin: 18,
    linkedLabId: 'ospf-single-area',
    sections: [
      {
        headingVi: '1. Công thức số địa chỉ Host khả dụng',
        headingEn: '1. Usable Host Address Formula',
        bodyVi:
          'Với prefix `/p`, số bit host là `h = 32 - p`. Tổng số địa chỉ là `2^h`, trừ 1 địa chỉ mạng (Network ID) và 1 địa chỉ Broadcast còn `2^h - 2` host dùng được. Ví dụ `/26` có `h = 6` → `2^6 - 2 = 62` host; `/30` cho liên kết point-to-point có `2^2 - 2 = 2` host.',
        bodyEn:
          'For prefix `/p`, host bits `h = 32 - p`. Total addresses equal `2^h`; subtracting the network and broadcast addresses leaves `2^h - 2` usable hosts (e.g., `/26` yields 62 hosts; `/30` yields 2 point-to-point hosts).',
      },
      {
        headingVi: '2. Điều kiện hình thành OSPF FULL Adjacency',
        headingEn: '2. Requirements for OSPF FULL Adjacency',
        bodyVi:
          'Hai router OSPF muốn lên trạng thái FULL cần khớp Area ID, subnet mask, Hello/Dead timer, không có Router ID trùng nhau, và cổng không bị cấu hình `passive-interface`.',
        bodyEn:
          'Two OSPF routers require matching Area ID, subnet mask, Hello/Dead timers, unique Router IDs, and non-passive interfaces to establish a FULL adjacency.',
        cliSnippet: `R1(config)# router ospf 1
R1(config-router)# router-id 1.1.1.1
R1(config-router)# network 10.0.12.0 0.0.0.3 area 0
R1(config-router)# passive-interface GigabitEthernet0/0
R1# show ip ospf neighbor`,
      },
    ],
    checkQuiz: {
      questionVi: 'Liên kết điểm-nối-điểm giữa R1 và R2 dùng mạng 10.0.12.0/30. Hai địa chỉ IP host hợp lệ là cặp nào?',
      questionEn: 'A point-to-point link between R1 and R2 uses 10.0.12.0/30. Which pair are the two usable host IPs?',
      options: [
        { id: 'a', textVi: '10.0.12.0 và 10.0.12.1', textEn: '10.0.12.0 and 10.0.12.1' },
        { id: 'b', textVi: '10.0.12.1 và 10.0.12.2', textEn: '10.0.12.1 and 10.0.12.2' },
        { id: 'c', textVi: '10.0.12.2 và 10.0.12.3', textEn: '10.0.12.2 and 10.0.12.3' },
      ],
      correctId: 'b',
      explainVi: '10.0.12.0 là địa chỉ mạng, 10.0.12.3 là broadcast. Hai địa chỉ host hợp lệ là .1 và .2.',
      explainEn: '10.0.12.0 is the network address and 10.0.12.3 is broadcast; usable hosts are .1 and .2.',
    },
    rightsStatus: 'original-academy',
  },
  {
    id: 'lesson-l2-security-ops',
    chapterId: 'ch-4',
    chapterTitleVi: 'Chương 4: Bảo mật Layer 2, ACL & Tự động hóa mạng',
    chapterTitleEn: 'Chapter 4: Layer 2 Security, ACLs & Network Automation',
    domainCode: '4.0',
    blueprintTag: '4.8 / 5.7',
    titleVi: 'Port Security, DHCP Snooping, DAI và quản trị qua SSH/NETCONF',
    titleEn: 'Port Security, DHCP Snooping, DAI & SSH/NETCONF Management',
    durationMin: 20,
    linkedLabId: 'dhcp-snooping',
    sections: [
      {
        headingVi: '1. Bảo vệ tầng truy cập chống Rogue DHCP & ARP Spoofing',
        headingEn: '1. Defending the Access Layer Against Rogue DHCP & ARP Spoofing',
        bodyVi:
          'Bật `ip dhcp snooping` trên VLAN truy cập và chỉ đánh dấu `ip dhcp snooping trust` trên cổng uplink hướng về DHCP Server hợp lệ. Bảng binding sinh ra sẽ là nguồn tin cậy cho Dynamic ARP Inspection (DAI) chặn gói ARP giả mạo.',
        bodyEn:
          'Enable `ip dhcp snooping` on access VLANs and configure `ip dhcp snooping trust` solely on uplinks facing legitimate DHCP servers. Its binding table feeds Dynamic ARP Inspection (DAI) to drop spoofed ARP replies.',
        cliSnippet: `SW1(config)# ip dhcp snooping
SW1(config)# ip dhcp snooping vlan 10
SW1(config)# interface GigabitEthernet0/8
SW1(config-if)# ip dhcp snooping trust
SW1(config)# ip arp inspection vlan 10`,
      },
    ],
    checkQuiz: {
      questionVi: 'Trên Switch đã bật DHCP Snooping cho VLAN 10, cổng nào PHẢI được cấu hình `ip dhcp snooping trust`?',
      questionEn: 'On a switch with DHCP Snooping enabled for VLAN 10, which port MUST be configured with `ip dhcp snooping trust`?',
      options: [
        { id: 'a', textVi: 'Tất cả cổng nối PC người dùng.', textEn: 'All user access PC ports.' },
        { id: 'b', textVi: 'Cổng uplink dẫn tới DHCP Server hợp lệ.', textEn: 'The uplink port leading to the legitimate DHCP server.' },
        { id: 'c', textVi: 'Không cần cổng nào tin cậy cả.', textEn: 'No port needs to be trusted.' },
      ],
      correctId: 'b',
      explainVi: 'Mặc định mọi cổng đều là untrusted và sẽ chặn gói DHCP Offer/Ack. Cần đánh dấu trust cho cổng đi về DHCP Server hợp lệ.',
      explainEn: 'All ports default to untrusted and drop DHCP Offer/Ack messages; only uplinks toward legitimate DHCP servers must be trusted.',
    },
    rightsStatus: 'original-academy',
  },
];

/** Original multi-type question bank covering single, multi, subnetting, CLI-output, matching, order. */
export const ORIGINAL_ACADEMY_QUESTIONS: ImportQuestionItem[] = [
  {
    externalId: 'original-vlan-001',
    type: 'single-choice',
    language: 'vi',
    domainTag: '2.0',
    objectiveTag: '2.1',
    difficulty: 'beginner',
    stem: 'Hai PC cùng subnet IPv4 nhưng thuộc hai VLAN khác nhau, không có thiết bị định tuyến giữa chúng. Điều gì xảy ra khi PC1 ping PC2?',
    choices: [
      { id: 'a', text: 'Ping thành công chỉ vì cùng subnet.' },
      { id: 'b', text: 'Ping thất bại vì hai VLAN là hai broadcast domain tách biệt.' },
      { id: 'c', text: 'Switch tự động tạo router-on-a-stick.' },
      { id: 'd', text: 'PC2 tự chuyển VLAN.' },
    ],
    correctChoiceIds: ['b'],
    explanation: 'ARP broadcast không đi qua VLAN khác. Hai PC không thể liên lạc chỉ dựa vào cùng subnet khi bị tách ở Layer 2.',
    tags: ['vlan', 'layer2'],
    references: ['lesson-vlan-roas'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'original-subnet-001',
    type: 'subnetting',
    language: 'vi',
    domainTag: '1.0',
    objectiveTag: '1.6',
    difficulty: 'beginner',
    stem: 'Một subnet IPv4 /26 thông thường có bao nhiêu địa chỉ host có thể cấp phát? (Nhập số nguyên)',
    choices: [],
    correctChoiceIds: [],
    numericAnswer: '62',
    explanation: '/26 còn 6 bit host: 2^6 = 64 địa chỉ, trừ network và broadcast còn 62 địa chỉ host khả dụng.',
    tags: ['subnetting', 'ipv4'],
    references: ['lesson-subnetting-vlsm'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'original-multi-ospf-001',
    type: 'multi-choice',
    language: 'vi',
    domainTag: '3.0',
    objectiveTag: '3.4',
    difficulty: 'intermediate',
    stem: 'Chọn HAI tham số bắt buộc phải khớp giữa hai router kết nối trực tiếp để hình thành OSPF neighbor adjacency:',
    choices: [
      { id: 'a', text: 'OSPF Area ID trên cùng liên kết' },
      { id: 'b', text: 'Process ID cục bộ (router ospf <pid>)' },
      { id: 'c', text: 'Hello và Dead interval timers' },
      { id: 'd', text: 'OSPF Router ID giống hệt nhau' },
    ],
    correctChoiceIds: ['a', 'c'],
    explanation: 'Area ID và Hello/Dead timers phải khớp. Process ID chỉ có ý nghĩa cục bộ, còn Router ID bắt buộc phải khác nhau.',
    tags: ['ospf', 'routing'],
    references: ['lesson-subnetting-vlsm'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'original-cli-001',
    type: 'cli-output',
    language: 'vi',
    domainTag: '2.0',
    objectiveTag: '2.5',
    difficulty: 'intermediate',
    stem: 'Quan sát kết quả lệnh show spanning-tree dưới đây. Vì sao cổng Gi0/2 không chuyển tiếp lưu lượng dữ liệu?',
    cliExhibit: `SW2# show spanning-tree vlan 10
Interface           Role Sts Cost      Prio.Nbr Type
------------------- ---- --- --------- -------- ----
Gi0/1               Root FWD 4         128.1    P2p
Gi0/2               Altn BLK 4         128.2    P2p`,
    choices: [
      { id: 'a', text: 'Gi0/2 đang bị cấu hình lệnh shutdown.' },
      { id: 'b', text: 'Gi0/2 là Alternate port đang ở trạng thái STP Blocking để chống vòng lặp Layer 2.' },
      { id: 'c', text: 'Dây cáp cắm vào Gi0/2 bị rút ra.' },
      { id: 'd', text: 'Gi0/2 bị lỗi err-disabled do BPDU Guard.' },
    ],
    correctChoiceIds: ['b'],
    explanation: 'Role Altn và Sts BLK biểu thị Spanning Tree đang chặn cổng dự phòng để ngăn broadcast storm. Liên kết vật lý vẫn up nhưng không forward frame.',
    tags: ['stp', 'cli-output'],
    references: ['lesson-vlan-roas'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'original-order-roas-001',
    type: 'order',
    language: 'vi',
    domainTag: '2.0',
    objectiveTag: '2.2',
    difficulty: 'intermediate',
    stem: 'Sắp xếp đúng thứ tự 4 bước để cấu hình Router-on-a-Stick trên cổng Gi0/0 cho VLAN 10:',
    choices: [],
    correctChoiceIds: [],
    orderedItems: [
      'interface GigabitEthernet0/0 -> no shutdown',
      'interface GigabitEthernet0/0.10',
      'encapsulation dot1Q 10',
      'ip address 192.168.10.1 255.255.255.0',
    ],
    explanation: 'Cần bật cổng vật lý cha trước, tạo sub-interface, khai báo encapsulation dot1Q trước khi IOS cho phép gán địa chỉ IP.',
    tags: ['roas', 'vlan', 'order'],
    references: ['lesson-vlan-roas'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'original-match-cables-001',
    type: 'matching',
    language: 'vi',
    domainTag: '1.0',
    objectiveTag: '1.3',
    difficulty: 'beginner',
    stem: 'Ghép đúng loại cáp vật lý với vai trò sử dụng trong phòng máy Data Center:',
    choices: [],
    correctChoiceIds: [],
    matchingPairs: [
      { left: 'Copper Straight-Through', right: 'Nối PC/Router (MDI) với Switch (MDI-X)' },
      { left: 'Console Cable (RS-232)', right: 'Truy cập CLI out-of-band không cần IP' },
      { left: 'Power Cord (IEC C13–C14)', right: 'Cấp nguồn điện từ ổ PDU vào PSU thiết bị' },
    ],
    explanation: 'Mỗi loại cáp có vai trò và đầu nối riêng biệt; cáp Console và dây nguồn không bao giờ tạo thành liên kết Ethernet.',
    tags: ['physical', 'cabling', 'matching'],
    references: ['lesson-physical-rack-cabling'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
];
