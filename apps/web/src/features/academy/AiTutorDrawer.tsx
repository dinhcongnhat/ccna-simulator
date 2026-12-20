import { useEffect, useMemo, useRef, useState } from 'react';
import {
  LLM_PROVIDERS,
  buildHarnessPrompt,
  formatNetworkContextMarkdown,
  getProviderDefinition,
  serializeContextFileJson,
  type AiQuickAction,
  type LlmErrorCode,
  type LlmProviderId,
  type LlmProviderProfile,
  type LlmTransportMode,
} from '@ccna-sim/ai-gateway';
import { useAiGateway } from '../../state/aiGateway';
import { useUiPrefs } from '../../i18n/locale';
import { AiMarkdownBody } from './AiMarkdownBody';

function explainErrorCode(code: LlmErrorCode, rawMsg: string, locale: 'vi' | 'en'): string {
  if (locale === 'vi') {
    switch (code) {
      case 'AUTH_INVALID':
        return `API Key không hợp lệ hoặc không có quyền truy cập model này (${rawMsg}).`;
      case 'RATE_LIMITED':
        return `API Key của bạn đã chạm giới hạn tần suất / quota của nhà cung cấp (${rawMsg}). Hãy thử lại sau vài giây hoặc đổi model/provider.`;
      case 'MODEL_NOT_FOUND':
        return `Không tìm thấy Model ID này trên provider (${rawMsg}). Kiểm tra lại tên model trong tab Cài đặt API Key.`;
      case 'CORS_BLOCKED':
        return `Trình duyệt bị chặn CORS khi gọi trực tiếp provider này. Hãy chọn Transport "Auto (Proxy → Direct)" khi Backend API đang chạy, hoặc dùng OpenRouter / Gemini / Groq / OpenAI.`;
      case 'MISSING_API_KEY':
        return 'Bạn chưa nhập API Key cho nhà cung cấp này. Mở tab Cài đặt API Key để nhập key của bạn.';
      case 'EXAM_LOCKED':
        return 'Trợ lý AI bị khóa nghiêm ngặt trong phiên Thi thử đang diễn ra.';
      default:
        return `Lỗi kết nối LLM Gateway: ${rawMsg}`;
    }
  }
  return `[${code}] ${rawMsg}`;
}

function downloadTextFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Production BYOK Multi-Provider LLM Gateway + Context-Aware CCNA Tutor Drawer.
 * - Tab 1: Contextual Chat with Harness Prompt quick actions (Question Explain / Lab Diagnose / Next CLI).
 * - Tab 2: 17-Provider BYOK API Gateway Config (ChatGPT, Gemini, Claude, OpenRouter, DeepInfra, Groq, Together, DeepSeek, Mistral, xAI, Fireworks, Cerebras, Perplexity, Cohere, Moonshot/Kimi, Ollama/Local, Custom).
 * - Tab 3: Live Auto-Generated Network Context File (.md / .json) & Harness Prompt Inspector.
 */
