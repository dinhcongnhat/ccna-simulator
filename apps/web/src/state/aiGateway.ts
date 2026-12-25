import { create } from 'zustand';
import {
  buildHarnessPrompt,
  callLlmGateway,
  compileDataCenterContextFile,
  compileTopologyContextFile,
  fetchProviderModels,
  generateOfflineGroundedResponse,
  getProviderDefinition,
  testLlmProfileConnection,
  type AiActiveContext,
  type AiLanguage,
  type AiPedagogyMode,
  type AiQuickAction,
  type CompiledHarnessPrompt,
  type DiscoveredModel,
  type FetchModelsResult,
  type LessonContextPayload,
  type LlmChatMessage,
  type LlmErrorCode,
  type LlmGatewayResult,
  type LlmProviderProfile,
  type LlmUsageStats,
  type NetworkContextFile,
  type QuestionContextPayload,
} from '@ccna-sim/ai-gateway';
import { useStudio } from './studio';
import { useNetwork } from './network';
import { useStudy } from './study';
import { apiClient } from '../services/apiClient';
import { useUiPrefs } from '../i18n/locale';

const STORAGE_PROFILES_KEY = 'academy:byok:profiles:v1';
const STORAGE_PREFS_KEY = 'academy:byok:prefs:v1';
const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '/api/v1';

export type KeyStorageScope = 'local' | 'session';
export type AiDrawerTab = 'chat' | 'gateway' | 'context';

export interface AiChatEntry {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: number;
  intent?: CompiledHarnessPrompt['intent'];
  contextLabel?: string;
  providerName?: string;
  model?: string;
  transportUsed?: 'proxy' | 'direct' | 'offline';
  latencyMs?: number;
  usage?: LlmUsageStats;
  errorCode?: LlmErrorCode;
  isOfflineFallback?: boolean;
  interrupted?: boolean;
}

interface StoredPrefs {
  activeProfileId: string | null;
  pedagogy: AiPedagogyMode;
  storageScope: KeyStorageScope;
}

function readPrefs(): StoredPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_PREFS_KEY);
    if (!raw) return { activeProfileId: null, pedagogy: 'coach', storageScope: 'local' };
    const parsed = JSON.parse(raw) as Partial<StoredPrefs>;
    return {
      activeProfileId: typeof parsed.activeProfileId === 'string' ? parsed.activeProfileId : null,
      pedagogy: parsed.pedagogy === 'socratic' ? 'socratic' : 'coach',
      storageScope: parsed.storageScope === 'session' ? 'session' : 'local',
    };
  } catch {
    return { activeProfileId: null, pedagogy: 'coach', storageScope: 'local' };
  }
}

