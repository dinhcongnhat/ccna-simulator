using System.Security.Claims;
using System.Text.Json;
using Academy.Api.Data;
using Academy.Api.Models;
using Academy.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace Academy.Api.Endpoints;

// Existing attempts store lists of GUIDs. Only versioned mixed attempts carry a
// private, frozen copy of the questions and marking keys in the same JSON column.
internal static class MixedExams
{
    internal const string Local = "mixed-cnetlab-v1", Free = "mixed-ccna-free-v1";
    internal static readonly string[] Names = [Local, Free];
    internal static bool IsMixed(ExamAttempt a) => Names.Contains(a.TemplateId) || a.TemplateId.StartsWith("paper-");
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    internal record Item(string Id, string Domain, string Prompt, string Vi, string[] Choices,
        string[] Rows, string[] Answers, string Explanation, string Lab, string Practice,
        string[]? ChoicesVi = null, string? ExplanationVi = null, string[]? RowsVi = null, string? PromptVi = null);
    internal record Command(string Device, string Line);
    internal record Edit(string QuestionId, string[] SelectedIds, Command[] Commands, long Revision, bool Flagged = false);
    internal record Move(string QuestionId, int Target, long Revision);
    private record Answer(string[] SelectedIds, Command[] Commands, bool Flagged);
    private record Session(int Current, long Revision, Dictionary<string, Answer> Saved);
    internal record Template(string Id, string Name, int Minutes, bool ForwardOnly, Item[] Items);
    private static readonly Template[] Templates = [Load(Local, "OneNetLab Mixed", 40, false, 20), Load(Free, "CCNA · SwitchLab", 120, true, 100)];
    internal static readonly Dictionary<string, Item> LabBank = Templates.SelectMany(t => t.Items)
        .Where(i => i.Lab != "").DistinctBy(i => i.Lab).ToDictionary(i => i.Lab);
    private static Template Load(string id, string title, int minutes, bool forward, int count)
    {
        using var file = typeof(MixedExams).Assembly.GetManifestResourceStream($"Academy.Api.Content.{id}.json");
        var items = JsonSerializer.Deserialize<Item[]>(file!, Json)!;
        if (items.Length != count || items.Select(q => q.Id).Distinct().Count() != count ||
            items.Any(q => q.Lab == "" && (q.Answers.Length == 0 || q.Answers.Any(k => !Valid(k, q)) ||
            q.Rows.Length > 0 && q.Answers.Length != q.Rows.Length)))
            throw new InvalidDataException($"Invalid exam bank {id}");
        return new(id, title, minutes, forward, items);
    }

    private static bool Valid(string? k, Item q) => k is { Length: 1 } && k[0] >= 'a' && k[0] < 'a' + q.Choices.Length;
    private static Item[] Questions(ExamAttempt a) => JsonSerializer.Deserialize<Item[]>(a.QuestionIdsJson, Json)!;
    private static Session State(ExamAttempt a) => JsonSerializer.Deserialize<Session>(a.SavedAnswersJson, Json)!;
    private static bool Forward(ExamAttempt a) => a.TemplateId == Free;
    private static Guid User(ClaimsPrincipal p) => Guid.Parse(p.FindFirstValue(ClaimTypes.NameIdentifier)!);
    private static object Public(Item q) => new
    {
        q.Id,
        q.Domain,
        q.Prompt,
        q.Vi,
        q.PromptVi,
        q.Choices,
        q.ChoicesVi,
        q.Rows,
        q.RowsVi,
        q.Lab,
        reuse = q.Rows.Length > 0 && q.Answers.Distinct().Count() < q.Answers.Length,
        choose = q.Answers.Length
    };
    private static object Summary(ExamAttempt a) => new
    {
        a.Id,
        a.TemplateId,
        a.PaperTitle,
        a.Status,
        a.StartedAtUtc,
        a.ExpiresAtUtc,
        a.SubmittedAtUtc,
        a.ScaledScore,
        a.Passed,
        a.MaxScore
    };

