import {
  getProviderDefinition,
  type DiscoveredModel,
  type LlmChatMessage,
  type LlmErrorCode,
  type LlmGatewayFailure,
  type LlmGatewayResult,
  type LlmProviderProfile,
  type LlmUsageStats,
} from './providers';

export interface UnifiedLlmCallInput {
  profile: LlmProviderProfile;
  systemPrompt: string;
  messages: LlmChatMessage[];
  /** Optional platform context mode ('practice' | 'review' | 'exam') enforced by backend proxy. */
  mode?: 'practice' | 'review' | 'exam';
  /** Backend proxy base URL (e.g. '/api/v1'). Pass null/undefined to force direct-only. */
  proxyBaseUrl?: string | null;
  /** Optional auth Bearer token for Academy backend API (distinct from user's LLM API key!). */
  academyAuthToken?: string | null;
  /** Optional custom fetch implementation for unit testing. */
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  onDelta?: (text: string) => void;
}

export interface BuiltProviderHttpRequest {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

/** Scrubs API keys & bearer tokens from any diagnostic text or error snippet. */
export function redactSecrets(text: string, knownSecrets: string[] = []): string {
  let out = text;
  for (const s of knownSecrets) {
    if (s && s.length >= 6) {
      out = out.split(s).join('[REDACTED_KEY]');
    }
  }
  out = out
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]{8,}/gi, 'Bearer [REDACTED]')
    .replace(/\b(sk-[A-Za-z0-9_\-]{12,}|AIza[0-9A-Za-z_\-]{20,}|gsk_[0-9A-Za-z_\-]{16,}|xai-[0-9A-Za-z_\-]{16,}|pplx-[0-9A-Za-z_\-]{16,}|fw_[0-9A-Za-z_\-]{16,}|csk-[0-9A-Za-z_\-]{16,})\b/g, '[REDACTED_KEY]');
  return out;
}

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

function isReasoningOpenAiModel(model: string): boolean {
  const m = model.toLowerCase();
  return /^o[134](-|$)/.test(m) || m.includes('/o1') || m.includes('/o3') || m.includes('/o4');
}

function isLocalhostUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '::1';
  } catch {
    return false;
  }
}

/**
 * Translates a unified request into the exact wire HTTP request for the target provider protocol.
 * Pure function — thoroughly unit-tested across OpenAI-compatible, Google Gemini, and Anthropic Claude.
 */
export function buildProviderHttpRequest(
  profile: LlmProviderProfile,
  systemPrompt: string,
  messages: LlmChatMessage[],
): BuiltProviderHttpRequest {
  const def = getProviderDefinition(profile.providerId);
  const baseUrl = normalizeBaseUrl(profile.baseUrl || def.defaultBaseUrl);
  const apiKey = profile.apiKey.trim();

  if (def.protocol === 'google-gemini') {
    const encodedModel = encodeURIComponent(profile.model.trim());
    const url = `${baseUrl}/models/${encodedModel}:generateContent`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    };
    const contents = messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));
    return {
      url,
      headers,
      body: {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: {
          temperature: profile.temperature,
          maxOutputTokens: profile.maxTokens,
        },
      },
    };
  }

  if (def.protocol === 'anthropic-messages') {
    const url = baseUrl.endsWith('/messages') ? baseUrl : `${baseUrl}/messages`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    };
    return {
      url,
      headers,
      body: {
        model: profile.model.trim(),
        max_tokens: profile.maxTokens,
        temperature: profile.temperature,
        system: systemPrompt,
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
      },
    };
  }

  // OpenAI-compatible wire protocol (OpenAI, OpenRouter, DeepInfra, Groq, Together, DeepSeek,
  // Mistral, xAI, Fireworks, Cerebras, Perplexity, Cohere, Moonshot, Ollama, Custom)
  const url = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(def.extraHeaders ?? {}),
  };
  if (apiKey.length > 0) {
    headers['Authorization'] = `Bearer ${apiKey}`;
  }
  if (profile.providerId === 'openrouter' && typeof window !== 'undefined' && window.location?.origin) {
    headers['HTTP-Referer'] = window.location.origin;
  }

  const reasoning = profile.providerId === 'openai' && isReasoningOpenAiModel(profile.model);
  const body: Record<string, unknown> = {
    model: profile.model.trim(),
    messages: [
      { role: reasoning ? 'developer' : 'system', content: systemPrompt },
      ...messages.map((m) => ({ role: m.role, content: m.content })),
    ],
  };
  if (reasoning) {
    body.max_completion_tokens = profile.maxTokens;
  } else {
    body.temperature = profile.temperature;
    body.max_tokens = profile.maxTokens;
  }

  return { url, headers, body };
}

