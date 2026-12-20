import { z } from 'zod';

/**
 * Wire protocol families supported by the Network Academy BYOK LLM API Gateway.
 * - openai-compatible: OpenAI, OpenRouter, DeepInfra, Groq, Together, DeepSeek, Mistral, xAI,
 *                      Fireworks, Cerebras, Perplexity, Cohere, Moonshot/Kimi, Ollama/LM Studio, Custom.
 * - google-gemini:     Google Gemini REST API (`:generateContent` + `systemInstruction`).
 * - anthropic-messages: Anthropic Claude Messages API (`/v1/messages` + `anthropic-version`).
 */
export const LlmWireProtocolSchema = z.enum([
  'openai-compatible',
  'google-gemini',
  'anthropic-messages',
]);
export type LlmWireProtocol = z.infer<typeof LlmWireProtocolSchema>;

export const LlmProviderIdSchema = z.enum([
  'openai',
  'gemini',
  'anthropic',
  'openrouter',
  'deepinfra',
  'groq',
  'together',
  'deepseek',
  'mistral',
  'xai',
  'fireworks',
  'cerebras',
  'perplexity',
  'cohere',
  'moonshot',
  'ollama',
  'custom',
]);
export type LlmProviderId = z.infer<typeof LlmProviderIdSchema>;

export const LlmTransportModeSchema = z.enum(['auto', 'proxy', 'direct']);
export type LlmTransportMode = z.infer<typeof LlmTransportModeSchema>;

export interface LlmModelPreset {
  id: string;
  label: string;
  badge?: string;
}

export interface DiscoveredModel {
  id: string;
  name?: string;
  ownedBy?: string;
}

export interface LlmProviderDefinition {
  id: LlmProviderId;
  name: string;
  shortName: string;
  category: 'flagship' | 'router' | 'inference' | 'local';
  protocol: LlmWireProtocol;
  defaultBaseUrl: string;
  docsUrl: string;
  apiKeyRequired: boolean;
  apiKeyPlaceholder: string;
  browserCorsFriendly: boolean;
  supportsModelListing: boolean;
  defaultModel: string;
  models: LlmModelPreset[];
  extraHeaders?: Record<string, string>;
  noteVi: string;
  noteEn: string;
}

/**
 * Curated multi-provider registry for BYOK (Bring Your Own API Key) — updated for Dec 2026 frontier models.
 * Users can ALSO freely paste any arbitrary Model ID (e.g. `deepseek-ai/DeepSeek-V4.1-Flash-1214`)
 * or fetch live model lists directly from each provider's `/models` endpoint!
 */