export function AiTutorDrawer() {
  const locale = useUiPrefs((s) => s.locale);
  const {
    drawerOpen,
    drawerTab,
    examLocked,
    profiles,
    activeProfileId,
    pedagogy,
    storageScope,
    connectionTestBusy,
    lastConnectionTest,
    pinnedContext,
    messages,
    busy,
    lastError,
    setDrawerOpen,
    setDrawerTab,
    clearPinnedContext,
    resolveCurrentContext,
    refreshDataCenterContextFile,
    refreshTopologyContextFile,
    activeRoute,
    upsertProfile,
    deleteProfile,
    setActiveProfile,
    setPedagogy,
    setStorageScope,
    testProfile,
    discoveredModels,
    discoverModelsBusy,
    discoverModelsNotice,
    discoverModels,
    sendMessage,
    retryLast,
    abortInFlight,
    clearMessages,
  } = useAiGateway();

  // Subscribe to live context files so Context Pill & Inspector update instantaneously when user plugs cables / runs CLI!
  const dcFile = useAiGateway((s) => s.datacenterContextFile);
  const topoFile = useAiGateway((s) => s.topologyContextFile);
  const activeQuestion = useAiGateway((s) => s.activeQuestion);
  const activeLesson = useAiGateway((s) => s.activeLesson);

  const [questionInput, setQuestionInput] = useState('');
  const [contextViewMode, setContextViewMode] = useState<'markdown' | 'json' | 'harness'>('markdown');
  const [copiedContext, setCopiedContext] = useState(false);

  // BYOK Profile Form state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formProviderId, setFormProviderId] = useState<LlmProviderId>('gemini');
  const [formLabel, setFormLabel] = useState('Gemini (gemini-4-hydrogen)');
  const [formModel, setFormModel] = useState('gemini-4-hydrogen');
  const [modelFilter, setModelFilter] = useState('');
  const [copiedModelId, setCopiedModelId] = useState<string | null>(null);
  const [formBaseUrl, setFormBaseUrl] = useState('https://generativelanguage.googleapis.com/v1beta');
  const [formApiKey, setFormApiKey] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);
  const [formTransport, setFormTransport] = useState<LlmTransportMode>('auto');
  const [formTemp, setFormTemp] = useState(0.2);
  const [formMaxTokens, setFormMaxTokens] = useState(1400);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, busy]);

  const currentContext = useMemo(() => {
    void dcFile;
    void topoFile;
    void activeQuestion;
    void activeLesson;
    return resolveCurrentContext();
  }, [dcFile, topoFile, activeQuestion, activeLesson, pinnedContext, activeRoute, resolveCurrentContext]);

  const activeProfile = profiles.find((p) => p.id === activeProfileId) ?? profiles[0] ?? null;
  const selectedProviderDef = getProviderDefinition(formProviderId);

  const previewHarness = useMemo(
    () =>
      buildHarnessPrompt({
        context: currentContext,
        userQuery: questionInput,
        pedagogy,
        language: locale,
      }),
    [currentContext, questionInput, pedagogy, locale],
  );

  const contextPreviewText = useMemo(() => {
    if (contextViewMode === 'harness') {
      return `=== SYSTEM PROMPT (${previewHarness.harnessVersion} · ${previewHarness.intent}) ===\n${previewHarness.systemPrompt}\n\n=== USER MESSAGE (WITH FENCED CONTEXT) ===\n${previewHarness.userMessage}`;
    }
    if (contextViewMode === 'json') {
      if (currentContext.kind === 'lab') return serializeContextFileJson(currentContext.file);
      return JSON.stringify(currentContext, null, 2);
    }
    if (currentContext.kind === 'lab') return formatNetworkContextMarkdown(currentContext.file);
    return previewHarness.contextBlock;
  }, [contextViewMode, currentContext, previewHarness]);

  if (!drawerOpen) return null;

  const handleSelectProviderPreset = (pid: LlmProviderId) => {
    const def = getProviderDefinition(pid);
    setFormProviderId(pid);
    setFormModel(def.defaultModel);
    setModelFilter('');
    setFormBaseUrl(def.defaultBaseUrl);
    setFormLabel(`${def.shortName} (${def.defaultModel})`);
    setFormTransport(pid === 'ollama' ? 'direct' : 'auto');
    setSaveFeedback(null);
  };

  const handleLoadProfileIntoForm = (p: LlmProviderProfile) => {
    const def = getProviderDefinition(p.providerId);
    setEditingId(p.id);
    setFormProviderId(p.providerId);
    setFormLabel(p.label);
    setFormModel(p.model);
    setFormBaseUrl(p.baseUrl || def.defaultBaseUrl);
    setFormApiKey(p.apiKey);
    setFormTransport(p.transport);
    setFormTemp(p.temperature);
    setFormMaxTokens(p.maxTokens);
    setSaveFeedback(null);
  };

  const handleCopyModelId = async (modelId: string) => {
    if (!modelId.trim()) return;
    try {
      await navigator.clipboard.writeText(modelId.trim());
      setCopiedModelId(modelId.trim());
      window.setTimeout(() => setCopiedModelId((cur) => (cur === modelId.trim() ? null : cur)), 1600);
    } catch {
      // clipboard unavailable in insecure context
    }
  };

  const buildProfileFromForm = (): LlmProviderProfile => {
    const effectiveModel = formModel.trim() || selectedProviderDef.defaultModel;
    return {
      id: editingId ?? `prof-${formProviderId}-${Date.now().toString(36)}`,
      label: formLabel.trim() || `${selectedProviderDef.shortName} · ${effectiveModel}`,
      providerId: formProviderId,
      model: effectiveModel,
      baseUrl: formBaseUrl.trim() || selectedProviderDef.defaultBaseUrl,
      apiKey: formApiKey.trim(),
      transport: formProviderId === 'ollama' ? 'direct' : formTransport,
      temperature: formTemp,
      maxTokens: formMaxTokens,
    };
  };

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    const prof = buildProfileFromForm();
    if (selectedProviderDef.apiKeyRequired && !prof.apiKey) {
      setSaveFeedback(
        locale === 'vi'
          ? `Vui lòng nhập API Key cho ${selectedProviderDef.name}.`
          : `Please enter an API key for ${selectedProviderDef.name}.`,
      );
      return;
    }
    upsertProfile(prof);
    setEditingId(prof.id);
    setSaveFeedback(
      locale === 'vi'
        ? `Đã lưu & kích hoạt "${prof.label}" (${storageScope === 'session' ? 'chỉ phiên này' : 'trên trình duyệt này'}).`
        : `Saved & activated "${prof.label}" (${storageScope} storage).`,
    );
  };

  const handleTestFormConnection = async () => {
    const prof = buildProfileFromForm();
    await testProfile(prof);
  };

  const handleChatSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || examLocked) return;
    const q = questionInput.trim();
    if (!q) return;
    setQuestionInput('');
    await sendMessage(q, 'free-question');
  };

  const handleQuickAction = (action: AiQuickAction) => {
    if (busy || examLocked) return;
    void sendMessage('', action);
  };

  const handleRefreshContext = () => {
    if (activeRoute === 'datacenter') refreshDataCenterContextFile();
    else if (activeRoute === 'sandbox' || activeRoute === 'lab') refreshTopologyContextFile();
  };

  const handleCopyContext = async () => {
    try {
      await navigator.clipboard.writeText(contextPreviewText);
      setCopiedContext(true);
      window.setTimeout(() => setCopiedContext(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <aside
      className="tutor-drawer ai-gw-drawer"
      aria-label={locale === 'vi' ? 'Trợ lý AI & LLM API Gateway' : 'AI Tutor & LLM API Gateway'}
      data-testid="ai-tutor-drawer"
    >
      {/* Header */}
      <div className="ai-gw-head">
        <div className="ai-gw-title-wrap">
          <strong>{locale === 'vi' ? '✨ Trợ lý AI · BYOK Gateway' : '✨ AI Tutor · BYOK Gateway'}</strong>
          <span className={`ai-status-dot ${activeProfile ? 'ready' : 'offline'}`}>
            {activeProfile
              ? `${getProviderDefinition(activeProfile.providerId).shortName} · ${activeProfile.model}`
              : locale === 'vi'
                ? 'Chưa gắn API Key'
                : 'No API Key'}
          </span>
        </div>
        <button
          type="button"
          className="btn-xs"
          aria-label={locale === 'vi' ? 'Đóng bảng Trợ lý AI' : 'Close AI Tutor drawer'}
          onClick={() => setDrawerOpen(false)}
        >
          ✕
        </button>
      </div>

      {examLocked ? (
        <div className="ai-gw-body">
          <div className="dc-alert dc-alert-error" role="alert" data-testid="ai-exam-lock-alert">
            <strong>{locale === 'vi' ? '🔒 Trợ lý AI bị khóa trong lúc đang thi' : '🔒 AI Assistant Locked During Active Exam'}</strong>
            <p className="small">
              {locale === 'vi'
                ? 'Để đảm bảo công bằng kiểm tra CCNA, toàn bộ tính năng hỏi AI và gọi LLM Gateway bị vô hiệu hóa khi đồng hồ thi đang chạy. Sau khi nộp bài (màn hình Xem lại kết quả), bạn có thể bấm nút ✨ Giải thích bằng AI trên từng câu hỏi.'
                : 'To preserve exam integrity, AI tutoring and LLM API Gateway calls are disabled while an exam is in progress. Once you submit, AI explanations unlock on the Results Review screen.'}
            </p>
          </div>
        </div>
      ) : (
        <>
          {/* 3-Tab Switcher */}
          <div className="ai-gw-tabs" role="tablist" aria-label="AI Gateway sections">
            <button
              type="button"
              role="tab"
              aria-selected={drawerTab === 'chat'}
              className={drawerTab === 'chat' ? 'active' : ''}
              data-testid="ai-tab-chat"
              onClick={() => setDrawerTab('chat')}
            >
              {locale === 'vi' ? 'Trợ lý AI' : 'AI Tutor'}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={drawerTab === 'gateway'}
              className={drawerTab === 'gateway' ? 'active' : ''}
              data-testid="ai-tab-gateway"
              onClick={() => setDrawerTab('gateway')}
            >
              {locale === 'vi' ? `Cài đặt API Key (${profiles.length})` : `API Gateway (${profiles.length})`}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={drawerTab === 'context'}
              className={drawerTab === 'context' ? 'active' : ''}
              data-testid="ai-tab-context"
              onClick={() => {
                handleRefreshContext();
                setDrawerTab('context');
              }}
            >
              {locale === 'vi' ? 'Context File' : 'Context File'}
            </button>
          </div>

          {/* ================================================================
              TAB 1: CONTEXT-AWARE AI CHAT
             ================================================================ */}
          {drawerTab === 'chat' && (
            <div className="ai-gw-tab-panel">
              {/* Active Provider & Pedagogy Bar */}
              <div className="ai-gw-control-bar">
                {profiles.length > 0 ? (
                  <label className="ai-compact-select">
                    <span className="sr-only">{locale === 'vi' ? 'Chọn cấu hình LLM' : 'Active LLM profile'}</span>
                    <select
                      aria-label={locale === 'vi' ? 'Chọn API Provider đang dùng' : 'Select active LLM profile'}
                      value={activeProfile?.id ?? ''}
                      onChange={(e) => setActiveProfile(e.target.value)}
                    >
                      {profiles.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <button
                    type="button"
                    className="btn-xs btn-primary"
                    data-testid="ai-open-setup-cta"
                    onClick={() => setDrawerTab('gateway')}
                  >
                    {locale === 'vi' ? '+ Gắn API Key (ChatGPT/Gemini/Claude...)' : '+ Plug in API Key'}
                  </button>
                )}

                <div className="ai-pedagogy-toggle" role="group" aria-label={locale === 'vi' ? 'Chế độ hướng dẫn' : 'Coaching style'}>
                  <button
                    type="button"
                    className={`btn-xs ${pedagogy === 'coach' ? 'active' : ''}`}
                    aria-pressed={pedagogy === 'coach'}
                    onClick={() => setPedagogy('coach')}
                    title={locale === 'vi' ? 'Phân tích chi tiết lỗi sai & câu lệnh cấu hình' : 'Detailed diagnosis & commands'}
                  >
                    {locale === 'vi' ? 'Chi tiết' : 'Detailed'}
                  </button>
                  <button
                    type="button"
                    className={`btn-xs ${pedagogy === 'socratic' ? 'active' : ''}`}
                    aria-pressed={pedagogy === 'socratic'}
                    onClick={() => setPedagogy('socratic')}
                    title={locale === 'vi' ? 'Chỉ gợi ý từng bước, không lộ đáp án' : 'Step-by-step Socratic hints'}
                  >
                    {locale === 'vi' ? 'Gợi ý' : 'Socratic'}
                  </button>
                </div>
              </div>

              {/* Live Context Pill */}
              <div className="ai-context-card" data-testid="ai-active-context-card">
                <div className="ai-context-card-top">
                  {currentContext.kind === 'lab' ? (
                    <>
                      <span className="tag">
                        {currentContext.file.source === 'datacenter' ? 'Data Center 3D' : currentContext.file.source === 'guided-lab' ? 'CCNA Lab' : '2D Sandbox'}
                      </span>
                      <strong className="ai-ctx-title">{currentContext.file.labTitle}</strong>
                    </>
                  ) : currentContext.kind === 'question' ? (
                    <>
                      <span className="tag">Domain {currentContext.question.domainTag}</span>
                      <strong className="ai-ctx-title">
                        {locale === 'vi' ? 'Ngữ cảnh Câu hỏi' : 'Question Context'}: {currentContext.question.questionId}
                      </strong>
                    </>
                  ) : currentContext.kind === 'lesson' ? (
                    <>
                      <span className="tag">Domain {currentContext.lesson.domainTag}</span>
                      <strong className="ai-ctx-title">{currentContext.lesson.title}</strong>
                    </>
                  ) : (
                    <>
                      <span className="tag">CCNA 200-301</span>
                      <strong className="ai-ctx-title">{locale === 'vi' ? 'Hỏi đáp tổng hợp' : 'General CCNA Study'}</strong>
                    </>
                  )}
                </div>

                <div className="ai-context-card-meta">
                  {currentContext.kind === 'lab' && (
                    <>
                      <span className="small muted">
                        rev {currentContext.file.revision} · {currentContext.file.stats.deviceCount}{' '}
                        {locale === 'vi' ? 'thiết bị' : 'dev'} · {currentContext.file.stats.activeLinkCount}{' '}
                        {locale === 'vi' ? 'link' : 'links'} · ~{currentContext.file.stats.estimatedTokens} tok
                      </span>
                      {currentContext.file.autoFindings.length > 0 && (
                        <span className="tag tag-warn">
                          {currentContext.file.autoFindings.length} {locale === 'vi' ? 'phát hiện' : 'findings'}
                        </span>
                      )}
                    </>
                  )}
                  {currentContext.kind === 'question' && (
                    <span className="small muted ai-ctx-stem-preview">{currentContext.question.stem}</span>
                  )}
                  <div className="ai-ctx-mini-actions">
                    <button
                      type="button"
                      className="btn-xs"
                      onClick={() => {
                        handleRefreshContext();
                        setDrawerTab('context');
                      }}
                    >
                      {locale === 'vi' ? 'Xem Context File' : 'Inspect File'}
                    </button>
                    {pinnedContext && (
                      <button type="button" className="btn-xs" onClick={clearPinnedContext}>
                        {locale === 'vi' ? 'Bỏ ghim' : 'Unpin'}
                      </button>
                    )}
                  </div>
                </div>

                {/* Context-aware 1-click Harness Quick Actions */}
                <div className="ai-quick-chips">
                  {currentContext.kind === 'lab' ? (
                    <>
                      <button
                        type="button"
                        className="btn-xs"
                        disabled={busy}
                        data-testid="ai-quick-diagnose-lab"
                        onClick={() => handleQuickAction('diagnose-lab')}
                      >
                        {locale === 'vi' ? '🔍 Phân tích lỗi & config thiếu' : '🔍 Diagnose Errors & Missing Config'}
                      </button>
                      <button
                        type="button"
                        className="btn-xs"
                        disabled={busy}
                        onClick={() => handleQuickAction('next-commands')}
                      >
                        {locale === 'vi' ? '⌨️ Lệnh bước tiếp theo' : '⌨️ Next CLI Commands'}
                      </button>
                      <button
                        type="button"
                        className="btn-xs"
                        disabled={busy}
                        onClick={() => handleQuickAction('check-layer1')}
                      >
                        {locale === 'vi' ? '🔌 Kiểm tra Cáp/PDU/L1' : '🔌 Audit L1/Cables/PDU'}
                      </button>
                    </>
                  ) : currentContext.kind === 'question' ? (
                    <>
                      <button
                        type="button"
                        className="btn-xs"
                        disabled={busy}
                        data-testid="ai-quick-explain-question"
                        onClick={() => handleQuickAction('explain-question')}
                      >
                        {locale === 'vi' ? '✨ Giải thích chi tiết đáp án' : '✨ Explain Answer in Detail'}
                      </button>
                      <button
                        type="button"
                        className="btn-xs"
                        disabled={busy}
                        onClick={() => handleQuickAction('hint-question')}
                      >
                        {locale === 'vi' ? '💡 Gợi ý không lộ đáp án' : '💡 Hint Without Spoiling'}
                      </button>
                    </>
                  ) : currentContext.kind === 'lesson' ? (
                    <button
                      type="button"
                      className="btn-xs"
                      disabled={busy}
                      onClick={() => handleQuickAction('explain-lesson')}
                    >
                      {locale === 'vi' ? '📘 Tóm tắt bài học & lệnh CLI' : '📘 Summarize Lesson & CLI'}
                    </button>
                  ) : null}
                </div>
              </div>

              {/* Conversation Messages */}
              <div className="tutor-messages ai-gw-messages" aria-live="polite">
                {messages.length === 0 ? (
                  <div className="ai-empty-state">
                    <p className="small muted">
                      {currentContext.kind === 'lab'
                        ? locale === 'vi'
                          ? 'Hệ thống tự động sinh tệp ngữ cảnh mạng (Topology, Cáp, Patch Panel, PDU, running-config, VLAN, Route, Mục tiêu Lab) mỗi khi bạn thao tác. Bấm nút phân tích nhanh ở trên hoặc đặt câu hỏi bên dưới!'
                          : 'Your live Network Context File (topology, cables, patch paths, PDU, running-config, VLANs, routes, objectives) updates automatically. Pick a quick action above or ask anything below.'
                        : currentContext.kind === 'question'
                          ? locale === 'vi'
                            ? 'AI đã tự động nhận diện câu hỏi trắc nghiệm đang mở. Bấm "✨ Giải thích chi tiết đáp án" hoặc hỏi trực tiếp thắc mắc của bạn.'
                            : 'AI is anchored to this question. Click "Explain Answer in Detail" or ask a follow-up.'
                          : locale === 'vi'
                            ? 'Mở một bài Lab hoặc Câu hỏi trắc nghiệm và bấm biểu tượng ✨ AI, hoặc gắn API Key tại tab "Cài đặt API Key" (hỗ trợ 17 nhà cung cấp).'
                            : 'Open any Lab or Question and click ✨ AI, or configure your own API key in the API Gateway tab (17 providers supported).'}
                    </p>
                  </div>
                ) : (
                  messages.map((m) => (
                    <article key={m.id} className={`tutor-msg role-${m.role}`} data-testid={`ai-msg-${m.role}`}>
                      {m.contextLabel && m.role === 'user' && (
                        <div className="ai-msg-meta">{m.contextLabel}</div>
                      )}
                      {m.role === 'assistant' ? (
                        <>
                          <div className="ai-msg-meta">
                            <span>{m.providerName}</span>
                            {m.model && <code>{m.model}</code>}
                            {m.transportUsed && m.transportUsed !== 'offline' && (
                              <span className="tag">{m.transportUsed}</span>
                            )}
                            {m.latencyMs && <span>{m.latencyMs} ms</span>}
                            {m.usage?.totalTokens && <span>{m.usage.totalTokens} tok</span>}
                          </div>
                          <AiMarkdownBody text={m.text} />
                          {m.isOfflineFallback && (
                            <div className="ai-fallback-cta">
                              <button
                                type="button"
                                className="btn-xs btn-primary"
                                onClick={() => setDrawerTab('gateway')}
                              >
                                {locale === 'vi' ? 'Cấu hình API Key ngay →' : 'Configure API Key →'}
                              </button>
                            </div>
                          )}
                        </>
                      ) : (
                        <div>{m.text}</div>
                      )}
                    </article>
                  ))
                )}

                {busy && (
                  <div className="ai-loading-box" role="status" aria-busy="true">
                    <span>
                      {locale === 'vi'
                        ? `Đang gửi Context File tới ${activeProfile?.label ?? 'LLM'}…`
                        : `Sending live context to ${activeProfile?.label ?? 'LLM'}…`}
                    </span>
                    <button type="button" className="btn-xs" onClick={abortInFlight}>
                      {locale === 'vi' ? 'Dừng' : 'Stop'}
                    </button>
                  </div>
                )}

                {lastError && (
                  <div className="dc-alert dc-alert-error" role="alert" data-testid="ai-error-banner">
                    <div>{explainErrorCode(lastError.code, lastError.message, locale)}</div>
                    <div className="insp-btn-row" style={{ marginTop: 6 }}>
                      <button type="button" className="btn-xs" onClick={() => void retryLast()}>
                        {locale === 'vi' ? '↻ Thử lại' : '↻ Retry'}
                      </button>
                      <button type="button" className="btn-xs btn-primary" onClick={() => setDrawerTab('gateway')}>
                        {locale === 'vi' ? 'Mở Cài đặt API Key' : 'Open API Gateway'}
                      </button>
                    </div>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Chat Input Form */}
              <form className="ai-chat-form" onSubmit={(e) => void handleChatSubmit(e)}>
                <label htmlFor="tutor-q" className="sr-only">
                  {locale === 'vi' ? 'Nhập câu hỏi cho trợ lý AI' : 'Ask AI tutor'}
                </label>
                <input
                  id="tutor-q"
                  type="text"
                  placeholder={
                    currentContext.kind === 'lab'
                      ? locale === 'vi'
                        ? 'Hỏi: Vì sao PC1 không ping được PC2? R1 thiếu lệnh gì?…'
                        : 'Ask: Why does PC1 fail to ping PC2? What is missing on R1?…'
                      : locale === 'vi'
                        ? 'Nhập câu hỏi về CCNA hoặc đáp án này…'
                        : 'Ask a follow-up question…'
                  }
                  value={questionInput}
                  onChange={(e) => setQuestionInput(e.target.value)}
                />
                {messages.length > 0 && (
                  <button
                    type="button"
                    className="btn-sm"
                    aria-label={locale === 'vi' ? 'Xóa lịch sử trò chuyện' : 'Clear chat history'}
                    title={locale === 'vi' ? 'Xóa hội thoại' : 'Clear chat'}
                    onClick={clearMessages}
                  >
                    🗑
                  </button>
                )}
                <button type="submit" className="btn-primary btn-sm" disabled={busy || !questionInput.trim()}>
                  {busy ? '…' : locale === 'vi' ? 'Gửi' : 'Send'}
                </button>
              </form>
            </div>
          )}

          {/* ================================================================
              TAB 2: BYOK MULTI-PROVIDER API GATEWAY SETTINGS
             ================================================================ */}
          {drawerTab === 'gateway' && (
            <div className="ai-gw-tab-panel ai-gw-scroll" data-testid="ai-gateway-settings">
              <div className="ai-security-note">
                <strong>{locale === 'vi' ? '🔐 Mô hình BYOK — Không cố định API Key trên Server' : '🔐 Bring Your Own Key (BYOK) Architecture'}</strong>
                <p className="small muted">
                  {locale === 'vi'
                    ? 'API Key chỉ lưu cục bộ trên trình duyệt của bạn. Khi gọi qua Backend Proxy (vượt CORS cho Claude/DeepSeek/xAI...), key chỉ truyền qua header tạm thời X-LLM-API-Key — không bao giờ lưu vào CSDL hay file log.'
                    : 'Your API key stays strictly in your browser. When proxied to bypass CORS, it is forwarded transiently via X-LLM-API-Key header and never stored or logged.'}
                </p>
              </div>

              {/* Storage Scope Toggle */}
              <div className="ai-storage-row">
                <span className="small">
                  {locale === 'vi' ? 'Nơi lưu Key:' : 'Key Storage:'}
                </span>
                <label className="small">
                  <input
                    type="radio"
                    name="key-storage"
                    checked={storageScope === 'local'}
                    onChange={() => setStorageScope('local')}
                  />{' '}
                  {locale === 'vi' ? 'Nhớ trên máy này' : 'Remember on device'}
                </label>
                <label className="small">
                  <input
                    type="radio"
                    name="key-storage"
                    checked={storageScope === 'session'}
                    onChange={() => setStorageScope('session')}
                  />{' '}
                  {locale === 'vi' ? 'Chỉ phiên này (tự xóa khi đóng tab)' : 'Session only'}
                </label>
              </div>

              {/* Saved Profiles */}
              {profiles.length > 0 && (
                <section className="ai-saved-profiles" aria-label="Saved LLM Profiles">
                  <div className="ai-section-head">
                    <strong>{locale === 'vi' ? 'Hồ sơ API đã lưu' : 'Saved Profiles'}</strong>
                    <button
                      type="button"
                      className="btn-xs"
                      onClick={() => {
                        setEditingId(null);
                        setFormApiKey('');
                        setSaveFeedback(null);
                      }}
                    >
                      + {locale === 'vi' ? 'Thêm mới' : 'New'}
                    </button>
                  </div>
                  <ul className="ai-profile-list">
                    {profiles.map((p) => {
                      const isActive = activeProfile?.id === p.id;
                      const def = getProviderDefinition(p.providerId);
                      return (
                        <li key={p.id} className={`ai-profile-row ${isActive ? 'active' : ''}`}>
                          <div className="ai-profile-info">
                            <strong>{p.label}</strong>
                            <span className="small muted">
                              {def.shortName} · <code>{p.model}</code> · {p.transport}
                            </span>
                          </div>
                          <div className="ai-profile-actions">
                            <button
                              type="button"
                              className="btn-xs"
                              aria-label={`Copy model ID ${p.model}`}
                              title={locale === 'vi' ? 'Copy tên Model ID' : 'Copy Model ID'}
                              onClick={() => void handleCopyModelId(p.model)}
                            >
                              {copiedModelId === p.model ? '✓' : '📋'}
                            </button>
                            {!isActive && (
                              <button type="button" className="btn-xs btn-primary" onClick={() => setActiveProfile(p.id)}>
                                {locale === 'vi' ? 'Dùng' : 'Use'}
                              </button>
                            )}
                            <button type="button" className="btn-xs" onClick={() => handleLoadProfileIntoForm(p)}>
                              {locale === 'vi' ? 'Sửa' : 'Edit'}
                            </button>
                            {confirmDeleteId === p.id ? (
                              <button
                                type="button"
                                className="btn-xs btn-danger"
                                onClick={() => {
                                  deleteProfile(p.id);
                                  setConfirmDeleteId(null);
                                  if (editingId === p.id) setEditingId(null);
                                }}
                              >
                                {locale === 'vi' ? 'Xác nhận xóa' : 'Confirm'}
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="btn-xs"
                                aria-label={`Delete profile ${p.label}`}
                                onClick={() => setConfirmDeleteId(p.id)}
                              >
                                ✕
                              </button>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}

              {/* Provider Add / Edit Form */}
              <form className="ai-provider-form" onSubmit={handleSaveProfile}>
                <div className="ai-form-field">
                  <label htmlFor="llm-provider-select">
                    {locale === 'vi' ? 'Nhà cung cấp LLM (17 Providers)' : 'LLM Provider (17 Providers)'}
                  </label>
                  <select
                    id="llm-provider-select"
                    data-testid="llm-provider-select"
                    value={formProviderId}
                    onChange={(e) => handleSelectProviderPreset(e.target.value as LlmProviderId)}
                  >
                    <optgroup label={locale === 'vi' ? 'Mô hình hàng đầu (Flagship)' : 'Flagship Providers'}>
                      {LLM_PROVIDERS.filter((p) => p.category === 'flagship').map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.protocol})
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label={locale === 'vi' ? 'API Gateway & Multi-Model Router' : 'Routers & Gateways'}>
                      {LLM_PROVIDERS.filter((p) => p.category === 'router').map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label={locale === 'vi' ? 'Nền tảng Inference tốc độ cao' : 'High-Speed Inference'}>
                      {LLM_PROVIDERS.filter((p) => p.category === 'inference').map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label={locale === 'vi' ? 'Chạy cục bộ (Miễn phí / Private)' : 'Local Inference'}>
                      {LLM_PROVIDERS.filter((p) => p.category === 'local').map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                  <div className="ai-provider-hint">
                    <span className="small muted">{locale === 'vi' ? selectedProviderDef.noteVi : selectedProviderDef.noteEn}</span>
                    <a href={selectedProviderDef.docsUrl} target="_blank" rel="noreferrer" className="small">
                      {locale === 'vi' ? 'Lấy API Key ↗' : 'Get API Key ↗'}
                    </a>
                  </div>
                </div>

                <div className="ai-form-field">
                  <label htmlFor="llm-api-key">
                    {locale === 'vi' ? 'API Key của bạn' : 'Your API Key'}{' '}
                    {!selectedProviderDef.apiKeyRequired && (
                      <span className="muted">({locale === 'vi' ? 'tùy chọn' : 'optional'})</span>
                    )}
                  </label>
                  <div className="ai-key-input-row">
                    <input
                      id="llm-api-key"
                      data-testid="llm-api-key-input"
                      type={showApiKey ? 'text' : 'password'}
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={selectedProviderDef.apiKeyPlaceholder}
                      value={formApiKey}
                      onChange={(e) => setFormApiKey(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn-xs"
                      aria-label={showApiKey ? 'Hide API key' : 'Show API key'}
                      onClick={() => setShowApiKey(!showApiKey)}
                    >
                      {showApiKey ? '🙈' : '👁'}
                    </button>
                  </div>
                </div>

                <div className="ai-form-field">
                  <label htmlFor="llm-model-input">
                    {locale === 'vi'
                      ? 'Model ID (tự do dán tên model mới nhất hoặc chọn gợi ý bên dưới)'
                      : 'Model ID (paste any frontier model ID or pick below)'}
                  </label>
                  <div className="ai-key-input-row">
                    <input
                      id="llm-model-input"
                      data-testid="llm-model-input"
                      type="text"
                      spellCheck={false}
                      placeholder="e.g. deepseek-ai/DeepSeek-V4.1-Flash-1214"
                      value={formModel}
                      onChange={(e) => {
                        setFormModel(e.target.value);
                        if (!editingId) {
                          setFormLabel(`${selectedProviderDef.shortName} (${e.target.value.trim() || selectedProviderDef.defaultModel})`);
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="btn-xs"
                      data-testid="llm-copy-model-btn"
                      aria-label={locale === 'vi' ? 'Copy tên Model ID' : 'Copy Model ID'}
                      title={locale === 'vi' ? 'Copy tên Model ID' : 'Copy Model ID'}
                      onClick={() => void handleCopyModelId(formModel)}
                    >
                      {copiedModelId === formModel.trim() && formModel.trim() ? '✓' : '📋'}
                    </button>
                    {selectedProviderDef.supportsModelListing && (
                      <button
                        type="button"
                        className="btn-xs"
                        data-testid="llm-fetch-models-btn"
                        disabled={discoverModelsBusy}
                        title={locale === 'vi' ? 'Tải danh sách model live từ API /models của provider' : 'Fetch live model catalog from provider /models API'}
                        onClick={() => void discoverModels(buildProfileFromForm())}
                      >
                        {discoverModelsBusy ? '…' : locale === 'vi' ? '↻ Tải API' : '↻ Fetch'}
                      </button>
                    )}
                  </div>

                  {/* Curated Dec 2026 Frontier Quick-Pick Chips */}
                  <div className="ai-model-chips" aria-label="Recommended frontier models">
                    {selectedProviderDef.models.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className={`btn-xs ai-model-chip ${formModel.trim() === m.id ? 'active' : ''}`}
                        title={m.id}
                        onClick={() => {
                          setFormModel(m.id);
                          setFormLabel(`${selectedProviderDef.shortName} (${m.id})`);
                        }}
                      >
                        <span>{m.label}</span>
                        {m.badge && <small className="ai-chip-badge">{m.badge}</small>}
                      </button>
                    ))}
                  </div>

                  {discoverModelsNotice && (
                    <div className="small muted" role="status" data-testid="llm-discover-status">
                      {discoverModelsNotice}
                    </div>
                  )}

                  {discoveredModels.length > 0 && (
                    <div className="ai-live-models-box">
                      <label htmlFor="llm-live-model-filter" className="sr-only">
                        Filter fetched models
                      </label>
                      <input
                        id="llm-live-model-filter"
                        type="search"
                        placeholder={locale === 'vi' ? `Lọc trong ${discoveredModels.length} model vừa tải…` : `Filter ${discoveredModels.length} live models…`}
                        value={modelFilter}
                        onChange={(e) => setModelFilter(e.target.value)}
                      />
                      <div className="ai-live-models-list">
                        {discoveredModels
                          .filter((m) => !modelFilter.trim() || m.id.toLowerCase().includes(modelFilter.trim().toLowerCase()))
                          .slice(0, 40)
                          .map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              className={`ai-live-model-opt ${formModel.trim() === m.id ? 'active' : ''}`}
                              onClick={() => {
                                setFormModel(m.id);
                                setFormLabel(`${selectedProviderDef.shortName} (${m.id})`);
                              }}
                            >
                              <code>{m.id}</code>
                            </button>
                          ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="ai-form-field">
                  <label htmlFor="llm-base-url">{locale === 'vi' ? 'API Base URL' : 'API Base URL'}</label>
                  <input
                    id="llm-base-url"
                    data-testid="llm-base-url-input"
                    type="url"
                    spellCheck={false}
                    value={formBaseUrl}
                    onChange={(e) => setFormBaseUrl(e.target.value)}
                  />
                </div>

                <div className="ai-form-grid-2">
                  <div className="ai-form-field">
                    <label htmlFor="llm-profile-label">{locale === 'vi' ? 'Tên hiển thị' : 'Profile Name'}</label>
                    <input
                      id="llm-profile-label"
                      type="text"
                      value={formLabel}
                      onChange={(e) => setFormLabel(e.target.value)}
                    />
                  </div>

                  <div className="ai-form-field">
                    <label htmlFor="llm-transport">{locale === 'vi' ? 'Chế độ gọi API' : 'Transport Mode'}</label>
                    <select
                      id="llm-transport"
                      data-testid="llm-transport-select"
                      value={formProviderId === 'ollama' ? 'direct' : formTransport}
                      disabled={formProviderId === 'ollama'}
                      onChange={(e) => setFormTransport(e.target.value as LlmTransportMode)}
                    >
                      <option value="auto">
                        {locale === 'vi' ? 'Auto (Proxy → Trực tiếp)' : 'Auto (Proxy → Direct)'}
                      </option>
                      <option value="proxy">
                        {locale === 'vi' ? 'Backend Proxy (Tránh CORS)' : 'Backend Proxy (CORS-safe)'}
                      </option>
                      <option value="direct">
                        {locale === 'vi' ? 'Trực tiếp từ trình duyệt' : 'Direct from Browser'}
                      </option>
                    </select>
                  </div>
                </div>

                <div className="ai-form-grid-2">
                  <div className="ai-form-field">
                    <label htmlFor="llm-temp">Temperature ({formTemp.toFixed(1)})</label>
                    <input
                      id="llm-temp"
                      type="range"
                      min={0}
                      max={1}
                      step={0.1}
                      value={formTemp}
                      onChange={(e) => setFormTemp(Number(e.target.value))}
                    />
                  </div>
                  <div className="ai-form-field">
                    <label htmlFor="llm-max-tokens">Max Tokens</label>
                    <input
                      id="llm-max-tokens"
                      type="number"
                      min={128}
                      max={8192}
                      step={1}
                      value={formMaxTokens}
                      onChange={(e) => setFormMaxTokens(Number(e.target.value))}
                    />
                  </div>
                </div>

                <div className="insp-btn-row">
                  <button type="submit" className="btn-primary btn-sm" data-testid="llm-save-profile-btn">
                    {locale === 'vi' ? 'Lưu & Kích hoạt' : 'Save & Activate'}
                  </button>
                  <button
                    type="button"
                    className="btn-sm"
                    disabled={connectionTestBusy}
                    data-testid="llm-test-connection-btn"
                    onClick={() => void handleTestFormConnection()}
                  >
                    {connectionTestBusy
                      ? locale === 'vi'
                        ? 'Đang kiểm tra…'
                        : 'Testing…'
                      : locale === 'vi'
                        ? 'Kiểm tra kết nối'
                        : 'Test Connection'}
                  </button>
                </div>

                {saveFeedback && (
                  <div className="dc-alert dc-alert-info" role="status" data-testid="llm-save-status">
                    {saveFeedback}
                  </div>
                )}

                {lastConnectionTest && (
                  <div
                    className={`dc-alert ${lastConnectionTest.ok ? 'dc-alert-info' : 'dc-alert-error'}`}
                    role="status"
                    data-testid="llm-test-status"
                  >
                    {lastConnectionTest.ok ? '✓ ' : '✗ '}
                    {lastConnectionTest.message}
                  </div>
                )}
              </form>
            </div>
          )}

          {/* ================================================================
              TAB 3: LIVE AUTO-GENERATED NETWORK CONTEXT FILE & HARNESS INSPECTOR
             ================================================================ */}
          {drawerTab === 'context' && (
            <div className="ai-gw-tab-panel" data-testid="ai-context-inspector">
              <p className="small muted">
                {locale === 'vi'
                  ? 'Tệp ngữ cảnh này được hệ thống tự động sinh từ engine thật mỗi khi bạn nối cáp, lắp Rack, chỉnh PDU hoặc gõ lệnh CLI — giúp AI đọc chính xác 100% mà không cần xử lý ảnh.'
                  : 'Auto-compiled live from the simulation engine whenever you cable ports, mount rack gear, flip PDU outlets, or run CLI commands — giving LLMs 100% factual ground truth without slow image parsing.'}
              </p>

              <div className="ai-ctx-toolbar">
                <div className="ai-pedagogy-toggle" role="group" aria-label="Context file format">
                  <button
                    type="button"
                    className={`btn-xs ${contextViewMode === 'markdown' ? 'active' : ''}`}
                    onClick={() => setContextViewMode('markdown')}
                  >
                    Markdown
                  </button>
                  <button
                    type="button"
                    className={`btn-xs ${contextViewMode === 'json' ? 'active' : ''}`}
                    onClick={() => setContextViewMode('json')}
                  >
                    JSON File
                  </button>
                  <button
                    type="button"
                    className={`btn-xs ${contextViewMode === 'harness' ? 'active' : ''}`}
                    onClick={() => setContextViewMode('harness')}
                  >
                    Harness Prompt
                  </button>
                </div>

                <div className="insp-btn-row">
                  <button type="button" className="btn-xs" onClick={handleRefreshContext}>
                    ↻
                  </button>
                  <button type="button" className="btn-xs" onClick={() => void handleCopyContext()}>
                    {copiedContext ? 'Copied ✓' : 'Copy'}
                  </button>
                  {currentContext.kind === 'lab' && (
                    <button
                      type="button"
                      className="btn-xs"
                      data-testid="ai-download-context-json"
                      onClick={() =>
                        downloadTextFile(
                          `network-context-rev${currentContext.file.revision}.json`,
                          serializeContextFileJson(currentContext.file),
                          'application/json',
                        )
                      }
                    >
                      ⬇ .json
                    </button>
                  )}
                </div>
              </div>

              <pre className="ai-context-pre" data-testid="ai-context-preview" translate="no">
                <code>{contextPreviewText}</code>
              </pre>
            </div>
          )}
        </>
      )}
    </aside>
  );
}
