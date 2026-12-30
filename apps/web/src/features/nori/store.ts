import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import {
  askNori,
  fetchProviderModels,
  getProviderDefinition,
  noriStatus,
  testProvider,
  type FetchModelsResult,
  type LlmChatMessage,
  type LlmProviderId,
  type LlmProviderProfile,
  type NoriAction,
  type NoriPlace,
  type NoriStatus,
  type NoriStep,
  type NoriTried,
  type Workbench,
} from '@ccna-sim/ai-gateway';
import { apiClient } from '../../services/apiClient';
import { useAuth } from '../../state/auth';
import { useUiPrefs } from '../../i18n/locale';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '/api/v1';

export interface NoriChip {
  action: NoriAction;
  vi: string;
  en: string;
}

/** A place where the learner can ask, and what is on their screen there. */
export interface NoriScene {
  /** Changes when the learner moves on to something else: earlier turns are then left out. */
  key: string;
  place: NoriPlace;
  chips?: NoriChip[];
  /** Read when a question is sent, so it is always the state of that moment. */
  context: (ask: NoriAsk) => string | Promise<string>;
}

export interface NoriAsk {
  action: NoriAction;
  question: string;
  /** Takes the copy of the network that the context was measured on, so that Nori goes on with the same one. */
  onBench: (bench: Workbench) => void;
}

export interface NoriMessage {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  key: string;
  /** The learner pressed Stop, or the answer broke off. */
  cut?: boolean;
  /** What the commands of the answer did on a copy of the network. */
  tried?: NoriTried;
}

interface Ask {
  scene: NoriScene;
  action: NoriAction;
  question: string;
  /** What the learner sees as their message. */
  label: string;
}

/** Why the settings are on screen. */
export type NoriNotice = 'used-up' | 'site-used-up' | 'sign-in' | 'own-key' | 'unavailable';

interface NoriState {
  open: boolean;
  view: 'chat' | 'settings';
  wide: boolean;
  /** An element to stand in, for pages that cover the window. */
  host: HTMLElement | null;
  locks: string[];
  scenes: { id: symbol; get: () => NoriScene }[];
  /** One item picked from a list, such as a question of an exam review. */
  pinned: NoriScene | null;
  messages: NoriMessage[];
  busy: boolean;
  stream: string;
  /** What Nori is at while there is nothing new to read. */
  step: NoriStep | null;
  error: { code: string; message: string } | null;
  notice: NoriNotice | null;
  /** The question that waits for a key, a sign-in or another try. */
  pending: Ask | null;
  draft: string;
  status: NoriStatus | null;
  own: LlmProviderProfile[];
  ownId: LlmProviderId | null;
  useOwn: boolean;
  sessionOnly: boolean;

  show: (open: boolean) => void;
  set: (patch: Partial<Pick<NoriState, 'view' | 'wide' | 'host' | 'draft'>>) => void;
  lock: (who: string, on: boolean) => void;
  ask: (action: NoriAction, question: string, label?: string, scene?: NoriScene) => Promise<void>;
  stop: () => void;
  retry: () => void;
  clear: () => void;
  refresh: () => Promise<void>;
  /** Tries the key, keeps it when it works, then sends the question that was waiting. */
  connect: (profile: LlmProviderProfile, sessionOnly: boolean) => Promise<string | null>;
  models: (profile: LlmProviderProfile) => Promise<FetchModelsResult>;
  chooseOwn: (on: boolean) => void;
  forget: (id: LlmProviderId) => void;
}

// ------------------------------------------------------------------ keys, kept in this browser only

const PROFILES = 'academy:byok:profiles:v1';
const PREFS = 'academy:byok:prefs:v1';

function readOwn(): Pick<NoriState, 'own' | 'ownId' | 'useOwn' | 'sessionOnly'> {
  try {
    const prefs = JSON.parse(localStorage.getItem(PREFS) ?? '{}') as { activeProfileId?: string; storageScope?: string; useOwn?: boolean };
    const raw = JSON.parse(localStorage.getItem(PROFILES) ?? sessionStorage.getItem(PROFILES) ?? '[]') as unknown;
    const all = (Array.isArray(raw) ? raw : []).filter((p): p is LlmProviderProfile => typeof p?.providerId === 'string' && typeof p.model === 'string' && typeof p.apiKey === 'string');
    // One entry for each provider; the one in use wins.
    const active = all.find((p) => p.id === prefs.activeProfileId) ?? all[0];
    const own = [...new Map([...all, ...(active ? [active] : [])].map((p) => [p.providerId, { ...p, id: p.providerId }])).values()];
    const ready = active && (active.apiKey || !getProviderDefinition(active.providerId).apiKeyRequired);
    return { own, ownId: active?.providerId ?? null, useOwn: Boolean(ready) && prefs.useOwn !== false, sessionOnly: prefs.storageScope === 'session' };
  } catch {
    return { own: [], ownId: null, useOwn: false, sessionOnly: false };
  }
}