export const LLM_PROVIDERS: readonly LlmProviderDefinition[] = [
  {
    id: 'openai',
    name: 'OpenAI (ChatGPT)',
    shortName: 'ChatGPT',
    category: 'flagship',
    protocol: 'openai-compatible',
    defaultBaseUrl: 'https://api.openai.com/v1',
    docsUrl: 'https://platform.openai.com/api-keys',
    apiKeyRequired: true,
    apiKeyPlaceholder: 'sk-proj-...',
    browserCorsFriendly: true,
    supportsModelListing: true,
    defaultModel: 'gpt-6.2-sol',
    models: [
      { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra', badge: 'Frontier' },
      { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol', badge: 'Recommended' },
      { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra', badge: 'Balanced' },
      { id: 'gpt-6-luna', label: 'GPT-6 Luna', badge: 'Fast / Low Cost' },
      { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol' },
      { id: 'gpt-5.6-terra', label: 'GPT-5.6 Terra' },
      { id: 'gpt-5.2', label: 'GPT-5.2' },
    ],
    noteVi: 'Dòng GPT-6 / GPT-5.6 mới nhất của OpenAI (1M context); dán mã model bất kỳ hoặc tải từ /v1/models.',
    noteEn: 'Latest OpenAI GPT-6 / GPT-5.6 frontier lineup; paste any model ID or sync live from /v1/models.',
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    shortName: 'Gemini',
    category: 'flagship',
    protocol: 'google-gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    docsUrl: 'https://aistudio.google.com/apikey',
    apiKeyRequired: true,
    apiKeyPlaceholder: 'AIzaSy...',
    browserCorsFriendly: true,
    supportsModelListing: true,
    defaultModel: 'gemini-4-hydrogen',
    models: [
      { id: 'gemini-4-neon', label: 'Gemini 4 Neon', badge: 'Frontier' },
      { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', badge: 'Deep Reasoning' },
      { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', badge: 'Recommended' },
      { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', badge: '1M Fast' },
      { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash' },
      { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro Preview' },
      { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (Legacy)' },
    ],
    noteVi: 'Giao thức Gemini Native (Gemini 4 Neon/Carbon/Hydrogen & Gemini 3.8 Flash); hỗ trợ đồng bộ /v1beta/models.',
    noteEn: 'Native Gemini REST protocol (Gemini 4 & 3.8 Flash); supports live /v1beta/models discovery.',
  },
  {
    id: 'anthropic',
    name: 'Anthropic Claude',
    shortName: 'Claude',
    category: 'flagship',
    protocol: 'anthropic-messages',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    docsUrl: 'https://console.anthropic.com/settings/keys',
    apiKeyRequired: true,
    apiKeyPlaceholder: 'sk-ant-api03-...',
    browserCorsFriendly: false,
    supportsModelListing: true,
    defaultModel: 'claude-sonnet-5-5',
    models: [
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', badge: 'Frontier' },
      { id: 'claude-fable-5-2', label: 'Claude Fable 5.2', badge: 'Deep Agentic' },
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', badge: 'Recommended' },
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', badge: 'Ultra Fast' },
      { id: 'claude-opus-4-6', label: 'Claude Opus 4.6' },
      { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6' },
    ],
    noteVi: 'Dòng Claude 5.5 / Fable 5.2 / 4.6 mới nhất; dùng chế độ Auto (Backend Proxy) để vượt CORS.',
    noteEn: 'Latest Claude 5.5 / Fable 5.2 / 4.6 models; Backend Proxy (Auto) recommended for browser CORS.',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter (Multi-Model)',
    shortName: 'OpenRouter',
    category: 'router',
    protocol: 'openai-compatible',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    docsUrl: 'https://openrouter.ai/keys',
    apiKeyRequired: true,
    apiKeyPlaceholder: 'sk-or-v1-...',
    browserCorsFriendly: true,
    supportsModelListing: true,
    defaultModel: 'deepseek/deepseek-v4.1-flash-1214',
    models: [
      { id: 'openrouter/auto', label: 'OpenRouter Auto (Smart Router)', badge: 'Auto' },
      { id: 'deepseek/deepseek-v4.1-flash-1214', label: 'DeepSeek V4.1 Flash 1214', badge: 'Popular' },
      { id: 'openai/gpt-6.3-astra', label: 'OpenAI: GPT-6.3 Astra', badge: 'Frontier' },
      { id: 'anthropic/claude-opus-5.5', label: 'Anthropic: Claude Opus 5.5', badge: 'Frontier' },
      { id: 'anthropic/claude-fable-5.2', label: 'Anthropic: Claude Fable 5.2', badge: 'Agentic' },
      { id: 'google/gemini-4-neon', label: 'Google: Gemini 4 Neon', badge: 'Frontier' },
      { id: 'google/gemini-4-hydrogen', label: 'Google: Gemini 4 Hydrogen', badge: 'Fast' },
      { id: 'nvidia/nemotron-3.5-super-vl:free', label: 'NVIDIA Nemotron 3.5 Super (Free)', badge: 'Free' },
    ],
    extraHeaders: { 'X-Title': 'Network Academy CCNA Lab' },
    noteVi: '1 API Key gọi được mọi frontier model (GPT-6.3, Claude 5.5, Gemini 4, DeepSeek V4.1); tải danh sách model live từ API.',
    noteEn: 'Single key unlocks GPT-6.3, Claude 5.5, Gemini 4, DeepSeek V4.1, and live /models discovery.',
  },
  {
    id: 'deepinfra',
    name: 'DeepInfra',
    shortName: 'DeepInfra',
    category: 'inference',
    protocol: 'openai-compatible',
    defaultBaseUrl: 'https://api.deepinfra.com/v1/openai',
    docsUrl: 'https://deepinfra.com/dash/api_keys',
    apiKeyRequired: true,
    apiKeyPlaceholder: 'DeepInfra API token...',
    browserCorsFriendly: true,
    supportsModelListing: true,
    defaultModel: 'deepseek-ai/DeepSeek-V4.1-Flash-1214',
    models: [
      { id: 'deepseek-ai/DeepSeek-V4.1-Flash-1214', label: 'DeepSeek-V4.1-Flash-1214 (1M · FP8)', badge: 'Recommended' },
      { id: 'deepseek-ai/DeepSeek-V4.1-Flash', label: 'DeepSeek-V4.1-Flash (Alias)', badge: 'Fast' },
      { id: 'deepseek-ai/DeepSeek-V4-Pro', label: 'DeepSeek-V4-Pro', badge: 'Frontier MoE' },
      { id: 'Qwen/Qwen3.8-27B', label: 'Qwen 3.8 27B', badge: 'Fast' },
      { id: 'Qwen/Qwen3-VL', label: 'Qwen 3 VL' },
    ],
    noteVi: 'Serverless FP8 siêu tiết kiệm (ví dụ `deepseek-ai/DeepSeek-V4.1-Flash-1214` 1M context); dán trực tiếp bất kỳ ID nào từ DeepInfra.',
    noteEn: 'Cost-effective FP8 serverless inference (e.g. `deepseek-ai/DeepSeek-V4.1-Flash-1214`); paste any DeepInfra model slug.',
  },
  {
    id: 'groq',
    name: 'Groq (Ultra-Fast LPU)',
    shortName: 'Groq',
    category: 'inference',
    protocol: 'openai-compatible',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    docsUrl: 'https://console.groq.com/keys',
    apiKeyRequired: true,
    apiKeyPlaceholder: 'gsk_...',
    browserCorsFriendly: true,
    supportsModelListing: true,
    defaultModel: 'qwen/qwen3.8-27b',
    models: [
      { id: 'qwen/qwen3.8-27b', label: 'Qwen 3.8 27B (131K · Thinking)', badge: 'Recommended' },
      { id: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B', badge: 'Ultra Fast' },
      { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B Versatile' },
    ],
    noteVi: 'Tốc độ LPU cực cao; bấm "Tải model từ API" để đồng bộ danh sách model mới nhất trên tài khoản Groq của bạn.',
    noteEn: 'Ultra-low latency LPU inference; click "Fetch Models" to sync currently active Groq models.',
  },
  {
    id: 'together',
    name: 'Together AI',
    shortName: 'Together AI',
    category: 'inference',
    protocol: 'openai-compatible',
    defaultBaseUrl: 'https://api.together.xyz/v1',
    docsUrl: 'https://api.together.xyz/settings/api-keys',
    apiKeyRequired: true,
    apiKeyPlaceholder: 'tgp_v1_... hoặc API key',
    browserCorsFriendly: true,
    supportsModelListing: true,
    defaultModel: 'deepseek-ai/DeepSeek-V4.1-Flash-1214',
    models: [
      { id: 'deepseek-ai/DeepSeek-V4.1-Flash-1214', label: 'DeepSeek-V4.1-Flash-1214', badge: 'Recommended' },
      { id: 'deepseek-ai/DeepSeek-V4.1-Flash', label: 'DeepSeek-V4.1-Flash', badge: 'Fast' },
      { id: 'Qwen/Qwen3.8-27B', label: 'Qwen 3.8 27B' },
      { id: 'Qwen/Qwen3.5-9B', label: 'Qwen 3.5 9B', badge: 'Instant' },
    ],
    noteVi: 'Hosting open-weights tốc độ cao (DeepSeek V4.1, Qwen 3.8) tương thích chuẩn OpenAI.',
    noteEn: 'High-throughput serverless inference for DeepSeek V4.1 and Qwen 3.8.',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek (Official API)',
    shortName: 'DeepSeek',
    category: 'flagship',
    protocol: 'openai-compatible',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    docsUrl: 'https://platform.deepseek.com/api_keys',
    apiKeyRequired: true,
    apiKeyPlaceholder: 'sk-...',
    browserCorsFriendly: false,
    supportsModelListing: true,
    defaultModel: 'deepseek-flash',
    models: [
      { id: 'deepseek-flash', label: 'DeepSeek Flash (V4.1-Flash-1214)', badge: 'Recommended' },
      { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro (1.6T MoE · 1M)', badge: 'Frontier' },
    ],
    noteVi: 'API chính thức của DeepSeek V4 (`deepseek-flash` & `deepseek-v4-pro`); phân tích subnet & CLI xuất sắc.',
    noteEn: 'Official DeepSeek V4 API (`deepseek-flash` & `deepseek-v4-pro`).',
  },
  {
    id: 'mistral',
    name: 'Mistral AI',
    shortName: 'Mistral',
    category: 'flagship',
    protocol: 'openai-compatible',
    defaultBaseUrl: 'https://api.mistral.ai/v1',
    docsUrl: 'https://console.mistral.ai/api-keys',
    apiKeyRequired: true,
    apiKeyPlaceholder: 'Mistral API Key...',
    browserCorsFriendly: true,
    supportsModelListing: true,
    defaultModel: 'mistral-5-flash',
    models: [
      { id: 'mistral-5-flash', label: 'Mistral 5 Flash', badge: 'Recommended' },
      { id: 'mistral-large-4', label: 'Mistral Large 4 (1T MoE · 1M)', badge: 'Frontier' },
      { id: 'mistral-large-latest', label: 'Mistral Large Latest (Alias)' },
      { id: 'codestral-latest', label: 'Codestral Latest', badge: 'CLI/Code' },
    ],
    noteVi: 'Thế hệ Mistral 5 Flash & Mistral Large 4 (1M context), hỗ trợ đồng bộ /v1/models.',
    noteEn: 'Mistral 5 Flash & Mistral Large 4 with 1M context and /v1/models sync.',
  },
  {
    id: 'xai',
    name: 'xAI (Grok)',
    shortName: 'Grok',
    category: 'flagship',
    protocol: 'openai-compatible',
    defaultBaseUrl: 'https://api.x.ai/v1',
    docsUrl: 'https://console.x.ai/',
    apiKeyRequired: true,
    apiKeyPlaceholder: 'xai-...',
    browserCorsFriendly: false,
    supportsModelListing: true,
    defaultModel: 'grok-4.7',
    models: [
      { id: 'grok-4.7', label: 'Grok 4.7', badge: 'Frontier' },
      { id: 'grok-4.6', label: 'Grok 4.6', badge: 'Reasoning' },
      { id: 'grok-4.5', label: 'Grok 4.5' },
      { id: 'grok-4.3', label: 'Grok 4.3 (1M Context)' },
      { id: 'grok-4', label: 'Grok 4 (Alias)' },
    ],
    noteVi: 'Dòng Grok 4.7 / 4.6 mới nhất của xAI tối ưu cho chẩn đoán kỹ thuật & terminal.',
    noteEn: 'Latest xAI Grok 4.7 / 4.6 frontier lineup via OpenAI-compatible API.',
  },
  {
    id: 'fireworks',
    name: 'Fireworks AI',
    shortName: 'Fireworks',
    category: 'inference',
    protocol: 'openai-compatible',
    defaultBaseUrl: 'https://api.fireworks.ai/inference/v1',
    docsUrl: 'https://fireworks.ai/account/api-keys',
    apiKeyRequired: true,
    apiKeyPlaceholder: 'fw_...',
    browserCorsFriendly: true,
    supportsModelListing: true,
    defaultModel: 'accounts/fireworks/models/deepseek-v4.1-flash-1017-ultrafast',
    models: [
      { id: 'accounts/fireworks/models/deepseek-v4.1-flash-1017-ultrafast', label: 'DeepSeek V4.1 Flash Ultrafast', badge: 'Recommended' },
      { id: 'accounts/fireworks/models/qwen3-coder-480b-a35b-instruct', label: 'Qwen 3 Coder 480B', badge: 'CLI/Code' },
      { id: 'accounts/fireworks/models/qwen3-vl-8b-instruct', label: 'Qwen 3 VL 8B', badge: 'Fast' },
    ],
    noteVi: 'Suy luận siêu tốc Fireworks; dán bất kỳ đường dẫn `accounts/fireworks/models/...` nào.',
    noteEn: 'Ultra-low latency Fireworks inference; paste any `accounts/fireworks/models/...` ID.',
  },
  {
    id: 'cerebras',
    name: 'Cerebras Inference',
    shortName: 'Cerebras',
    category: 'inference',
    protocol: 'openai-compatible',
    defaultBaseUrl: 'https://api.cerebras.ai/v1',
    docsUrl: 'https://cloud.cerebras.ai/',
    apiKeyRequired: true,
    apiKeyPlaceholder: 'csk-...',
    browserCorsFriendly: true,
    supportsModelListing: true,
    defaultModel: 'qwen-3.8-27b',
    models: [
      { id: 'qwen-3.8-27b', label: 'Qwen 3.8 27B', badge: 'Wafer-Speed' },
      { id: 'gpt-oss-120b', label: 'GPT-OSS 120B', badge: 'Frontier Open' },
      { id: 'inkling-2-small', label: 'Inkling 2 Small', badge: 'Preview' },
    ],
    noteVi: 'Tốc độ hàng nghìn tok/s trên chip Wafer-Scale, tương thích OpenAI.',
    noteEn: 'Wafer-scale high-throughput OpenAI-compatible inference.',
  },
  {
    id: 'perplexity',
    name: 'Perplexity Sonar',
    shortName: 'Perplexity',
    category: 'flagship',
    protocol: 'openai-compatible',
    defaultBaseUrl: 'https://api.perplexity.ai',
    docsUrl: 'https://www.perplexity.ai/settings/api',
    apiKeyRequired: true,
    apiKeyPlaceholder: 'pplx-...',
    browserCorsFriendly: false,
    supportsModelListing: false,
    defaultModel: 'sonar-pro',
    models: [
      { id: 'sonar-pro', label: 'Sonar Pro', badge: 'Recommended' },
      { id: 'sonar-reasoning-pro', label: 'Sonar Reasoning Pro', badge: 'Deep Search' },
      { id: 'sonar', label: 'Sonar', badge: 'Fast' },
    ],
    noteVi: 'Kết hợp suy luận và tra cứu tài liệu chuẩn mạng trực tuyến.',
    noteEn: 'Search-grounded technical responses via OpenAI-compatible API.',
  },
  {
    id: 'cohere',
    name: 'Cohere',
    shortName: 'Cohere',
    category: 'flagship',
    protocol: 'openai-compatible',
    defaultBaseUrl: 'https://api.cohere.ai/compatibility/v1',
    docsUrl: 'https://dashboard.cohere.com/api-keys',
    apiKeyRequired: true,
    apiKeyPlaceholder: 'Cohere API Key...',
    browserCorsFriendly: true,
    supportsModelListing: true,
    defaultModel: 'command-a-plus-05-2026',
    models: [
      { id: 'command-a-plus-05-2026', label: 'Command A+ (05-2026)', badge: 'Frontier' },
      { id: 'command-a-reasoning-08-2025', label: 'Command A Reasoning', badge: 'Reasoning' },
      { id: 'command-a-03-2025', label: 'Command A' },
    ],
    noteVi: 'Dòng Command A+ 2026 trên endpoint tương thích OpenAI chính thức của Cohere.',
    noteEn: 'Cohere Command A+ 2026 via official OpenAI-compatible endpoint.',
  },
  {
    id: 'moonshot',
    name: 'Moonshot AI (Kimi)',
    shortName: 'Kimi',
    category: 'flagship',
    protocol: 'openai-compatible',
    defaultBaseUrl: 'https://api.moonshot.ai/v1',
    docsUrl: 'https://platform.moonshot.ai/console/api-keys',
    apiKeyRequired: true,
    apiKeyPlaceholder: 'sk-...',
    browserCorsFriendly: false,
    supportsModelListing: true,
    defaultModel: 'kimi-k3.1-pro',
    models: [
      { id: 'kimi-k3.1-pro', label: 'Kimi K3.1 Pro (1M Context)', badge: 'Frontier' },
      { id: 'kimi-k3', label: 'Kimi K3 (2.8T MoE)', badge: 'Reasoning' },
      { id: 'kimi-k2.5', label: 'Kimi K2.5', badge: 'Balanced' },
      { id: 'kimi-k2.7-code', label: 'Kimi K2.7 Code', badge: 'CLI/Code' },
    ],
    noteVi: 'Dòng Kimi K3.1 Pro / K3 ngữ cảnh 1M cực phù hợp cho bài Lab nhiều thiết bị.',
    noteEn: 'Kimi K3.1 Pro / K3 with up to 1M context for large multi-device lab manifests.',
  },
  {
    id: 'ollama',
    name: 'Ollama / LM Studio (Local)',
    shortName: 'Local LLM',
    category: 'local',
    protocol: 'openai-compatible',
    defaultBaseUrl: 'http://localhost:11434/v1',
    docsUrl: 'https://ollama.com/docs',
    apiKeyRequired: false,
    apiKeyPlaceholder: 'Không cần API Key (tùy chọn)',
    browserCorsFriendly: true,
    supportsModelListing: true,
    defaultModel: 'qwen3.8:27b',
    models: [
      { id: 'qwen3.8:27b', label: 'Qwen 3.8 27B', badge: 'Recommended' },
      { id: 'qwen3-coder:30b', label: 'Qwen 3 Coder 30B', badge: 'CLI' },
      { id: 'deepseek-v4:latest', label: 'DeepSeek V4 Local' },
      { id: 'gemma3:27b', label: 'Gemma 3 27B' },
    ],
    noteVi: 'Chạy cục bộ miễn phí & riêng tư 100% (Ollama `:11434/v1`, LM Studio `:1234/v1`); bấm "Tải model từ API" để đọc model đã pull trên máy.',
    noteEn: 'Run local models via Ollama (:11434/v1) or LM Studio (:1234/v1); sync installed models via /v1/models.',
  },
  {
    id: 'custom',
    name: 'Custom OpenAI-Compatible',
    shortName: 'Custom API',
    category: 'router',
    protocol: 'openai-compatible',
    defaultBaseUrl: 'https://api.example.com/v1',
    docsUrl: 'https://platform.openai.com/docs/api-reference/chat',
    apiKeyRequired: false,
    apiKeyPlaceholder: 'Bearer token / API Key...',
    browserCorsFriendly: true,
    supportsModelListing: true,
    defaultModel: 'deepseek-ai/DeepSeek-V4.1-Flash-1214',
    models: [{ id: 'deepseek-ai/DeepSeek-V4.1-Flash-1214', label: 'Dán bất kỳ Model ID nào (LiteLLM / vLLM / SiliconFlow...)' }],
    noteVi: 'Tự nhập Base URL + dán bất kỳ tên Model nào từ LiteLLM, vLLM, OneAPI, SiliconFlow, Zhipu GLM, NVIDIA NIM...',
    noteEn: 'Enter any Base URL and paste any Model ID (LiteLLM, vLLM, OneAPI, SiliconFlow, Zhipu GLM, NVIDIA NIM...).',
  },
] as const;

export const PROVIDER_BY_ID: ReadonlyMap<LlmProviderId, LlmProviderDefinition> = new Map(
  LLM_PROVIDERS.map((p) => [p.id, p]),
);

export function getProviderDefinition(id: LlmProviderId): LlmProviderDefinition {
  return PROVIDER_BY_ID.get(id) ?? LLM_PROVIDERS[0]!;
}

export const LlmProviderProfileSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(80),
  providerId: LlmProviderIdSchema,
  model: z.string().min(1).max(160),
  baseUrl: z.string().url().optional(),
  apiKey: z.string().max(512).default(''),
  transport: LlmTransportModeSchema.default('auto'),
  temperature: z.number().min(0).max(1.5).default(0.2),
  maxTokens: z.number().int().min(128).max(8192).default(1400),
});
export type LlmProviderProfile = z.infer<typeof LlmProviderProfileSchema>;

export const LlmChatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1).max(32_000),
});
export type LlmChatMessage = z.infer<typeof LlmChatMessageSchema>;

export interface LlmUsageStats {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export type LlmErrorCode =
  | 'MISSING_API_KEY'
  | 'INVALID_BASE_URL'
  | 'EXAM_LOCKED'
  | 'AUTH_INVALID'
  | 'RATE_LIMITED'
  | 'MODEL_NOT_FOUND'
  | 'CORS_BLOCKED'
  | 'NETWORK_ERROR'
  | 'UPSTREAM_ERROR';

export interface LlmGatewaySuccess {
  ok: true;
  providerId: LlmProviderId;
  providerName: string;
  model: string;
  transportUsed: 'proxy' | 'direct';
  answer: string;
  latencyMs: number;
  usage?: LlmUsageStats;
  finishReason?: string;
}

export interface LlmGatewayFailure {
  ok: false;
  code: LlmErrorCode;
  status: number;
  message: string;
  providerId: LlmProviderId;
}

export type LlmGatewayResult = LlmGatewaySuccess | LlmGatewayFailure;