/**
 * Extracts normalized answer text, token usage, and finish reason from any of the 3 protocols.
 */
export function parseProviderHttpResponse(
  protocol: ReturnType<typeof getProviderDefinition>['protocol'],
  raw: Record<string, unknown>,
): { answer: string; usage?: LlmUsageStats; finishReason?: string } {
  if (protocol === 'google-gemini') {
    const candidates = raw.candidates as Array<{
      content?: { parts?: Array<{ text?: string }> };
      finishReason?: string;
    }> | undefined;
    const first = candidates?.[0];
    const parts = first?.content?.parts ?? [];
    const answer = parts.map((p) => p.text ?? '').join('').trim();
    const meta = raw.usageMetadata as
      | { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number }
      | undefined;
    return {
      answer,
      finishReason: first?.finishReason,
      usage: meta
        ? {
            promptTokens: meta.promptTokenCount,
            completionTokens: meta.candidatesTokenCount,
            totalTokens: meta.totalTokenCount,
          }
        : undefined,
    };
  }

  if (protocol === 'anthropic-messages') {
    const blocks = raw.content as Array<{ type?: string; text?: string }> | undefined;
    const answer = (blocks ?? [])
      .filter((b) => b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text!)
      .join('\n')
      .trim();
    const u = raw.usage as { input_tokens?: number; output_tokens?: number } | undefined;
    return {
      answer,
      finishReason: typeof raw.stop_reason === 'string' ? raw.stop_reason : undefined,
      usage: u
        ? {
            promptTokens: u.input_tokens,
            completionTokens: u.output_tokens,
            totalTokens:
              typeof u.input_tokens === 'number' && typeof u.output_tokens === 'number'
                ? u.input_tokens + u.output_tokens
                : undefined,
          }
        : undefined,
    };
  }

  // OpenAI-compatible response
  const choices = raw.choices as Array<{
    message?: { content?: string | Array<{ type?: string; text?: string }> };
    finish_reason?: string;
  }> | undefined;
  const first = choices?.[0];
  const rawContent = first?.message?.content;
  let answer = '';
  if (typeof rawContent === 'string') {
    answer = rawContent.trim();
  } else if (Array.isArray(rawContent)) {
    answer = rawContent.map((c) => c.text ?? '').join('').trim();
  }
  const u = raw.usage as { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | undefined;
  return {
    answer,
    finishReason: first?.finish_reason,
    usage: u
      ? {
          promptTokens: u.prompt_tokens,
          completionTokens: u.completion_tokens,
          totalTokens: u.total_tokens,
        }
      : undefined,
  };
}

function classifyHttpError(status: number, bodyText: string, providerId: LlmProviderProfile['providerId'], apiKey: string): LlmGatewayFailure {
  const safe = redactSecrets(bodyText.slice(0, 320), [apiKey]);
  let code: LlmErrorCode = 'UPSTREAM_ERROR';
  if (status === 401) code = 'AUTH_INVALID';
  else if (status === 403) code = safe.toLowerCase().includes('exam') ? 'EXAM_LOCKED' : 'AUTH_INVALID';
  else if (status === 404) code = 'MODEL_NOT_FOUND';
  else if (status === 429) code = 'RATE_LIMITED';
  return {
    ok: false,
    code,
    status,
    message: safe || `HTTP ${status}`,
    providerId,
  };
}

function extractApiErrorMessage(rawText: string): string {
  try {
    const parsed = JSON.parse(rawText) as {
      message?: string;
      error?: string | { message?: string };
    };
    if (typeof parsed.error === 'string') return parsed.error;
    if (parsed.error && typeof parsed.error === 'object' && typeof parsed.error.message === 'string') {
      return parsed.error.message;
    }
    if (typeof parsed.message === 'string') return parsed.message;
  } catch {
    // plain text
  }
  return rawText;
}

// Providers split both event boundaries and UTF-8 characters across HTTP chunks.
async function readCompletion(response: Response, input: UnifiedLlmCallInput, transportUsed: 'direct' | 'proxy', start: number): Promise<LlmGatewayResult> {
  const { providerId, model } = input.profile;
  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let answer = '';
  let bytes = 0;
  let finished = false;
  function consume(event: string) {
    const data = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n').trim();
    if (!data) return;
    if (data === '[DONE]') { finished = true; return; }
    const frame = JSON.parse(data);
    if (frame.error || frame.type === 'error') throw new Error();
    const choice = frame.choices?.[0];
    const candidate = frame.candidates?.[0];
    const delta = choice?.delta?.content ??
      (frame.delta?.type === 'text_delta' ? frame.delta.text : undefined) ??
      candidate?.content?.parts?.filter((p: { thought?: boolean }) => !p.thought).map((p: { text?: string }) => p.text).join('');
    if (typeof delta === 'string' && delta) {
      answer += delta;
      input.onDelta?.(delta);
    }
    if (choice?.finish_reason || frame.type === 'message_stop' || candidate?.finishReason) finished = true;
  }
  try {
    if (!reader) throw new Error();
    while (!finished) {
      const { value, done } = await reader.read();
      bytes += value?.length ?? 0;
      if (bytes > 4 * 1024 * 1024 || input.signal?.aborted) throw new Error();
      const events = (pending + decoder.decode(value, { stream: !done })).split(/\r?\n\r?\n/);
      pending = events.pop() ?? '';
      for (const event of events) consume(event);
      if (done) { consume(pending); break; }
    }
    if (!finished || !answer.trim()) throw new Error();
    return { ok: true, providerId, providerName: getProviderDefinition(providerId).name, model,
      transportUsed, answer, latencyMs: Math.max(1, Date.now() - start) };
  } catch {
    // Do not retry partial completions or expose raw provider errors.
    return { ok: false, code: 'UPSTREAM_ERROR', status: response.status, providerId, message: 'Incomplete AI response.' };
  } finally {
    void reader?.cancel().catch(() => {});
  }
}

/**
 * Executes an LLM completion directly against the provider's HTTPS/localhost endpoint.
 */
export async function callLlmDirect(input: UnifiedLlmCallInput): Promise<LlmGatewayResult> {
  const { profile, systemPrompt, messages, signal } = input;
  const fetchFn = input.fetchImpl ?? fetch;
  const def = getProviderDefinition(profile.providerId);

  if (input.mode === 'exam') {
    return {
      ok: false,
      code: 'EXAM_LOCKED',
      status: 403,
      message: 'AI Tutor is strictly disabled during controlled Exam mode.',
      providerId: profile.providerId,
    };
  }

  if (def.apiKeyRequired && !profile.apiKey.trim()) {
    return {
      ok: false,
      code: 'MISSING_API_KEY',
      status: 400,
      message: `API Key is required for ${def.name}.`,
      providerId: profile.providerId,
    };
  }

  const baseUrl = normalizeBaseUrl(profile.baseUrl || def.defaultBaseUrl);
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocalhostUrl(baseUrl))) {
      return {
        ok: false,
        code: 'INVALID_BASE_URL',
        status: 400,
        message: 'Base URL must use HTTPS (or http://localhost for local Ollama/LM Studio).',
        providerId: profile.providerId,
      };
    }
  } catch {
    return {
      ok: false,
      code: 'INVALID_BASE_URL',
      status: 400,
      message: 'Invalid Base URL format.',
      providerId: profile.providerId,
    };
  }

  const built = buildProviderHttpRequest(profile, systemPrompt, messages);
  if (input.onDelta) {
    built.headers.Accept = 'text/event-stream';
    if (def.protocol === 'google-gemini') built.url = built.url.replace(/:generateContent$/, ':streamGenerateContent?alt=sse');
    else built.body.stream = true;
  }
  const t0 = Date.now();
  try {
    const resp = await fetchFn(built.url, {
      method: 'POST',
      headers: built.headers,
      body: JSON.stringify(built.body),
      signal,
    });
    if (resp.ok && input.onDelta && resp.headers.get('content-type')?.includes('text/event-stream')) {
      return readCompletion(resp, input, 'direct', t0);
    }
    const latencyMs = Math.max(1, Date.now() - t0);
    const rawText = await resp.text();
    if (!resp.ok) {
      return classifyHttpError(resp.status, extractApiErrorMessage(rawText), profile.providerId, profile.apiKey);
    }
    const json = JSON.parse(rawText) as Record<string, unknown>;
    const parsed = parseProviderHttpResponse(def.protocol, json);
    if (!parsed.answer) {
      return {
        ok: false,
        code: 'UPSTREAM_ERROR',
        status: resp.status,
        message: 'Provider returned an empty completion.',
        providerId: profile.providerId,
      };
    }
    return {
      ok: true,
      providerId: profile.providerId,
      providerName: def.name,
      model: profile.model,
      transportUsed: 'direct',
      answer: parsed.answer,
      latencyMs,
      usage: parsed.usage,
      finishReason: parsed.finishReason,
    };
  } catch (err) {
    const msg = (err as Error)?.message ?? 'Network error';
    const likelyCors =
      !def.browserCorsFriendly &&
      (msg.toLowerCase().includes('failed to fetch') || msg.toLowerCase().includes('cors') || msg.toLowerCase().includes('networkerror'));
    return {
      ok: false,
      code: likelyCors ? 'CORS_BLOCKED' : 'NETWORK_ERROR',
      status: 0,
      message: likelyCors
        ? `${def.name} blocks direct browser CORS requests. Switch transport to "Backend Proxy (Auto)" with Academy API running, or use OpenRouter / Gemini / Groq / OpenAI.`
        : redactSecrets(msg, [profile.apiKey]),
      providerId: profile.providerId,
    };
  }
}

