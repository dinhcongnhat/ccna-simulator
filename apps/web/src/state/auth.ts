import { create } from 'zustand';
import { apiClient, type AuthProviders, type AuthUser } from '../services/apiClient';

const USER_CACHE_KEY = 'cnetlab:user';

function readCachedUser(): AuthUser | null {
  if (!apiClient.hasToken) return null;
  try {
    const raw = localStorage.getItem(USER_CACHE_KEY) ?? sessionStorage.getItem(USER_CACHE_KEY);
    return raw ? (JSON.parse(raw) as AuthUser) : null;
  } catch {
    return null;
  }
}

function writeCachedUser(user: AuthUser | null, remember: boolean) {
  try {
    sessionStorage.removeItem(USER_CACHE_KEY);
    localStorage.removeItem(USER_CACHE_KEY);
    if (user) (remember ? localStorage : sessionStorage).setItem(USER_CACHE_KEY, JSON.stringify(user));
  } catch {
    // storage unavailable: the session lives in memory only
  }
}

function rememberedSession(): boolean {
  try {
    return localStorage.getItem('academy:authToken') !== null;
  } catch {
    return false;
  }
}

/**
 * Account state. A user exists only after the server authenticated them; when the API is down
 * the app keeps working as a guest (labs, exams and My Lab stay local to the browser) but never
 * invents an account or a role.
 */
interface AuthState {
  user: AuthUser | null;
  /** True once the stored token has been checked with the server (or there was none). */
  ready: boolean;
  loading: boolean;
  error: string | null;
  providers: AuthProviders | null;
  /** False when the last attempt could not reach the API at all. */
  serverReachable: boolean;
  hydrate: () => Promise<void>;
  loadProviders: () => Promise<void>;
  login: (email: string, password: string, remember: boolean) => Promise<boolean>;
  register: (email: string, password: string, displayName: string, acceptTerms: boolean, remember: boolean) => Promise<boolean>;
  completeOAuth: (code: string) => Promise<boolean>;
  updateProfile: (displayName: string) => Promise<boolean>;
  logout: () => void;
  clearError: () => void;
  setError: (message: string | null) => void;
}

export const useAuth = create<AuthState>((set, get) => ({
  user: readCachedUser(),
  ready: !apiClient.hasToken,
  loading: false,
  error: null,
  providers: null,
  serverReachable: true,

  hydrate: async () => {
    if (!apiClient.hasToken) {
      set({ ready: true });
      return;
    }
    const res = await apiClient.me();
    if (res.ok) {
      writeCachedUser(res.data, rememberedSession());
      set({ user: res.data, ready: true, serverReachable: true });
    } else if (res.status === 401 || res.status === 403) {
      get().logout();
      set({ ready: true });
    } else {
      // Server unreachable: keep the cached profile until it can be re-checked.
      set({ ready: true, serverReachable: res.status !== 0 });
    }
  },

  loadProviders: async () => {
    const res = await apiClient.providers();
    if (res.ok) set({ providers: res.data, serverReachable: true });
    else set({ providers: null, serverReachable: res.status !== 0 });
  },

  login: async (email, password, remember) => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      set({ error: 'Vui lòng nhập đầy đủ email và mật khẩu.' });
      return false;
    }
    set({ loading: true, error: null });
    const res = await apiClient.login(cleanEmail, password);
    if (res.ok) {
      apiClient.setToken(res.data.token, remember);
      writeCachedUser(res.data.user, remember);
      set({ user: res.data.user, loading: false, error: null, serverReachable: true });
      return true;
    }
    set({
      loading: false,
      serverReachable: res.status !== 0,
      error: res.status === 0 ? 'Không kết nối được máy chủ. Vui lòng thử lại sau.' : res.message,
    });
    return false;
  },

  register: async (email, password, displayName, acceptTerms, remember) => {
    const cleanEmail = email.trim().toLowerCase();
    if (!acceptTerms) {
      set({ error: 'Bạn cần đồng ý Điều khoản sử dụng và Chính sách bảo mật.' });
      return false;
    }
    set({ loading: true, error: null });
    const res = await apiClient.register(cleanEmail, password, displayName.trim() || cleanEmail.split('@')[0]!, acceptTerms);
    if (res.ok) {
      apiClient.setToken(res.data.token, remember);
      writeCachedUser(res.data.user, remember);
      set({ user: res.data.user, loading: false, error: null, serverReachable: true });
      return true;
    }
    set({
      loading: false,
      serverReachable: res.status !== 0,
      error: res.status === 0 ? 'Không kết nối được máy chủ. Vui lòng thử lại sau.' : res.message,
    });
    return false;
  },

  completeOAuth: async (code) => {
    set({ loading: true, error: null });
    const res = await apiClient.exchangeOAuthCode(code);
    if (res.ok) {
      apiClient.setToken(res.data.token, true);
      writeCachedUser(res.data.user, true);
      set({ user: res.data.user, loading: false, ready: true });
      return true;
    }
    set({ ready: true, loading: false, error: res.message });
    return false;
  },

  updateProfile: async (displayName) => {
    const res = await apiClient.updateProfile(displayName);
    if (!res.ok) {
      set({ error: res.message });
      return false;
    }
    writeCachedUser(res.data, rememberedSession());
    set({ user: res.data, error: null });
    return true;
  },

  logout: () => {
    apiClient.setToken(null);
    writeCachedUser(null, false);
    set({ user: null, error: null });
  },

  clearError: () => set({ error: null }),
  setError: (message) => set({ error: message }),
}));

apiClient.onUnauthorized = () => useAuth.getState().logout();