function writePrefs(prefs: StoredPrefs) {
  try {
    localStorage.setItem(STORAGE_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore private browsing quota errors
  }
}

function readProfiles(scope: KeyStorageScope): LlmProviderProfile[] {
  try {
    const primary = scope === 'session' ? sessionStorage : localStorage;
    const secondary = scope === 'session' ? localStorage : sessionStorage;
    const raw = primary.getItem(STORAGE_PROFILES_KEY) ?? secondary.getItem(STORAGE_PROFILES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LlmProviderProfile[]) : [];
  } catch {
    return [];
  }
}

function writeProfiles(profiles: LlmProviderProfile[], scope: KeyStorageScope) {
  try {
    const target = scope === 'session' ? sessionStorage : localStorage;
    const other = scope === 'session' ? localStorage : sessionStorage;
    target.setItem(STORAGE_PROFILES_KEY, JSON.stringify(profiles));
    other.removeItem(STORAGE_PROFILES_KEY);
  } catch {
    // ignore storage errors
  }
}

function describeContext(ctx: AiActiveContext, locale: AiLanguage): string {
  if (ctx.kind === 'lab') {
    return `${ctx.file.labTitle} (rev ${ctx.file.revision} · ${ctx.file.stats.deviceCount} ${locale === 'vi' ? 'thiết bị' : 'devices'})`;
  }
  if (ctx.kind === 'question') {
    return `${locale === 'vi' ? 'Câu hỏi' : 'Question'} ${ctx.question.questionId} (${ctx.question.domainTag})`;
  }
  if (ctx.kind === 'lesson') {
    return `${locale === 'vi' ? 'Bài học' : 'Lesson'}: ${ctx.lesson.title}`;
  }
  return locale === 'vi' ? 'Hỏi đáp CCNA 200-301' : 'CCNA 200-301 General Study';
}

let inFlightController: AbortController | null = null;

interface AiGatewayState {
  drawerOpen: boolean;
  drawerTab: AiDrawerTab;
  examLocked: boolean;
  activeRoute: string;

  // BYOK Multi-Provider Profiles (strictly client-side!)
  profiles: LlmProviderProfile[];
  activeProfileId: string | null;
  pedagogy: AiPedagogyMode;
  storageScope: KeyStorageScope;
  connectionTestBusy: boolean;
  lastConnectionTest: { ok: boolean; message: string; latencyMs?: number; testedAt: number } | null;
  discoveredModels: DiscoveredModel[];
  discoverModelsBusy: boolean;
  discoverModelsNotice: string | null;

  // Live Context File + Contextual Targets
  datacenterContextFile: NetworkContextFile | null;
  topologyContextFile: NetworkContextFile | null;
  activeQuestion: QuestionContextPayload | null;
  activeLesson: LessonContextPayload | null;
  /** Explicit target pinned when user clicks AI icon on a specific question/item. */
  pinnedContext: AiActiveContext | null;

  // Chat state
  messages: AiChatEntry[];
  busy: boolean;
  streamText: string;
  lastCompiledPrompt: CompiledHarnessPrompt | null;
  lastError: { code: LlmErrorCode; message: string } | null;
  lastUserInput: { query: string; quickAction?: AiQuickAction; context: AiActiveContext } | null;

  // Actions
  setDrawerOpen: (open: boolean) => void;
  setDrawerTab: (tab: AiDrawerTab) => void;
  setRouteAndExamLock: (routeView: string, examLocked: boolean) => void;
  setActiveQuestion: (q: QuestionContextPayload | null) => void;
  setActiveLesson: (l: LessonContextPayload | null) => void;
  clearPinnedContext: () => void;

  // Live context compilers (auto-called on topology/cable/CLI changes)
  refreshDataCenterContextFile: () => NetworkContextFile;
  refreshTopologyContextFile: () => NetworkContextFile;
  resolveCurrentContext: () => AiActiveContext;

  // Profile management
  upsertProfile: (profile: LlmProviderProfile) => void;
  deleteProfile: (id: string) => void;
  setActiveProfile: (id: string) => void;
  setPedagogy: (mode: AiPedagogyMode) => void;
  setStorageScope: (scope: KeyStorageScope) => void;
  testProfile: (profile: LlmProviderProfile) => Promise<LlmGatewayResult>;
  discoverModels: (profile: LlmProviderProfile) => Promise<FetchModelsResult>;

  // Prompting & Chat
  sendMessage: (query: string, quickAction?: AiQuickAction, explicitContext?: AiActiveContext) => Promise<void>;
  triggerContextAsk: (context: AiActiveContext, quickAction: AiQuickAction, customQuery?: string) => void;
  openContextInspector: (explicitContext?: AiActiveContext) => void;
  retryLast: () => Promise<void>;
  abortInFlight: () => void;
  clearMessages: () => void;
}

const initialPrefs = readPrefs();
const initialProfiles = readProfiles(initialPrefs.storageScope);
const initialActiveId =
  initialPrefs.activeProfileId && initialProfiles.some((p) => p.id === initialPrefs.activeProfileId)
    ? initialPrefs.activeProfileId
    : initialProfiles[0]?.id ?? null;

export const useAiGateway = create<AiGatewayState>((set, get) => ({
  drawerOpen: false,
  drawerTab: 'chat',
  examLocked: false,
  activeRoute: 'sandbox',

  profiles: initialProfiles,
  activeProfileId: initialActiveId,
  pedagogy: initialPrefs.pedagogy,
  storageScope: initialPrefs.storageScope,
  connectionTestBusy: false,
  lastConnectionTest: null,
  discoveredModels: [],
  discoverModelsBusy: false,
  discoverModelsNotice: null,

  datacenterContextFile: null,
  topologyContextFile: null,
  activeQuestion: null,
  activeLesson: null,
  pinnedContext: null,

  messages: [],
  busy: false,
  streamText: '',
  lastCompiledPrompt: null,
  lastError: null,
  lastUserInput: null,

  setDrawerOpen: (open) => {
    if (open && get().examLocked) {
      set({ drawerOpen: true, drawerTab: 'chat' });
      return;
    }
    if (open) {
      // Ensure live context file is fresh the instant drawer opens
      const r = get().activeRoute;
      if (r === 'datacenter') get().refreshDataCenterContextFile();
      else if (r === 'sandbox' || r === 'lab') get().refreshTopologyContextFile();
    }
    set({ drawerOpen: open });
  },

  setDrawerTab: (drawerTab) => set({ drawerTab }),

  setRouteAndExamLock: (routeView, examLocked) => {
    if (examLocked || get().activeRoute !== routeView) get().abortInFlight();
    const prevRoute = get().activeRoute;
    const routeChanged = prevRoute !== routeView;
    set((s) => ({
      activeRoute: routeView,
      examLocked,
      // Auto-close drawer on controlled exam lock OR when navigating between pages so toolbars stay unobstructed
      drawerOpen: examLocked || routeChanged ? false : s.drawerOpen,
      pinnedContext: routeChanged ? null : s.pinnedContext,
    }));
    if (routeView === 'datacenter') {
      get().refreshDataCenterContextFile();
    } else if (routeView === 'sandbox' || routeView === 'lab') {
      get().refreshTopologyContextFile();
    }
  },

  setActiveQuestion: (activeQuestion) => set({ activeQuestion }),
  setActiveLesson: (activeLesson) => set({ activeLesson }),
  clearPinnedContext: () => set({ pinnedContext: null }),

  refreshDataCenterContextFile: () => {
    const st = useStudio.getState();
    const file = compileDataCenterContextFile(st.runtime, st.projection, st.gradeReport ?? null);
    set({ datacenterContextFile: file });
    return file;
  },

  refreshTopologyContextFile: () => {
    const net = useNetwork.getState();
    const study = useStudy.getState();
    const file = compileTopologyContextFile(net.topology, {
      revision: net.configVersion,
      run: study.run,
      results: study.results,
    });
    set({ topologyContextFile: file });
    return file;
  },

  resolveCurrentContext: () => {
    const s = get();
    if (s.pinnedContext) return s.pinnedContext;
    if (s.activeRoute === 'datacenter') {
      const file = s.datacenterContextFile ?? s.refreshDataCenterContextFile();
      return { kind: 'lab', file };
    }
    if (s.activeRoute === 'sandbox' || s.activeRoute === 'lab') {
      const file = s.topologyContextFile ?? s.refreshTopologyContextFile();
      return { kind: 'lab', file };
    }
    if (s.activeRoute === 'questions' && s.activeQuestion) {
      return { kind: 'question', question: s.activeQuestion };
    }
    if (s.activeRoute === 'courses' && s.activeLesson) {
      return { kind: 'lesson', lesson: s.activeLesson };
    }
    return { kind: 'general', view: s.activeRoute };
  },

  upsertProfile: (profile) => {
    set((s) => {
      const exists = s.profiles.some((p) => p.id === profile.id);
      const next = exists ? s.profiles.map((p) => (p.id === profile.id ? profile : p)) : [...s.profiles, profile];
      writeProfiles(next, s.storageScope);
      const nextActive = profile.id;
      writePrefs({ activeProfileId: nextActive, pedagogy: s.pedagogy, storageScope: s.storageScope });
      return { profiles: next, activeProfileId: nextActive, lastError: null };
    });
  },

  deleteProfile: (id) => {
    set((s) => {
      const next = s.profiles.filter((p) => p.id !== id);
      const nextActive = s.activeProfileId === id ? (next[0]?.id ?? null) : s.activeProfileId;
      writeProfiles(next, s.storageScope);
      writePrefs({ activeProfileId: nextActive, pedagogy: s.pedagogy, storageScope: s.storageScope });
      return { profiles: next, activeProfileId: nextActive };
    });
  },

  setActiveProfile: (id) => {
    set((s) => {
      writePrefs({ activeProfileId: id, pedagogy: s.pedagogy, storageScope: s.storageScope });
      return { activeProfileId: id, lastError: null };
    });
  },

  setPedagogy: (pedagogy) => {
    set((s) => {
      writePrefs({ activeProfileId: s.activeProfileId, pedagogy, storageScope: s.storageScope });
      return { pedagogy };
    });
  },

  setStorageScope: (storageScope) => {
    set((s) => {
      writeProfiles(s.profiles, storageScope);
      writePrefs({ activeProfileId: s.activeProfileId, pedagogy: s.pedagogy, storageScope });
      return { storageScope };
    });
  },

  testProfile: async (profile) => {
    set({ connectionTestBusy: true, lastConnectionTest: null });
    const res = await testLlmProfileConnection(profile, {
      proxyBaseUrl: API_BASE,
      academyAuthToken: apiClient.getToken(),
    });
    if (res.ok) {
      set({
        connectionTestBusy: false,
        lastConnectionTest: {
          ok: true,
          message: `${res.providerName} (${res.model}) OK via ${res.transportUsed} · ${res.latencyMs} ms`,
          latencyMs: res.latencyMs,
          testedAt: Date.now(),
        },
      });
    } else {
      set({
        connectionTestBusy: false,
        lastConnectionTest: {
          ok: false,
          message: `[${res.code}] ${res.message}`,
          testedAt: Date.now(),
        },
      });
    }
    return res;
  },

  discoverModels: async (profile) => {
    set({ discoverModelsBusy: true, discoverModelsNotice: null });
    const res = await fetchProviderModels(profile, {
      proxyBaseUrl: API_BASE,
      academyAuthToken: apiClient.getToken(),
    });
    if (res.ok) {
      set({
        discoverModelsBusy: false,
        discoveredModels: res.models,
        discoverModelsNotice: `Loaded ${res.models.length} live model(s) via ${res.transportUsed}.`,
      });
    } else {
      set({
        discoverModelsBusy: false,
        discoveredModels: [],
        discoverModelsNotice: `[${res.code}] ${res.message}`,
      });
    }
    return res;
  },

  abortInFlight: () => {
    inFlightController?.abort();
    inFlightController = null;
    set(s => ({
      busy: false, streamText: '',
      messages: s.streamText ? [...s.messages, {
        id: `partial-${Date.now()}`, role: 'assistant', text: s.streamText, createdAt: Date.now(), interrupted: true,
      }] : s.messages,
    }));
  },

  clearMessages: () => { get().abortInFlight(); set({ messages: [], lastError: null }); },

  openContextInspector: (explicitContext) => {
    if (get().examLocked) return;
    if (explicitContext) {
      set({ pinnedContext: explicitContext, drawerOpen: true, drawerTab: 'context' });
    } else {
      const r = get().activeRoute;
      if (r === 'datacenter') get().refreshDataCenterContextFile();
      else if (r === 'sandbox' || r === 'lab') get().refreshTopologyContextFile();
      set({ drawerOpen: true, drawerTab: 'context' });
    }
  },

  triggerContextAsk: (context, quickAction, customQuery) => {
    if (get().examLocked) return;
    get().abortInFlight();
    set({
      pinnedContext: context.kind === 'lab' ? null : context,
      drawerOpen: true,
      drawerTab: 'chat',
    });
    void get().sendMessage(customQuery ?? '', quickAction, context);
  },

  retryLast: async () => {
    const last = get().lastUserInput;
    if (!last) return;
    await get().sendMessage(last.query, last.quickAction, last.context);
  },

  sendMessage: async (rawQuery, quickAction, explicitContext) => {
    const state = get();
    if (state.busy) return;
    if (state.examLocked) {
      set({
        lastError: {
          code: 'EXAM_LOCKED',
          message: 'Trợ lý AI bị khóa hoàn toàn trong phiên Thi thử đang diễn ra.',
        },
      });
      return;
    }

    const locale: AiLanguage = useUiPrefs.getState().locale;
    // Always recompile lab context fresh right before asking so latest cable/CLI changes are included!
    let context = explicitContext ?? state.resolveCurrentContext();
    if (!explicitContext && context.kind === 'lab') {
      if (state.activeRoute === 'datacenter') {
        context = { kind: 'lab', file: state.refreshDataCenterContextFile() };
      } else if (state.activeRoute === 'sandbox' || state.activeRoute === 'lab') {
        context = { kind: 'lab', file: state.refreshTopologyContextFile() };
      }
    }

    const compiled = buildHarnessPrompt({
      context,
      userQuery: rawQuery,
      quickAction,
      pedagogy: state.pedagogy,
      language: locale,
    });

    const displayUserText =
      rawQuery.trim() ||
      (quickAction === 'explain-lesson' ? (locale === 'vi' ? 'Tóm tắt bài học và các lệnh chính' : 'Summarize the lesson and key commands')
        : quickAction === 'explain-question'
        ? locale === 'vi'
          ? 'Giải thích chi tiết câu hỏi này'
          : 'Explain this question in detail'
        : quickAction === 'hint-question'
          ? locale === 'vi'
            ? 'Gợi ý tư duy (chưa lộ đáp án)'
            : 'Give me a Socratic hint'
          : quickAction === 'check-layer1'
            ? locale === 'vi'
              ? 'Kiểm tra Layer 1 (Nguồn, Cáp, Patch Panel, Shutdown)'
              : 'Audit Layer 1 (Power, Cabling, Patch Panel, Shutdown)'
            : quickAction === 'next-commands'
              ? locale === 'vi'
                ? 'Tôi cần cấu hình lệnh gì tiếp theo?'
                : 'What commands should I configure next?'
              : locale === 'vi'
                ? 'Phân tích lỗi sai & hướng dẫn cấu hình bài Lab'
                : 'Diagnose my lab & show next steps');

    const userEntry: AiChatEntry = {
      id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      text: displayUserText,
      createdAt: Date.now(),
      intent: compiled.intent,
      contextLabel: describeContext(context, locale),
    };

    const activeProfile = state.profiles.find((p) => p.id === state.activeProfileId) ?? state.profiles[0] ?? null;

    set((s) => ({
      messages: [...s.messages, userEntry],
      busy: true,
      streamText: '',
      lastError: null,
      lastCompiledPrompt: compiled,
      lastUserInput: { query: rawQuery, quickAction, context },
    }));

    // If learner has NOT configured a BYOK provider/key yet, return truthful grounded local diagnosis
    // so the UX is immediately helpful + nudges them cleanly to plug in their API key.
    const needsKey = activeProfile ? getProviderDefinition(activeProfile.providerId).apiKeyRequired : true;
    if (!activeProfile || (needsKey && !activeProfile.apiKey.trim())) {
      const offlineText = generateOfflineGroundedResponse(context, locale);
      set((s) => ({
        busy: false,
        messages: [
          ...s.messages,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            text: offlineText,
            createdAt: Date.now(),
            intent: compiled.intent,
            providerName: locale === 'vi' ? 'Chẩn đoán cục bộ (Chưa gắn API Key)' : 'Local Grounded Diagnostics (No API Key)',
            transportUsed: 'offline',
            isOfflineFallback: true,
          },
        ],
      }));
      return;
    }

    // Build compact recent conversation history (last 4 turns max to save tokens) + latest harness userMessage
    const priorHistory: LlmChatMessage[] = get()
      .messages.slice(-5, -1)
      .filter((m) => !m.isOfflineFallback && !m.interrupted)
      .map((m) => ({ role: m.role, content: m.text }));
    const llmMessages: LlmChatMessage[] = [...priorHistory, { role: 'user', content: compiled.userMessage }];

    inFlightController?.abort();
    const controller = new AbortController();
    inFlightController = controller;

    const result = await callLlmGateway({
      profile: activeProfile,
      systemPrompt: compiled.systemPrompt,
      messages: llmMessages,
      mode: context.kind === 'question' && context.question.source === 'exam-review' ? 'review' : 'practice',
      proxyBaseUrl: API_BASE,
      academyAuthToken: apiClient.getToken(),
      signal: controller.signal,
      onDelta: delta => {
        if (inFlightController === controller) set(s => ({ streamText: s.streamText + delta }));
      },
    });

    if (inFlightController !== controller) return;
    inFlightController = null;
    if (!result.ok) {
      get().abortInFlight();
      set({
        busy: false,
        lastError: { code: result.code, message: result.message },
      });
      return;
    }

    set((s) => ({
      busy: false,
      streamText: '',
      lastError: null,
      messages: [
        ...s.messages,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: result.answer,
          createdAt: Date.now(),
          intent: compiled.intent,
          providerName: result.providerName,
          model: result.model,
          transportUsed: result.transportUsed,
          latencyMs: result.latencyMs,
          usage: result.usage,
        },
      ],
    }));
  },
}));

// ============================================================================
// Automatic Reactive Context File Synchronization
// Every time a cable is connected/removed, a rack device moves, PDU switches,
// or a CLI command runs in EITHER Data Center Studio OR 2D Sandbox/84 Labs,
// the structured Network Context File regenerates automatically!
// ============================================================================
useStudio.subscribe((state, prev) => {
  if (state.projection.revision !== prev.projection.revision || state.gradeReport !== prev.gradeReport) {
    useAiGateway.getState().refreshDataCenterContextFile();
  }
});

useNetwork.subscribe((state, prev) => {
  if (state.configVersion !== prev.configVersion) {
    useAiGateway.getState().refreshTopologyContextFile();
  }
});

useStudy.subscribe((state, prev) => {
  if (state.run !== prev.run || state.results !== prev.results) {
    useAiGateway.getState().refreshTopologyContextFile();
  }
});
