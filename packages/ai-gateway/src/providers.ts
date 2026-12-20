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
  defaultModel: string;
  models: LlmModelPreset[];
  extraHeaders?: Record<string, string>;
  noteVi: string;
  noteEn: string;
}

/**
 * Curated multi-provider registry for BYOK (Bring Your Own API Key).
 * Zero server-locked keys: learners plug in their own API key from any supported provider.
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
    defaultModel: 'gpt-4o-mini',
    models: [
      { id: 'gpt-4o-mini', label: 'GPT-4o mini', badge: 'Fast' },
      { id: 'gpt-4o', label: 'GPT-4o', badge: 'Balanced' },
      { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini', badge: 'New' },
      { id: 'gpt-4.1', label: 'GPT-4.1', badge: 'Flagship' },
      { id: 'o4-mini', label: 'o4-mini', badge: 'Reasoning' },
      { id: 'o3-mini', label: 'o3-mini', badge: 'Reasoning' },
    ],
    noteVi: 'Chuẩn OpenAI Chat Completions; hỗ trợ tốt phân tích CLI & trắc nghiệm CCNA.',
    noteEn: 'Standard OpenAI Chat Completions; strong CLI analysis & CCNA explanation.',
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
    defaultModel: 'gemini-2.5-flash',
    models: [
      { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', badge: 'Recommended' },
      { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', badge: 'Deep' },
      { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash', badge: 'Fast' },
      { id: 'gemini-1.5-pro', label: 'Gemini 1.5 Pro' },
    ],
    noteVi: 'Giao thức Gemini Native (systemInstruction + context dài); chạy trực tiếp hoặc qua Proxy.',
    noteEn: 'Native Gemini REST protocol with large context window; works direct or via proxy.',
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
    defaultModel: 'claude-sonnet-4-20250514',
    models: [
      { id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4', badge: 'Flagship' },
      { id: 'claude-3-7-sonnet-latest', label: 'Claude 3.7 Sonnet', badge: 'Reasoning' },
      { id: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku', badge: 'Fast' },
      { id: 'claude-3-5-sonnet-latest', label: 'Claude 3.5 Sonnet' },
    ],
    noteVi: 'Giao thức Anthropic Messages; khuyến nghị chế độ Backend Proxy (Auto) để vượt CORS.',
    noteEn: 'Native Anthropic Messages API; Backend Proxy (Auto) recommended to avoid browser CORS.',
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
    defaultModel: 'openai/gpt-4o-mini',
    models: [
      { id: 'openai/gpt-4o-mini', label: 'OpenAI: GPT-4o mini', badge: 'Fast' },
      { id: 'google/gemini-2.5-flash', label: 'Google: Gemini 2.5 Flash', badge: 'Fast' },
      { id: 'anthropic/claude-3.5-sonnet', label: 'Anthropic: Claude 3.5 Sonnet' },
      { id: 'deepseek/deepseek-chat-v3-0324', label: 'DeepSeek V3', badge: 'Value' },
      { id: 'meta-llama/llama-3.3-70b-instruct', label: 'Llama 3.3 70B' },
    ],
    extraHeaders: { 'X-Title': 'Network Academy CCNA Lab' },
    noteVi: '1 API Key dùng được hàng trăm model (GPT, Claude, Gemini, DeepSeek, Llama), hỗ trợ CORS trình duyệt.',
    noteEn: 'Single key unlocks hundreds of models across vendors; browser CORS friendly.',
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
    apiKeyPlaceholder: 'di_... hoặc token DeepInfra',
    browserCorsFriendly: true,
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct',
    models: [
      { id: 'meta-llama/Llama-3.3-70B-Instruct', label: 'Llama 3.3 70B Instruct', badge: 'Fast' },
      { id: 'Qwen/Qwen2.5-72B-Instruct', label: 'Qwen 2.5 72B Instruct' },
      { id: 'deepseek-ai/DeepSeek-V3', label: 'DeepSeek V3', badge: 'Value' },
      { id: 'deepseek-ai/DeepSeek-R1', label: 'DeepSeek R1', badge: 'Reasoning' },
      { id: 'mistralai/Mixtral-8x22B-Instruct-v0.1', label: 'Mixtral 8x22B' },
    ],
    noteVi: 'Serverless inference chi phí thấp, tương thích chuẩn OpenAI.',
    noteEn: 'Cost-effective serverless OpenAI-compatible inference.',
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
    defaultModel: 'llama-3.3-70b-versatile',
    models: [
      { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B Versatile', badge: 'Ultra Fast' },
      { id: 'llama-3.1-8b-instant', label: 'Llama 3.1 8B Instant', badge: 'Instant' },
      { id: 'qwen-qwq-32b', label: 'Qwen QwQ 32B', badge: 'Reasoning' },
      { id: 'deepseek-r1-distill-llama-70b', label: 'DeepSeek R1 Distill 70B' },
    ],
    noteVi: 'Tốc độ phản hồi siêu nhanh (~300+ tok/s), rất hợp để debug bài Lab thời gian thực.',
    noteEn: 'Ultra-low latency LPU inference, ideal for real-time lab troubleshooting.',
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
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    models: [
      { id: 'meta-llama/Llama-3.3-70B-Instruct-Turbo', label: 'Llama 3.3 70B Turbo', badge: 'Fast' },
      { id: 'Qwen/Qwen2.5-72B-Instruct-Turbo', label: 'Qwen 2.5 72B Turbo' },
      { id: 'deepseek-ai/DeepSeek-V3', label: 'DeepSeek V3' },
      { id: 'deepseek-ai/DeepSeek-R1', label: 'DeepSeek R1', badge: 'Reasoning' },
    ],
    noteVi: 'Chạy các model mã nguồn mở tốc độ cao (Llama, Qwen, DeepSeek) chuẩn OpenAI.',
    noteEn: 'High-throughput open-weights inference via OpenAI-compatible API.',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    shortName: 'DeepSeek',
    category: 'flagship',
    protocol: 'openai-compatible',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    docsUrl: 'https://platform.deepseek.com/api_keys',
    apiKeyRequired: true,
    apiKeyPlaceholder: 'sk-...',
    browserCorsFriendly: false,
    defaultModel: 'deepseek-chat',
    models: [
      { id: 'deepseek-chat', label: 'DeepSeek V3 (Chat)', badge: 'Value' },
      { id: 'deepseek-reasoner', label: 'DeepSeek R1 (Reasoner)', badge: 'Reasoning' },
    ],
    noteVi: 'Phân tích logic subnetting & định tuyến rất mạnh, chi phí thấp.',
    noteEn: 'Strong subnetting and routing reasoning at low cost.',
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
    defaultModel: 'mistral-small-latest',
    models: [
      { id: 'mistral-small-latest', label: 'Mistral Small Latest', badge: 'Fast' },
      { id: 'mistral-large-latest', label: 'Mistral Large Latest', badge: 'Flagship' },
      { id: 'codestral-latest', label: 'Codestral Latest', badge: 'CLI/Code' },
    ],
    noteVi: 'API chuẩn OpenAI từ Mistral AI, hỗ trợ tốt câu lệnh mạng & cấu hình.',
    noteEn: 'Mistral AI OpenAI-compatible API with strong technical command syntax.',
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
    defaultModel: 'grok-3-mini',
    models: [
      { id: 'grok-3-mini', label: 'Grok 3 Mini', badge: 'Fast' },
      { id: 'grok-3', label: 'Grok 3', badge: 'Flagship' },
      { id: 'grok-2-latest', label: 'Grok 2 Latest' },
    ],
    noteVi: 'Giao thức tương thích OpenAI cho các dòng mô hình Grok của xAI.',
    noteEn: 'OpenAI-compatible endpoint for xAI Grok models.',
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
    defaultModel: 'accounts/fireworks/models/llama-v3p3-70b-instruct',
    models: [
      { id: 'accounts/fireworks/models/llama-v3p3-70b-instruct', label: 'Llama 3.3 70B Instruct', badge: 'Fast' },
      { id: 'accounts/fireworks/models/deepseek-v3', label: 'DeepSeek V3' },
      { id: 'accounts/fireworks/models/qwen2p5-72b-instruct', label: 'Qwen 2.5 72B Instruct' },
    ],
    noteVi: 'Nền tảng suy luận tốc độ cao tối ưu độ trễ thấp.',
    noteEn: 'Low-latency inference engine for open models.',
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
    defaultModel: 'llama-3.3-70b',
    models: [
      { id: 'llama-3.3-70b', label: 'Llama 3.3 70B', badge: 'Wafer-Speed' },
      { id: 'llama3.1-8b', label: 'Llama 3.1 8B', badge: 'Instant' },
      { id: 'qwen-3-32b', label: 'Qwen 3 32B' },
    ],
    noteVi: 'Tốc độ suy luận cực cao trên chip Wafer-Scale, tương thích OpenAI.',
    noteEn: 'Wafer-scale ultra-fast OpenAI-compatible inference.',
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
    defaultModel: 'sonar',
    models: [
      { id: 'sonar', label: 'Sonar', badge: 'Fast' },
      { id: 'sonar-pro', label: 'Sonar Pro', badge: 'Deep' },
      { id: 'sonar-reasoning', label: 'Sonar Reasoning', badge: 'Reasoning' },
    ],
    noteVi: 'Hỗ trợ tra cứu & trích dẫn tài liệu chuẩn mạng kết hợp OpenAI API.',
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
    defaultModel: 'command-a-03-2025',
    models: [
      { id: 'command-a-03-2025', label: 'Command A (2025)', badge: 'Flagship' },
      { id: 'command-r-plus-08-2024', label: 'Command R+' },
      { id: 'command-r-08-2024', label: 'Command R', badge: 'Fast' },
    ],
    noteVi: 'Endpoint tương thích OpenAI chính thức của Cohere.',
    noteEn: 'Official Cohere OpenAI-compatible endpoint.',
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
    defaultModel: 'kimi-k2-0711-preview',
    models: [
      { id: 'kimi-k2-0711-preview', label: 'Kimi K2', badge: 'Flagship' },
      { id: 'moonshot-v1-32k', label: 'Moonshot v1 32k' },
      { id: 'moonshot-v1-8k', label: 'Moonshot v1 8k', badge: 'Fast' },
    ],
    noteVi: 'Hỗ trợ context dài tốt cho bài Lab nhiều thiết bị.',
    noteEn: 'Long-context OpenAI-compatible API ideal for multi-device lab manifests.',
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
    defaultModel: 'qwen2.5-coder:7b',
    models: [
      { id: 'qwen2.5-coder:7b', label: 'Qwen 2.5 Coder 7B', badge: 'CLI' },
      { id: 'llama3.2', label: 'Llama 3.2', badge: 'Fast' },
      { id: 'deepseek-r1:8b', label: 'DeepSeek R1 8B', badge: 'Reasoning' },
      { id: 'mistral', label: 'Mistral 7B' },
    ],
    noteVi: 'Chạy AI cục bộ trên máy cá nhân (Ollama `:11434/v1` hoặc LM Studio `:1234/v1`) miễn phí & riêng tư 100%.',
    noteEn: 'Run local models via Ollama (:11434/v1) or LM Studio (:1234/v1) directly from your browser.',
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
    defaultModel: 'gpt-4o-mini',
    models: [{ id: 'gpt-4o-mini', label: 'Custom Model ID (nhập tùy ý)' }],
    noteVi: 'Kết nối bất kỳ Gateway nào chuẩn OpenAI: LiteLLM, vLLM, OneAPI, SiliconFlow, Zhipu GLM, Azure OpenAI...',
    noteEn: 'Connect any OpenAI-compatible gateway: LiteLLM, vLLM, OneAPI, SiliconFlow, Zhipu GLM, Azure OpenAI...',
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
