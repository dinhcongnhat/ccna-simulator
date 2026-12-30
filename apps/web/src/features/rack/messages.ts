import type { BasicCommand, CableMedia, DomainError, ProjectedDevice, SessionProjection } from '@ccna-sim/contracts';
import { opticsFor, type Cage } from '@ccna-sim/engine';

const CABLES: Record<CableMedia, [vi: string, en: string]> = {
  'copper-straight': ['Cáp thẳng RJ45', 'Straight-through RJ45'],
  'copper-crossover': ['Cáp chéo RJ45', 'Crossover RJ45'],
  'fiber-mm': ['Cáp quang MM', 'Multimode fiber'],
  'fiber-sm': ['Cáp quang SM', 'Single-mode fiber'],
  'sfp-dac': ['Cáp DAC SFP', 'SFP DAC'],
  console: ['Cáp Console', 'Console cable'],
  power: ['Dây nguồn', 'Power cord'],
  stack: ['Cáp Stack', 'Stack cable'],
};
export const cableName = (media: CableMedia, vi: boolean) => CABLES[media][vi ? 0 : 1];

const VI: Partial<Record<DomainError['code'], string | ((m: string) => string)>> = {
  RACK_OVERLAP: (m) => {
    const hit = /Slot (U\d+) in (.+) is already occupied by (.+)\./.exec(m);
    return hit ? `${hit[1]} của ${hit[2]} đã có ${hit[3]}.` : 'Khe này đã có thiết bị.';
  },
  RACK_OUT_OF_BOUNDS: (m) => {
    const hit = /Placement (.+) exceeds (.+) capacity \((.+)\)/.exec(m);
    return hit ? `${hit[1]} vượt quá ${hit[2]} (${hit[3]}).` : 'Vượt quá chiều cao tủ.';
  },
  RACK_RESERVED_U: 'Khe này được dành riêng, không lắp thiết bị.',
  RACK_DEPTH_EXCEEDED: 'Thiết bị sâu hơn tủ này.',
  DEVICE_NOT_RACK_MOUNTABLE: 'Đây là thiết bị để bàn, không lắp vào tủ được.',
  DEVICE_LOCKED: 'Vị trí đang khóa. Mở khóa rồi mới di chuyển được.',
  SPOT_TAKEN: 'Chỗ này đang có đồ khác.',
  STAND_FULL: (m) => (m.includes('pole') ? 'Cột này đã đủ 3 camera.' : 'Bàn này đã hết chỗ.'),
  STAND_IN_USE: (m) => (m.includes('pole') ? 'Cột còn camera. Thêm cột khác rồi mới bỏ được.' : 'Bàn còn thiết bị. Thêm bàn khác rồi mới bỏ được.'),
  NOT_PILEABLE: 'Chỉ xếp chồng được switch, router, tường lửa và máy chủ.',
  PILE_TOO_HIGH: 'Chồng này đã chạm kệ phía trên.',
  STACK_PORTS: (m) => `Cáp Stack nối vòng: cắm ${/Plug (STACK \d)/.exec(m)?.[1] ?? 'STACK 2'} của máy này vào ${/into (STACK \d)/.exec(m)?.[1] ?? 'STACK 1'} của máy kia.`,
  STACK_TOO_MANY: 'Một cụm Stack có tối đa 8 switch.',
  STACK_TOO_FAR: 'Cáp Stack dài nhất 3 m. Đặt hai switch gần nhau hơn.',
  STAND_NOT_FOUND: 'Bàn hoặc cột này không còn nữa.',
  PORT_OCCUPIED: (m) => {
    const slot = /Unplug the cables in module (\d+) of (.+) first/.exec(m);
    if (slot) return `Module ${slot[1]} của ${slot[2]} còn cáp. Rút cáp trước rồi tháo module.`;
    const hit = /Port (.+?) is already occupied by cable "(.+)"/.exec(m);
    return hit
      ? `Cổng ${hit[1]} đã có cáp ${hit[2]}. Rút cáp đó trước, hoặc kéo đầu cáp sang cổng khác.`
      : 'Cổng đã có cáp.';
  },
  SAME_PORT: 'Không cắm một cổng vào chính nó.',
  SAME_DEVICE: 'Hai cổng nằm trên cùng một thiết bị, nối vậy là tạo vòng lặp. Chọn cổng trên thiết bị khác.',
  WRONG_MEDIA: 'Loại cáp đang chọn không vừa hai cổng này. Chọn "Tự chọn cáp" để hệ thống tự chọn dây và lắp module giúp.',
  ROLE_MISMATCH: 'Hai cổng này khác loại. Mạng nối với mạng, console với console của PC, nguồn với PDU, STACK với STACK.',
  PORT_UNSUPPORTED: 'Cổng này chưa được mô phỏng.',
  PATH_LOOP: 'Nối như vậy tạo thành vòng kín qua patch panel.',
  MIXED_MEDIA_PATH: 'Đường cáp qua patch panel đang trộn hai loại cáp khác nhau.',
  LIMIT_EXCEEDED: (m) => (m.includes('no slot for more ports') ? 'Thiết bị này không có khe để lắp thêm cổng.' : m.includes('no room for the module') ? 'Thiết bị đã hết chỗ cho module này.' : 'Đã chạm giới hạn số lượng của một bài lab.'),
  ENDPOINT_NOT_FOUND: 'Cổng này không còn nữa.',
  DUPLICATE_HOSTNAME: 'Tên này đã có thiết bị khác dùng.',
  NOTHING_TO_UNDO: 'Không còn gì để hoàn tác.',
  NOTHING_TO_REDO: 'Không còn gì để làm lại.',
};

