import type { ImportQuestionItem } from '@ccna-sim/contracts';
import { QUESTION_BANK, type ExamQuestion } from '@ccna-sim/engine';
import pdfQuestionsRaw from './pdfQuestionsData.json';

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
  // --- Domain 1.0: Network Fundamentals, IPv4/VLSM, IPv6, TCP/UDP, Physical Layer (VI Original) ---
  {
    externalId: 'vi-ccna-101',
    type: 'single-choice',
    language: 'vi',
    domainTag: '1.0',
    objectiveTag: '1.6',
    difficulty: 'beginner',
    stem: 'Địa chỉ IPv4 172.16.45.200/22 thuộc địa chỉ mạng (Network ID) nào?',
    choices: [
      { id: 'a', text: '172.16.44.0/22' },
      { id: 'b', text: '172.16.45.0/22' },
      { id: 'c', text: '172.16.40.0/22' },
      { id: 'd', text: '172.16.32.0/22' },
    ],
    correctChoiceIds: ['a'],
    explanation: 'Mask /22 tương đương 255.255.252.0, bước nhảy (block size) ở octet thứ 3 là 256 - 252 = 4. Bội số gần nhất <= 45 là 44 → Network ID là 172.16.44.0/22 (dải 44.0 đến 47.255).',
    tags: ['subnetting', 'ipv4', 'vlsm'],
    references: ['vlsm-addressing'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-102',
    type: 'single-choice',
    language: 'vi',
    domainTag: '1.0',
    objectiveTag: '1.7',
    difficulty: 'beginner',
    stem: 'Một phòng ban cần tối thiểu 55 địa chỉ IPv4 cho máy trạm. Prefix nhỏ nhất (tiết kiệm IP nhất) theo VLSM là gì?',
    choices: [
      { id: 'a', text: '/27 (30 host)' },
      { id: 'b', text: '/26 (62 host)' },
      { id: 'c', text: '/25 (126 host)' },
      { id: 'd', text: '/28 (14 host)' },
    ],
    correctChoiceIds: ['b'],
    explanation: '2^6 - 2 = 62 host ≥ 55 host, nên cần 6 bit host → 32 - 6 = /26 (255.255.255.192).',
    tags: ['vlsm', 'subnetting'],
    references: ['vlsm-addressing'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-103',
    type: 'single-choice',
    language: 'vi',
    domainTag: '1.0',
    objectiveTag: '1.8',
    difficulty: 'intermediate',
    stem: 'Khi rút gọn địa chỉ IPv6 2001:0db8:0000:0000:000a:0000:0000:0001 theo chuẩn RFC 5952, dạng chuẩn nào đúng nhất?',
    choices: [
      { id: 'a', text: '2001:db8::a::1' },
      { id: 'b', text: '2001:db8::a:0:0:1' },
      { id: 'c', text: '2001:0db8::a:0:0:1' },
      { id: 'd', text: '2001:db8:0:0:a:0:0:1' },
    ],
    correctChoiceIds: ['b'],
    explanation: 'RFC 5952 chỉ cho phép dùng "::" đúng 1 lần (ưu tiên chuỗi khối 0 dài nhất hoặc xuất hiện trước khi bằng nhau) và bỏ các số 0 đứng đầu mỗi hextet → 2001:db8::a:0:0:1.',
    tags: ['ipv6', 'addressing'],
    references: ['ipv6-addressing'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-104',
    type: 'single-choice',
    language: 'vi',
    domainTag: '1.0',
    objectiveTag: '1.9',
    difficulty: 'intermediate',
    stem: 'Địa chỉ IPv6 nào thuộc nhóm Link-Local Unicast và chỉ có hiệu lực trong phạm vi một liên kết (không được router chuyển tiếp qua subnet khác)?',
    choices: [
      { id: 'a', text: '2001:db8:1::1/64' },
      { id: 'b', text: 'fc00::1/7' },
      { id: 'c', text: 'fe80::1/10' },
      { id: 'd', text: 'ff02::1/8' },
    ],
    correctChoiceIds: ['c'],
    explanation: 'Link-Local IPv6 nằm trong tiền tố fe80::/10. 2000::/3 là Global Unicast, fc00::/7 là Unique Local (ULA), ff00::/8 là Multicast.',
    tags: ['ipv6', 'link-local'],
    references: ['ipv6-addressing'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-105',
    type: 'single-choice',
    language: 'vi',
    domainTag: '1.0',
    objectiveTag: '1.5',
    difficulty: 'beginner',
    stem: 'Quá trình thiết lập kết nối TCP Three-Way Handshake diễn ra theo đúng thứ tự cờ (flags) nào?',
    choices: [
      { id: 'a', text: 'SYN → ACK → SYN-ACK' },
      { id: 'b', text: 'SYN → SYN-ACK → ACK' },
      { id: 'c', text: 'ACK → SYN → FIN' },
      { id: 'd', text: 'SYN → FIN → ACK' },
    ],
    correctChoiceIds: ['b'],
    explanation: 'Client gửi SYN, Server phản hồi SYN-ACK, Client xác nhận bằng ACK để chuyển sang trạng thái ESTABLISHED.',
    tags: ['tcp', 'transport'],
    references: ['tcp-handshake'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-106',
    type: 'single-choice',
    language: 'vi',
    domainTag: '1.0',
    objectiveTag: '1.3',
    difficulty: 'beginner',
    stem: 'Khi hai Switch kết nối trực tiếp với nhau và cả hai cổng đều tắt Auto-MDIX (`no mdix auto`), cần dùng loại cáp đồng Ethernet nào để link lên UP?',
    choices: [
      { id: 'a', text: 'Cáp thẳng (Straight-Through)' },
      { id: 'b', text: 'Cáp chéo (Crossover)' },
      { id: 'c', text: 'Cáp Console Rollover' },
      { id: 'd', text: 'Cáp nguồn C13-C14' },
    ],
    correctChoiceIds: ['b'],
    explanation: 'Hai thiết bị cùng chân truyền/nhận (MDI-X với MDI-X) yêu cầu cáp chéo (Crossover) khi Auto-MDIX bị tắt ở cả hai đầu.',
    tags: ['cabling', 'mdi', 'layer1'],
    references: ['cable-troubleshoot'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-107',
    type: 'single-choice',
    language: 'vi',
    domainTag: '1.0',
    objectiveTag: '1.1',
    difficulty: 'beginner',
    stem: 'Trong kiến trúc Data Center Spine-Leaf hiện đại, đặc điểm cốt lõi nào đúng về kết nối giữa các switch?',
    choices: [
      { id: 'a', text: 'Mỗi switch Leaf kết nối trực tiếp tới mọi switch Spine; các Leaf không nối trực tiếp với nhau.' },
      { id: 'b', text: 'Các switch Spine nối chuỗi vòng tròn với nhau bằng STP.' },
      { id: 'c', text: 'Máy chủ cắm trực tiếp vào tầng Spine để giảm độ trễ.' },
      { id: 'd', text: 'Chỉ hỗ trợ tối đa 2 switch Leaf trong toàn trung tâm dữ liệu.' },
    ],
    correctChoiceIds: ['a'],
    explanation: 'Spine-Leaf (Clos fabric) nối Full-Mesh giữa mọi Leaf và mọi Spine giúp lưu lượng East-West có độ trễ đồng đều (luôn 2 hop qua Spine) và tận dụng ECMP thay vì bị STP chặn.',
    tags: ['architecture', 'datacenter', 'spine-leaf'],
    references: ['lesson-physical-rack-cabling'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-108',
    type: 'single-choice',
    language: 'vi',
    domainTag: '1.0',
    objectiveTag: '1.9',
    difficulty: 'intermediate',
    stem: 'Với địa chỉ MAC 00:1a:2b:3c:4d:5e, Interface ID sinh theo chuẩn EUI-64 (đảo bit U/L thứ 7 và chèn FF:FE vào giữa) là gì?',
    choices: [
      { id: 'a', text: '021a:2bff:fe3c:4d5e' },
      { id: 'b', text: '001a:2bff:fe3c:4d5e' },
      { id: 'c', text: '021a:2bfe:ff3c:4d5e' },
      { id: 'd', text: '011a:2bff:fe3c:4d5e' },
    ],
    correctChoiceIds: ['a'],
    explanation: 'Chèn FF:FE vào giữa → 001a:2bff:fe3c:4d5e. Byte đầu 00 (0000 0000) đảo bit thứ 7 → 0000 0010 = 02 → 021a:2bff:fe3c:4d5e.',
    tags: ['ipv6', 'eui-64'],
    references: ['ipv6-addressing'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  // --- Domain 2.0: Network Access — VLAN, Trunk, STP, EtherChannel, Wireless (VI Original) ---
  {
    externalId: 'vi-ccna-201',
    type: 'single-choice',
    language: 'vi',
    domainTag: '2.0',
    objectiveTag: '2.2',
    difficulty: 'beginner',
    stem: 'Trong giao thức đóng gói IEEE 802.1Q trên đường Trunk, lưu lượng của VLAN nào mặc định được truyền đi KHÔNG gắn thẻ (untagged)?',
    choices: [
      { id: 'a', text: 'Management VLAN' },
      { id: 'b', text: 'Native VLAN (mặc định là VLAN 1)' },
      { id: 'c', text: 'Voice VLAN' },
      { id: 'd', text: 'Mọi VLAN đều bắt buộc gắn tag 4 byte' },
    ],
    correctChoiceIds: ['b'],
    explanation: 'IEEE 802.1Q không chèn thẻ 4-byte cho Native VLAN (mặc định VLAN 1). Hai đầu đường Trunk cần cấu hình khớp Native VLAN để tránh lỗi nhảy VLAN và cảnh báo CDP.',
    tags: ['vlan', 'trunk', '802.1q'],
    references: ['vlan-trunking'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-202',
    type: 'single-choice',
    language: 'vi',
    domainTag: '2.0',
    objectiveTag: '2.4',
    difficulty: 'intermediate',
    stem: 'Cặp chế độ EtherChannel LACP nào sau đây SẼ thiết lập thành công Port-Channel giữa SW1 và SW2?',
    choices: [
      { id: 'a', text: 'SW1: passive — SW2: passive' },
      { id: 'b', text: 'SW1: active — SW2: passive' },
      { id: 'c', text: 'SW1: desirable — SW2: active' },
      { id: 'd', text: 'SW1: auto — SW2: on' },
    ],
    correctChoiceIds: ['b'],
    explanation: 'LACP dùng active/passive và cần ít nhất một đầu là active (active-active hoặc active-passive). Desirable/auto thuộc PAgP nên không thương lượng với LACP.',
    tags: ['etherchannel', 'lacp'],
    references: ['lacp-etherchannel'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-203',
    type: 'single-choice',
    language: 'vi',
    domainTag: '2.0',
    objectiveTag: '2.5',
    difficulty: 'intermediate',
    stem: 'Trong Rapid PVST+ (802.1w), điều gì xảy ra nếu một cổng access đã bật đồng thời `spanning-tree portfast` và `spanning-tree bpduguard enable` nhận được một gói BPDU từ switch lạ cắm vào?',
    choices: [
      { id: 'a', text: 'Cổng chuyển sang trạng thái Learning trong 15 giây.' },
      { id: 'b', text: 'Cổng ngay lập tức rơi vào trạng thái err-disabled để bảo vệ topology STP.' },
      { id: 'c', text: 'Switch tự bầu lại Root Bridge ưu tiên switch mới.' },
      { id: 'd', text: 'BPDU bị bỏ qua âm thầm và cổng vẫn forwarding.' },
    ],
    correctChoiceIds: ['b'],
    explanation: 'BPDU Guard đặt cổng vào trạng thái err-disabled ngay khi nhận bất kỳ BPDU nào trên cổng PortFast nhằm chặn switch giả mạo làm xáo trộn STP.',
    tags: ['stp', 'bpduguard', 'portfast'],
    references: ['stp-bpduguard'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-204',
    type: 'single-choice',
    language: 'vi',
    domainTag: '2.0',
    objectiveTag: '2.5',
    difficulty: 'beginner',
    stem: 'Khi bầu chọn Root Bridge trong Spanning Tree Protocol (STP), Switch nào sẽ giành chiến thắng?',
    choices: [
      { id: 'a', text: 'Switch có Bridge ID lớn nhất.' },
      { id: 'b', text: 'Switch có Bridge Priority thấp nhất; nếu bằng nhau thì chọn địa chỉ MAC thấp nhất.' },
      { id: 'c', text: 'Switch có nhiều cổng GigabitEthernet nhất.' },
      { id: 'd', text: 'Switch có địa chỉ IP SVI lớn nhất.' },
    ],
    correctChoiceIds: ['b'],
    explanation: 'STP luôn chọn Bridge ID (Priority + Extended System ID + Base MAC) nhỏ nhất làm Root Bridge.',
    tags: ['stp', 'root-bridge'],
    references: ['stp-root'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-205',
    type: 'single-choice',
    language: 'vi',
    domainTag: '2.0',
    objectiveTag: '2.3',
    difficulty: 'beginner',
    stem: 'So sánh CDP và LLDP ở tầng Layer 2, phát biểu nào chính xác?',
    choices: [
      { id: 'a', text: 'CDP là chuẩn mở IEEE 802.1AB còn LLDP độc quyền Cisco.' },
      { id: 'b', text: 'LLDP là chuẩn mở IEEE 802.1AB dùng được giữa nhiều hãng thiết bị, còn CDP là giao thức độc quyền Cisco.' },
      { id: 'c', text: 'Cả hai đều yêu cầu định tuyến Layer 3 hoạt động mới trao đổi được thông tin láng giềng.' },
      { id: 'd', text: 'LLDP tự động bật sẵn trên tất cả router Cisco khi xuất xưởng.' },
    ],
    correctChoiceIds: ['b'],
    explanation: 'LLDP (IEEE 802.1AB) là chuẩn đa hãng, còn CDP độc quyền Cisco; cả hai chạy trực tiếp ở Layer 2 nên không cần IP Layer 3.',
    tags: ['cdp', 'lldp', 'discovery'],
    references: ['cdp-lldp'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-206',
    type: 'single-choice',
    language: 'vi',
    domainTag: '2.0',
    objectiveTag: '2.7',
    difficulty: 'intermediate',
    stem: 'Trong kiến trúc mạng không dây Split-MAC dùng Wireless LAN Controller (WLC), giao thức nào tạo đường hầm điều khiển và dữ liệu giữa Lightweight AP và WLC?',
    choices: [
      { id: 'a', text: 'CAPWAP (UDP port 5246 Control và UDP port 5247 Data)' },
      { id: 'b', text: 'LACP (802.3ad)' },
      { id: 'c', text: 'OSPF (IP Protocol 89)' },
      { id: 'd', text: 'SNMP (UDP 161)' },
    ],
    correctChoiceIds: ['a'],
    explanation: 'CAPWAP sử dụng UDP 5246 cho kênh điều khiển mã hóa DTLS và UDP 5247 cho kênh dữ liệu giữa AP và WLC.',
    tags: ['wireless', 'capwap', 'wlc'],
    references: ['wlan-wlc'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-207',
    type: 'single-choice',
    language: 'vi',
    domainTag: '2.0',
    objectiveTag: '2.6',
    difficulty: 'beginner',
    stem: 'Trên băng tần Wi-Fi 2.4 GHz, bộ 3 kênh (channels) nào hoàn toàn KHÔNG chồng lấn (non-overlapping) nhau?',
    choices: [
      { id: 'a', text: 'Kênh 1, 5, 9' },
      { id: 'b', text: 'Kênh 1, 6, 11' },
      { id: 'c', text: 'Kênh 2, 7, 12' },
      { id: 'd', text: 'Kênh 3, 6, 9' },
    ],
    correctChoiceIds: ['b'],
    explanation: 'Mỗi kênh 2.4 GHz rộng ~22 MHz trong khi khoảng cách giữa các kênh chỉ 5 MHz, nên chỉ bộ 1–6–11 tách biệt hoàn toàn không gây nhiễu lân cận.',
    tags: ['wireless', 'channels'],
    references: ['wlan-wlc'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  // --- Domain 3.0: IP Connectivity — Routing, Floating Static, OSPF, FHRP (VI Original) ---
  {
    externalId: 'vi-ccna-301',
    type: 'single-choice',
    language: 'vi',
    domainTag: '3.0',
    objectiveTag: '3.1',
    difficulty: 'beginner',
    stem: 'Router có 3 tuyến trong bảng định tuyến: (1) OSPF 10.1.0.0/16, (2) Static 10.1.2.0/24, (3) RIP 10.1.2.128/25. Gói tin đích 10.1.2.150 sẽ đi theo tuyến nào?',
    choices: [
      { id: 'a', text: 'Static 10.1.2.0/24 vì Static có AD = 1 nhỏ nhất.' },
      { id: 'b', text: 'RIP 10.1.2.128/25 vì có prefix dài nhất (/25 — Longest Prefix Match).' },
      { id: 'c', text: 'OSPF 10.1.0.0/16 vì OSPF là giao thức trạng thái liên kết.' },
      { id: 'd', text: 'Router cân bằng tải trên cả 3 tuyến.' },
    ],
    correctChoiceIds: ['b'],
    explanation: 'Khi chuyển tiếp gói tin, Router LUÔN áp dụng Longest Prefix Match (/25 > /24 > /16) TRƯỚC. Administrative Distance chỉ dùng để chọn tuyến cài vào bảng định tuyến khi cùng chính xác một prefix/mask.',
    tags: ['routing', 'longest-prefix-match'],
    references: ['static-routes'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-302',
    type: 'single-choice',
    language: 'vi',
    domainTag: '3.0',
    objectiveTag: '3.2',
    difficulty: 'intermediate',
    stem: 'Muốn tạo một Floating Static Route dự phòng chỉ kích hoạt khi tuyến OSPF (AD = 110) bị đứt, cần cấu hình Administrative Distance của static route như thế nào?',
    choices: [
      { id: 'a', text: 'AD = 1 (mặc định)' },
      { id: 'b', text: 'AD = 90 (nhỏ hơn OSPF)' },
      { id: 'c', text: 'AD lớn hơn 110 (ví dụ: ip route 192.168.30.0 255.255.255.0 10.0.23.2 120)' },
      { id: 'd', text: 'AD = 0' },
    ],
    correctChoiceIds: ['c'],
    explanation: 'Floating Static phải có AD cao hơn giao thức chính (OSPF = 110) để ẩn khi link chính khỏe và tự nổi lên bảng định tuyến khi OSPF mất tuyến.',
    tags: ['floating-static', 'ad', 'ospf'],
    references: ['floating-static'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-303',
    type: 'single-choice',
    language: 'vi',
    domainTag: '3.0',
    objectiveTag: '3.4',
    difficulty: 'intermediate',
    stem: 'Trong mạng Ethernet multi-access chạy OSPFv2, thứ tự ưu tiên để chọn Router ID khi chưa cấu hình lệnh `router-id` thủ công là gì?',
    choices: [
      { id: 'a', text: 'IP cao nhất trên cổng vật lý đang UP → IP cao nhất trên Loopback đang UP.' },
      { id: 'b', text: 'IP cao nhất trên giao diện Loopback đang UP → IP cao nhất trên cổng vật lý đang UP.' },
      { id: 'c', text: 'Địa chỉ MAC thấp nhất của router.' },
      { id: 'd', text: 'IP thấp nhất trên cổng bất kỳ.' },
    ],
    correctChoiceIds: ['b'],
    explanation: 'Thứ tự chọn OSPF Router ID: (1) Lệnh `router-id` cấu hình tay, (2) IPv4 cao nhất trên interface Loopback UP, (3) IPv4 cao nhất trên cổng vật lý UP.',
    tags: ['ospf', 'router-id'],
    references: ['ospf-dr-bdr'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-304',
    type: 'single-choice',
    language: 'vi',
    domainTag: '3.0',
    objectiveTag: '3.4',
    difficulty: 'intermediate',
    stem: 'Khi cấu hình `ip ospf priority 0` trên một cổng Ethernet của router OSPF, điều gì xảy ra?',
    choices: [
      { id: 'a', text: 'Router đó chắc chắn trở thành DR.' },
      { id: 'b', text: 'Router đó bị loại khỏi cuộc bầu chọn DR/BDR (luôn là DROTHER).' },
      { id: 'c', text: 'OSPF bị tắt hoàn toàn trên cổng đó.' },
      { id: 'd', text: 'Hello timer giảm xuống 0 giây.' },
    ],
    correctChoiceIds: ['b'],
    explanation: 'Priority 0 trong OSPF khiến router không tham gia ứng cử DR hoặc BDR (chỉ làm DROTHER), nhưng vẫn thiết lập FULL adjacency với DR và BDR.',
    tags: ['ospf', 'dr-bdr'],
    references: ['ospf-dr-bdr'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-305',
    type: 'single-choice',
    language: 'vi',
    domainTag: '3.0',
    objectiveTag: '3.5',
    difficulty: 'intermediate',
    stem: 'Trong HSRP (Hot Standby Router Protocol), nếu R1 có priority 120 và R2 có priority 100 (đang là Active), điều gì cần bật trên R1 để R1 tự giành lại vai trò Active ngay sau khi R1 khởi động lại xong?',
    choices: [
      { id: 'a', text: 'standby 1 preempt' },
      { id: 'b', text: 'standby 1 timers 1 3' },
      { id: 'c', text: 'ip routing' },
      { id: 'd', text: 'spanning-tree root primary' },
    ],
    correctChoiceIds: ['a'],
    explanation: 'Mặc định HSRP không bật preemption; cần cấu hình `standby <group> preempt` để router có priority cao hơn tự động giành lại quyền Active.',
    tags: ['hsrp', 'fhrp'],
    references: ['hsrp-failover'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-306',
    type: 'single-choice',
    language: 'vi',
    domainTag: '3.0',
    objectiveTag: '3.5',
    difficulty: 'beginner',
    stem: 'Giao thức dự phòng Default Gateway (FHRP) nào là chuẩn mở IETF dùng được giữa Router Cisco và Router hãng khác?',
    choices: [
      { id: 'a', text: 'HSRP' },
      { id: 'b', text: 'GLBP' },
      { id: 'c', text: 'VRRP' },
      { id: 'd', text: 'CDP' },
    ],
    correctChoiceIds: ['c'],
    explanation: 'VRRP (Virtual Router Redundancy Protocol — RFC 5798) là chuẩn mở IETF; HSRP và GLBP là giao thức độc quyền Cisco.',
    tags: ['vrrp', 'fhrp'],
    references: ['vrrp-gateway'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  // --- Domain 4.0: IP Services & Security Fundamentals (VI Original) ---
  {
    externalId: 'vi-ccna-401',
    type: 'single-choice',
    language: 'vi',
    domainTag: '4.0',
    objectiveTag: '4.3',
    difficulty: 'beginner',
    stem: 'Chu trình xin cấp phát địa chỉ IPv4 tự động của DHCP gồm 4 bản tin theo đúng thứ tự nào?',
    choices: [
      { id: 'a', text: 'Discover → Offer → Request → Acknowledge (DORA)' },
      { id: 'b', text: 'Request → Discover → Offer → Acknowledge' },
      { id: 'c', text: 'Offer → Discover → Request → Release' },
      { id: 'd', text: 'Discover → Request → Offer → Acknowledge' },
    ],
    correctChoiceIds: ['a'],
    explanation: 'Client gửi DHCP Discover (broadcast), Server trả DHCP Offer, Client gửi DHCP Request chọn lease, Server chốt bằng DHCP ACK.',
    tags: ['dhcp', 'services'],
    references: ['dhcp-server'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-402',
    type: 'single-choice',
    language: 'vi',
    domainTag: '4.0',
    objectiveTag: '4.3',
    difficulty: 'intermediate',
    stem: 'DHCP Server nằm ở subnet 192.168.99.0/24 còn các PC nằm ở VLAN 10 (192.168.10.0/24). Cần cấu hình lệnh gì và ở đâu để PC nhận được IP?',
    choices: [
      { id: 'a', text: 'Cấu hình `ip helper-address <IP-DHCP-Server>` trên interface gateway của VLAN 10.' },
      { id: 'b', text: 'Cấu hình `ip dhcp excluded-address` trên PC.' },
      { id: 'c', text: 'Bật `ip directed-broadcast` trên Switch Access.' },
      { id: 'd', text: 'Cấu hình `ip helper-address` trên interface hướng về DHCP Server.' },
    ],
    correctChoiceIds: ['a'],
    explanation: 'Router mặc định chặn broadcast DHCP Discover. Lệnh `ip helper-address` đặt trên interface nhận broadcast từ client (gateway VLAN 10) để chuyển tiếp thành unicast tới DHCP Server.',
    tags: ['dhcp', 'relay', 'helper-address'],
    references: ['dhcp-relay'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-403',
    type: 'single-choice',
    language: 'vi',
    domainTag: '4.0',
    objectiveTag: '4.1',
    difficulty: 'beginner',
    stem: 'Từ khóa nào trong lệnh `ip nat inside source list 1 interface Gi0/1 ...` bật chế độ PAT (Port Address Translation) cho phép nhiều host LAN dùng chung 1 địa chỉ Public IP?',
    choices: [
      { id: 'a', text: 'static' },
      { id: 'b', text: 'overload' },
      { id: 'c', text: 'extendable' },
      { id: 'd', text: 'pool' },
    ],
    correctChoiceIds: ['b'],
    explanation: 'Từ khóa `overload` bật PAT (NAT Overload), phân biệt nhiều phiên nội bộ cùng đi ra 1 IP Public bằng số port nguồn TCP/UDP.',
    tags: ['nat', 'pat'],
    references: ['pat-nat'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-404',
    type: 'single-choice',
    language: 'vi',
    domainTag: '4.0',
    objectiveTag: '4.6',
    difficulty: 'intermediate',
    stem: 'Theo khuyến nghị best practice của Cisco, nên đặt Standard ACL và Extended ACL ở vị trí nào?',
    choices: [
      { id: 'a', text: 'Standard ACL gần nguồn nhất; Extended ACL gần đích nhất.' },
      { id: 'b', text: 'Standard ACL gần đích nhất; Extended ACL gần nguồn nhất.' },
      { id: 'c', text: 'Cả hai đều luôn đặt ở chiều outbound trên cổng WAN.' },
      { id: 'd', text: 'Standard ACL chỉ đặt trên Switch Layer 2.' },
    ],
    correctChoiceIds: ['b'],
    explanation: 'Standard ACL chỉ lọc theo IP nguồn nên đặt gần đích để không vô tình chặn lưu lượng sang các đích khác. Extended ACL lọc đủ IP nguồn/đích/port nên đặt gần nguồn để loại bỏ gói tin cấm sớm nhất, tiết kiệm băng thông.',
    tags: ['acl', 'security'],
    references: ['standard-acl', 'extended-acl'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-405',
    type: 'cli-output',
    language: 'vi',
    domainTag: '4.0',
    objectiveTag: '4.6',
    difficulty: 'intermediate',
    stem: 'Quản trị viên gán ACL mở rộng dưới đây theo chiều `in` trên cổng LAN của Router. Điều gì xảy ra với lưu lượng DNS (UDP 53) từ PC 192.168.10.10 đi ra Internet?',
    cliExhibit: `ip access-list extended LAN_IN
 permit tcp 192.168.10.0 0.0.0.255 any eq 80
 permit tcp 192.168.10.0 0.0.0.255 any eq 443`,
    choices: [
      { id: 'a', text: 'DNS được cho phép vì không có lệnh deny nào.' },
      { id: 'b', text: 'DNS bị chặn bởi câu lệnh ẩn `deny ip any any` ở cuối mọi ACL.' },
      { id: 'c', text: 'Chỉ DNS TCP 53 được đi qua.' },
      { id: 'd', text: 'ACL không có tác dụng vì thiếu từ khóa log.' },
    ],
    correctChoiceIds: ['b'],
    explanation: 'Mọi Cisco IOS ACL đều kết thúc bằng một quy tắc ẩn `deny ip any any`. Vì DNS (UDP 53) không khớp dòng HTTP/HTTPS nào, gói tin sẽ bị loại bỏ.',
    tags: ['acl', 'implicit-deny', 'cli-output'],
    references: ['extended-acl'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-406',
    type: 'single-choice',
    language: 'vi',
    domainTag: '4.0',
    objectiveTag: '4.7',
    difficulty: 'intermediate',
    stem: 'Chế độ vi phạm Port Security nào thả gói tin từ MAC lạ, KHÔNG tăng bộ đếm vi phạm, KHÔNG gửi syslog và KHÔNG làm tắt cổng (err-disabled)?',
    choices: [
      { id: 'a', text: 'Shutdown (mặc định)' },
      { id: 'b', text: 'Restrict' },
      { id: 'c', text: 'Protect' },
      { id: 'd', text: 'Sticky' },
    ],
    correctChoiceIds: ['c'],
    explanation: 'Protect thả frame vi phạm âm thầm (không log, không đếm). Restrict thả frame + ghi log/SNMP + tăng bộ đếm. Shutdown đưa cổng vào err-disabled.',
    tags: ['port-security', 'layer2-security'],
    references: ['port-security'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-407',
    type: 'single-choice',
    language: 'vi',
    domainTag: '4.0',
    objectiveTag: '4.7',
    difficulty: 'intermediate',
    stem: 'Dynamic ARP Inspection (DAI) chống tấn công ARP Spoofing/Poisoning bằng cách đối chiếu gói ARP trên các cổng untrusted với nguồn dữ liệu nào?',
    choices: [
      { id: 'a', text: 'Bảng định tuyến OSPF LSDB.' },
      { id: 'b', text: 'DHCP Snooping Binding Database (và ARP ACL tĩnh nếu có).' },
      { id: 'c', text: 'Bảng CDP Neighbors.' },
      { id: 'd', text: 'DNS Forward Lookup Zone.' },
    ],
    correctChoiceIds: ['b'],
    explanation: 'DAI kiểm tra cặp IP–MAC–VLAN–Port trong gói ARP đối chiếu với DHCP Snooping Binding Table (hoặc ARP ACL cho máy chủ IP tĩnh).',
    tags: ['dai', 'arp-inspection', 'dhcp-snooping'],
    references: ['dai-arp'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-408',
    type: 'single-choice',
    language: 'vi',
    domainTag: '4.0',
    objectiveTag: '4.8',
    difficulty: 'intermediate',
    stem: 'Sự khác biệt quan trọng nhất giữa TACACS+ và RADIUS trong xác thực AAA quản trị thiết bị mạng là gì?',
    choices: [
      { id: 'a', text: 'TACACS+ chạy TCP 49, mã hóa toàn bộ gói tin và tách riêng Authentication/Authorization/Accounting; RADIUS chạy UDP và chỉ mã hóa trường mật khẩu.' },
      { id: 'b', text: 'RADIUS chạy TCP 49 còn TACACS+ chạy UDP 1812.' },
      { id: 'c', text: 'TACACS+ không hỗ trợ phân quyền theo từng câu lệnh CLI.' },
      { id: 'd', text: 'RADIUS mã hóa toàn bộ payload gói tin còn TACACS+ truyền rõ.' },
    ],
    correctChoiceIds: ['a'],
    explanation: 'TACACS+ dùng TCP 49, mã hóa toàn bộ body và tách biệt A-A-A (kiểm soát từng lệnh CLI). RADIUS dùng UDP 1812/1813, gộp Authentication + Authorization và chỉ mã hóa password.',
    tags: ['aaa', 'tacacs', 'radius'],
    references: ['aaa-login'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  // --- Domain 5.0: Network Operations, QoS, Syslog, SNMP, Automation & Programmability (VI Original) ---
  {
    externalId: 'vi-ccna-501',
    type: 'single-choice',
    language: 'vi',
    domainTag: '5.0',
    objectiveTag: '5.2',
    difficulty: 'beginner',
    stem: 'Trong hệ thống Syslog (RFC 5424), cấp độ nghiêm trọng (Severity Level) nào nhỏ hơn và nghiêm trọng hơn?',
    choices: [
      { id: 'a', text: 'Level 7 (Debugging) nghiêm trọng nhất, Level 0 (Emergencies) ít nghiêm trọng nhất.' },
      { id: 'b', text: 'Level 0 (Emergencies) nghiêm trọng nhất, Level 7 (Debugging) chi tiết nhất.' },
      { id: 'c', text: 'Mọi level đều có mức độ ưu tiên ngang nhau.' },
      { id: 'd', text: 'Level 4 (Warnings) nghiêm trọng hơn Level 1 (Alerts).' },
    ],
    correctChoiceIds: ['b'],
    explanation: 'Thứ tự Syslog từ nghiêm trọng nhất đến thấp nhất: 0 Emergencies, 1 Alerts, 2 Critical, 3 Errors, 4 Warnings, 5 Notifications, 6 Informational, 7 Debugging.',
    tags: ['syslog', 'monitoring'],
    references: ['lesson-l2-security-ops'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-502',
    type: 'single-choice',
    language: 'vi',
    domainTag: '5.0',
    objectiveTag: '5.3',
    difficulty: 'intermediate',
    stem: 'Trong QoS (Differentiated Services), giá trị DSCP chuẩn khuyến nghị cho lưu lượng thoại thời gian thực (VoIP Bearer — Expedited Forwarding) là gì?',
    choices: [
      { id: 'a', text: 'DSCP 0 (Best Effort / Default)' },
      { id: 'b', text: 'DSCP 46 (EF — Expedited Forwarding)' },
      { id: 'c', text: 'DSCP 10 (AF11)' },
      { id: 'd', text: 'DSCP 8 (CS1 — Scavenger)' },
    ],
    correctChoiceIds: ['b'],
    explanation: 'VoIP yêu cầu độ trễ, jitter và mất gói cực thấp nên được đánh dấu DSCP EF (giá trị thập phân 46) và đưa vào hàng đợi ưu tiên Low Latency Queuing (LLQ).',
    tags: ['qos', 'dscp', 'voice'],
    references: ['qos-voice'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-503',
    type: 'single-choice',
    language: 'vi',
    domainTag: '5.0',
    objectiveTag: '5.6',
    difficulty: 'intermediate',
    stem: 'Công cụ tự động hóa cấu hình (Configuration Management) nào hoạt động theo mô hình Agentless (không cần cài phần mềm agent lên thiết bị mạng), dùng SSH và Playbook viết bằng YAML?',
    choices: [
      { id: 'a', text: 'Puppet' },
      { id: 'b', text: 'Chef' },
      { id: 'c', text: 'Ansible' },
      { id: 'd', text: 'SNMPv2c' },
    ],
    correctChoiceIds: ['c'],
    explanation: 'Ansible là công cụ Agentless đẩy cấu hình (push) qua SSH/NETCONF bằng Playbook định dạng YAML; Puppet và Chef thường theo mô hình Pull có Agent.',
    tags: ['automation', 'ansible', 'yaml'],
    references: ['ansible-playbook'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-504',
    type: 'single-choice',
    language: 'vi',
    domainTag: '5.0',
    objectiveTag: '5.5',
    difficulty: 'intermediate',
    stem: 'Trong RESTCONF API (chạy trên HTTPS với dữ liệu JSON/XML), cặp phương thức HTTP nào tương ứng đúng với hành động Đọc (Read) và Tạo mới / Thay thế hoàn toàn tài nguyên?',
    choices: [
      { id: 'a', text: 'GET (Đọc) và PUT (Thay thế) / POST (Tạo mới)' },
      { id: 'b', text: 'DELETE (Đọc) và HEAD (Tạo mới)' },
      { id: 'c', text: 'OPTIONS (Đọc) và TRACE (Cập nhật)' },
      { id: 'd', text: 'PATCH (Xóa) và GET (Ghi đè)' },
    ],
    correctChoiceIds: ['a'],
    explanation: 'RESTCONF ánh xạ CRUD chuẩn HTTP: GET = Read, POST = Create, PUT = Create/Replace, PATCH = Partial Update, DELETE = Delete.',
    tags: ['restconf', 'api', 'automation'],
    references: ['restconf-api'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-505',
    type: 'single-choice',
    language: 'vi',
    domainTag: '5.0',
    objectiveTag: '5.5',
    difficulty: 'intermediate',
    stem: 'NETCONF sử dụng giao thức truyền tải mặc định nào và định dạng dữ liệu mô hình hóa bởi YANG là gì?',
    choices: [
      { id: 'a', text: 'SSH (TCP port 830) và định dạng XML' },
      { id: 'b', text: 'Telnet (TCP port 23) và định dạng CSV' },
      { id: 'c', text: 'UDP port 161 và định dạng Binary MIB' },
      { id: 'd', text: 'HTTP port 80 và định dạng INI' },
    ],
    correctChoiceIds: ['a'],
    explanation: 'NETCONF (RFC 6241) mặc định chạy trên SSH TCP port 830 và trao đổi RPC/dữ liệu cấu hình theo định dạng XML tuân theo schema YANG.',
    tags: ['netconf', 'yang', 'automation'],
    references: ['netconf-yang'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
  {
    externalId: 'vi-ccna-506',
    type: 'single-choice',
    language: 'vi',
    domainTag: '5.0',
    objectiveTag: '5.1',
    difficulty: 'beginner',
    stem: 'Phiên bản SNMP nào hỗ trợ xác thực mạnh lẫn mã hóa toàn bộ gói tin cấu hình/giám sát (mức bảo mật `authPriv`)?',
    choices: [
      { id: 'a', text: 'SNMPv1' },
      { id: 'b', text: 'SNMPv2c' },
      { id: 'c', text: 'SNMPv3' },
      { id: 'd', text: 'Cả SNMPv2c và SNMPv3 đều mã hóa AES' },
    ],
    correctChoiceIds: ['c'],
    explanation: 'SNMPv1 và SNMPv2c chỉ dùng community string dạng clear-text. Chỉ SNMPv3 hỗ trợ `noAuthNoPriv`, `authNoPriv` (SHA/MD5) và `authPriv` (xác thực + mã hóa AES).',
    tags: ['snmp', 'security', 'monitoring'],
    references: ['snmp-monitoring'],
    rightsStatus: 'original-academy',
    status: 'published',
  },
];

/** Deterministic string hash so every upstream MIT question shuffles into balanced A/B/C/D order consistently. */
function hashSeed(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function mapUpstreamQuestion(q: ExamQuestion): ImportQuestionItem {
  const letters = ['a', 'b', 'c', 'd', 'e', 'f'];
  const tagged = [
    ...q.correct.map((text) => ({ text, isCorrect: true })),
    ...q.wrong.map((text) => ({ text, isCorrect: false })),
  ];
  // Deterministic Fisher-Yates shuffle keyed by question id so correct options distribute evenly across A-D
  let seed = hashSeed(q.id);
  for (let i = tagged.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = seed % (i + 1);
    [tagged[i], tagged[j]] = [tagged[j]!, tagged[i]!];
  }

  const choices = tagged.map((item, idx) => ({ id: letters[idx] ?? String(idx), text: item.text }));
  const correctChoiceIds = tagged
    .map((item, idx) => (item.isCorrect ? (letters[idx] ?? String(idx)) : null))
    .filter((id): id is string => id !== null);

  return {
    externalId: `ccna-${q.id}`,
    type: q.correct.length > 1 ? 'multi-choice' : q.exhibit ? 'cli-output' : 'single-choice',
    language: 'en',
    domainTag: q.domain,
    objectiveTag: q.objective,
    difficulty: q.exhibit || q.correct.length > 1 ? 'intermediate' : 'beginner',
    stem: q.prompt,
    cliExhibit: q.exhibit,
    choices,
    correctChoiceIds,
    explanation: q.explain,
    tags: [q.domain, q.objective, ...(q.labs ?? [])],
    references: q.labs ?? [],
    rightsStatus: 'upstream-mit-original',
    status: 'published',
  };
}

/**
 * 246 questions processed from the user-supplied CCNA_200-301_Cau_Hoi_Luyen_Tap.pdf
 * via native Gemini multimodal vision: independently verified answers, detailed Vietnamese
 * explanations, verbatim CLI exhibits, and 26 recreated crisp vector SVG topologies.
 */
export const PDF_CCNA_246_QUESTIONS: ImportQuestionItem[] =
  pdfQuestionsRaw as unknown as ImportQuestionItem[];

/**
 * Complete unified CCNA 200-301 Question Bank (495 questions):
 * - 246 questions from user-provided CCNA 200-301 PDF (26 recreated topologies, 59 CLI exhibits, 20 matching)
 * - 41 original Vietnamese multi-type practice questions (original-academy)
 * - 208 original English CCNA 200-301 v2.0 exam questions from MIT-licensed @ccna-sim/engine
 */
export const FULL_CCNA_QUESTION_BANK: ImportQuestionItem[] = [
  ...PDF_CCNA_246_QUESTIONS,
  ...ORIGINAL_ACADEMY_QUESTIONS,
  ...QUESTION_BANK.map(mapUpstreamQuestion),
];
