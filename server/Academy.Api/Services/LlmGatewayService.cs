using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Academy.Api.Models;

namespace Academy.Api.Services;

public sealed record LlmProviderSpec(
    string Id,
    string Name,
    string Protocol,
    string DefaultBaseUrl,
    bool ApiKeyRequired,
    string DefaultModel,
    bool BrowserCorsFriendly
);

public sealed record LlmGatewayExecutionResult(
    bool Ok,
    int StatusCode,
    string? ErrorCode,
    string? ErrorMessage,
    LlmChatProxyResponse? Data
);

public sealed record LlmModelsExecutionResult(
    bool Ok,
    int StatusCode,
    string? ErrorCode,
    string? ErrorMessage,
    List<LlmDiscoveredModelDto>? Models
);

public interface ILlmGatewayService
{
    IReadOnlyList<LlmProviderSpec> ListProviders();
    Task<LlmGatewayExecutionResult> ExecuteAsync(
        LlmChatProxyRequest request,
        string? apiKey,
        CancellationToken ct = default,
        Func<Stream, CancellationToken, Task>? relay = null
    );
    Task<LlmModelsExecutionResult> ListModelsAsync(
        LlmModelsProxyRequest request,
        string? apiKey,
        CancellationToken ct = default
    );
}

/// <summary>
/// Stateless BYOK (Bring Your Own Key) Multi-Provider LLM API Gateway.
/// - Keys are passed in by the caller; none is stored or logged.
/// - Strict SSRF defense: requires HTTPS and rejects loopback, RFC1918 private, and cloud metadata IPs.
/// - Supports OpenAI-compatible, Google Gemini Native, and Anthropic Messages Native protocols.
/// </summary>
public sealed partial class HttpLlmGatewayService : ILlmGatewayService
{
    private static readonly LlmProviderSpec[] Providers =
    [
        new("openai", "OpenAI (ChatGPT)", "openai-compatible", "https://api.openai.com/v1", true, "gpt-6.2-sol", true),
        new("gemini", "Google Gemini", "google-gemini", "https://generativelanguage.googleapis.com/v1beta", true, "gemini-4-hydrogen", true),
        new("anthropic", "Anthropic Claude", "anthropic-messages", "https://api.anthropic.com/v1", true, "claude-sonnet-5-5", false),
        new("openrouter", "OpenRouter (Multi-Model)", "openai-compatible", "https://openrouter.ai/api/v1", true, "deepseek/deepseek-v4.1-flash-1214", true),
        new("deepinfra", "DeepInfra", "openai-compatible", "https://api.deepinfra.com/v1/openai", true, "deepseek-ai/DeepSeek-V4.1-Flash-1214", true),
        new("groq", "Groq (Ultra-Fast LPU)", "openai-compatible", "https://api.groq.com/openai/v1", true, "qwen/qwen3.8-27b", true),
        new("together", "Together AI", "openai-compatible", "https://api.together.xyz/v1", true, "deepseek-ai/DeepSeek-V4.1-Flash-1214", true),
        new("deepseek", "DeepSeek (Official API)", "openai-compatible", "https://api.deepseek.com/v1", true, "deepseek-flash", false),
        new("mistral", "Mistral AI", "openai-compatible", "https://api.mistral.ai/v1", true, "mistral-5-flash", true),
        new("xai", "xAI (Grok)", "openai-compatible", "https://api.x.ai/v1", true, "grok-4.7", false),
        new("fireworks", "Fireworks AI", "openai-compatible", "https://api.fireworks.ai/inference/v1", true, "accounts/fireworks/models/deepseek-v4.1-flash-1017-ultrafast", true),
        new("cerebras", "Cerebras Inference", "openai-compatible", "https://api.cerebras.ai/v1", true, "qwen-3.8-27b", true),
        new("perplexity", "Perplexity Sonar", "openai-compatible", "https://api.perplexity.ai", true, "sonar-pro", false),
        new("cohere", "Cohere", "openai-compatible", "https://api.cohere.ai/compatibility/v1", true, "command-a-plus-05-2026", true),
        new("moonshot", "Moonshot AI (Kimi)", "openai-compatible", "https://api.moonshot.ai/v1", true, "kimi-k3.1-pro", false),
        new("ollama", "Ollama / LM Studio (Local)", "openai-compatible", "http://localhost:11434/v1", false, "qwen3.8:27b", true),
        new("custom", "Custom OpenAI-Compatible", "openai-compatible", "https://api.example.com/v1", false, "deepseek-ai/DeepSeek-V4.1-Flash-1214", true),
    ];

