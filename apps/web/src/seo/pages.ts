import books from '../features/academy/textbooks.json';
import type { Locale } from '../i18n/locale';

/** Where the site is published. Canonical links, the sitemap and link previews all need the full address. */
export const SITE = 'https://onenetlab.com';

type Text = { title: string; description: string; labName?: string };
interface Page extends Record<Locale, Text> {
  /** The view it opens in the app. */
  hash: string;
}

/** Every section with an address of its own: `/labs` in Vietnamese and `/en/labs` in English. */
export const PAGES = {
  '': {
    hash: '',
    vi: {
      title: 'OneNetLab – Mô phỏng mạng, lab và thi thử CCNA 200-301',
      description:
        'Học CCNA online với 157 lab có chấm điểm, mô phỏng router và switch bằng CLI, phòng máy 3D, giáo trình song ngữ, trợ lý Nori AI và đề thi thử song ngữ.',
    },
    en: {
      title: 'OneNetLab – CCNA 200-301 Network Simulator and Practice Exams',
      description:
        'Learn CCNA online with 157 graded labs, simulated router and switch CLI, a 3D data center, bilingual textbooks, Nori AI and bilingual practice exams.',
    },
  },
  textbooks: {
    hash: '#/textbooks',
    vi: {
      title: 'Giáo trình CCNA tiếng Việt theo 3 học kỳ · OneNetLab',
      description: `Tra cứu ${books.length} chương giáo trình CCNA về mạng căn bản, chuyển mạch, định tuyến, Wi-Fi và tự động hóa. Đăng nhập để đọc và thực hành CLI bên cạnh sách.`,
    },
    en: {
      title: 'CCNA textbooks with CLI exercises · OneNetLab',
      description: `Browse ${books.length} CCNA chapters on network fundamentals, switching, routing, Wi-Fi and automation. Sign in to read and run CLI exercises alongside the text.`,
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
  'packet-tracer-alternative': {
    hash: '#/packet-tracer-alternative',
    vi: {
      title: 'Thay Packet Tracer bằng lab CCNA trên trình duyệt · OneNetLab',
      description: 'So sánh OneNetLab với Cisco Packet Tracer: cách cài đặt, tài khoản, định dạng tệp, bài lab chấm tự động và khi nào nên dùng phần mềm nào.',
    },
    en: {
      title: 'Packet Tracer Alternative Online for CCNA Labs · OneNetLab',
      description: 'Compare OneNetLab with Cisco Packet Tracer: installation, accounts, file formats and graded CCNA labs, and see when each one is the better choice.',
    },
  },
  terms: {
    hash: '#/terms',
    vi: { title: 'Điều khoản sử dụng · OneNetLab', description: 'Quy định khi dùng OneNetLab để học và mô phỏng mạng: tài khoản, bài lab, bài thi thử, nội dung bạn lưu và cách liên hệ khi cần hỗ trợ.' },
    en: { title: 'Terms of Use: accounts, labs and exams · OneNetLab', description: 'The rules for learning and simulating networks on OneNetLab: accounts, labs, practice exams, the content you save and how to contact us.' },
  },
  privacy: {
    hash: '#/privacy',
    vi: { title: 'Chính sách bảo mật · OneNetLab', description: 'OneNetLab thu thập những dữ liệu cá nhân nào, dùng vào việc gì, bảo vệ ra sao và bạn có thể yêu cầu xem, sửa hoặc xóa bằng cách nào.' },
    en: { title: 'Privacy Policy · OneNetLab', description: 'Which personal data OneNetLab collects, what it is used for, how it is protected and how you can ask to see, correct or delete it.' },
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
  [/^#\/textbooks\//, 'Đọc giáo trình', 'Textbook reader'],
  [/^#\/labs\//, 'Bài lab', 'Lab'],
  [/^#\/dashboard/, 'Tổng quan học tập', 'Learning overview'],
  [/^#\/my-labs/, 'Lab của tôi', 'My Lab'],
  [/^#\/history/, 'Lịch sử thi', 'Exam history'],
  [/^#\/exam\//, 'Bài thi', 'Exam'],
  [/^#\/account\/progress/, 'Tiến độ học tập', 'Learning progress'],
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

export const PUBLIC_ROBOTS = 'index,follow,max-image-preview:large';
export const previewAlt = (locale: Locale) => locale === 'vi'
  ? 'OneNetLab, mô phỏng mạng và thực hành CCNA'
  : 'OneNetLab network simulator and CCNA labs';
export const previewImage = (locale: Locale) => SITE + (locale === 'vi' ? '/og.png' : '/og-en.png');
/** Whoever reads neither language gets the English page (hreflang x-default). */
export const DEFAULT_LOCALE: Locale = 'en';

/** Shared by the prerenderer and client navigation. Paths come only from the public catalog. */
export function pageGraph({ title, description, labName }: Text, locale: Locale, path: string) {
  const vi = locale === 'vi';
  const url = SITE + pagePath(locale, path);
  const site = { '@type': 'WebSite', '@id': SITE + '/#site', name: 'OneNetLab', url: SITE + '/', inLanguage: ['vi', 'en'] };
  const publisher = { '@type': 'Organization', '@id': SITE + '/#org', name: 'OneNetLab', url: SITE + '/', logo: SITE + '/onenetlab-icon.png' };
  const page = { name: labName ?? title.replace(' · OneNetLab', ''), description, url, inLanguage: locale };
  const graph: object[] = [];
  if (!path) {
    graph.push(site, publisher, {
      '@type': 'WebPage', '@id': url + '#page', ...page, isPartOf: { '@id': site['@id'] }, mainEntity: { '@id': SITE + '/#app' },
    }, {
      '@type': 'WebApplication', '@id': SITE + '/#app', name: 'OneNetLab', url: SITE + '/', inLanguage: ['vi', 'en'],
      featureList: vi
        ? ['Mô phỏng mạng và CLI', 'Phòng máy 3D', 'Bắt gói tin', 'Giáo trình CCNA', 'Lab chấm tự động', 'Thi thử CCNA 200-301', 'Trợ lý Nori AI']
        : ['Network simulation and CLI', '3D data center', 'Packet capture', 'CCNA textbooks', 'Graded labs', 'CCNA 200-301 practice exams', 'Nori AI tutor'],
      description, applicationCategory: 'EducationalApplication', operatingSystem: 'Web browser', publisher: { '@id': publisher['@id'] },
    });
  } else {
    const crumbs = [{ name: 'OneNetLab', path: '' }];
    if (labName) crumbs.push({ name: vi ? 'Kho lab CCNA' : 'CCNA labs', path: 'labs' });
    crumbs.push({ name: page.name, path });
    graph.push({
      '@type': 'BreadcrumbList',
      itemListElement: crumbs.map((entry, i) => ({
        '@type': 'ListItem', position: i + 1, name: entry.name, item: SITE + pagePath(locale, entry.path),
      })),
    });
    if (labName) graph.push({ '@type': 'LearningResource', ...page, learningResourceType: 'Lab', teaches: 'CCNA 200-301', provider: publisher });
    else if (path === 'courses') graph.push({ '@type': 'Course', ...page, provider: publisher });
    else graph.push({ '@type': 'WebPage', ...page, isPartOf: site });
  }
  return { '@context': 'https://schema.org', '@graph': graph };
}

export function setDocumentText(text: Text, locale: Locale, path: string | undefined) {
  document.title = text.title;
  const head = document.head;
  function meta(key: string, content: string) {
    const attr = key.startsWith('og:') ? 'property' : 'name';
    const node = head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`) ?? document.createElement('meta');
    node.setAttribute(attr, key);
    node.content = content;
    if (!node.isConnected) head.append(node);
  }
  meta('description', text.description);
  meta('robots', path === undefined ? 'noindex,nofollow' : PUBLIC_ROBOTS);
  for (const prefix of ['og:', 'twitter:']) {
    meta(prefix + 'title', text.title);
    meta(prefix + 'description', text.description);
    meta(prefix + 'image', previewImage(locale));
    meta(prefix + 'image:alt', previewAlt(locale));
  }
  meta('og:locale', locale === 'vi' ? 'vi_VN' : 'en_US');
  meta('og:locale:alternate', locale === 'vi' ? 'en_US' : 'vi_VN');

  const schema = head.querySelector<HTMLScriptElement>('script[type="application/ld+json"]');
  if (path === undefined) {
    head.querySelectorAll('link[rel=canonical], link[rel=alternate][hreflang], meta[property="og:url"]').forEach(node => node.remove());
    schema?.remove();
    return;
  }
  meta('og:url', SITE + pagePath(locale, path));
  for (const lang of ['', 'vi', 'en', 'x-default']) {
    const selector = lang ? `link[rel=alternate][hreflang="${lang}"]` : 'link[rel=canonical]';
    const link = head.querySelector<HTMLLinkElement>(selector) ?? document.createElement('link');
    link.rel = lang ? 'alternate' : 'canonical';
    if (lang) link.hreflang = lang;
    link.href = SITE + pagePath(!lang ? locale : lang === 'x-default' ? DEFAULT_LOCALE : lang as Locale, path);
    if (!link.isConnected) head.append(link);
  }
  const script = schema ?? document.createElement('script');
  script.type = 'application/ld+json';
  script.textContent = JSON.stringify(pageGraph(text, locale, path));
  if (!script.isConnected) head.append(script);
}