/**
 * Executes an LLM completion via the stateless Academy ASP.NET Core BYOK Proxy Gateway.
 * The user's API key is transmitted ONLY in `X-LLM-API-Key` header for this single request and never persisted.
 */
export async function callLlmViaProxy(input: UnifiedLlmCallInput): Promise<LlmGatewayResult> {
  const { profile, systemPrompt, messages, signal } = input;
  const fetchFn = input.fetchImpl ?? fetch;
  const def = getProviderDefinition(profile.providerId);
  const proxyBase = normalizeBaseUrl(input.proxyBaseUrl || '/api/v1');

  if (input.mode === 'exam') {
    return {
      ok: false,
      code: 'EXAM_LOCKED',
      status: 403,
      message: 'AI Tutor is strictly disabled during controlled Exam mode.',
      providerId: profile.providerId,
    };
  }

  if (def.apiKeyRequired && !profile.apiKey.trim()) {
    return {
      ok: false,
      code: 'MISSING_API_KEY',
      status: 400,
      message: `API Key is required for ${def.name}.`,
      providerId: profile.providerId,
    };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (profile.apiKey.trim()) {
    headers['X-LLM-API-Key'] = profile.apiKey.trim();
  }
  if (input.onDelta) headers.Accept = 'text/event-stream';
  if (input.academyAuthToken) {
    headers['Authorization'] = `Bearer ${input.academyAuthToken}`;
  }

  const t0 = Date.now();
  try {
    const resp = await fetchFn(`${proxyBase}/llm/chat`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        providerId: profile.providerId,
        model: profile.model,
        baseUrl: profile.baseUrl || def.defaultBaseUrl,
        mode: input.mode ?? 'practice',
        systemPrompt,
        messages,
        temperature: profile.temperature,
        maxTokens: profile.maxTokens,
      }),
      signal,
    });
    if (resp.ok && input.onDelta && resp.headers.get('content-type')?.includes('text/event-stream')) {
      return readCompletion(resp, input, 'proxy', t0);
    }
    const latencyMs = Math.max(1, Date.now() - t0);
    const rawText = await resp.text();
    if (!resp.ok) {
      return classifyHttpError(resp.status, extractApiErrorMessage(rawText), profile.providerId, profile.apiKey);
    }
    const data = JSON.parse(rawText) as {
      answer?: string;
      model?: string;
      providerName?: string;
      latencyMs?: number;
      usage?: LlmUsageStats;
      finishReason?: string;
    };
    if (!data.answer) {
      return {
        ok: false,
        code: 'UPSTREAM_ERROR',
        status: resp.status,
        message: 'Gateway returned empty answer.',
        providerId: profile.providerId,
      };
    }
    return {
      ok: true,
      providerId: profile.providerId,
      providerName: data.providerName ?? def.name,
      model: data.model ?? profile.model,
      transportUsed: 'proxy',
      answer: data.answer,
      latencyMs: data.latencyMs ?? latencyMs,
      usage: data.usage,
      finishReason: data.finishReason,
    };
  } catch (err) {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      status: 0,
      message: redactSecrets((err as Error)?.message ?? 'Proxy unreachable', [profile.apiKey]),
      providerId: profile.providerId,
    };
  }
}