function writeOwn({ own, ownId, useOwn, sessionOnly }: Pick<NoriState, 'own' | 'ownId' | 'useOwn' | 'sessionOnly'>) {
  try {
    (sessionOnly ? localStorage : sessionStorage).removeItem(PROFILES);
    (sessionOnly ? sessionStorage : localStorage).setItem(PROFILES, JSON.stringify(own));
    localStorage.setItem(PREFS, JSON.stringify({ activeProfileId: ownId, storageScope: sessionOnly ? 'session' : 'local', useOwn }));
  } catch {
    // Storage is blocked: the key works until the page is closed.
  }
}

// ------------------------------------------------------------------ the conversation

const GENERAL: NoriScene = { key: 'general', place: 'general', context: () => '' };
let turn: AbortController | null = null;
/** Lets the browser draw what changed before a long calculation. A hidden tab draws nothing, so it does not wait for that. */
const painted = () => new Promise<void>((go) => (document.hidden ? setTimeout(go) : requestAnimationFrame(() => setTimeout(go))));
let ids = 0;

export const sceneNow = (s: Pick<NoriState, 'pinned' | 'scenes'>): NoriScene => s.pinned ?? s.scenes.at(-1)?.get() ?? GENERAL;
export const isLocked = (s: Pick<NoriState, 'locks'>) => s.locks.length > 0;
const NOTICES: Record<string, NoriNotice> = {
  SIGN_IN: 'sign-in',
  TRIAL_USED_UP: 'used-up',
  SITE_USED_UP: 'site-used-up',
  UNAVAILABLE: 'unavailable',
  AUTH_INVALID: 'own-key',
  MISSING_API_KEY: 'own-key',
  MODEL_NOT_FOUND: 'own-key',
  INVALID_BASE_URL: 'own-key',
  NOT_AN_API: 'own-key',
  NO_CREDIT: 'own-key',
  PROVIDER_REFUSED: 'own-key',
};

