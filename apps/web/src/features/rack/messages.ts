import type { CableMedia, DomainError } from '@ccna-sim/contracts';

const CABLES: Record<CableMedia, [vi: string, en: string]> = {
  'copper-straight': ['Cáp thẳng RJ45', 'Straight-through RJ45'],
  'copper-crossover': ['Cáp chéo RJ45', 'Crossover RJ45'],
  'fiber-mm': ['Cáp quang MM', 'Multimode fiber'],
  'fiber-sm': ['Cáp quang SM', 'Single-mode fiber'],
  'sfp-dac': ['Cáp DAC SFP', 'SFP DAC'],
  console: ['Cáp Console', 'Console cable'],
  power: ['Dây nguồn', 'Power cord'],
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
  PORT_OCCUPIED: (m) => {
    const hit = /Port (.+?) is already occupied by cable "(.+)"/.exec(m);
    return hit
      ? `Cổng ${hit[1]} đã có cáp ${hit[2]}. Rút cáp đó trước, hoặc kéo đầu cáp sang cổng khác.`
      : 'Cổng đã có cáp.';
  },
  SAME_PORT: 'Không cắm một cổng vào chính nó.',
  SAME_DEVICE: 'Hai cổng nằm trên cùng một thiết bị.',
  WRONG_MEDIA: 'Loại cáp đang chọn không vừa hai cổng này. Chọn "Tự chọn cáp" để máy chọn giúp.',
  ROLE_MISMATCH: 'Hai cổng khác loại (mạng, quang, console, nguồn) nên không có cáp nào nối được.',
  PORT_UNSUPPORTED: 'Cổng này chưa được mô phỏng.',
  PATH_LOOP: 'Nối như vậy tạo thành vòng kín qua patch panel.',
  MIXED_MEDIA_PATH: 'Đường cáp qua patch panel đang trộn hai loại cáp khác nhau.',
  LIMIT_EXCEEDED: 'Đã chạm giới hạn số lượng của một bài lab.',
  ENDPOINT_NOT_FOUND: 'Cổng này không còn nữa.',
  DUPLICATE_HOSTNAME: 'Tên này đã có thiết bị khác dùng.',
  NOTHING_TO_UNDO: 'Không còn gì để hoàn tác.',
  NOTHING_TO_REDO: 'Không còn gì để làm lại.',
};

/** The reason a rack or cable action was refused, in the language of the page. */
export function explain(error: DomainError, vi: boolean): string {
  const text = vi ? VI[error.code] : undefined;
  return typeof text === 'function' ? text(error.message) : (text ?? error.message);
}