    private static IResult View(ExamAttempt a)
    {
        if (a.Status == "submitted") return Results.Content(a.ResultBreakdownJson!, "application/json");
        var items = Questions(a);
        var state = State(a);
        var q = items[state.Current];
        return Results.Ok(new
        {
            attempt = Summary(a),
            serverTime = DateTime.UtcNow,
            forwardOnly = Forward(a),
            state.Current,
            state.Revision,
            item = Public(q),
            answer = state.Saved.GetValueOrDefault(q.Id),
            flags = items.Select(x => state.Saved.GetValueOrDefault(x.Id)?.Flagged ?? false),
            answered = items.Select(x => state.Saved.TryGetValue(x.Id, out var r) && (r.Commands.Length > 0 || r.SelectedIds.Any(v => v != "")))
        });
    }
    internal static IEnumerable<object> BuiltIn => Templates.Select(t => new { id = t.Id, name = t.Name, minutes = t.Minutes, count = t.Items.Length });
    private static Task<List<string>> HiddenAsync(AcademyDbContext db) => db.ContentChanges.Where(c => c.Kind == "exam" && c.Hidden).Select(c => c.Key).ToListAsync();
    internal static async Task<IResult> Start(string id, Guid uid, AcademyDbContext db)
    {
        var template = Templates.FirstOrDefault(t => t.Id == id) ?? await ExamPublishing.Resolve(id, db);
        if (template is null || (await HiddenAsync(db)).Contains(id)) return Results.BadRequest(new { message = "Unknown exam." });
        var current = await db.ExamAttempts.FirstOrDefaultAsync(a => a.OwnerUserId == uid && (Names.Contains(a.TemplateId) || a.TemplateId.StartsWith("paper-")) && a.Status == "in_progress");
        if (current != null) return current.TemplateId == id ? View(current) : Results.Conflict(new { message = "Finish the active exam first." });
        var now = DateTime.UtcNow;
        var attempt = new ExamAttempt
        {
            OwnerUserId = uid,
            TemplateId = id,
            PaperTitle = id.StartsWith("paper-") ? template.Name : null,
            StartedAtUtc = now,
            ExpiresAtUtc = now.AddMinutes(template.Minutes),
            QuestionIdsJson = JsonSerializer.Serialize(template.Items, Json),
            MaxScore = template.Items.Length,
            SavedAnswersJson = JsonSerializer.Serialize(new Session(0, 0, new()), Json)
        };
        db.ExamAttempts.Add(attempt);
        await db.SaveChangesAsync();
        return View(attempt);
    }
    private static async Task<IResult> Commit(ExamAttempt a, Session state, AcademyDbContext db)
    {
        a.SavedAnswersJson = JsonSerializer.Serialize(state with { Revision = state.Revision + 1 }, Json);
        try { await db.SaveChangesAsync(); }
        catch (DbUpdateConcurrencyException) { return Results.Conflict(new { message = "Reload to resume the latest revision." }); }
        return View(a);
    }
    private static bool Editable(ExamAttempt a, Session s, long version) =>
        a.Status == "in_progress" && DateTime.UtcNow < a.ExpiresAtUtc && version == s.Revision;

    private static bool ValidCommand(string lab, Command c)
    {
        if (c is null || c.Line is null || c.Line.Length > 256 || c.Line.Any(char.IsControl) ||
            System.Text.RegularExpressions.Regex.IsMatch(c.Line, @"\b(password|secret|username|telnet|ssh)\b",
                System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.CultureInvariant)) return false;
        if (c.Device == "left" || c.Device == (lab == "exam-branch" ? "service" : "right")) return true;
        if (c.Line.EndsWith('?') && c.Device != "service") return false;
        return lab switch
        {
            "exam-acl" => c.Device is "edge" or "access" or "service",
            "exam-trunk" or "exam-ipv6" => c.Device is "west" or "east",
            "exam-branch" => c.Device == "edge",
            "exam-office" => c.Device == "access",
            _ => false
        };
    }
    internal static async Task<IResult> EditAnswer(ExamAttempt a, Edit edit, AcademyDbContext db, string? labId = null)
    {
        var state = State(a);
        if (!Editable(a, state, edit.Revision)) return Results.Conflict(new { message = "Expired or stale attempt." });
        var q = Questions(a)[state.Current];
        var ids = edit.SelectedIds;
        var commands = edit.Commands;
        if ((q.Lab != "" && labId == null) || q.Id != edit.QuestionId || labId != null && (q.Id != labId || q.Lab == "") ||
            ids == null || commands == null || commands.Length > 500 || commands.Any(c => !ValidCommand(q.Lab, c)) ||
            q.Lab == "" && commands.Length > 0 || ids.Length > q.Answers.Length ||
            ids.Any(k => !(q.Rows.Length > 0 && k == "") && !Valid(k, q)) ||
            (q.Rows.Length == 0 || q.Answers.Distinct().Count() == q.Answers.Length) && ids.Where(k => k != "").Distinct().Count() != ids.Count(k => k != ""))
            return Results.BadRequest(new { message = "Invalid item response." });
        state.Saved[q.Id] = new(ids, commands, !Forward(a) && edit.Flagged);
        return await Commit(a, state, db);
    }