    private static readonly Dictionary<string, LlmProviderSpec> ProviderById =
        Providers.ToDictionary(p => p.Id, StringComparer.OrdinalIgnoreCase);

    private readonly HttpClient _http;
    private readonly bool _skipDnsResolutionInTests;

    public HttpLlmGatewayService(HttpClient http, IConfiguration config)
    {
        _http = http;
        _http.Timeout = TimeSpan.FromSeconds(45);
        _skipDnsResolutionInTests = string.Equals(
            config["ACADEMY_LLM_SKIP_DNS_CHECK"],
            "true",
            StringComparison.OrdinalIgnoreCase
        );
    }

    public IReadOnlyList<LlmProviderSpec> ListProviders() => Providers;

    public async Task<LlmModelsExecutionResult> ListModelsAsync(
        LlmModelsProxyRequest request,
        string? apiKey,
        CancellationToken ct = default)
    {
        if (!ProviderById.TryGetValue(request.ProviderId.Trim(), out var spec))
        {
            return new(false, StatusCodes.Status400BadRequest, "INVALID_PROVIDER", $"Unsupported provider '{request.ProviderId}'.", null);
        }
        if (string.Equals(spec.Id, "ollama", StringComparison.OrdinalIgnoreCase))
        {
            return new(false, StatusCodes.Status400BadRequest, "LOCAL_DIRECT_ONLY", "Local Ollama must be queried directly from the browser.", null);
        }

        var trimmedKey = (apiKey ?? string.Empty).Trim();
        var rawBaseUrl = string.IsNullOrWhiteSpace(request.BaseUrl) ? spec.DefaultBaseUrl : request.BaseUrl.Trim();
        var ssrfError = await ValidateUpstreamBaseUrlAsync(rawBaseUrl, ct);
        if (ssrfError is not null)
        {
            return new(false, StatusCodes.Status400BadRequest, "INVALID_BASE_URL", ssrfError, null);
        }

        var url = $"{rawBaseUrl.TrimEnd('/')}/models";
        using var req = new HttpRequestMessage(HttpMethod.Get, url);
        if (spec.Protocol == "google-gemini")
        {
            if (!string.IsNullOrEmpty(trimmedKey)) req.Headers.Add("x-goog-api-key", trimmedKey);
        }
        else if (spec.Protocol == "anthropic-messages")
        {
            if (!string.IsNullOrEmpty(trimmedKey)) req.Headers.Add("x-api-key", trimmedKey);
            req.Headers.Add("anthropic-version", "2023-06-01");
        }
        else if (!string.IsNullOrEmpty(trimmedKey))
        {
            req.Headers.Add("Authorization", $"Bearer {trimmedKey}");
        }

        try
        {
            using var resp = await _http.SendAsync(req, ct);
            var rawBody = await resp.Content.ReadAsStringAsync(ct);
            if (!resp.IsSuccessStatusCode)
            {
                var safeMsg = RedactSecrets(ExtractErrorMessage(rawBody), trimmedKey);
                var status = (int)resp.StatusCode;
                return new(false, status, status is 401 or 403 ? "AUTH_INVALID" : "UPSTREAM_ERROR", safeMsg, null);
            }

            var models = new List<LlmDiscoveredModelDto>();
            using var doc = JsonDocument.Parse(rawBody);
            var root = doc.RootElement;
            if (spec.Protocol == "google-gemini" && root.TryGetProperty("models", out var gList) && gList.ValueKind == JsonValueKind.Array)
            {
                foreach (var m in gList.EnumerateArray())
                {
                    var name = m.TryGetProperty("name", out var n) ? n.GetString() : null;
                    if (string.IsNullOrWhiteSpace(name)) continue;
                    var id = name.StartsWith("models/", StringComparison.Ordinal) ? name[7..] : name;
                    var display = m.TryGetProperty("displayName", out var dn) ? dn.GetString() : null;
                    models.Add(new LlmDiscoveredModelDto(id, display, "google"));
                }
            }
            else if (root.TryGetProperty("data", out var dList) && dList.ValueKind == JsonValueKind.Array)
            {
                foreach (var m in dList.EnumerateArray())
                {
                    var id = m.TryGetProperty("id", out var i) ? i.GetString() : null;
                    if (string.IsNullOrWhiteSpace(id)) continue;
                    var name = m.TryGetProperty("display_name", out var dn) ? dn.GetString() : (m.TryGetProperty("name", out var nm) ? nm.GetString() : null);
                    var owner = m.TryGetProperty("owned_by", out var ob) ? ob.GetString() : null;
                    models.Add(new LlmDiscoveredModelDto(id, name, owner));
                }
            }

            var deduped = models
                .GroupBy(m => m.Id, StringComparer.OrdinalIgnoreCase)
                .Select(g => g.First())
                .OrderBy(m => m.Id, StringComparer.OrdinalIgnoreCase)
                .ToList();

            return new(true, StatusCodes.Status200OK, null, null, deduped);
        }
        catch (Exception ex)
        {
            return new(false, StatusCodes.Status502BadGateway, "NETWORK_ERROR", RedactSecrets(ex.Message, trimmedKey), null);
        }
    }

