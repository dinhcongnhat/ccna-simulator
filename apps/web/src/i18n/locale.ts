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
    // ignore
  }
  return 'vi';
}

function readInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // ignore
  }
  return 'light';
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
    brand: 'CNETLAB',
    brandSub: 'Virtual Network Lab',
    skipToContent: 'Chuyển tới nội dung chính',
    navOverview: 'Tổng quan',
    navCourses: 'Giáo trình',
    navQuestions: 'Câu hỏi',
    navExam: 'Thi thử',
    navPbq: 'PBQ',
    navLabs: 'Kho Lab',
    navStudio: 'Sandbox',
    navDatacenter: 'Data Center',
    navAuthoring: 'Soạn Lab',
    navAdmin: 'Quản trị',
    viewLogical2d: 'Sơ đồ',
    viewRackSplit: 'Rack 2D + 3D',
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
    isoView: 'Góc 3D',
    resetCam: 'Đặt lại góc nhìn',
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
    disclaimer: 'CNETLAB — Nền tảng mô phỏng mạng giáo dục độc lập.',
  },
  en: {
    brand: 'CNETLAB',
    brandSub: 'Virtual Network Lab',
    skipToContent: 'Skip to main content',
    navOverview: 'Overview',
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
    viewRackSplit: 'Rack 2D + 3D',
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
    isoView: '3D Iso',
    resetCam: 'Reset View',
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
    disclaimer: 'CNETLAB — Independent virtual network lab platform.',
  },
} as const;

export type MessageKey = keyof (typeof MESSAGES)['vi'];

export function t(locale: Locale, key: MessageKey): string {
  return MESSAGES[locale][key];
}
