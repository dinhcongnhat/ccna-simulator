import { create } from 'zustand';

export type Locale = 'vi' | 'en';
export type ThemeMode = 'light' | 'dark';

const LOCALE_KEY = 'academy:locale';
const THEME_KEY = 'academy:theme';

function readInitialLocale(): Locale {
  try {
    const saved = localStorage.getItem(LOCALE_KEY);
    if (saved === 'en' || saved === 'vi') return saved;
  } catch {
    // ignore private browsing errors
  }
  return 'vi'; // Vietnamese default per specification
}

function readInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // ignore
  }
  return 'light'; // Calm light workbench default per docs/academy-06-ui.md
}

interface UiPrefsState {
  locale: Locale;
  theme: ThemeMode;
  sidebarOpen: boolean;
  setLocale: (locale: Locale) => void;
  setTheme: (theme: ThemeMode) => void;
  toggleSidebar: () => void;
}

export const useUiPrefs = create<UiPrefsState>((set) => ({
  locale: readInitialLocale(),
  theme: readInitialTheme(),
  sidebarOpen: false,
  setLocale: (locale) => {
    try {
      localStorage.setItem(LOCALE_KEY, locale);
    } catch {
      // ignore
    }
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale;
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
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
}));

const MESSAGES = {
  vi: {
    brand: 'Network Academy',
    brandSub: 'Nền tảng học mạng & Data Center Lab 3D',
    skipToContent: 'Chuyển tới nội dung chính',
    navOverview: 'Tổng quan',
    navCourses: 'Giáo trình',
    navQuestions: 'Câu hỏi',
    navExam: 'Thi thử',
    navPbq: 'PBQ',
    navLabs: 'Kho Lab',
    navStudio: 'Lab Studio',
    navDatacenter: 'Data Center 3D',
    navAuthoring: 'Soạn Lab',
    navAdmin: 'Quản trị',
    viewLogical2d: 'Sơ đồ 2D',
    viewRack3d: 'Tủ Rack 3D',
    viewRack2d: 'Mặt tủ 2D',
    saved: 'Đã lưu',
    saving: 'Đang lưu…',
    unsaved: 'Chưa lưu',
    capture: 'Bắt gói tin',
    undo: 'Hoàn tác',
    redo: 'Làm lại',
    step: 'Bước',
    converge: 'Hội tụ',
    saveNow: 'Lưu ngay',
    exportJson: 'Xuất JSON',
    importJson: 'Nhập JSON',
    loadRackSlice: 'Lab Rack 42U',
    rackGenerator: 'Tạo tủ Rack',
    autoArrange: 'Tự sắp xếp',
    cableTool: 'Đấu cáp',
    cancelCable: 'Hủy đấu cáp (Esc)',
    frontView: 'Mặt trước',
    rearView: 'Mặt sau',
    isoView: 'Góc 3D',
    resetCam: 'Đặt lại góc nhìn',
    hideCables: 'Ẩn cáp',
    selectedCablesOnly: 'Chỉ cáp đang chọn',
    lowQuality: 'Đồ họa nhẹ',
    webglFallbackTitle: 'WebGL không khả dụng hoặc đã mất ngữ cảnh đồ họa',
    webglFallbackDesc: 'Tiến độ Lab và kết nối mạng vẫn được bảo toàn. Bạn có thể thao tác đầy đủ bằng Mặt tủ Rack 2D.',
    switchToRack2d: 'Chuyển sang Mặt tủ 2D',
    deleteDevice: 'Xóa thiết bị',
    clearCanvas: 'Xóa trống',
    loadDemo: 'Nạp Demo',
    checkObjectives: 'Chấm điểm Lab',
    objectives: 'Mục tiêu Lab',
    inspector: 'Thuộc tính',
    tabOverview: 'Tổng quan',
    tabPorts: 'Cổng',
    tabWiring: 'Đấu dây',
    tabPower: 'Nguồn / PDU',
    tabCli: 'CLI',
    disclaimer: 'Nền tảng đào tạo mô phỏng độc lập — không phải sản phẩm hoặc kỳ thi chính thức của Cisco.',
  },
  en: {
    brand: 'Network Academy',
    brandSub: 'CCNA Simulator & Data Center Lab 3D',
    skipToContent: 'Skip to main content',
    navOverview: 'Overview',
    navCourses: 'Courses',
    navQuestions: 'Question Bank',
    navExam: 'Exam',
    navPbq: 'PBQ',
    navLabs: 'Labs',
    navStudio: 'Sandbox',
    navDatacenter: 'Data Center 3D',
    navAuthoring: 'Authoring',
    navAdmin: 'Admin',
    viewLogical2d: 'Logical 2D',
    viewRack3d: 'Rack 3D',
    viewRack2d: 'Rack 2D',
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
    loadRackSlice: '42U Rack Slice',
    rackGenerator: 'Rack Generator',
    autoArrange: 'Auto-Arrange',
    cableTool: 'Cable Tool',
    cancelCable: 'Cancel Cable (Esc)',
    frontView: 'Front',
    rearView: 'Rear',
    isoView: 'Isometric',
    resetCam: 'Reset Camera',
    hideCables: 'Hide Cables',
    selectedCablesOnly: 'Selected Only',
    lowQuality: 'Low Quality',
    webglFallbackTitle: 'WebGL unavailable or graphics context lost',
    webglFallbackDesc: 'Your lab topology, cables, and CLI state are safe. Continue with full keyboard-accessible 2D Rack Elevation.',
    switchToRack2d: 'Switch to Rack 2D',
    deleteDevice: 'Delete device',
    clearCanvas: 'Clear',
    loadDemo: 'Load demo',
    checkObjectives: 'Check Objectives',
    objectives: 'Lab Objectives',
    inspector: 'Inspector',
    tabOverview: 'Overview',
    tabPorts: 'Ports',
    tabWiring: 'Wiring',
    tabPower: 'Power / PDU',
    tabCli: 'CLI',
    disclaimer: 'Independent educational network simulator — not an official Cisco product or certification exam.',
  },
} as const;

export type MessageKey = keyof (typeof MESSAGES)['vi'];

export function t(locale: Locale, key: MessageKey): string {
  return MESSAGES[locale][key];
}