/**
 * Primary unified BYOK LLM Gateway entrypoint.
 * Handles transport policy (`auto`, `proxy`, `direct`), local Ollama routing, and clean fallback.
 */
export async function callLlmGateway(input: UnifiedLlmCallInput): Promise<LlmGatewayResult> {
  const def = getProviderDefinition(input.profile.providerId);
  const effectiveUrl = input.profile.baseUrl || def.defaultBaseUrl;
  const isLocal = input.profile.providerId === 'ollama' || isLocalhostUrl(effectiveUrl);

  // Local endpoints (Ollama / LM Studio) MUST go directly from the user's browser
  if (isLocal || input.profile.transport === 'direct' || !input.proxyBaseUrl) {
    return callLlmDirect(input);
  }

  if (input.profile.transport === 'proxy') {
    return callLlmViaProxy(input);
  }

  // Auto mode: prefer stateless Backend Proxy (solves CORS for Claude/DeepSeek/xAI/etc.);
  // if backend API is not running locally (network error / 404 / 502 / 503), fall back to direct fetch.
  const proxyRes = await callLlmViaProxy(input);
  if (proxyRes.ok || input.signal?.aborted) return proxyRes;
  if (
    proxyRes.code === 'EXAM_LOCKED' ||
    proxyRes.code === 'AUTH_INVALID' ||
    proxyRes.code === 'RATE_LIMITED' ||
    proxyRes.code === 'MODEL_NOT_FOUND' ||
    proxyRes.code === 'MISSING_API_KEY'
  ) {
    return proxyRes;
  }
  if (proxyRes.status === 0 || proxyRes.status === 404 || proxyRes.status === 502 || proxyRes.status === 503) {
    return callLlmDirect(input);
  }
  return proxyRes;
}

