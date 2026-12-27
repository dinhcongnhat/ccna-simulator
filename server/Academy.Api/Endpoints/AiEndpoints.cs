using System.Collections.Concurrent;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using Academy.Api.Models;
using Academy.Api.Services;
using Academy.Api.Services.Admin;
using Academy.Api.Services.Ai;

namespace Academy.Api.Endpoints;

/// <summary>
/// Nori. The browser sends the place, the question and what is on screen; the instructions are added here.
/// Without a key of their own a signed-in learner has a number of turns a day on the key of the site.
/// </summary>
public static class AiEndpoints
{
    internal const string Provider = "deepinfra";
    private static readonly TimeSpan Longest = TimeSpan.FromSeconds(60);
    /// <summary>Learners (or addresses of guests with a key) whose answer is still being written.</summary>
    private static readonly ConcurrentDictionary<string, byte> Busy = new();
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    private static Guid? UserId(ClaimsPrincipal user) =>
        user.Identity?.IsAuthenticated == true && Guid.TryParse(user.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ? id : null;

    internal static string? SystemKey(IConfiguration config) =>
        config["DEEPINFRA_API_KEY"] is { } k && !string.IsNullOrWhiteSpace(k) ? k.Trim() : null;

    private static IResult Refuse(int status, string code, string message) => Results.Json(new { code, message }, statusCode: status);

    public static void MapAiEndpoints(this RouteGroupBuilder api)
    {
        api.MapGet("/ai/status", async (HttpContext http, NoriQuota quota, SiteSettings settings, IConfiguration config, CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            var user = UserId(http.User);
            var limit = user is { } person ? await quota.LimitOfAsync(person, ct) : quota.PerPerson;
            var used = user is { } id ? await quota.UsedAsync(id, ct) : 0;
            return Results.Ok(new
            {
                available = SystemKey(config) is not null && settings.On("ACADEMY_AI_ENABLED"),
                signedIn = user is not null,
                limit,
                remaining = user is null ? 0 : Math.Max(0, limit - used),
                resetsAt = NoriQuota.NextReset(DateTimeOffset.UtcNow),
            });
        });

        api.MapPost("/ai/chat", ChatAsync).RequireRateLimiting("nori").WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(256 * 1024));
    }

