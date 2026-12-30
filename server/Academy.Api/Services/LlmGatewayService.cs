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

/// <summary>An error that the provider sent inside its stream, after it had answered 200.</summary>
public sealed class ProviderErrorException(int status, string raw) : Exception("The provider reported an error.")
{
    public int Status { get; } = status;
    public string Raw { get; } = raw;

    public static void ThrowIfIn(JsonElement root)
    {
        if (root.ValueKind != JsonValueKind.Object) return;
        var has = root.TryGetProperty("error", out var err) && err.ValueKind is not (JsonValueKind.Null or JsonValueKind.Undefined);
        if (!has && !(root.TryGetProperty("type", out var type) && type.ValueEquals("error"))) return;
        var status = 502;
        if (has && err.ValueKind == JsonValueKind.Object)
        {
            if (err.TryGetProperty("code", out var code) && code.ValueKind == JsonValueKind.Number && code.TryGetInt32(out var n) && n is >= 400 and < 600) status = n;
            else if (err.TryGetProperty("type", out var kind) && kind.ValueKind == JsonValueKind.String)
                status = kind.GetString() switch { "authentication_error" => 401, "billing_error" => 402, "permission_error" => 403, "not_found_error" => 404, "rate_limit_error" => 429, "timeout_error" => 504, "overloaded_error" => 529, "invalid_request_error" => 400, _ => 502 };
        }
        throw new ProviderErrorException(status, root.GetRawText());
    }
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

    /// <summary>The one limit of a question, from sending it to the last word. nginx waits longer (180 s).</summary>
    public static readonly TimeSpan Longest = TimeSpan.FromMinutes(2);
    private static readonly TimeSpan LongestList = TimeSpan.FromSeconds(30);
    public const int MostTokens = 8192;
    /// <summary>Their models think first, and what they think counts as output.</summary>
    private static readonly HashSet<string> Thinkers = new(StringComparer.OrdinalIgnoreCase) { "openai", "gemini", "anthropic", "deepseek", "xai", "moonshot" };

    private readonly HttpClient _http;
    private readonly bool _skipDnsResolutionInTests;

    public HttpLlmGatewayService(HttpClient http, IConfiguration config)
    {
        _http = http;
        // Each call brings its own limit. A second one here used to end the wait for a model that thinks.
        _http.Timeout = Timeout.InfiniteTimeSpan;
        _skipDnsResolutionInTests = string.Equals(
            config["ACADEMY_LLM_SKIP_DNS_CHECK"],
            "true",
            StringComparison.OrdinalIgnoreCase
        );
    }

    public IReadOnlyList<LlmProviderSpec> ListProviders() => Providers;

    /// <summary>How much a learner's own model may write: enough to think and to answer.</summary>
    public static int OwnTokens(string providerId, int? asked) =>
        Thinkers.Contains(providerId.Trim()) ? MostTokens : Math.Clamp(asked ?? 3000, 256, MostTokens);

    /// <summary>What goes wrong at the provider of a learner is not a fault of this server: never a 5xx.</summary>
    public static int StatusForLearner(int status) => status is >= 400 and < 500 ? status : StatusCodes.Status424FailedDependency;