    public async Task<LlmGatewayExecutionResult> ExecuteAsync(
        LlmChatProxyRequest request,
        string? apiKey,
        CancellationToken ct = default,
        Func<Stream, CancellationToken, Task>? relay = null)
    {
        if (string.Equals(request.Mode, "exam", StringComparison.OrdinalIgnoreCase))
        {
            return Fail(StatusCodes.Status403Forbidden, "EXAM_LOCKED", "AI Tutor is strictly disabled during controlled Exam mode.");
        }

        if (!ProviderById.TryGetValue(request.ProviderId.Trim(), out var spec))
        {
            return Fail(StatusCodes.Status400BadRequest, "INVALID_PROVIDER", $"Unsupported provider '{request.ProviderId}'.");
        }

        if (string.Equals(spec.Id, "ollama", StringComparison.OrdinalIgnoreCase))
        {
            return Fail(StatusCodes.Status400BadRequest, "LOCAL_DIRECT_ONLY", "Local Ollama/LM Studio must be called directly from the browser (Direct transport).");
        }

        var trimmedKey = (apiKey ?? string.Empty).Trim();
        if (spec.ApiKeyRequired && string.IsNullOrEmpty(trimmedKey))
        {
            return Fail(StatusCodes.Status400BadRequest, "MISSING_API_KEY", $"X-LLM-API-Key header is required for {spec.Name}.");
        }

        if (request.Messages is null || request.Messages.Count == 0 || request.Messages.Count > 24)
        {
            return Fail(StatusCodes.Status400BadRequest, "INVALID_MESSAGES", "Messages array must contain between 1 and 24 turns.");
        }

        var rawBaseUrl = string.IsNullOrWhiteSpace(request.BaseUrl) ? spec.DefaultBaseUrl : request.BaseUrl.Trim();
        var ssrfError = await ValidateUpstreamBaseUrlAsync(rawBaseUrl, ct);
        if (ssrfError is not null)
        {
            return Fail(StatusCodes.Status400BadRequest, "INVALID_BASE_URL", ssrfError);
        }

        var model = string.IsNullOrWhiteSpace(request.Model) ? spec.DefaultModel : request.Model.Trim();
        var maxTokens = Math.Clamp(request.MaxTokens, 16, 8192);
        var temperature = Math.Clamp(request.Temperature, 0.0, 1.5);
        var baseUrl = rawBaseUrl.TrimEnd('/');

        using var httpReq = BuildUpstreamRequest(spec, baseUrl, model, trimmedKey, request.SystemPrompt, request.Messages, temperature, maxTokens, relay is not null, request.ReasoningEffort);
        var sw = Stopwatch.StartNew();

        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(TimeSpan.FromMinutes(2));
            using var resp = await _http.SendAsync(httpReq, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
            if (resp.IsSuccessStatusCode && relay is not null &&
                resp.Content.Headers.ContentType?.MediaType?.Equals("text/event-stream", StringComparison.OrdinalIgnoreCase) == true)
            {
                await using var source = await resp.Content.ReadAsStreamAsync(timeout.Token);
                await relay(source, timeout.Token);
                return new(true, 200, null, null, null);
            }
            var rawBody = await resp.Content.ReadAsStringAsync(timeout.Token);
            sw.Stop();

            if (!resp.IsSuccessStatusCode)
            {
                var upstreamMsg = ExtractErrorMessage(rawBody);
                var safeMsg = RedactSecrets(upstreamMsg, trimmedKey);
                var status = (int)resp.StatusCode;
                var code = status switch
                {
                    401 or 403 => "AUTH_INVALID",
                    404 => "MODEL_NOT_FOUND",
                    429 => "RATE_LIMITED",
                    _ => "UPSTREAM_ERROR"
                };
                return Fail(status, code, string.IsNullOrWhiteSpace(safeMsg) ? $"Upstream returned HTTP {status}." : safeMsg);
            }

            var (answer, usage, finishReason) = ParseUpstreamResponse(spec.Protocol, rawBody);
            if (string.IsNullOrWhiteSpace(answer))
            {
                return Fail(StatusCodes.Status502BadGateway, "UPSTREAM_ERROR", "Upstream LLM returned an empty response.");
            }

            return new LlmGatewayExecutionResult(
                Ok: true,
                StatusCode: StatusCodes.Status200OK,
                ErrorCode: null,
                ErrorMessage: null,
                Data: new LlmChatProxyResponse(
                    ProviderId: spec.Id,
                    ProviderName: spec.Name,
                    Model: model,
                    Answer: answer,
                    LatencyMs: (int)Math.Max(1, sw.ElapsedMilliseconds),
                    Usage: usage,
                    FinishReason: finishReason
                )
            );
        }
        catch (TaskCanceledException)
        {
            return Fail(StatusCodes.Status504GatewayTimeout, "UPSTREAM_TIMEOUT", "Upstream LLM provider timed out.");
        }
        catch (Exception ex)
        {
            return Fail(StatusCodes.Status502BadGateway, "NETWORK_ERROR", RedactSecrets(ex.Message, trimmedKey));
        }
    }