/** Lightweight live connection test ("Test API Key") using a minimal 16-token ping prompt. */
export async function testLlmProfileConnection(
  profile: LlmProviderProfile,
  options: { proxyBaseUrl?: string | null; academyAuthToken?: string | null; fetchImpl?: typeof fetch } = {},
): Promise<LlmGatewayResult> {
  return callLlmGateway({
    profile: { ...profile, maxTokens: 32, temperature: 0 },
    systemPrompt: 'Reply strictly with the word OK.',
    messages: [{ role: 'user', content: 'ping' }],
    mode: 'practice',
    proxyBaseUrl: options.proxyBaseUrl,
    academyAuthToken: options.academyAuthToken,
    fetchImpl: options.fetchImpl,
  });
}

export type FetchModelsResult =
  | { ok: true; models: DiscoveredModel[]; transportUsed: 'proxy' | 'direct' }
  | { ok: false; code: LlmErrorCode; message: string };

/** Parses model list payloads across OpenAI-compatible (`/models`), Google Gemini (`/v1beta/models`), and Anthropic (`/v1/models`). */
export function parseModelsListResponse(
  protocol: ReturnType<typeof getProviderDefinition>['protocol'],
  raw: unknown,
): DiscoveredModel[] {
  if (!raw || typeof raw !== 'object') return [];
  const obj = raw as Record<string, unknown>;
  const items: DiscoveredModel[] = [];

  if (protocol === 'google-gemini') {
    const models = obj.models as Array<{ name?: string; displayName?: string; supportedGenerationMethods?: string[] }> | undefined;
    for (const m of models ?? []) {
      if (!m.name) continue;
      if (m.supportedGenerationMethods && !m.supportedGenerationMethods.includes('generateContent')) continue;
      const id = m.name.replace(/^models\//, '');
      items.push({ id, name: m.displayName });
    }
  } else {
    const list = (Array.isArray(obj.data) ? obj.data : Array.isArray(obj.models) ? obj.models : Array.isArray(raw) ? raw : []) as Array<{
      id?: string;
      name?: string;
      display_name?: string;
      owned_by?: string;
    }>;
    for (const m of list) {
      const id = m.id ?? m.name;
      if (!id) continue;
      items.push({ id, name: m.display_name ?? m.name, ownedBy: m.owned_by });
    }
  }

  const seen = new Set<string>();
  return items
    .filter((m) => {
      if (seen.has(m.id)) return false;
      seen.add(m.id);
      return true;
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

async function fetchModelsDirect(
  profile: LlmProviderProfile,
  fetchFn: typeof fetch,
): Promise<FetchModelsResult> {
  const def = getProviderDefinition(profile.providerId);
  const baseUrl = normalizeBaseUrl(profile.baseUrl || def.defaultBaseUrl);
  const apiKey = profile.apiKey.trim();

  const url = `${baseUrl}/models`;
  const headers: Record<string, string> = {};
  if (def.protocol === 'google-gemini') {
    if (apiKey) headers['x-goog-api-key'] = apiKey;
  } else if (def.protocol === 'anthropic-messages') {
    if (apiKey) headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = '2023-06-01';
  } else {
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
  }

  try {
    const resp = await fetchFn(url, { method: 'GET', headers });
    const rawText = await resp.text();
    if (!resp.ok) {
      const fail = classifyHttpError(resp.status, extractApiErrorMessage(rawText), profile.providerId, apiKey);
      return { ok: false, code: fail.code, message: fail.message };
    }
    const models = parseModelsListResponse(def.protocol, JSON.parse(rawText));
    return { ok: true, models, transportUsed: 'direct' };
  } catch (err) {
    return {
      ok: false,
      code: !def.browserCorsFriendly ? 'CORS_BLOCKED' : 'NETWORK_ERROR',
      message: redactSecrets((err as Error)?.message ?? 'Unable to fetch models list', [apiKey]),
    };
  }
}

/**
 * Fetches live model IDs currently available on the selected provider using the user's BYOK key.
 * Lets users browse/search & pick newly released frontier models without waiting for app updates.
 */
export async function fetchProviderModels(
  profile: LlmProviderProfile,
  options: { proxyBaseUrl?: string | null; academyAuthToken?: string | null; fetchImpl?: typeof fetch } = {},
): Promise<FetchModelsResult> {
  const fetchFn = options.fetchImpl ?? fetch;
  const def = getProviderDefinition(profile.providerId);
  const baseUrl = normalizeBaseUrl(profile.baseUrl || def.defaultBaseUrl);
  const isLocal = profile.providerId === 'ollama' || isLocalhostUrl(baseUrl);

  if (isLocal || profile.transport === 'direct' || !options.proxyBaseUrl) {
    return fetchModelsDirect(profile, fetchFn);
  }

  const proxyBase = normalizeBaseUrl(options.proxyBaseUrl);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (profile.apiKey.trim()) headers['X-LLM-API-Key'] = profile.apiKey.trim();
  if (options.academyAuthToken) headers['Authorization'] = `Bearer ${options.academyAuthToken}`;

  try {
    const resp = await fetchFn(`${proxyBase}/llm/models`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ providerId: profile.providerId, baseUrl }),
    });
    const rawText = await resp.text();
    if (resp.ok) {
      const json = JSON.parse(rawText) as { models?: DiscoveredModel[] };
      return { ok: true, models: json.models ?? [], transportUsed: 'proxy' };
    }
    if (profile.transport === 'auto' && (resp.status === 404 || resp.status === 502 || resp.status === 503)) {
      return fetchModelsDirect(profile, fetchFn);
    }
    const fail = classifyHttpError(resp.status, extractApiErrorMessage(rawText), profile.providerId, profile.apiKey);
    return { ok: false, code: fail.code, message: fail.message };
  } catch {
    if (profile.transport === 'auto') {
      return fetchModelsDirect(profile, fetchFn);
    }
    return { ok: false, code: 'NETWORK_ERROR', message: 'Backend proxy unreachable.' };
  }
}