export const useNori = create<NoriState>((set, get) => {
  const message = (role: NoriMessage['role'], text: string, key: string, more?: Pick<NoriMessage, 'cut' | 'tried'>) => set((s) => ({ messages: [...s.messages, { id: ++ids, role, text, key, ...more }].slice(-60) }));

  /** The question goes back to waiting, and the settings say why. */
  const hold = (ask: Ask, notice: NoriNotice, error: NoriState['error'] = null) =>
    set((s) => ({
      busy: false,
      pending: ask,
      notice,
      error,
      view: 'settings',
      messages: s.messages.at(-1)?.role === 'user' ? s.messages.slice(0, -1) : s.messages,
    }));

  const send = async (ask: Ask) => {
    get().stop();
    const { scene, action, question, label } = ask;
    message('user', label, scene.key);
    set({ busy: true, stream: '', step: null, error: null, notice: null, pending: null, view: 'chat' });
    const me = (turn = new AbortController());
    const own = get().useOwn ? get().own.find((p) => p.id === get().ownId) : undefined;
    if (!own) {
      const { status } = get();
      if (status && !status.signedIn && !apiClient.getToken()) return hold(ask, 'sign-in');
      if (status?.signedIn && status.remaining <= 0 && Date.parse(status.resetsAt) > Date.now()) return hold(ask, 'used-up');
    }
    let context = '';
    let bench: Workbench | undefined;
    try {
      // A large network takes a moment to copy and measure: the question is painted first.
      await painted();
      context = await scene.context({ action, question, onBench: (b) => (bench = b) });
    } catch (err) {
      // Better an answer without the screen than none.
      console.error('Nori context:', err);
    }
    if (turn !== me) return;
    const history: LlmChatMessage[] = get()
      .messages.slice(0, -1)
      .filter((m) => m.key === scene.key && !m.cut)
      .slice(-6)
      .map((m) => ({ role: m.role, content: m.text }));
    const res = await askNori(
      { place: scene.place, action, language: useUiPrefs.getState().locale === 'en' ? 'en' : 'vi', question: question.slice(0, 2000), context: context.slice(0, 24_000), history },
      {
        apiBase: API_BASE,
        token: apiClient.getToken(),
        own,
        signal: me.signal,
        onText: (t) => {
          if (turn === me) set((s) => ({ stream: s.stream + t, step: null }));
        },
        onRestart: () => {
          if (turn === me) set({ stream: '' });
        },
        onStep: (step) => {
          if (turn === me) set({ step });
        },
        bench: bench && {
          run: async (script) => {
            await painted();
            return bench!.run(script, question);
          },
          verify: async (answer) => {
            await painted();
            return bench!.verify(answer, question);
          },
        },
      },
    );
    if (turn !== me) return;
    turn = null;
    const said = get().stream;
    const left = res.remaining;
    set((s) => ({ busy: false, stream: '', step: null, status: s.status && left !== undefined ? { ...s.status, remaining: left } : s.status }));
    if (said) message('assistant', said, scene.key, res.ok ? { tried: res.tried } : { cut: true });
    if (res.ok) return;
    const notice = NOTICES[res.code];
    if (notice && !said) {
      hold(ask, notice, notice === 'own-key' ? { code: res.code, message: res.message } : null);
      if (notice !== 'own-key') void get().refresh();
    } else set({ error: { code: res.code, message: own ? res.message : '' }, pending: ask });
  };

  return {
    open: false,
    view: 'chat',
    wide: false,
    host: null,
    locks: [],
    scenes: [],
    pinned: null,
    messages: [],
    busy: false,
    stream: '',
    step: null,
    error: null,
    notice: null,
    pending: null,
    draft: '',
    status: null,
    ...readOwn(),

    show: (open) => {
      if (open && isLocked(get())) return;
      set(open ? { open } : { open, pinned: null, wide: false });
      if (open) void get().refresh();
    },
    set: (patch) => set(patch),

    lock: (who, on) => {
      const locks = get().locks.filter((l) => l !== who);
      if (on) {
        locks.push(who);
        get().stop();
        set({ open: false, pinned: null });
      }
      set({ locks });
    },

    ask: async (action, question, label, scene) => {
      if (isLocked(get())) return;
      if (scene) set({ pinned: scene });
      if (!get().open) set({ open: true });
      if (!get().status) await get().refresh();
      await send({ scene: scene ?? sceneNow(get()), action, question: question.trim(), label: label ?? question.trim() });
    },

    stop: () => {
      if (!turn) return;
      turn.abort();
      turn = null;
      const { stream, messages } = get();
      const key = messages.at(-1)?.key ?? '';
      set({ busy: false, stream: '', step: null });
      if (stream) message('assistant', stream, key, { cut: true });
    },

    retry: () => {
      const { pending, messages } = get();
      if (!pending) return;
      // The failed attempt gives way to the new one.
      const at = messages.map((m) => m.role).lastIndexOf('user');
      if (at >= 0 && messages[at]!.text === pending.label) set({ messages: messages.slice(0, at) });
      void send(pending);
    },

    clear: () => {
      get().stop();
      set({ messages: [], error: null, notice: null, pending: null, view: 'chat', pinned: null });
    },

    refresh: async () => {
      const status = await noriStatus(API_BASE, apiClient.getToken());
      if (!status) return;
      set({ status });
      const { notice, pending } = get();
      // Back from signing in: the question waits in the box.
      if (notice === 'sign-in' && status.signedIn) set({ notice: null, view: 'chat', draft: pending?.question || pending?.label || get().draft, pending: null });
    },

    connect: async (profile, sessionOnly) => {
      const res = await testProvider(profile, { apiBase: API_BASE, token: apiClient.getToken() });
      if (!res.ok) return `${res.code}|${res.message}`;
      set((s) => ({ own: [...s.own.filter((p) => p.id !== profile.id), profile], ownId: profile.providerId, useOwn: true, sessionOnly, notice: null, error: null, view: 'chat' }));
      writeOwn(get());
      const { pending } = get();
      if (pending) void send(pending);
      return null;
    },

    models: (profile) => fetchProviderModels(profile, { apiBase: API_BASE, token: apiClient.getToken() }),

    chooseOwn: (useOwn) => {
      set({ useOwn, notice: null, error: null });
      writeOwn(get());
    },

    forget: (id) => {
      set((s) => ({ own: s.own.filter((p) => p.id !== id), ...(s.ownId === id ? { ownId: null, useOwn: false } : {}) }));
      writeOwn(get());
    },
  };
});

useAuth.subscribe((s, prev) => {
  if (s.user?.id === prev.user?.id) return;
  // The next person at this computer does not read the last one's conversation.
  if (prev.user) useNori.getState().clear();
  useNori.setState({ status: null });
  if (useNori.getState().open) void useNori.getState().refresh();
});

/** Makes a page known to Nori while it is on screen. The page opened last is the one asked about. */
export function useNoriContext(scene: NoriScene | undefined): void {
  const latest = useRef(scene);
  latest.current = scene;
  const key = scene?.key;
  const chips = scene?.chips?.map((c) => c.vi).join('|');
  useEffect(() => {
    if (!key) return;
    const id = Symbol(key);
    const last = latest.current!;
    // `latest` may already belong to the next page while this one is leaving.
    const get = () => (latest.current?.key === key ? latest.current : last);
    useNori.setState((s) => ({ scenes: [...s.scenes, { id, get }], pinned: null }));
    return () => useNori.setState((s) => ({ scenes: s.scenes.filter((x) => x.id !== id), pinned: null }));
  }, [key, chips]);
}
