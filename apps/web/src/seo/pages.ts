import type { Locale } from '../i18n/locale';

/** Where the site is published. Canonical links, the sitemap and link previews all need the full address. */
export const SITE = 'https://onenetlab.com';

type Text = { title: string; description: string };
interface Page extends Record<Locale, Text> {
  /** The view it opens in the app. */
  hash: string;
}

/** Every section with an address of its own: `/labs` in Vietnamese and `/en/labs` in English. */
export const PAGES = {
  '': {
    hash: '',
    vi: {
      title: 'OneNetLab – Mô phỏng mạng và luyện thi CCNA trực tuyến',
      description:
        'Học CCNA bằng tiếng Việt ngay trên trình duyệt: lab router, switch với dòng lệnh, Data Center 3D, ngân hàng câu hỏi có giải thích và đề thi thử.',
    },
    en: {
      title: 'OneNetLab – CCNA network simulator and practice exams',
      description:
        'Learn CCNA in your browser: router and switch labs with a real command line, a 3D data center, explained practice questions and mock exams.',
    },
  },
  courses: {
    hash: '#/courses',
    vi: {
      title: 'Lộ trình học CCNA 200-301 từ cơ bản · OneNetLab',
      description: 'Học CCNA theo 8 chặng: CLI, nền tảng mạng, chuyển mạch, định tuyến, dịch vụ IP, bảo mật và tự động hóa. Mỗi chặng có lab chấm tự động.',
    },
    en: {
      title: 'CCNA 200-301 learning path for beginners · OneNetLab',
      description: 'Study CCNA in 8 stages: the CLI, network foundations, switching, routing, IP services, security and automation, each with graded labs.',
    },
  },
  labs: {
    hash: '#/labs',
    vi: {
      title: 'Kho lab CCNA: VLAN, OSPF, NAT, ACL, STP · OneNetLab',
      description: 'Các bài lab CCNA chạy trên trình duyệt, có đề bài, sơ đồ, dòng lệnh và chấm điểm tự động: VLAN, STP, OSPF, DHCP, NAT, ACL, IPv6, Wi-Fi.',
    },
    en: {
      title: 'CCNA labs online: VLAN, OSPF, NAT, ACL, STP · OneNetLab',
      description: 'CCNA labs that run in the browser with a brief, a diagram, a command line and automatic grading: VLAN, STP, OSPF, DHCP, NAT, ACL, IPv6, Wi-Fi.',
    },
  },
  questions: {
    hash: '#/questions',
    vi: {
      title: 'Ngân hàng câu hỏi CCNA có giải thích Anh – Việt · OneNetLab',
      description: 'Luyện câu hỏi CCNA 200-301 theo từng chủ đề, mỗi câu có giải thích chi tiết bằng cả tiếng Việt và tiếng Anh, đổi ngôn ngữ ngay khi đang làm.',
    },
    en: {
      title: 'CCNA practice questions with explanations · OneNetLab',
      description: 'Practise CCNA 200-301 questions by topic. Every question is explained in English and Vietnamese, and you can switch language as you answer.',
    },
  },
  pbq: {
    hash: '#/pbq',
    vi: {
      title: 'Câu hỏi thực hành PBQ cho CCNA · OneNetLab',
      description: 'Luyện dạng câu hỏi thực hành PBQ: ghép cặp, sắp thứ tự, đọc kết quả lệnh và cấu hình thiết bị, có chấm điểm từng phần và giải thích.',
    },
    en: {
      title: 'CCNA performance-based questions (PBQ) · OneNetLab',
      description: 'Practise performance-based questions: matching, ordering, reading command output and configuring devices, with partial credit and explanations.',
    },
  },
  exam: {
    hash: '#/exam',
    vi: {
      title: 'Thi thử CCNA 200-301 online, đổi được Anh – Việt · OneNetLab',
      description: 'Làm đề thi thử CCNA có tính giờ, chia theo tỉ lệ 5 miền kiến thức, xem điểm từng phần và giải thích. Chuyển Anh – Việt bất cứ lúc nào.',
    },
    en: {
      title: 'CCNA 200-301 practice exam online · OneNetLab',
      description: 'Take timed CCNA practice exams weighted across the 5 exam domains, then review your score by domain with explanations in English or Vietnamese.',
    },
  },
  datacenter: {
    hash: '#/datacenter',
    vi: {
      title: 'Data Center 3D: lắp tủ rack và đấu cáp console · OneNetLab',
      description: 'Đi lại trong phòng máy 3D, lắp router và switch vào tủ rack, cắm cáp console vào máy tính trên bàn rồi mở PuTTY để cấu hình thiết bị.',
    },
    en: {
      title: '3D data center: rack devices and console in · OneNetLab',
      description: 'Walk around a 3D server room, mount routers and switches in racks, plug a console cable into a PC on the desk and open PuTTY to configure them.',
    },
  },
  sandbox: {
    hash: '#/',
    vi: {
      title: 'CCNA Simulator: Sandbox vẽ và cấu hình mạng · OneNetLab',
      description: 'Tự vẽ sơ đồ mạng, nối router, switch, máy tính, cấu hình bằng dòng lệnh rồi ping, traceroute và bắt gói tin ngay trên trình duyệt.',
    },
    en: {
      title: 'CCNA Simulator: network sandbox · OneNetLab',
      description: 'Draw your own network, cable routers, switches and PCs, configure them from the command line, then ping, trace and capture packets in the browser.',
    },
  },
  terms: {
    hash: '#/terms',
    vi: { title: 'Điều khoản sử dụng · OneNetLab', description: 'Điều khoản sử dụng nền tảng học và mô phỏng mạng OneNetLab.' },
    en: { title: 'Terms of Use · OneNetLab', description: 'The terms for using the OneNetLab network learning and simulation platform.' },
  },
  privacy: {
    hash: '#/privacy',
    vi: { title: 'Chính sách bảo mật · OneNetLab', description: 'OneNetLab thu thập, sử dụng và bảo vệ dữ liệu cá nhân của bạn như thế nào.' },
    en: { title: 'Privacy Policy · OneNetLab', description: 'How OneNetLab collects, uses and protects your personal data.' },
  },
} satisfies Record<string, Page>;