    /// <summary>The key as it was pasted, without what came along. Nothing when it cannot be a key.</summary>
    private static string? CleanKey(string? raw)
    {
        var key = (raw ?? string.Empty).Trim();
        if (key.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)) key = key[7..].Trim();
        return key.All(c => c is > ' ' and <= '~') ? key : null;
    }

    /// <summary>The address up to where the paths of the API begin, whatever part of it was pasted.</summary>
    private static string BaseOf(LlmProviderSpec spec, string? given)
    {
        var url = string.IsNullOrWhiteSpace(given) ? spec.DefaultBaseUrl : given.Trim().TrimEnd('/');
        foreach (var end in new[] { "/chat/completions", "/messages", "/models" })
            if (url.EndsWith(end, StringComparison.OrdinalIgnoreCase)) url = url[..^end.Length].TrimEnd('/');
        // Only the name of the provider: the rest is known.
        return Uri.TryCreate(url, UriKind.Absolute, out var u) && u.Scheme == Uri.UriSchemeHttps && u.PathAndQuery == "/" && u.Host == new Uri(spec.DefaultBaseUrl).Host ? spec.DefaultBaseUrl : url;
    }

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

        if (CleanKey(apiKey) is not { } trimmedKey) return new(false, StatusCodes.Status401Unauthorized, "AUTH_INVALID", "This is not an API key.", null);
        var rawBaseUrl = BaseOf(spec, request.BaseUrl);
        var ssrfError = await ValidateUpstreamBaseUrlAsync(rawBaseUrl, ct);
        if (ssrfError is not null)
        {
            return new(false, StatusCodes.Status400BadRequest, "INVALID_BASE_URL", ssrfError, null);
        }

        // Without a number these two send only the first page.
        var url = $"{rawBaseUrl}/models" + spec.Protocol switch { "google-gemini" => "?pageSize=1000", "anthropic-messages" => "?limit=1000", _ => "" };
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
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(LongestList);
            using var resp = await _http.SendAsync(req, timeout.Token);
            var rawBody = await resp.Content.ReadAsStringAsync(timeout.Token);
            if (!resp.IsSuccessStatusCode)
            {
                var no = Refused((int)resp.StatusCode, rawBody, trimmedKey);
                return new(false, no.StatusCode, no.ErrorCode, no.ErrorMessage, null);
            }

            var models = new List<LlmDiscoveredModelDto>();
            using var doc = JsonDocument.Parse(rawBody);
            var root = doc.RootElement;
            // Together sends the list itself, the others an object around it.
            var dList = root.ValueKind == JsonValueKind.Array ? root : root.TryGetProperty("data", out var inside) ? inside : default;
            if (spec.Protocol == "google-gemini" && root.TryGetProperty("models", out var gList) && gList.ValueKind == JsonValueKind.Array)
            {
                foreach (var m in gList.EnumerateArray())
                {
                    var name = m.TryGetProperty("name", out var n) ? n.GetString() : null;
                    if (string.IsNullOrWhiteSpace(name)) continue;
                    // Models for embeddings and the like cannot answer.
                    if (m.TryGetProperty("supportedGenerationMethods", out var can) && can.ValueKind == JsonValueKind.Array && !can.EnumerateArray().Any(c => c.ValueEquals("generateContent"))) continue;
                    var id = name.StartsWith("models/", StringComparison.Ordinal) ? name[7..] : name;
                    var display = m.TryGetProperty("displayName", out var dn) ? dn.GetString() : null;
                    models.Add(new LlmDiscoveredModelDto(id, display, "google"));
                }
            }
            else if (dList.ValueKind == JsonValueKind.Array)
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
            var no = Broken(ex, trimmedKey);
            return new(false, no.StatusCode, no.ErrorCode, no.ErrorMessage, null);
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

        if (CleanKey(apiKey) is not { } trimmedKey) return Fail(StatusCodes.Status401Unauthorized, "AUTH_INVALID", "This is not an API key.");
        if (spec.ApiKeyRequired && string.IsNullOrEmpty(trimmedKey))
        {
            return Fail(StatusCodes.Status400BadRequest, "MISSING_API_KEY", $"X-LLM-API-Key header is required for {spec.Name}.");
        }

        if (request.Messages is null || request.Messages.Count == 0 || request.Messages.Count > 24)
        {
            return Fail(StatusCodes.Status400BadRequest, "INVALID_MESSAGES", "Messages array must contain between 1 and 24 turns.");
        }

        var baseUrl = BaseOf(spec, request.BaseUrl);
        var ssrfError = await ValidateUpstreamBaseUrlAsync(baseUrl, ct);
        if (ssrfError is not null)
        {
            return Fail(StatusCodes.Status400BadRequest, "INVALID_BASE_URL", ssrfError);
        }

        var model = string.IsNullOrWhiteSpace(request.Model) ? spec.DefaultModel : request.Model.Trim();
        // Google's own pages write the name with the folder.
        if (spec.Protocol == "google-gemini" && model.StartsWith("models/", StringComparison.Ordinal)) model = model[7..];
        var maxTokens = Math.Clamp(request.MaxTokens, 16, MostTokens);
        // OpenAI and Kimi renamed the limit, and their new models refuse the old name.
        var shape = new Shape(relay is not null, spec.Id is "openai" or "moonshot", request.Temperature is { } t ? Math.Clamp(t, 0.0, 1.5) : null);
        var sw = Stopwatch.StartNew();

        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(Longest);
            string rawBody;
            for (var (left, again) = (2, true); ;)
            {
                using var httpReq = BuildUpstreamRequest(spec, baseUrl, model, trimmedKey, request.SystemPrompt, request.Messages, shape, maxTokens, request.ReasoningEffort);
                using var resp = await _http.SendAsync(httpReq, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
                if (resp.IsSuccessStatusCode && relay is not null &&
                    resp.Content.Headers.ContentType?.MediaType?.Equals("text/event-stream", StringComparison.OrdinalIgnoreCase) == true)
                {
                    await using var source = await resp.Content.ReadAsStreamAsync(timeout.Token);
                    await relay(source, timeout.Token);
                    return new(true, 200, null, null, null);
                }
                rawBody = await resp.Content.ReadAsStringAsync(timeout.Token);
                if (resp.IsSuccessStatusCode) break;
                var status = (int)resp.StatusCode;
                if (status == 400 && left-- > 0 && shape.Without(rawBody) is { } other) { shape = other; continue; }
                // Busy for a moment is common. Nothing was answered yet, so asking once more is safe.
                if (again && status is (500 or 502 or 503 or 529))
                {
                    again = false;
                    await Task.Delay(TimeSpan.FromSeconds(1), timeout.Token);
                    continue;
                }
                return Refused(status, rawBody, trimmedKey);
            }
            sw.Stop();

            var (answer, usage, finishReason) = ParseUpstreamResponse(spec.Protocol, rawBody);
            if (string.IsNullOrWhiteSpace(answer))
            {
                return Fail(StatusCodes.Status502BadGateway, "EMPTY_ANSWER", "Upstream LLM returned an empty response.");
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
        catch (Exception ex)
        {
            return Broken(ex, trimmedKey);
        }
    }

    /// <summary>What a request carries besides the question. Models differ in what they refuse.</summary>
    private sealed record Shape(bool Stream, bool CompletionTokens, double? Temperature)
    {
        /// <summary>The same request without what this error is about, or nothing.</summary>
        public Shape? Without(string error)
        {
            if (!CompletionTokens && error.Contains("max_completion_tokens", StringComparison.OrdinalIgnoreCase)) return this with { CompletionTokens = true };
            if (Temperature is not null && error.Contains("temperature", StringComparison.OrdinalIgnoreCase)) return this with { Temperature = null };
            // OpenAI streams some models only to organizations that have proved who they are.
            if (Stream && error.Contains("verified to stream", StringComparison.OrdinalIgnoreCase)) return this with { Stream = false };
            return null;
        }
    }

    private static LlmGatewayExecutionResult Refused(int status, string raw, string key)
    {
        // A web page is no answer of an API, and nothing to show to a learner.
        var page = raw.AsSpan().TrimStart().StartsWith("<");
        if (page && status is (404 or 405)) return Fail(status, "NOT_AN_API", $"HTTP {status}");
        var said = page ? "" : RedactSecrets(ExtractErrorMessage(raw), key);
        if (string.IsNullOrWhiteSpace(said)) said = $"HTTP {status}";
        // Google and xAI answer 400 to a wrong key.
        if (status == 401 || status == 400 && WrongKeyRegex().IsMatch(raw)) return Fail(StatusCodes.Status401Unauthorized, "AUTH_INVALID", said);
        var code = status switch
        {
            402 => "NO_CREDIT",
            400 or 403 or 429 when NoCreditRegex().IsMatch(raw) => "NO_CREDIT",
            403 => "PROVIDER_REFUSED",
            404 => "MODEL_NOT_FOUND",
            429 => "RATE_LIMITED",
            408 or 504 => "UPSTREAM_TIMEOUT",
            >= 500 => "PROVIDER_BUSY",
            _ => "UPSTREAM_ERROR",
        };
        return Fail(status is >= 400 and < 600 ? status : StatusCodes.Status502BadGateway, code, said);
    }

    private static LlmGatewayExecutionResult Broken(Exception ex, string key) => ex switch
    {
        OperationCanceledException => Fail(StatusCodes.Status504GatewayTimeout, "UPSTREAM_TIMEOUT", "Upstream LLM provider timed out."),
        ProviderErrorException told => Refused(told.Status, told.Raw, key),
        HttpRequestException or IOException => Fail(StatusCodes.Status502BadGateway, "PROVIDER_UNREACHABLE", RedactSecrets(ex.Message, key)),
        // A page, or JSON of another kind: this is not the address of an API.
        JsonException or InvalidOperationException or KeyNotFoundException => Fail(StatusCodes.Status502BadGateway, "NOT_AN_API", "The address did not answer like an AI API."),
        _ => Fail(StatusCodes.Status502BadGateway, "UPSTREAM_ERROR", RedactSecrets(ex.Message, key)),
    };

    /// <summary>Reads up to the first event: the key and the model work, the rest of the answer is not needed.</summary>
    public static async Task FirstEventAsync(Stream source, CancellationToken ct)
    {
        using var reader = new StreamReader(source, Encoding.UTF8);
        while (await reader.ReadLineAsync(ct) is { } line)
        {
            if (!line.StartsWith("data:", StringComparison.Ordinal) || line.AsSpan(5).Trim().Length == 0) continue;
            var data = line[5..].Trim();
            if (data == "[DONE]") return;
            using var doc = JsonDocument.Parse(data);
            ProviderErrorException.ThrowIfIn(doc.RootElement);
            return;
        }
        throw new ProviderErrorException(502, "The provider sent nothing.");
    }

    private static HttpRequestMessage BuildUpstreamRequest(
        LlmProviderSpec spec,
        string baseUrl,
        string model,
        string apiKey,
        string systemPrompt,
        List<LlmMessageDto> messages,
        Shape shape,
        int maxTokens, string? reasoningEffort = null)
    {
        if (spec.Protocol == "google-gemini")
        {
            var url = $"{baseUrl}/models/{Uri.EscapeDataString(model)}:{(shape.Stream ? "streamGenerateContent?alt=sse" : "generateContent")}";
            var limits = new Dictionary<string, object> { ["maxOutputTokens"] = maxTokens };
            if (shape.Temperature is { } warmth) limits["temperature"] = warmth;
            var payload = new
            {
                systemInstruction = new { parts = new[] { new { text = systemPrompt } } },
                contents = messages.Select(m => new
                {
                    role = string.Equals(m.Role, "assistant", StringComparison.OrdinalIgnoreCase) ? "model" : "user",
                    parts = new[] { new { text = m.Content } }
                }),
                generationConfig = limits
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
            var url = $"{baseUrl}/messages";
            var payload = new Dictionary<string, object>
            {
                ["model"] = model,
                ["stream"] = shape.Stream,
                ["max_tokens"] = maxTokens,
                ["system"] = systemPrompt,
                ["messages"] = messages.Select(m => new
                {
                    role = string.Equals(m.Role, "assistant", StringComparison.OrdinalIgnoreCase) ? "assistant" : "user",
                    content = m.Content
                })
            };
            if (shape.Temperature is { } warmth) payload["temperature"] = warmth;
            var req = new HttpRequestMessage(HttpMethod.Post, url)
            {
                Content = new StringContent(JsonSerializer.Serialize(payload), Encoding.UTF8, "application/json")
            };
            req.Headers.Add("x-api-key", apiKey);
            req.Headers.Add("anthropic-version", "2023-06-01");
            return req;
        }

        // OpenAI-compatible protocol
        var openAiUrl = $"{baseUrl}/chat/completions";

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
        if (shape.Stream) bodyDict["stream"] = true;
        // Only asked of the provider of the site: others may not know the field.
        if (shape.Stream && spec.Id == "deepinfra") bodyDict["stream_options"] = new { include_usage = true };
        if (reasoningEffort is not null) bodyDict["reasoning_effort"] = reasoningEffort;
        bodyDict[shape.CompletionTokens ? "max_completion_tokens" : "max_tokens"] = maxTokens;
        if (shape.Temperature is { } degree && !isReasoningOpenAi) bodyDict["temperature"] = degree;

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
            // One address after the other, a few seconds each: one that does not answer must not use up the time.
            for (var i = 0; ; i++)
            {
                var socket = new Socket(addresses[i].AddressFamily, SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
                try
                {
                    using var brief = CancellationTokenSource.CreateLinkedTokenSource(ct);
                    brief.CancelAfter(TimeSpan.FromSeconds(5));
                    await socket.ConnectAsync(new IPEndPoint(addresses[i], context.DnsEndPoint.Port), brief.Token);
                    return new NetworkStream(socket, ownsSocket: true);
                }
                catch (Exception ex)
                {
                    socket.Dispose();
                    if (ct.IsCancellationRequested) throw;
                    if (i == addresses.Length - 1) throw new HttpRequestException("The provider could not be reached.", ex);
                }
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
            if (root.ValueKind == JsonValueKind.Array && root.GetArrayLength() > 0) root = root[0];
            if (root.TryGetProperty("error", out var err))
            {
                if (err.ValueKind == JsonValueKind.String) return err.GetString() ?? raw;
                if (err.ValueKind == JsonValueKind.Object && err.TryGetProperty("message", out var em)) return em.GetString() ?? raw;
            }
            if (root.TryGetProperty("message", out var msg) && msg.ValueKind == JsonValueKind.String)
            {
                return msg.GetString() ?? raw;
            }
            if (root.TryGetProperty("detail", out var detail) && detail.ValueKind == JsonValueKind.String) return detail.GetString() ?? raw;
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

    [GeneratedRegex(@"API_KEY_INVALID|API key not valid|(incorrect|invalid) API key", RegexOptions.IgnoreCase)]
    private static partial Regex WrongKeyRegex();

    [GeneratedRegex(@"insufficient_quota|exceeded_current_quota|credit balance|insufficient (balance|credit|funds)|prepay", RegexOptions.IgnoreCase)]
    private static partial Regex NoCreditRegex();

    [GeneratedRegex(@"^o[134](-|$)", RegexOptions.IgnoreCase)]
    private static partial Regex ReasoningModelRegex();

    [GeneratedRegex(@"Bearer\s+[A-Za-z0-9._\-+/=]{8,}", RegexOptions.IgnoreCase)]
    private static partial Regex BearerSecretRegex();

    [GeneratedRegex(@"\b(sk-[A-Za-z0-9_\-]{12,}|AIza[0-9A-Za-z_\-]{20,}|gsk_[0-9A-Za-z_\-]{16,}|xai-[0-9A-Za-z_\-]{16,}|pplx-[0-9A-Za-z_\-]{16,}|fw_[0-9A-Za-z_\-]{16,}|csk-[0-9A-Za-z_\-]{16,})\b")]
    private static partial Regex ProviderKeyRegex();
}