    internal static async Task<IResult> Grade(ExamAttempt a, AcademyDbContext db, IGraderClient grader, CancellationToken ct)
    {
        if (a.Status == "submitted") return View(a);
        var state = State(a);
        var items = Questions(a);
        if (Forward(a) && state.Current + 1 < items.Length && DateTime.UtcNow < a.ExpiresAtUtc)
            return Results.Conflict(new { message = "Continue to the last item before submitting." });
        var marks = new List<object>();
        double earned = 0;
        Answer Given(Item q) => state.Saved.GetValueOrDefault(q.Id) ?? new Answer([], [], false);
        async Task<(string Id, double Score, JsonElement Checks)> Lab(Item q)
        {
            using var job = await grader.GradeAsync(new GraderJobPayload(a.Id.ToString(), q.Lab, 1,
                JsonSerializer.Serialize(Given(q).Commands, Json), [], 10000), ct);
            var report = job.RootElement.GetProperty("report");
            var score = report.GetProperty("earnedPoints").GetDouble();
            if (report.GetProperty("maxPoints").GetDouble() != 1 || score < 0 || score > 1) throw new InvalidDataException();
            return (q.Id, score, report.GetProperty("results").Clone());
        }
        Dictionary<string, (string Id, double Score, JsonElement Checks)> labs;
        // The labs of an exam do not depend on each other: the grader works on them side by side.
        try { labs = (await Task.WhenAll(items.Where(q => q.Lab != "").Select(Lab))).ToDictionary(l => l.Id); }
        catch (Exception ex) when (!ct.IsCancellationRequested && ex is not OutOfMemoryException)
        {
            return Results.Json(new { message = "Grading unavailable. Your work is saved. Retry submission." }, statusCode: 503);
        }
        foreach (var q in items)
        {
            var answer = Given(q);
            double score;
            JsonElement? checks = null;
            if (labs.TryGetValue(q.Id, out var lab)) (score, checks) = (lab.Score, lab.Checks);
            else if (q.Rows.Length > 0)
            {
                score = q.Answers.Zip(answer.SelectedIds).Count(x => x.First == x.Second) / (double)q.Answers.Length;
            }
            else score = q.Answers.Order().SequenceEqual(answer.SelectedIds.Order()) ? 1 : 0;
            earned += score;
            marks.Add(new { item = Public(q), answer.SelectedIds, q.Answers, q.Explanation, q.ExplanationVi, q.Practice, score, checks });
        }
        a.EarnedScore = (int)Math.Round(earned);
        a.ScaledScore = (int)Math.Round(300 + 700 * earned / items.Length);
        a.Passed = a.ScaledScore >= 825;
        a.Status = "submitted";
        a.SubmittedAtUtc = DateTime.UtcNow;
        a.ResultBreakdownJson = JsonSerializer.Serialize(new { attempt = Summary(a), earned, marks }, Json);
        try { await db.SaveChangesAsync(); }
        catch (DbUpdateConcurrencyException)
        {
            await db.Entry(a).ReloadAsync();
            if (a.Status != "submitted") return Results.Conflict(new { message = "Reload before submitting." });
        }
        return View(a);
    }

