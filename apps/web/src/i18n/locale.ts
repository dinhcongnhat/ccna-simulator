import { create } from 'zustand';
import { readPath } from '../seo/pages';

export type Locale = 'vi' | 'en';
export type ThemeMode = 'light' | 'dark';

const LOCALE_KEY = 'academy:locale';
// Not the old `academy:theme`: it can hold a `light` picked while light was the default, and dark is the default now.
const THEME_KEY = 'academy:appearance';

function readInitialLocale(): Locale {
  const english = readPath(globalThis.location?.pathname ?? '/').locale === 'en';
  try {
    const saved = localStorage.getItem(LOCALE_KEY);
    // A link to an English page opens in English, and stays so unless the visitor had chosen a language.
    if (english && !saved) localStorage.setItem(LOCALE_KEY, 'en');
    if (english) return 'en';
    if (saved === 'en' || saved === 'vi') return saved;
  } catch {
    // ignore
  }
  return english ? 'en' : 'vi';
}

function readInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // ignore
  }
  return 'dark';
}

interface UiPrefsState {
  locale: Locale;
  theme: ThemeMode;
  setLocale: (locale: Locale) => void;
  setTheme: (theme: ThemeMode) => void;
}

export const useUiPrefs = create<UiPrefsState>((set) => ({
  locale: readInitialLocale(),
  theme: readInitialTheme(),
  setLocale: (locale) => {
    try {
      localStorage.setItem(LOCALE_KEY, locale);
    } catch {
      // ignore
    }
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale;
      // An explicit /en address wins on reload. Keep the same page when switching back to Vietnamese.
      const { pathname, search, hash } = window.location;
      const route = readPath(pathname);
      if (locale === 'vi' && route.locale === 'en') {
        const path = pathname.slice(route.root.length).replace(/^en(?:\.html|\/|$)/, '');
        window.history.replaceState(window.history.state, '', route.root + path + search + hash);
      }
    }
    set({ locale });
  },
  setTheme: (theme) => {
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore
    }
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = theme;
      document.documentElement.style.colorScheme = theme;
    }
    set({ theme });
  },
}));

const MESSAGES = {
  vi: {
    brand: 'OneNetLab',
    brandSub: 'Virtual Network Lab',
    skipToContent: 'Chuyển tới nội dung chính',
    navOverview: 'Tổng quan',
    navPath: 'Lộ trình CCNA',
    navPractice: 'Luyện & Thi',
    navPersonal: 'Lab của tôi',
    navMenu: 'Danh mục',
    navCourses: 'Giáo trình',
    navQuestions: 'Câu hỏi',
    navExam: 'Thi thử',
    navPbq: 'PBQ',
    navLabs: 'Kho Lab',
    navStudio: 'Mô phỏng',
    navDatacenter: 'Trung tâm dữ liệu',
    navAuthoring: 'Soạn Lab',
    navAdmin: 'Quản trị',
    viewLogical2d: 'Sơ đồ',
    viewRack3d: '3D',
    viewRack2d: '2D',
    saved: 'Đã lưu',
    saving: 'Đang lưu…',
    unsaved: 'Chưa lưu',
    capture: 'Gói tin',
    undo: 'Hoàn tác',
    redo: 'Làm lại',
    step: 'Bước',
    converge: 'Hội tụ',
    saveNow: 'Lưu ngay',
    exportJson: 'Xuất JSON',
    importJson: 'Nhập JSON',
    loadRackSlice: 'Lab Rack 42U',
    rackGenerator: 'Tạo Rack',
    autoArrange: 'Tự sắp xếp',
    cableTool: 'Đấu cáp',
    cancelCable: 'Hủy cáp',
    frontView: 'Mặt trước',
    rearView: 'Mặt sau',
    hideCables: 'Ẩn cáp',
    selectedCablesOnly: 'Chỉ cáp chọn',
    lowQuality: 'Đồ họa nhẹ',
    webglFallbackTitle: 'Chế độ 3D chưa sẵn sàng trên trình duyệt này',
    webglFallbackDesc: 'Chuyển sang Mặt tủ Rack 2D hoặc Sơ đồ 2D để đấu nối và cấu hình thiết bị mượt mà.',
    switchToRack2d: 'Mở Mặt tủ Rack 2D',
    deleteDevice: 'Xóa thiết bị',
    clearCanvas: 'Xóa trống',
    loadDemo: 'Nạp Demo',
    checkObjectives: 'Chấm điểm',
    objectives: 'Mục tiêu',
    inspector: 'Thuộc tính',
    tabOverview: 'Tổng quan',
    tabPorts: 'Cổng',
    tabWiring: 'Đấu dây',
    tabPower: 'Nguồn',
    tabCli: 'CLI',
    guiConfig: 'Cấu hình GUI',
    signIn: 'Đăng nhập',
    signOut: 'Đăng xuất',
    disclaimer: 'OneNetLab — Nền tảng mô phỏng mạng giáo dục độc lập.',
  },
  en: {
    brand: 'OneNetLab',
    brandSub: 'Virtual Network Lab',
    skipToContent: 'Skip to main content',
    navOverview: 'Overview',
    navPath: 'CCNA path',
    navPractice: 'Practice & exams',
    navPersonal: 'My Lab',
    navMenu: 'Menu',
    navCourses: 'Courses',
    navQuestions: 'Questions',
    navExam: 'Exam',
    navPbq: 'PBQ',
    navLabs: 'Labs',
    navStudio: 'Sandbox',
    navDatacenter: 'Data Center',
    navAuthoring: 'Authoring',
    navAdmin: 'Admin',
    viewLogical2d: 'Logical',
    viewRack3d: '3D',
    viewRack2d: '2D',
    saved: 'Saved',
    saving: 'Saving…',
    unsaved: 'Unsaved',
    capture: 'Capture',
    undo: 'Undo',
    redo: 'Redo',
    step: 'Step',
    converge: 'Converge',
    saveNow: 'Save',
    exportJson: 'Export JSON',
    importJson: 'Import JSON',
    loadRackSlice: '42U Rack',
    rackGenerator: 'Rack Gen',
    autoArrange: 'Auto-Arrange',
    cableTool: 'Cable',
    cancelCable: 'Cancel Cable',
    frontView: 'Front',
    rearView: 'Rear',
    hideCables: 'Hide Cables',
    selectedCablesOnly: 'Selected Only',
    lowQuality: 'Low Quality',
    webglFallbackTitle: '3D WebGL is unavailable on this browser',
    webglFallbackDesc: 'Switch to interactive Rack 2D or Logical 2D to wire and configure all devices.',
    switchToRack2d: 'Switch to Rack 2D',
    deleteDevice: 'Delete device',
    clearCanvas: 'Clear',
    loadDemo: 'Demo',
    checkObjectives: 'Grade Lab',
    objectives: 'Objectives',
    inspector: 'Inspector',
    tabOverview: 'Overview',
    tabPorts: 'Ports',
    tabWiring: 'Wiring',
    tabPower: 'Power',
    tabCli: 'CLI',
    guiConfig: 'GUI Config',
    signIn: 'Sign In',
    signOut: 'Sign Out',
    disclaimer: 'OneNetLab — Independent virtual network lab platform.',
  },
} as const;

export type MessageKey = keyof (typeof MESSAGES)['vi'];

export function t(locale: Locale, key: MessageKey): string {
  return MESSAGES[locale][key];
}