export type PageId = keyof typeof PAGES;

const SECTIONS = Object.keys(PAGES).filter(Boolean);
const PATH = new RegExp('/(en(?=/|$|\\.))?/?(?:labs/([\\w-]+)|(' + SECTIONS.join('|') + '))?(?:\\.html)?/?$');

/** The view, language and site root behind an address such as `/en/labs/vlans-basic`. */
export function readPath(pathname: string): { hash: string; locale?: Locale; root: string } {
  const match = PATH.exec(pathname);
  if (!match || !(match[1] || match[2] || match[3])) return { hash: '', root: pathname };
  const [, en, lab, section] = match;
  return {
    hash: lab ? '#/labs/' + lab : section ? PAGES[section as PageId].hash : '',
    locale: en ? 'en' : undefined,
    root: pathname.slice(0, match.index) + '/',
  };
}

/** `/labs`, `/en/labs`; the home page is `/` and `/en`. */
export const pagePath = (locale: Locale, path: string) => (locale === 'en' ? '/en' : '') + (path && '/' + path) || '/';

/** The section a view belongs to, or undefined for private views and single labs, which name themselves. */
export function pageForHash(hash: string): PageId | undefined {
  const view = hash.split('?')[0]!;
  if (!view || view === '#/home') return '';
  if (/^#\/courses\//.test(view)) return 'courses';
  return (Object.keys(PAGES) as PageId[]).find((id) => id && PAGES[id].hash === view);
}

const PRIVATE: [RegExp, string, string][] = [
  [/^#\/dashboard/, 'Tổng quan học tập', 'Learning overview'],
  [/^#\/my-labs/, 'Lab của tôi', 'My Lab'],
  [/^#\/history/, 'Lịch sử thi', 'Exam history'],
  [/^#\/exam\//, 'Bài thi', 'Exam'],
  [/^#\/account/, 'Tài khoản', 'Account'],
  [/^#\/login/, 'Đăng nhập', 'Sign in'],
  [/^#\/register/, 'Đăng ký', 'Sign up'],
  [/^#\/(forgot|reset)-password/, 'Đặt lại mật khẩu', 'Reset password'],
  [/^#\/authoring/, 'Soạn lab', 'Lab authoring'],
  [/^#\/admin/, 'Quản trị', 'Admin'],
];

/** Title and description of any view except a single lab, whose name lives in the lab catalog. */
export function describeView(hash: string, locale: Locale): Text {
  const id = pageForHash(hash);
  if (id !== undefined) return PAGES[id][locale];
  const own = PRIVATE.find(([test]) => test.test(hash));
  const home = PAGES[''][locale];
  return own ? { title: (locale === 'vi' ? own[1] : own[2]) + ' · OneNetLab', description: home.description } : home;
}

export function setDocumentText({ title, description }: Text) {
  document.title = title;
  document.querySelector('meta[name="description"]')?.setAttribute('content', description);
}