    internal static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/exams/templates", async (AcademyDbContext db) => { var hidden = await HiddenAsync(db); return Templates.Where(t => !hidden.Contains(t.Id)).Select(t => new { t.Id, t.Name, t.Minutes, t.ForwardOnly, count = t.Items.Length, labs = t.Items.Count(q => q.Lab != "") }); });
        api.MapGet("/exams/history", async (ClaimsPrincipal p, AcademyDbContext db) =>
        {
            var uid = User(p);
            var list = await db.ExamAttempts.AsNoTracking().Where(a => a.OwnerUserId == uid && (Names.Contains(a.TemplateId) || a.TemplateId.StartsWith("paper-")))
                .OrderByDescending(a => a.StartedAtUtc).Take(100).Select(a => new { a.Id, a.TemplateId, a.PaperTitle, a.Status, a.StartedAtUtc, a.ExpiresAtUtc, a.SubmittedAtUtc, a.ScaledScore, a.Passed, a.MaxScore }).ToListAsync();
            return Results.Ok(list);
        }).RequireAuthorization();
        var group = api.MapGroup("/exams/attempts/{id:guid}").RequireAuthorization();
        group.AddEndpointFilter(async (ctx, next) =>
        {
            var http = ctx.HttpContext;
            var db = http.RequestServices.GetRequiredService<AcademyDbContext>();
            var a = await db.ExamAttempts.FindAsync(Guid.Parse(http.Request.RouteValues["id"]!.ToString()!));
            if (a == null || !IsMixed(a)) return Results.NotFound();
            if (a.OwnerUserId != User(http.User)) return Results.Forbid();
            http.Items["mixed"] = a;
            return await next(ctx);
        });
        group.MapGet("", (HttpContext ctx) => View((ExamAttempt)ctx.Items["mixed"]!));
        group.MapPut("/items/{itemId}/lab", (HttpContext ctx, string itemId, Edit req, AcademyDbContext db) =>
            EditAnswer((ExamAttempt)ctx.Items["mixed"]!, req, db, itemId));
        group.MapPost("/next", async (HttpContext ctx, Move req, AcademyDbContext db) =>
        {
            var a = (ExamAttempt)ctx.Items["mixed"]!;
            var state = State(a);
            var items = Questions(a);
            if (!Editable(a, state, req.Revision) || req.QuestionId != items[state.Current].Id || req.Target < 0 || req.Target >= items.Length ||
                Forward(a) && req.Target != state.Current + 1) return Results.Conflict(new { message = "This item is locked." });
            return await Commit(a, state with { Current = req.Target }, db);
        });
    }
}

public sealed class ExamExpiry(IServiceScopeFactory scopes, ILogger<ExamExpiry> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(20));
        while (await timer.WaitForNextTickAsync(ct))
        {
            try
            {
                // A class that lets the time run out together does not wait for one round after the other.
                while (await RoundAsync(ct) == Batch) { }
            }
            catch (Exception ex) when (!ct.IsCancellationRequested) { log.LogWarning(ex, "Retrying expired exams next cycle."); }
        }
    }

    private const int Batch = 40;

    /// <summary>Grades exams whose time is over, a few at once, and says how many it finished.</summary>
    public async Task<int> RoundAsync(CancellationToken ct)
    {
        List<Guid> expired;
        await using (var scope = scopes.CreateAsyncScope())
            expired = await scope.ServiceProvider.GetRequiredService<AcademyDbContext>().ExamAttempts.AsNoTracking()
                .Where(a => (MixedExams.Names.Contains(a.TemplateId) || a.TemplateId.StartsWith("paper-")) && a.Status == "in_progress" && a.ExpiresAtUtc <= DateTime.UtcNow)
                .OrderBy(a => a.ExpiresAtUtc).Take(Batch).Select(a => a.Id).ToListAsync(ct);
        var done = 0;
        await Parallel.ForEachAsync(expired, new ParallelOptions { MaxDegreeOfParallelism = 4, CancellationToken = ct }, async (id, stop) =>
        {
            await using var scope = scopes.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<AcademyDbContext>();
            // One that cannot be graded must not keep the others from it.
            try
            {
                if (await db.ExamAttempts.FindAsync([id], stop) is not { Status: "in_progress" } a) return;
                await MixedExams.Grade(a, db, scope.ServiceProvider.GetRequiredService<IGraderClient>(), stop);
                if (a.Status == "submitted") Interlocked.Increment(ref done);
            }
            catch (Exception ex) when (!stop.IsCancellationRequested) { log.LogWarning(ex, "Exam {Id} is graded in a later round.", id); }
        });
        return done;
    }
}