    private static HttpRequestMessage BuildUpstreamRequest(
        LlmProviderSpec spec,
        string baseUrl,
        string model,
        string apiKey,
        string systemPrompt,
        List<LlmMessageDto> messages,
        double temperature,
        int maxTokens, bool stream, string? reasoningEffort = null)
    {
        if (spec.Protocol == "google-gemini")
        {
            var url = $"{baseUrl}/models/{Uri.EscapeDataString(model)}:{(stream ? "streamGenerateContent?alt=sse" : "generateContent")}";
            var payload = new
            {
                systemInstruction = new { parts = new[] { new { text = systemPrompt } } },
                contents = messages.Select(m => new
                {
                    role = string.Equals(m.Role, "assistant", StringComparison.OrdinalIgnoreCase) ? "model" : "user",
                    parts = new[] { new { text = m.Content } }
                }),
                generationConfig = new
                {
                    temperature,
                    maxOutputTokens = maxTokens
                }
            };
            var req = new HttpRequestMessage(HttpMethod.Post, url)
            {
                Content = new StringContent(JsonSerializer.Serialize(payload), Encoding.UTF8, "application/json")
            };
            req.Headers.Add("x-goog-api-key", apiKey);
            return req;
        }

        if (spec.Protocol == "anthropic-messages")
        {
            var url = baseUrl.EndsWith("/messages", StringComparison.OrdinalIgnoreCase) ? baseUrl : $"{baseUrl}/messages";
            var payload = new
            {
                model,
                stream,
                max_tokens = maxTokens,
                temperature,
                system = systemPrompt,
                messages = messages.Select(m => new
                {
                    role = string.Equals(m.Role, "assistant", StringComparison.OrdinalIgnoreCase) ? "assistant" : "user",
                    content = m.Content
                })
            };
            var req = new HttpRequestMessage(HttpMethod.Post, url)
            {
                Content = new StringContent(JsonSerializer.Serialize(payload), Encoding.UTF8, "application/json")
            };
            req.Headers.Add("x-api-key", apiKey);
            req.Headers.Add("anthropic-version", "2023-06-01");
            return req;
        }

        // OpenAI-compatible protocol
        var openAiUrl = baseUrl.EndsWith("/chat/completions", StringComparison.OrdinalIgnoreCase)
            ? baseUrl
            : $"{baseUrl}/chat/completions";

        var lowerModel = model.ToLowerInvariant();
        var isReasoningOpenAi =
            spec.Id == "openai" &&
            (ReasoningModelRegex().IsMatch(lowerModel) || lowerModel.Contains("/o1") || lowerModel.Contains("/o3") || lowerModel.Contains("/o4"));

        var openAiMessages = new List<object>
        {
            new { role = isReasoningOpenAi ? "developer" : "system", content = systemPrompt }
        };
        foreach (var m in messages)
        {
            openAiMessages.Add(new
            {
                role = string.Equals(m.Role, "assistant", StringComparison.OrdinalIgnoreCase) ? "assistant" : "user",
                content = m.Content
            });
        }

        var bodyDict = new Dictionary<string, object>
        {
            ["model"] = model,
            ["messages"] = openAiMessages
        };
        if (stream) bodyDict["stream"] = true;
        // Only asked of the provider of the site: others may not know the field.
        if (stream && spec.Id == "deepinfra") bodyDict["stream_options"] = new { include_usage = true };
        if (reasoningEffort is not null) bodyDict["reasoning_effort"] = reasoningEffort;
        if (isReasoningOpenAi)
        {
            bodyDict["max_completion_tokens"] = maxTokens;
        }
        else
        {
            bodyDict["temperature"] = temperature;
            bodyDict["max_tokens"] = maxTokens;
        }

        var openAiReq = new HttpRequestMessage(HttpMethod.Post, openAiUrl)
        {
            Content = new StringContent(JsonSerializer.Serialize(bodyDict), Encoding.UTF8, "application/json")
        };
        if (!string.IsNullOrEmpty(apiKey))
        {
            openAiReq.Headers.Add("Authorization", $"Bearer {apiKey}");
        }
        if (spec.Id == "openrouter")
        {
            openAiReq.Headers.Add("X-Title", "OneNetLab CCNA Lab");
        }
        return openAiReq;
    }