    private static async Task<IResult> ChatAsync(NoriChatRequest req, HttpContext http, NoriQuota quota, ILlmGatewayService gateway, IConfiguration config, SiteSettings settings, Traffic traffic, ILoggerFactory logs, CancellationToken ct)
    {
        var log = logs.CreateLogger("Nori");
        var place = req.Place ?? "";
        var action = req.Action ?? "ask";
        var language = req.Language == "en" ? "en" : "vi";
        var question = (req.Question ?? "").Trim();
        var context = (req.Context ?? "").Trim();
        if (!NoriHarness.Places.Contains(place) || !NoriHarness.Actions.Contains(action)) return Refuse(400, "INVALID_REQUEST", "Unknown place or action.");
        if (question.Length > NoriHarness.MaxQuestion || context.Length > NoriHarness.MaxContext) return Refuse(413, "TOO_LONG", "The question or the material is too long.");
        if (question.Length == 0)
        {
            if (action == "ask") return Refuse(400, "INVALID_REQUEST", "Ask something.");
            question = NoriHarness.DefaultQuestion(action, language);
        }

        var user = UserId(http.User);
        var ownKey = http.Request.Headers["X-LLM-API-Key"].FirstOrDefault()?.Trim();
        var own = req.Provider is not null;
        var systemKey = SystemKey(config);
        if (!own)
        {
            if (user is null) return Refuse(401, "SIGN_IN", "Sign in for free turns, or use your own API key.");
            if (systemKey is null || !settings.On("ACADEMY_AI_ENABLED")) return Refuse(503, "UNAVAILABLE", "Nori is not available right now.");
        }

        var who = user?.ToString() ?? "ip:" + http.Connection.RemoteIpAddress;
        // Behind one address there can be a whole class of guests, so only accounts wait for their own answer.
        var single = user is not null;
        if (single && !Busy.TryAdd(who, 0)) return Refuse(429, "BUSY", "The last answer is still being written.");
        NoriTicket? ticket = null;
        try
        {
            if (!own)
            {
                ticket = await quota.TakeAsync(user!.Value, http.Connection.RemoteIpAddress, ct);
                if (ticket.Verdict != NoriVerdict.Allowed)
                    return Refuse(429, ticket.Verdict == NoriVerdict.PersonLimit ? "TRIAL_USED_UP" : "SITE_USED_UP", "No free turns left today.");
            }

            var messages = NoriHarness.History(req.History);
            messages.Add(new("user", NoriHarness.UserMessage(question, context, language)));
            var system = NoriHarness.System(place, action, language);
            var request = own
                ? new LlmChatProxyRequest(req.Provider!.ProviderId ?? "", req.Provider.Model ?? "", req.Provider.BaseUrl, "practice", system, messages, 0.2, Math.Clamp(req.Provider.MaxTokens ?? 3000, 256, 8192))
                : new LlmChatProxyRequest(Provider, settings.Get("ACADEMY_AI_MODEL"), null, "practice", system, messages, settings.Number("ACADEMY_AI_TEMPERATURE"), settings.Int("ACADEMY_AI_MAX_TOKENS"))
                {
                    ReasoningEffort = settings.Get("ACADEMY_AI_REASONING"),
                };
            traffic.Add("nori", own ? "own key" : "asked");

            var response = http.Response;
            async Task Send(object data, CancellationToken token)
            {
                if (!response.HasStarted)
                {
                    response.ContentType = "text/event-stream";
                    response.Headers.CacheControl = "no-store";
                    response.Headers["X-Accel-Buffering"] = "no";
                }
                await response.WriteAsync("data: " + JsonSerializer.Serialize(data, Json) + "\n\n", token);
                await response.Body.FlushAsync(token);
            }
            var stream = new NoriStream((text, token) => Send(new { t = text }, token));

            using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
            limit.CancelAfter(own ? TimeSpan.FromMinutes(2) : Longest);
            var result = await gateway.ExecuteAsync(request, own ? ownKey : systemKey, limit.Token, stream.RelayAsync);
            // A model that thinks until its tokens run out says nothing. Once more, without thinking.
            if (!own && result is { Ok: true, Data: null } && !stream.Started && request.ReasoningEffort != "none")
            {
                Count(traffic, stream);
                stream = new NoriStream((text, token) => Send(new { t = text }, token));
                result = await gateway.ExecuteAsync(request with { ReasoningEffort = "none" }, systemKey, limit.Token, stream.RelayAsync);
            }
            if (!own) Count(traffic, stream);
            // A provider that does not stream answers in one piece.
            if (result is { Ok: true, Data: { } whole })
            {
                await stream.TextAsync(whole.Answer, ct);
                result = result with { Data = null };
            }
            else if (result.Ok && !stream.Finished) result = new(false, 502, "UPSTREAM_ERROR", "The answer was cut off.", null);
            if (result.Ok && !stream.Started) result = new(false, 502, "UPSTREAM_ERROR", "The answer was empty.", null);

            if (result.Ok)
            {
                await Send(new { done = true, remaining = Remaining(ticket) }, ct);
                return Results.Empty;
            }

            // A learner who presses Stop keeps the turn as used, or the key could be drained for free.
            if (!stream.Started && ticket is not null && !ct.IsCancellationRequested)
            {
                await quota.ReturnAsync(ticket);
                ticket = ticket with { Used = Math.Max(0, ticket.Used - 1) };
            }
            if (ct.IsCancellationRequested) return Results.Empty;
            traffic.Add("nori", own ? "own key failed" : "failed");
            if (!own) log.LogWarning("Nori failed: {Code} {Status} {Message}", result.ErrorCode, result.StatusCode, HttpLlmGatewayService.RedactSecrets(result.ErrorMessage ?? "", systemKey));
            // What went wrong between the site and its own provider is not the learner's business.
            var code = own ? result.ErrorCode ?? "UPSTREAM_ERROR" : "NORI_FAILED";
            var message = own ? result.ErrorMessage ?? "" : "Nori could not answer.";
            if (response.HasStarted)
            {
                await Send(new { error = code, message, remaining = Remaining(ticket) }, ct);
                return Results.Empty;
            }
            return Results.Json(new { code, message, remaining = Remaining(ticket) }, statusCode: own && result.StatusCode is >= 400 and < 600 ? result.StatusCode : 502);
        }
        finally
        {
            if (single) Busy.TryRemove(who, out _);
        }
    }

    private static void Count(Traffic traffic, NoriStream stream)
    {
        traffic.Add("nori", "input tokens", stream.InputTokens);
        traffic.Add("nori", "output tokens", stream.OutputTokens);
    }

    private static int? Remaining(NoriTicket? ticket) => ticket is null ? null : Math.Max(0, ticket.Limit - ticket.Used);
}
