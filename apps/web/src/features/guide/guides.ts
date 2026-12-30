import type { Locale } from '../../i18n/locale';

/**
 * What the tools of the site do, how to use them and where their limits are. Search engines read it in the page built
 * for each address (src/seo/StaticPage.tsx); learners find the same text in the app. Links are written `[name](#/view)`.
 * State only what docs/COMMANDS.md and docs/implementation/CAPABILITY_MATRIX.md can prove.
 */
export interface GuideSection {
  title: string;
  text?: string[];
  steps?: string[];
  list?: string[];
  /** Questions with their answers. */
  faq?: [string, string][];
  /** The first row holds the column names, the first cell of every other row names the row. */
  table?: string[][];
}
export type GuideId = 'sandbox' | 'exam' | 'questions' | 'datacenter' | 'packet-tracer-alternative';

export const GUIDES: Record<GuideId, Record<Locale, GuideSection[]>> = {
  sandbox: {
    vi: [
      {
        title: 'Cách dùng sandbox',
        steps: [
          'Bấm hoặc kéo router, switch, tường lửa, máy chủ, PC, bộ điều khiển Wi-Fi và AP vào sơ đồ. Mũi tên cạnh tên thiết bị cho chọn số cổng.',
          'Chọn loại cáp rồi nối hai cổng với nhau.',
          'Chọn một thiết bị để mở dòng lệnh. Lệnh gõ tắt, phím Tab và dấu ? dùng được như trên thiết bị thật.',
          'Kiểm tra mạng bằng ping, traceroute và các lệnh show.',
          'Mở bảng bắt gói, chọn một dây cáp và xem từng gói tin đi qua, từ lớp Ethernet trở lên.',
        ],
      },
      {
        title: 'Cấu hình được những gì',
        list: [
          'Chuyển mạch: VLAN, trunk 802.1Q, Rapid PVST+, EtherChannel, StackWise.',
          'Định tuyến: tuyến tĩnh, OSPF, EIGRP, RIP, BGP, IS-IS cho IPv4 và IPv6, HSRP, VRRP và GLBP.',
          'Dịch vụ: DHCP, DNS, NAT, NTP, syslog, SNMP, QoS, Wi-Fi có bộ điều khiển.',
          'Bảo mật: ACL, port security, DHCP snooping, ARP inspection, AAA, VPN IPsec và tường lửa theo vùng.',
          'Đường truyền: đặt độ trễ, độ dao động và tỉ lệ mất gói cho từng dây cáp.',
        ],
      },
      {
        title: 'Giới hạn cần biết',
        text: [
          'Sandbox là phần mềm mô phỏng do OneNetLab viết, không chạy hệ điều hành của Cisco. Lệnh chưa hỗ trợ sẽ báo lỗi, không in kết quả giả. Một số lệnh chỉ được lưu vào cấu hình và không làm mạng thay đổi.',
          'Mạng trong sandbox tách khỏi Internet thật, nên bạn có thể thử sai thoải mái. Sơ đồ mất khi tải lại trang. Hãy lưu vào [Lab của tôi](#/my-labs) để giữ lại: khách lưu trong trình duyệt, người đã đăng nhập lưu theo tài khoản.',
        ],
      },
      {
        title: 'Bắt đầu từ một bài có sẵn',
        text: [
          'Chưa biết vẽ gì? Hãy thử [chia VLAN trên một switch](#/labs/vlans-basic), [nối hai switch bằng trunk](#/labs/trunk-two-switches), [chạy OSPF một vùng](#/labs/ospf-single-area) hoặc [cho mạng nội bộ ra ngoài bằng PAT](#/labs/nat-pat). Mỗi bài có đề và được chấm tự động.',
          'Đang quen với Packet Tracer? Xem [OneNetLab khác Packet Tracer ở đâu](#/packet-tracer-alternative).',
        ],
      },
    ],
    en: [
      {
        title: 'How to use the sandbox',
        steps: [
          'Click or drag routers, switches, firewalls, servers, PCs, Wi-Fi controllers and access points onto the canvas. The arrow next to a device name lets you choose its ports.',
          'Pick a cable type and connect two ports.',
          'Select a device to open its command line. Abbreviated commands, Tab completion and ? help work as they do on real equipment.',
          'Test the network with ping, traceroute and show commands.',
          'Open the capture panel, choose a cable and inspect every frame that crosses it, layer by layer.',
        ],
      },
      {
        title: 'What you can configure',
        list: [
          'Switching: VLANs, 802.1Q trunks, Rapid PVST+, EtherChannel and StackWise.',
          'Routing: static routes, OSPF, EIGRP, RIP, BGP and IS-IS for IPv4 and IPv6, plus HSRP, VRRP and GLBP.',
          'Services: DHCP, DNS, NAT, NTP, syslog, SNMP, QoS and controller-based Wi-Fi.',
          'Security: ACLs, port security, DHCP snooping, ARP inspection, AAA, IPsec VPNs and zone-based firewalls.',
          'Links: set the delay, jitter and packet loss of each cable.',
        ],
      },
      {
        title: 'Limits to know about',
        text: [
          'The sandbox is a simulator written by OneNetLab. It does not run Cisco software. A command it does not support returns an error, never made-up output, and some commands are stored in the configuration without changing the network.',
          'The simulated network is separate from the real internet, so mistakes are safe. A topology is gone once you reload the page. Save it to [My Lab](#/my-labs) to keep it: guests save in their browser, signed-in learners save to their account.',
        ],
      },
      {
        title: 'Start from a ready-made lab',
        text: [
          'Not sure what to build? Try [VLANs on one switch](#/labs/vlans-basic), [a trunk between two switches](#/labs/trunk-two-switches), [single-area OSPF](#/labs/ospf-single-area) or [internet access with PAT](#/labs/nat-pat). Each lab has a brief and is graded automatically.',
          'Used to Packet Tracer? See [how OneNetLab differs from Packet Tracer](#/packet-tracer-alternative).',
        ],
      },
    ],
  },
  exam: {
    vi: [
      {
        title: 'Các loại đề thi thử',
        list: [
          'Đề nhanh: 20 câu trong 24 phút, kèm 2 lab gõ lệnh.',
          'Đề đầy đủ: 100 câu trong 120 phút, kèm 3 lab gõ lệnh.',
          'Đề tùy chọn: 20, 50 hoặc 100 câu, cả năm chủ đề hoặc chỉ một chủ đề.',
          'Đề kết hợp trắc nghiệm với console, dành cho người đã đăng nhập.',
        ],
      },
      {
        title: 'Tỉ lệ câu hỏi theo chủ đề',
        text: ['Đề đủ năm chủ đề được chia theo đề cương CCNA 200-301 bản 2.0, bản Cisco áp dụng từ ngày 3 tháng 2 năm 2027.'],
        list: [
          'Hạ tầng và kết nối mạng: 25%',
          'Chuyển mạch và truy cập mạng: 25%',
          'Định tuyến IP: 20%',
          'Dịch vụ và bảo mật mạng: 20%',
          'AI, vận hành và quản lý mạng: 10%',
        ],
      },
      {
        title: 'Khi làm bài và khi chấm điểm',
        text: [
          'Bạn có thể đánh dấu câu để xem lại, quay về câu trước và đổi tiếng Việt hay tiếng Anh giữa chừng mà không mất câu trả lời. Hết giờ, bài tự nộp.',
          'Điểm tính trên thang 1000, mức đạt trong đề thử là 825. Cisco không công bố điểm đạt, nên con số này chỉ để tham khảo. Điểm lab được tính riêng.',
          'Kết quả cho biết điểm từng chủ đề, giải thích các câu làm sai và gợi ý bài lab nên làm lại.',
        ],
      },
      {
        title: 'Chuẩn bị trước khi thi thử',
        text: [
          'Ôn từng chủ đề trong [kho câu hỏi CCNA](#/questions), luyện [câu hỏi thực hành PBQ](#/pbq) và làm lại các bài trong [kho lab](#/labs) trước khi chọn đề đầy đủ. Nếu mới học, hãy đi theo [lộ trình CCNA](#/courses).',
          'OneNetLab là nền tảng độc lập, không liên kết với Cisco. Câu hỏi ở đây không phải đề thi thật và điểm thi thử không dùng để cấp chứng chỉ.',
        ],
      },
    ],
    en: [
      {
        title: 'Practice exam formats',
        list: [
          'Quick exam: 20 questions in 24 minutes, with 2 command-line labs.',
          'Full exam: 100 questions in 120 minutes, with 3 command-line labs.',
          'Custom exam: 20, 50 or 100 questions, from all five domains or just one.',
          'Mixed exams that combine questions with device consoles, for signed-in learners.',
        ],
      },
      {
        title: 'How questions are weighted',
        text: ['Exams that cover all five domains follow version 2.0 of the CCNA 200-301 blueprint, which Cisco uses from 3 February 2027.'],
        list: [
          'Network infrastructure and connectivity: 25%',
          'Switching and network access: 25%',
          'IP routing: 20%',
          'Network services and security: 20%',
          'AI, network operations and management: 10%',
        ],
      },
      {
        title: 'During the exam and after it',
        text: [
          'You can flag questions, go back to earlier ones and switch between English and Vietnamese without losing an answer. When time runs out, the exam is submitted for you.',
          'Scores run up to 1000, and these practice exams use 825 as the pass mark. Cisco does not publish its passing score, so treat the number as a guide. Labs are scored separately.',
          'Your results show a score for each domain, explain the questions you missed and suggest labs to repeat.',
        ],
      },
      {
        title: 'Before you take a full exam',
        text: [
          'Review one domain at a time in the [CCNA question bank](#/questions), work through the [performance-based questions](#/pbq) and repeat the [graded labs](#/labs) you found hard. New to networking? Follow the [CCNA learning path](#/courses) first.',
          'OneNetLab is independent and not affiliated with Cisco. These are not real exam questions, and a practice score does not count towards certification.',
        ],
      },
    ],
  },
  questions: {
    vi: [
      {
        title: 'Các bộ câu hỏi',
        list: [
          'Bộ câu hỏi CCNA: 246 câu song ngữ, có giải thích cho từng câu.',
          'Câu hỏi có sơ đồ: đọc sơ đồ mạng, phân tích kết nối và tìm lỗi.',
          'Luyện tổng hợp: mọi câu hỏi của OneNetLab, chia theo năm chủ đề của đề cương CCNA 200-301.',
          'CCNA Exam Question: 504 câu tiếng Anh kèm lời giải gốc, dành cho người đã đăng nhập.',
        ],
      },
      {
        title: 'Năm chủ đề của đề cương',
        list: [
          'Hạ tầng và kết nối mạng: cáp, cổng, địa chỉ IPv4, IPv6 và Wi-Fi.',
          'Chuyển mạch và truy cập mạng: VLAN, trunk, EtherChannel và Rapid PVST+.',
          'Định tuyến IP: bảng định tuyến, tuyến tĩnh, OSPF, HSRP và VRRP.',
          'Dịch vụ và bảo mật mạng: NAT, DNS, ACL, AAA, IPsec và bảo mật lớp 2.',
          'AI, vận hành và quản lý mạng: SNMP, syslog, Ansible và cách dùng AI.',
        ],
      },
      {
        title: 'Các dạng câu hỏi',
        text: ['Ngoài câu chọn một hoặc nhiều đáp án, bạn sẽ gặp câu đọc kết quả lệnh, ghép cặp, sắp thứ tự và chia subnet. Muốn cấu hình thiết bị ngay trong câu hỏi, hãy mở [bài thực hành PBQ](#/pbq).'],
      },
      {
        title: 'Cách luyện',
        steps: [
          'Chọn bộ câu hỏi, chủ đề và độ khó.',
          'Chọn số câu cho một phiên. Bạn có thể trộn thứ tự hoặc xen thêm bài lab gõ lệnh.',
          'Trả lời, xem đáp án và đọc phần giải thích ngay sau mỗi câu.',
          'Lọc các câu làm sai và những câu đến hạn ôn lại để học tiếp hôm sau.',
        ],
      },
      {
        title: 'Học bằng tiếng Việt, thi bằng tiếng Anh',
        text: [
          'Bộ câu hỏi CCNA có đủ hai ngôn ngữ. Bạn có thể đọc câu hỏi bằng tiếng Việt để hiểu bài, rồi đổi sang tiếng Anh để quen thuật ngữ. Câu trả lời đang chọn vẫn được giữ.',
          'Khi đã vững từng chủ đề, hãy làm [đề thi thử có tính giờ](#/exam). Câu nào sai về cấu hình thì mở [kho lab CCNA](#/labs) và gõ lại lệnh.',
        ],
      },
    ],
    en: [
      {
        title: 'Question sets',
        list: [
          'CCNA question set: 246 bilingual questions, each with an explanation.',
          'Topology questions: read a network diagram, follow the links and find the fault.',
          'Mixed practice: every OneNetLab question, sorted by the five domains of the CCNA 200-301 blueprint.',
          'CCNA Exam Question: 504 questions in English with their original solutions, for signed-in learners.',
        ],
      },
      {
        title: 'The five blueprint domains',
        list: [
          'Network infrastructure and connectivity: cabling, ports, IPv4 and IPv6 addressing, and Wi-Fi.',
          'Switching and network access: VLANs, trunks, EtherChannel and Rapid PVST+.',
          'IP routing: routing tables, static routes, OSPF, HSRP and VRRP.',
          'Network services and security: NAT, DNS, ACLs, AAA, IPsec and Layer 2 security.',
          'AI, network operations and management: SNMP, syslog, Ansible and working with AI.',
        ],
      },
      {
        title: 'Question types',
        text: ['Besides single and multiple choice, you will read command output, match pairs, put steps in order and work out subnets. To configure a device as part of the question, open the [performance-based questions](#/pbq).'],
      },
      {
        title: 'How to practise',
        steps: [
          'Choose a question set, a domain and a difficulty.',
          'Set the length of the session. You can shuffle the questions or add command-line labs between them.',
          'Answer, check the solution and read the explanation straight away.',
          'Filter for questions you missed or questions due for review, and pick them up again the next day.',
        ],
      },
      {
        title: 'Study in two languages',
        text: [
          'The CCNA question set is complete in English and Vietnamese. Switch language at any point to check a term, and the answer you selected stays in place.',
          'Once you are comfortable with each domain, take a [timed practice exam](#/exam). If you missed a configuration question, open the [CCNA labs](#/labs) and type the commands yourself.',
        ],
      },
    ],
  },
  datacenter: {
    vi: [
      {
        title: 'Cách sử dụng',
        steps: [
          'Phòng mở sẵn với 3 tủ rack đã nối dây và cấu hình. Muốn bắt đầu từ một tủ, chọn “Rack 42U” trong menu công cụ.',
          'Thêm tủ rack và lắp router, switch, máy chủ, patch panel hoặc bộ nguồn PDU vào vị trí U bạn muốn.',
          'Nối cáp mạng giữa các cổng. Với cổng quang, lắp module SFP trước. Thiếu cổng thì kéo cổng từ danh mục vào switch, router, firewall hoặc máy chủ.',
          'Cắm cáp console từ máy tính trên bàn vào cổng CON của thiết bị.',
          'Mở PuTTY trên máy tính đó, kết nối cổng Serial và cấu hình bằng dòng lệnh.',
          'Mở một bài mẫu trong menu công cụ rồi bấm kiểm tra để xem mục tiêu nào đã đạt.',
        ],
      },
      {
        title: 'Luyện được gì trong phòng máy',
        list: [
          'Xếp thiết bị vào tủ rack cao từ 4 đến 52U. Hai thiết bị không thể chiếm cùng một chỗ.',
          'Đi dây qua patch panel và lần theo một sợi cáp từ đầu này sang đầu kia.',
          'Chọn đúng module và loại sợi quang. Hai đầu không khớp thì đường truyền không lên.',
          'Rút dây nguồn hoặc tắt ổ trên PDU để xem mạng còn chạy hay không.',
          'Rút một sợi cáp và xem STP hoặc giao thức định tuyến đổi đường.',
        ],
      },
      {
        title: 'Ba cách xem cùng một mạng',
        text: [
          'Chế độ 3D cho bạn đi lại trong phòng. Chế độ tủ rack 2D hiện mặt trước và mặt sau của tủ, phù hợp với máy yếu hoặc khi dùng bàn phím. Sơ đồ logic cho thấy các kết nối. Cả ba dùng chung một mạng, nên cáp cắm ở chế độ này có ngay ở chế độ kia.',
          'Bạn có thể xuất phòng máy ra tệp và mở lại sau. Menu công cụ có 50 bài lab CCNA mở được ngay trong phòng 3D.',
        ],
      },
      {
        title: 'Giới hạn và bước tiếp theo',
        text: [
          'Hình thiết bị do OneNetLab vẽ, không sao chép máy của hãng. Phòng máy không tính độ uốn của cáp hay khoảng hở cơ khí khi lắp đặt.',
          'Nếu chỉ cần dòng lệnh, hãy mở [sandbox vẽ mạng](#/) hoặc chọn một bài trong [kho lab CCNA](#/labs). Bài [khởi động router](#/labs/router-basics) hợp với người mới.',
        ],
      },
    ],
    en: [
      {
        title: 'How it works',
        steps: [
          'The room opens with 3 racks, cabled and configured. To begin with a single one, choose “Rack 42U” in the tools menu.',
          'Add a rack and mount routers, switches, servers, patch panels or power units in the rack units you want.',
          'Cable the network ports. Fibre ports need an SFP module first. If you run out of ports, drag some from the catalog onto a switch, router, firewall or server.',
          'Run a console cable from the PC on the desk to the CON port of a device.',
          'Open PuTTY on that PC, connect to the serial port and configure the device from the command line.',
          'Open a sample lab from the tools menu, then check it to see which objectives you have met.',
        ],
      },
      {
        title: 'What you can practise',
        list: [
          'Planning racks from 4 to 52U, where two devices cannot take the same space.',
          'Running cables through patch panels and tracing one from end to end.',
          'Matching optics and fibre. A link with the wrong pair stays down.',
          'Unplugging a power cord or switching off an outlet to see whether the network survives.',
          'Pulling a cable and watching STP or a routing protocol find another path.',
        ],
      },
      {
        title: 'Three views of one network',
        text: [
          'In 3D you walk around the room. The 2D rack view shows the front and rear of each rack, which suits slower computers and keyboard use. The logical view shows how devices connect. All three share one network, so a cable you plug in one view appears in the others.',
          'You can export the room to a file and open it later. The tools menu also has 50 CCNA labs that open directly in the 3D room.',
        ],
      },
      {
        title: 'Limits and next steps',
        text: [
          'The hardware is drawn by OneNetLab and does not copy any vendor. The room does not calculate cable bend radius or mechanical clearance.',
          'If you only need the command line, open the [network sandbox](#/) or choose one of the [CCNA labs](#/labs). [Bring a router online](#/labs/router-basics) is a good first exercise.',
        ],
      },
    ],
  },
  'packet-tracer-alternative': {
    vi: [
      {
        title: 'OneNetLab và Packet Tracer khác nhau ở đâu',
        table: [
          ['', 'OneNetLab', 'Cisco Packet Tracer'],
          ['Cách mở', 'Mở trong trình duyệt, không cần cài đặt', 'Cài ứng dụng trên Windows, macOS hoặc Ubuntu'],
          ['Tài khoản', 'Sandbox và lab dùng được với tư cách khách', 'Đăng nhập Cisco Networking Academy để tải'],
          ['Bài thực hành', '157 lab có đề bài và chấm tự động', 'Bài tập đi kèm các khóa học của Networking Academy'],
          ['Tệp bài làm', 'Tệp riêng của OneNetLab, không mở được .pkt và .pka', '.pkt và .pka'],
          ['Ngôn ngữ của lab', 'Tiếng Việt và tiếng Anh', 'Tùy bài do giảng viên hoặc khóa học cung cấp'],
          ['Khi không có mạng', 'Cần Internet để mở trang', 'Dùng được sau khi cài đặt'],
        ],
      },
      {
        title: 'Nên chọn OneNetLab khi nào',
        list: [
          'Bạn dùng máy ở trường, ở công ty hoặc máy mượn và không cài được phần mềm.',
          'Bạn muốn có đề bài, gợi ý và kết quả chấm ngay sau khi gõ lệnh.',
          'Bạn cần luyện cùng lúc lab, [câu hỏi CCNA](#/questions) và [đề thi thử](#/exam).',
          'Bạn muốn lắp tủ rack và cắm cáp console trong [phòng máy 3D](#/datacenter).',
        ],
      },
      {
        title: 'Nên chọn Packet Tracer khi nào',
        list: [
          'Khóa học của bạn yêu cầu nộp tệp .pkt hoặc .pka.',
          'Bạn thường học ở nơi không có Internet.',
          'Bạn cần đúng loại thiết bị hoặc cảm biến IoT mà giáo trình của Cisco sử dụng.',
        ],
      },
      {
        title: 'Thử các bài quen thuộc trên trình duyệt',
        list: [
          '[Chia VLAN trên switch](#/labs/vlans-basic) và [nối trunk giữa hai switch](#/labs/trunk-two-switches)',
          '[Chọn root bridge cho STP](#/labs/stp-root-bridge) và [gộp cổng bằng LACP](#/labs/etherchannel-lacp)',
          '[Định tuyến tĩnh giữa hai chi nhánh](#/labs/static-routing) và [OSPF một vùng](#/labs/ospf-single-area)',
          '[Cấp địa chỉ qua DHCP relay](#/labs/dhcp-relay), [NAT/PAT](#/labs/nat-pat) và [ACL mở rộng](#/labs/acl-extended)',
          '[Bật SSH để quản trị từ xa](#/labs/ssh-remote-access) và [port security](#/labs/port-security)',
        ],
      },
      {
        title: 'Câu hỏi thường gặp',
        faq: [
          ['OneNetLab có mở được tệp .pkt không?', 'Không. Bạn cần vẽ lại sơ đồ trong [sandbox](#/) rồi dán hoặc gõ lại cấu hình. Các lệnh chưa hỗ trợ sẽ báo lỗi để bạn biết.'],
          ['Lệnh có giống thiết bị Cisco không?', 'Dòng lệnh theo cú pháp quen thuộc của router và switch Cisco, có gõ tắt, Tab và dấu ?. Đây là phần mềm mô phỏng, không chạy hệ điều hành IOS, nên không có đủ mọi lệnh và mọi chi tiết của máy thật.'],
          ['Chỉ dùng OneNetLab có đủ để thi CCNA không?', 'Lab giúp bạn thành thạo thao tác, nhưng bạn vẫn cần học lý thuyết. Hãy kết hợp với [lộ trình CCNA](#/courses) và [giáo trình](#/textbooks).'],
        ],
        text: ['Cisco và Packet Tracer là nhãn hiệu của Cisco Systems. OneNetLab là nền tảng độc lập, không liên kết với Cisco và không được Cisco bảo trợ.'],
      },
    ],
    en: [
      {
        title: 'OneNetLab and Packet Tracer compared',
        table: [
          ['', 'OneNetLab', 'Cisco Packet Tracer'],
          ['How it opens', 'In your browser, with nothing to install', 'As an application installed on Windows, macOS or Ubuntu'],
          ['Account', 'Guests can use the sandbox and the labs', 'Sign in to Cisco Networking Academy to download it'],
          ['Exercises', '157 labs with a brief and automatic grading', 'Activities that come with Networking Academy courses'],
          ['Files', 'Its own format; it cannot open .pkt or .pka files', '.pkt and .pka'],
          ['Lab language', 'English and Vietnamese', 'Depends on the course or instructor'],
          ['Without internet', 'You need a connection to open the site', 'Works once installed'],
        ],
      },
      {
        title: 'When OneNetLab is the better fit',
        list: [
          'You are on a school, work or borrowed computer where you cannot install software.',
          'You want a brief, hints and a graded result as soon as you have typed the commands.',
          'You want labs, [CCNA questions](#/questions) and [practice exams](#/exam) in one place.',
          'You would like to mount racks and plug in console cables in a [3D data center](#/datacenter).',
        ],
      },
      {
        title: 'When Packet Tracer is the better fit',
        list: [
          'Your course asks you to hand in .pkt or .pka files.',
          'You often study without an internet connection.',
          'You need the exact device models or IoT sensors used in Cisco course material.',
        ],
      },
      {
        title: 'Familiar labs to try in the browser',
        list: [
          '[VLANs on a switch](#/labs/vlans-basic) and [a trunk between two switches](#/labs/trunk-two-switches)',
          '[Choosing the STP root bridge](#/labs/stp-root-bridge) and [bundling ports with LACP](#/labs/etherchannel-lacp)',
          '[Static routing between two branches](#/labs/static-routing) and [single-area OSPF](#/labs/ospf-single-area)',
          '[DHCP relay](#/labs/dhcp-relay), [NAT and PAT](#/labs/nat-pat) and [extended ACLs](#/labs/acl-extended)',
          '[Remote access with SSH](#/labs/ssh-remote-access) and [port security](#/labs/port-security)',
        ],
      },
      {
        title: 'Common questions',
        faq: [
          ['Can OneNetLab open .pkt files?', 'No. Redraw the topology in the [sandbox](#/), then paste or retype the configuration. Commands that are not supported return an error, so you can see what is missing.'],
          ['Are the commands the same as on Cisco devices?', 'The command line follows the familiar syntax of Cisco routers and switches, including abbreviations, Tab and ? help. It is a simulator and does not run IOS, so it does not have every command or every detail of real hardware.'],
          ['Is OneNetLab enough to pass the CCNA?', 'Labs build your hands-on skills, but you still need the theory. Combine them with the [CCNA learning path](#/courses) and the [textbooks](#/textbooks).'],
        ],
        text: ['Cisco and Packet Tracer are trademarks of Cisco Systems. OneNetLab is independent, and is neither affiliated with nor endorsed by Cisco.'],
      },
    ],
  },
};