/** The reason a rack or cable action was refused, in the language of the page. */
/** What a switch is in the stack it belongs to: `Stack 2 · Dự phòng`. */
export function stackLine({ number, role, state }: NonNullable<ProjectedDevice['stack']>, vi: boolean): string {
  const as = role === 'Active' ? (vi ? 'Đang điều khiển' : 'Active') : role === 'Standby' ? (vi ? 'Dự phòng' : 'Standby') : role ? (vi ? 'Thành viên' : 'Member') : state === 'Ready' ? '' : state === 'Removed' ? (vi ? 'Mất liên lạc' : 'Unreachable') : vi ? 'Đang vào cụm' : 'Joining';
  return [`Stack #${number}`, as].filter(Boolean).join(' · ');
}

export function explain(error: DomainError, vi: boolean): string {
  const text = vi ? VI[error.code] : undefined;
  return typeof text === 'function' ? text(error.message) : (text ?? error.message);
}

const POWER: [test: RegExp, vi: string, en: string][] = [
  [/^Device Switch OFF$/, 'Công tắc nguồn đang tắt', 'Its power switch is off'],
  [/^No PSU Power Cable$/, 'Chưa cắm dây nguồn vào PDU', 'No power cord to a PDU'],
  [/^PDU Feed OFF$/, 'Ổ PDU đang tắt', 'The PDU outlet is off'],
  [/^PDU Active \((.+)\)$/, 'Điện từ PDU: $1', 'Fed by PDU: $1'],
  [/^Virtual Bench Power/, 'Nguồn ảo, không cần dây', 'Virtual power, no cord needed'],
  [/^Rack Mains ON$/, 'Điện lưới của tủ', 'Rack mains'],
  [/^Master Breaker OFF$/, 'Cầu dao tổng đang ngắt', 'Its master breaker is off'],
  [/^Passive/, 'Không dùng điện', 'Needs no power'],
];
/** Where the power of a device comes from, or why it has none. */
export function powerLine(summary: string, vi: boolean): string {
  const hit = POWER.find(([test]) => test.test(summary));
  return hit ? summary.replace(hit[0], hit[vi ? 1 : 2]).replace(/:out0?(\d+)/g, vi ? ' ổ $1' : ' outlet $1').replace(/ \(Default\)$/, '') : summary;
}

const CAGE_NAMES: Record<string, string> = { ge: 'RJ45 1G', sfp: 'SFP 1G', 'sfp+': 'SFP+ 10G', sfp28: 'SFP28 25G', qsfp28: 'QSFP28 100G' };
/** An expansion module in words: `4 cổng SFP+ 10G`. */
export function moduleName(module: string, vi: boolean): string {
  const [, count, type] = /^(\d+)(.+)$/.exec(module) ?? [];
  return `${count} ${vi ? 'cổng' : count === '1' ? 'port' : 'ports'} ${CAGE_NAMES[type ?? ''] ?? type}`;
}

/** What a cable needed besides itself: `Đã lắp 1000BASE-T vào SW1 Gi0/25.` */
export function fittedNote(commands: BasicCommand[], projection: SessionProjection, vi: boolean): string {
  const parts = commands.flatMap((c) => {
    if (c.type !== 'device.optic') return [];
    const device = projection.devices.find((d) => d.id === c.deviceId);
    const port = device?.ports.find((p) => p.id === c.portId);
    const where = `${device?.hostname ?? c.deviceId} ${port?.nativeName ?? port?.label ?? c.portId}`;
    const type = c.fiber && opticsFor((port?.cage ?? 'sfp') as Cage).find((o) => o.optic === c.fiber)?.module.type;
    if (!c.fiber) return [vi ? `tháo module khỏi ${where}` : `took the module out of ${where}`];
    return [vi ? `lắp module ${type ?? c.fiber} vào ${where}` : `fitted ${type ?? c.fiber} in ${where}`];
  });
  if (!parts.length) return '';
  const text = `${vi ? 'Đã ' : ''}${parts.join(', ')}.`;
  return text[0]!.toUpperCase() + text.slice(1);
}