    private static (string Answer, LlmUsageDto? Usage, string? FinishReason) ParseUpstreamResponse(string protocol, string rawJson)
    {
        using var doc = JsonDocument.Parse(rawJson);
        var root = doc.RootElement;

        if (protocol == "google-gemini")
        {
            var sb = new StringBuilder();
            string? finishReason = null;
            if (root.TryGetProperty("candidates", out var cands) && cands.GetArrayLength() > 0)
            {
                var first = cands[0];
                if (first.TryGetProperty("finishReason", out var fr)) finishReason = fr.GetString();
                if (first.TryGetProperty("content", out var content) && content.TryGetProperty("parts", out var parts))
                {
                    foreach (var p in parts.EnumerateArray())
                    {
                        if (p.TryGetProperty("text", out var t)) sb.Append(t.GetString());
                    }
                }
            }
            LlmUsageDto? usage = null;
            if (root.TryGetProperty("usageMetadata", out var meta))
            {
                usage = new LlmUsageDto(
                    meta.TryGetProperty("promptTokenCount", out var pt) ? pt.GetInt32() : null,
                    meta.TryGetProperty("candidatesTokenCount", out var ct) ? ct.GetInt32() : null,
                    meta.TryGetProperty("totalTokenCount", out var tt) ? tt.GetInt32() : null
                );
            }
            return (sb.ToString().Trim(), usage, finishReason);
        }

        if (protocol == "anthropic-messages")
        {
            var sb = new StringBuilder();
            if (root.TryGetProperty("content", out var blocks) && blocks.ValueKind == JsonValueKind.Array)
            {
                foreach (var b in blocks.EnumerateArray())
                {
                    if (b.TryGetProperty("type", out var tp) && tp.GetString() == "text" && b.TryGetProperty("text", out var txt))
                    {
                        if (sb.Length > 0) sb.Append('\n');
                        sb.Append(txt.GetString());
                    }
                }
            }
            var stopReason = root.TryGetProperty("stop_reason", out var sr) ? sr.GetString() : null;
            LlmUsageDto? usage = null;
            if (root.TryGetProperty("usage", out var u))
            {
                var inTok = u.TryGetProperty("input_tokens", out var i) ? i.GetInt32() : (int?)null;
                var outTok = u.TryGetProperty("output_tokens", out var o) ? o.GetInt32() : (int?)null;
                usage = new LlmUsageDto(inTok, outTok, (inTok.HasValue && outTok.HasValue) ? inTok + outTok : null);
            }
            return (sb.ToString().Trim(), usage, stopReason);
        }

        // OpenAI-compatible
        var text = string.Empty;
        string? openAiFinish = null;
        if (root.TryGetProperty("choices", out var choices) && choices.GetArrayLength() > 0)
        {
            var first = choices[0];
            if (first.TryGetProperty("finish_reason", out var fr)) openAiFinish = fr.GetString();
            if (first.TryGetProperty("message", out var msg) && msg.TryGetProperty("content", out var content))
            {
                if (content.ValueKind == JsonValueKind.String)
                {
                    text = content.GetString() ?? string.Empty;
                }
                else if (content.ValueKind == JsonValueKind.Array)
                {
                    var sb = new StringBuilder();
                    foreach (var part in content.EnumerateArray())
                    {
                        if (part.TryGetProperty("text", out var t)) sb.Append(t.GetString());
                    }
                    text = sb.ToString();
                }
            }
        }
        LlmUsageDto? openAiUsage = null;
        if (root.TryGetProperty("usage", out var ou))
        {
            openAiUsage = new LlmUsageDto(
                ou.TryGetProperty("prompt_tokens", out var pt) ? pt.GetInt32() : null,
                ou.TryGetProperty("completion_tokens", out var ct) ? ct.GetInt32() : null,
                ou.TryGetProperty("total_tokens", out var tt) ? tt.GetInt32() : null
            );
        }
        return (text.Trim(), openAiUsage, openAiFinish);
    }

