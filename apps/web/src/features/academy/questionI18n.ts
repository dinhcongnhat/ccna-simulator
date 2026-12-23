import type { ExamQuestion } from '@ccna-sim/engine';
import type { ImportQuestionItem } from '@ccna-sim/contracts';
import type { Locale } from '../../i18n/locale';
import translations from './questionTranslations.json';

/** One translated question. Every original stays in its own file; this holds the other language only. */
interface Translation {
  /** Fingerprints of the original stem and explanation: an edited original no longer uses its old translation. */
  h: string[];
  /** Language the original stem and choices are written in; `s` and `t` are in the other one. */
  l: string;
  s: string;
  /** Language the original explanation is written in; `x` is in the other one. */
  xl: string;
  x: string;
  /** Original text to translated text, for choices, matching pairs and diagram labels that differ. */
  t?: Record<string, string>;
}

const VIETNAMESE = /[ăâđêôơưạ-ỹàáãéìíòóõùúýĩũ]/i;
const BANK = translations as unknown as Record<string, Translation>;

export function fingerprint(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

const prefixed = (stem: string, translated: string, locale: Locale) => {
  const number = /^\[Câu (\d+)\]/.exec(stem)?.[1];
  return number ? `[${locale === 'vi' ? 'Câu' : 'Question'} ${number}] ${translated}` : translated;
};

export interface LocalQuestion {
  stem: string;
  choices: ImportQuestionItem['choices'];
  topology: ImportQuestionItem['topology'];
  explanation: string;
  /** Shows an original string (a matching pair, an ordered step) in the reader's language. Answers keep the originals. */
  text: (original: string) => string;
  /** Set when the question, such as an imported one, exists in one language only. */
  onlyIn?: Locale;
}

export function localizeQuestion(q: ImportQuestionItem, locale: Locale): LocalQuestion {
  const entry = BANK[q.externalId];
  const fresh = entry?.h[0] === fingerprint(q.stem);
  const map = entry && fresh && entry.l !== locale ? (entry.t ?? {}) : undefined;
  const text = (original: string) => map?.[original] ?? original;
  // A diagram is not always written in the language of its question, so its labels go by their own text.
  const diagram = (original?: string) =>
    original && fresh && VIETNAMESE.test(original) === (locale === 'en') ? (entry?.t?.[original] ?? original) : original;
  return {
    stem: map ? prefixed(q.stem, entry!.s, locale) : q.stem.replace(/^\[Câu (\d+)\]/, locale === 'vi' ? '[Câu $1]' : '[Question $1]'),
    choices: map ? q.choices.map((c) => ({ ...c, text: text(c.text) })) : q.choices,
    topology: q.topology && {
      ...q.topology,
      title: diagram(q.topology.title),
      note: diagram(q.topology.note),
      nodes: q.topology.nodes.map((n) => ({ ...n, subtitle: diagram(n.subtitle) })),
    },
    explanation:
      entry && entry.xl !== locale && entry.h[1] === fingerprint(q.explanation) ? entry.x : q.explanation,
    text,
    onlyIn: !fresh && q.language !== locale ? q.language : undefined,
  };
}

/** The same for a question of the timed practice exam, which is written in English. */
export function localizeExamQuestion(q: ExamQuestion, locale: Locale) {
  const entry = locale === 'vi' ? BANK[`ccna-${q.id}`] : undefined;
  return {
    prompt: entry?.s ?? q.prompt,
    explain: entry?.x ?? q.explain,
    option: (text: string) => entry?.t?.[text] ?? text,
  };
}

/** Questions the server seeds for the short graded exam. It sends them without a bank id, so they are found by their text. */
const SEEDED: Record<string, string> = {
  'Hai PC cùng subnet IPv4 nhưng thuộc hai VLAN khác nhau, không có router định tuyến giữa chúng. Điều gì xảy ra khi PC1 ping PC2?':
    'Two PCs are in the same IPv4 subnet but in different VLANs, with no router between them. What happens when PC1 pings PC2?',
  'Ping thành công vì cùng subnet.': 'The ping succeeds because they share a subnet.',
  'Ping thất bại vì hai VLAN là hai broadcast domain tách biệt.': 'The ping fails because the two VLANs are separate broadcast domains.',
  'Switch tự động bật OSPF giữa hai VLAN.': 'The switch turns on OSPF between the two VLANs by itself.',
  'PC2 tự chuyển VLAN.': 'PC2 changes its VLAN by itself.',
  'VLAN phân tách miền broadcast ở Layer 2; cần thiết bị định tuyến Layer 3 (Router/L3 Switch) để liên lạc giữa các VLAN.':
    'VLANs separate broadcast domains at Layer 2; a Layer 3 device (router or Layer 3 switch) is needed to communicate between them.',
  'Một subnet IPv4 /26 có bao nhiêu địa chỉ host khả dụng?': 'How many usable host addresses does an IPv4 /26 subnet have?',
  '/26 có 6 bit host: 2^6 - 2 = 62 địa chỉ host khả dụng.': 'A /26 has 6 host bits: 2^6 - 2 = 62 usable host addresses.',
  'Trong tủ Rack Data Center, một Patch Panel Cat6 thụ động có tạo thêm hop Layer 2 hay địa chỉ MAC mới không?':
    'In a data center rack, does a passive Cat6 patch panel add a Layer 2 hop or a new MAC address?',
  'Có, nó hoạt động như một switch không quản lý.': 'Yes, it works like an unmanaged switch.',
  'Không, nó chỉ đấu nối cơ-điện 1-1 giữa cổng front và rear.': 'No, it only connects each front port to its rear port, one to one.',
  'Có, nó tự chạy STP để chặn vòng lặp.': 'Yes, it runs STP by itself to block loops.',
  'Chỉ tạo hop khi cắm cáp crossover.': 'It adds a hop only when a crossover cable is used.',
  'Patch panel thụ động chỉ nối thông dây đồng 1-1 giữa front và rear; không có CPU, MAC hay STP.':
    'A passive patch panel only joins the copper one to one between front and rear; it has no CPU, MAC address or STP.',
  'Tham số nào bắt buộc phải KHỚP giữa hai router trên cùng liên kết để thiết lập OSPF adjacency?':
    'Which parameter must MATCH between two routers on the same link for an OSPF adjacency to form?',
  'OSPF Area ID và Hello/Dead timers': 'OSPF area ID and Hello/Dead timers',
  'Area ID và Hello/Dead timers phải khớp nhau; Router ID bắt buộc khác nhau và Process ID chỉ có ý nghĩa cục bộ.':
    'The area ID and the Hello/Dead timers must match; the router IDs must differ, and the process ID only matters locally.',
  'Khi bật DHCP Snooping cho VLAN 10 trên Switch, cổng nào cần cấu hình `ip dhcp snooping trust`?':
    'When DHCP snooping is enabled for VLAN 10 on a switch, which port needs `ip dhcp snooping trust`?',
  'Cổng nối trực tiếp máy trạm người dùng': 'The port that connects directly to a user workstation',
  'Cổng uplink hướng tới DHCP Server hợp lệ': 'The uplink toward the legitimate DHCP server',
  'Tất cả cổng access trên switch': 'Every access port on the switch',
  'Cổng Console': 'The console port',
  'Chỉ đánh dấu trust cho cổng hướng tới DHCP Server hợp lệ để chặn Rogue DHCP Server trên cổng người dùng.':
    'Trust only the port toward the legitimate DHCP server, so rogue DHCP servers on user ports are blocked.',
};

let byText: Map<string, Translation> | undefined;

/** A question sent by the server: the seeded ones, or ones imported there from this bank. */
export function localizeServerQuestion(stem: string, locale: Locale) {
  byText ??= new Map(Object.values(BANK).map((entry) => [entry.h[0]!, entry]));
  const entry = byText.get(fingerprint(stem));
  const text = (original: string) =>
    (entry && entry.l !== locale ? entry.t?.[original] : undefined) ?? (locale === 'en' ? SEEDED[original] : undefined) ?? original;
  return {
    stem: entry && entry.l !== locale ? prefixed(stem, entry.s, locale) : text(stem),
    text,
    explanation: (original: string) =>
      entry && entry.xl !== locale && entry.h[1] === fingerprint(original) ? entry.x : text(original),
  };
}
