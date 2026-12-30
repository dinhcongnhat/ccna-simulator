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
        // The next round of a question that has been counted already: it needs the id of that question.
        api.MapPost("/ai/chat/{turn}", GoOnAsync).RequireRateLimiting("nori-rounds").WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(64 * 1024));
    }

    private static async Task<IResult> ChatAsync(NoriChatRequest req, HttpContext http, NoriQuota quota, NoriTurns turns, ILlmGatewayService gateway, IConfiguration config, SiteSettings settings, Traffic traffic, ILoggerFactory logs, CancellationToken ct)
    {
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

            var rounds = req.Workbench && NoriHarness.MayTry(place, action) ? settings.Int("ACADEMY_AI_ROUNDS") : 0;
            var messages = NoriHarness.History(req.History);
            messages.Add(new("user", NoriHarness.UserMessage(question, context, language, place, rounds > 0)));
            var system = NoriHarness.System(place, action, language, rounds > 0);
            var turn = new NoriTurn
            {
                Id = NoriTurns.NewId(),
                Who = who,
                Own = own,
                Language = language,
                Ticket = ticket,
                Messages = messages,
                RoundsLeft = rounds,
                // Without a workbench there is nothing to come back with.
                Repaired = rounds == 0,
                Request = own
                    ? new LlmChatProxyRequest(req.Provider!.ProviderId ?? "", req.Provider.Model ?? "", req.Provider.BaseUrl, "practice", system, messages, null, HttpLlmGatewayService.OwnTokens(req.Provider.ProviderId ?? "", req.Provider.MaxTokens))
                    : new LlmChatProxyRequest(Provider, settings.Get("ACADEMY_AI_MODEL"), null, "practice", system, messages, settings.Number("ACADEMY_AI_TEMPERATURE"), settings.Int("ACADEMY_AI_MAX_TOKENS"))
                    {
                        ReasoningEffort = settings.Get("ACADEMY_AI_REASONING"),
                    },
            };
            traffic.Add("nori", own ? "own key" : "asked");
            return await AnswerAsync(turn, own ? ownKey : systemKey, http, quota, turns, gateway, traffic, logs.CreateLogger("Nori"), ct);
        }
        finally
        {
            if (single) Busy.TryRemove(who, out _);
        }
    }

    /// <summary>The browser comes back with what the copy of the network answered.</summary>
    private static async Task<IResult> GoOnAsync(string turn, NoriResultRequest req, HttpContext http, NoriQuota quota, NoriTurns turns, ILlmGatewayService gateway, IConfiguration config, Traffic traffic, ILoggerFactory logs, CancellationToken ct)
    {
        var result = (req.Result ?? "").Trim();
        if (result.Length is 0 or > NoriHarness.MaxResult) return Refuse(400, "INVALID_REQUEST", "The result is missing or too long.");
        var user = UserId(http.User);
        var who = user?.ToString() ?? "ip:" + http.Connection.RemoteIpAddress;
        if (turns.Take(turn, who) is not { } open) return Refuse(410, "TURN_OVER", "This question is over.");
        // After an answer there is one repair; before it only the result of what Nori asked for.
        if (req.Check != open.Answered || (req.Check && open.Repaired)) return Refuse(409, "INVALID_REQUEST", "Nothing to go on with.");
        var key = open.Own ? http.Request.Headers["X-LLM-API-Key"].FirstOrDefault()?.Trim() : SystemKey(config);
        var single = user is not null;
        if (single && !Busy.TryAdd(who, 0)) return Refuse(429, "BUSY", "The last answer is still being written.");
        try
        {
            if (req.Check)
            {
                open.Repaired = true;
                open.RoundsLeft = 1;
                open.Messages.Add(new("user", NoriHarness.RepairMessage(result, open.Language)));
            }
            else open.Messages.Add(new("user", NoriHarness.ResultMessage(result, open.RoundsLeft, open.Language)));
            traffic.Add("nori", req.Check ? "repairs" : "rounds");
            return await AnswerAsync(open, key, http, quota, turns, gateway, traffic, logs.CreateLogger("Nori"), ct);
        }
        finally
        {
            if (single) Busy.TryRemove(who, out _);
        }
    }

    /// <summary>One round: the model answers the learner, or asks for something on its workbench.</summary>
    private static async Task<IResult> AnswerAsync(NoriTurn turn, string? key, HttpContext http, NoriQuota quota, NoriTurns turns, ILlmGatewayService gateway, Traffic traffic, ILogger log, CancellationToken ct)
    {
        var own = turn.Own;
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

        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        limit.CancelAfter(own ? HttpLlmGatewayService.Longest : Longest);
        var (stream, result) = await RunAsync(turn.Request);
        // A model that thinks until its tokens run out says nothing. Once more, without thinking.
        if (!own && result.Ok && stream is { Started: false, Request: null } && turn.Request.ReasoningEffort != "none")
            (stream, result) = await RunAsync(turn.Request with { ReasoningEffort = "none" });
        // The learner's own model cannot be told to stop thinking, but it can have more room.
        if (own && !ct.IsCancellationRequested && turn.Request.MaxTokens < HttpLlmGatewayService.MostTokens && (result.ErrorCode == "EMPTY_ANSWER" || result.Ok && stream is { Started: false, Request: null }))
            (stream, result) = await RunAsync(turn.Request with { MaxTokens = HttpLlmGatewayService.MostTokens });
        // It wants to try more than it may: it has to answer with what it knows.
        if (result.Ok && stream.Request is not null && turn.RoundsLeft <= 0)
        {
            Remember(stream);
            turn.Messages.Add(new("user", NoriHarness.ResultMessage("(not run)", 0, turn.Language)));
            (stream, result) = await RunAsync(turn.Request);
        }
        if (result.Ok && !stream.Started && (stream.Request is null || turn.RoundsLeft <= 0)) result = new(false, 502, "EMPTY_ANSWER", "The answer was empty.", null);

        if (result.Ok && stream.Request is { } wanted)
        {
            turn.RoundsLeft--;
            turn.Answered = false;
            Remember(stream);
            turns.Put(turn);
            await Send(new { run = wanted, turn = turn.Id }, ct);
            return Results.Empty;
        }
        if (result.Ok)
        {
            turn.Answered = true;
            Remember(stream);
            if (turn.Repaired) await Send(new { done = true, remaining = Remaining(turn.Ticket) }, ct);
            else
            {
                turns.Put(turn);
                await Send(new { done = true, remaining = Remaining(turn.Ticket), turn = turn.Id }, ct);
            }
            return Results.Empty;
        }

        // A learner who presses Stop keeps the turn as used, or the key could be drained for free.
        if (!stream.Started && !turn.Answered && turn.Ticket is { } ticket && !ct.IsCancellationRequested)
        {
            await quota.ReturnAsync(ticket);
            turn.Ticket = ticket with { Used = Math.Max(0, ticket.Used - 1) };
        }
        if (ct.IsCancellationRequested) return Results.Empty;
        traffic.Add("nori", own ? "own key failed" : "failed");
        if (own) CountProvider(traffic, turn.Request.ProviderId, result.StatusCode, result.ErrorCode);
        if (!own) log.LogWarning("Nori failed: {Code} {Status} {Message}", result.ErrorCode, result.StatusCode, HttpLlmGatewayService.RedactSecrets(result.ErrorMessage ?? "", key));
        // What went wrong between the site and its own provider is not the learner's business.
        var code = own ? result.ErrorCode ?? "UPSTREAM_ERROR" : "NORI_FAILED";
        var message = own ? result.ErrorMessage ?? "" : "Nori could not answer.";
        if (response.HasStarted)
        {
            await Send(new { error = code, message, remaining = Remaining(turn.Ticket) }, ct);
            return Results.Empty;
        }
        return Results.Json(new { code, message, remaining = Remaining(turn.Ticket) }, statusCode: own ? HttpLlmGatewayService.StatusForLearner(result.StatusCode) : 502);

        void Remember(NoriStream said) => turn.Messages.Add(new("assistant", said.Said.Length > 12_000 ? said.Said[..12_000] : said.Said));

        async Task<(NoriStream, LlmGatewayExecutionResult)> RunAsync(LlmChatProxyRequest request)
        {
            var into = new NoriStream((text, token) => Send(new { t = text }, token));
            var got = await gateway.ExecuteAsync(request, key, limit.Token, into.RelayAsync);
            if (!own) Count(traffic, into);
            // A provider that does not stream answers in one piece.
            if (got is { Ok: true, Data: { } whole })
            {
                await into.TextAsync(whole.Answer, ct);
                got = got with { Data = null };
            }
            else if (got.Ok && !into.Finished && (into.Started || into.Request is not null)) got = new(false, 502, "UPSTREAM_ERROR", "The answer was cut off.", null);
            if (got.Ok) await into.EndAsync(ct);
            return (into, got);
        }
    }

    /// <summary>A provider of a learner that was busy, slow or out of reach. Not a fault of this server, and counted apart.</summary>
    internal static void CountProvider(Traffic traffic, string provider, int status, string? code)
    {
        if (status is < 400 or >= 500) traffic.Add("provider", $"{provider.Trim().ToLowerInvariant()} {code}");
    }

    private static void Count(Traffic traffic, NoriStream stream)
    {
        traffic.Add("nori", "input tokens", stream.InputTokens);
        traffic.Add("nori", "output tokens", stream.OutputTokens);
    }

    private static int? Remaining(NoriTicket? ticket) => ticket is null ? null : Math.Max(0, ticket.Limit - ticket.Used);
}