    private async Task<string?> ValidateUpstreamBaseUrlAsync(string rawBaseUrl, CancellationToken ct)
    {
        if (!Uri.TryCreate(rawBaseUrl, UriKind.Absolute, out var uri))
        {
            return "Invalid upstream Base URL.";
        }
        if (!string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
        {
            return "Server proxy strictly requires HTTPS upstream URLs (use Direct transport for local Ollama).";
        }
        var host = uri.Host.ToLowerInvariant();
        if (host is "localhost" or "metadata.google.internal" or "metadata" ||
            host.EndsWith(".local", StringComparison.Ordinal) ||
            host.EndsWith(".internal", StringComparison.Ordinal))
        {
            return "Upstream host blocked by SSRF security policy.";
        }

        if (IPAddress.TryParse(host, out var directIp))
        {
            return IsBlockedIp(directIp) ? "Private, loopback, or link-local IP addresses are blocked by SSRF policy." : null;
        }

        if (_skipDnsResolutionInTests) return null;

        try
        {
            var resolved = await Dns.GetHostAddressesAsync(host, ct);
            if (resolved.Length == 0 || resolved.Any(IsBlockedIp))
            {
                return "Resolved upstream IP is blocked by SSRF security policy.";
            }
        }
        catch (SocketException)
        {
            return "Unable to resolve upstream provider hostname.";
        }

        return null;
    }

    /// <summary>
    /// Connects only to public addresses. The check is made on the address that is used, so a name that
    /// answers differently the second time gains nothing.
    /// </summary>
    public static SocketsHttpHandler GuardedHandler() => new()
    {
        AllowAutoRedirect = false,
        UseProxy = false,
        PooledConnectionLifetime = TimeSpan.FromMinutes(5),
        ConnectCallback = async (context, ct) =>
        {
            var addresses = await Dns.GetHostAddressesAsync(context.DnsEndPoint.Host, ct);
            if (addresses.Length == 0 || addresses.Any(IsBlockedIp)) throw new HttpRequestException("Upstream address blocked by SSRF security policy.");
            var socket = new Socket(SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
            try
            {
                await socket.ConnectAsync(addresses, context.DnsEndPoint.Port, ct);
                return new NetworkStream(socket, ownsSocket: true);
            }
            catch
            {
                socket.Dispose();
                throw;
            }
        },
    };

    public static bool IsBlockedIp(IPAddress ip)
    {
        if (IPAddress.IsLoopback(ip)) return true;
        if (ip.IsIPv4MappedToIPv6) ip = ip.MapToIPv4();

        if (ip.AddressFamily == AddressFamily.InterNetwork)
        {
            var b = ip.GetAddressBytes();
            if (b[0] == 0) return true; // 0.0.0.0/8
            if (b[0] == 10) return true; // 10.0.0.0/8
            if (b[0] == 127) return true; // 127.0.0.0/8
            if (b[0] == 169 && b[1] == 254) return true; // 169.254.0.0/16 cloud metadata
            if (b[0] == 172 && b[1] >= 16 && b[1] <= 31) return true; // 172.16.0.0/12
            if (b[0] == 192 && b[1] == 168) return true; // 192.168.0.0/16
            if (b[0] == 100 && b[1] >= 64 && b[1] <= 127) return true; // 100.64.0.0/10 CGNAT
            if (b[0] == 192 && b[1] == 0 && b[2] == 0) return true; // 192.0.0.0/24
            if (b[0] == 198 && b[1] is (18 or 19)) return true; // 198.18.0.0/15 benchmarks
            if (b[0] >= 224) return true; // multicast, reserved, broadcast
            return false;
        }

        if (ip.AddressFamily == AddressFamily.InterNetworkV6)
        {
            if (ip.IsIPv6LinkLocal || ip.IsIPv6SiteLocal || ip.IsIPv6Multicast) return true;
            var b = ip.GetAddressBytes();
            if ((b[0] & 0xFE) == 0xFC) return true; // fc00::/7 Unique Local
            if (ip.Equals(IPAddress.IPv6Any)) return true;
            if (b[0] == 0 && b[1] == 0x64 && b[2] == 0xFF && b[3] == 0x9B) return true; // 64:ff9b::/96 leads back to IPv4
            if (b[0] == 0x20 && b[1] == 0x02) return true; // 6to4
        }

        return false;
    }

    private static string ExtractErrorMessage(string raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return string.Empty;
        try
        {
            using var doc = JsonDocument.Parse(raw);
            var root = doc.RootElement;
            if (root.TryGetProperty("error", out var err))
            {
                if (err.ValueKind == JsonValueKind.String) return err.GetString() ?? raw;
                if (err.ValueKind == JsonValueKind.Object && err.TryGetProperty("message", out var em)) return em.GetString() ?? raw;
            }
            if (root.TryGetProperty("message", out var msg) && msg.ValueKind == JsonValueKind.String)
            {
                return msg.GetString() ?? raw;
            }
        }
        catch
        {
            // fall through
        }
        return raw.Length > 320 ? raw[..320] : raw;
    }

    public static string RedactSecrets(string input, string? knownKey = null)
    {
        if (string.IsNullOrEmpty(input)) return string.Empty;
        var output = input;
        if (!string.IsNullOrEmpty(knownKey) && knownKey.Length >= 6)
        {
            output = output.Replace(knownKey, "[REDACTED_KEY]", StringComparison.Ordinal);
        }
        output = BearerSecretRegex().Replace(output, "Bearer [REDACTED]");
        output = ProviderKeyRegex().Replace(output, "[REDACTED_KEY]");
        return output;
    }

    private static LlmGatewayExecutionResult Fail(int status, string code, string message) =>
        new(false, status, code, message, null);

    [GeneratedRegex(@"^o[134](-|$)", RegexOptions.IgnoreCase)]
    private static partial Regex ReasoningModelRegex();

    [GeneratedRegex(@"Bearer\s+[A-Za-z0-9._\-+/=]{8,}", RegexOptions.IgnoreCase)]
    private static partial Regex BearerSecretRegex();

    [GeneratedRegex(@"\b(sk-[A-Za-z0-9_\-]{12,}|AIza[0-9A-Za-z_\-]{20,}|gsk_[0-9A-Za-z_\-]{16,}|xai-[0-9A-Za-z_\-]{16,}|pplx-[0-9A-Za-z_\-]{16,}|fw_[0-9A-Za-z_\-]{16,}|csk-[0-9A-Za-z_\-]{16,})\b")]
    private static partial Regex ProviderKeyRegex();
}
