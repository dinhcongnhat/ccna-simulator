using System.Security.Claims;
using System.Text.Json;
using Academy.Api.Data;
using Academy.Api.Models;
using Academy.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace Academy.Api.Endpoints;

internal static class ExamPublishing
{
    internal record PaperInput(Guid? Id, int Revision, string Title, int Minutes, bool Published, string[] Keys);
    private static string[] Keys(ExamPaper p) => JsonSerializer.Deserialize<string[]>(p.ItemKeysJson)!;
    private static ChoiceDto[] Choices(Question q) => JsonSerializer.Deserialize<ChoiceDto[]>(q.ChoicesJson)!;
    private static string[] Correct(Question q) => JsonSerializer.Deserialize<string[]>(q.CorrectChoiceIdsJson)!;
    internal static string CleanChoices(List<ChoiceDto> choices) =>
        JsonSerializer.Serialize(choices.Select(c => new ChoiceDto(c.Id, ContentSanitizer.SanitizeText(c.Text))));

    internal static bool Valid(QuestionImportItemDto q) =>
        q.ExternalId is { Length: > 0 and <= 128 } && q.Language is "vi" or "en" &&
        q.DomainTag is { Length: > 0 and <= 32 } && !string.IsNullOrWhiteSpace(q.DomainTag) &&
        q.Difficulty is "beginner" or "intermediate" or "advanced" &&
        q.Stem is { Length: > 0 and <= 4000 } && q.CliExhibit is not { Length: > 8000 } &&
        q.Explanation is not { Length: > 4000 } && ValidKey(q.Type, q.Choices, q.CorrectChoiceIds);

    private static bool ValidKey(string type, IList<ChoiceDto> choices, IList<string> correct) =>
        choices is { Count: >= 2 and <= 12 } && correct is { Count: > 0 } &&
        (type == "multi-choice" || (type is "single-choice" or "cli-output" && correct.Count == 1)) &&
        choices.All(c => c != null && c.Id is { Length: > 0 and <= 32 } && !string.IsNullOrWhiteSpace(c.Id)
            && c.Text is { Length: > 0 and <= 1000 } && ContentSanitizer.SanitizeText(c.Text).Length > 0) &&
        choices.Select(c => c.Id).Distinct().Count() == choices.Count &&
        correct.Distinct().Count() == correct.Count && correct.All(k => choices.Any(c => c.Id == k));
    internal static bool CanGrade(Question q) => ValidKey(q.Type, Choices(q), Correct(q));

    // Only server-owned lab definitions and reviewed questions can become scored items.
    private static async Task<MixedExams.Item[]?> Build(string[] keys, AcademyDbContext db)
    {
        if (keys is not { Length: >= 1 and <= 100 } || keys.Any(string.IsNullOrWhiteSpace) || keys.Distinct().Count() != keys.Length) return null;
        var ids = keys.Select(k => Guid.TryParseExact(k, "D", out var id) ? id : Guid.Empty).ToArray();
        var questions = await db.Questions.AsNoTracking().Where(q => ids.Contains(q.Id) && q.Status == "published").ToDictionaryAsync(q => q.Id);
        var result = new List<MixedExams.Item>();
        foreach (var key in keys)
        {
            if (MixedExams.LabBank.TryGetValue(key, out var lab)) { result.Add(lab); continue; }
            if (!Guid.TryParseExact(key, "D", out var id) || id.ToString() != key ||
                !questions.TryGetValue(id, out var q) || !CanGrade(q)) return null;
            var choices = Choices(q);
            var answers = Correct(q).Select(k => ((char)('a' + Array.FindIndex(choices, c => c.Id == k))).ToString()).ToArray();
            var prompt = string.IsNullOrWhiteSpace(q.CliExhibit) ? q.Stem : $"{q.Stem}\n\n{q.CliExhibit}";
            result.Add(new(key, q.DomainTag, prompt, q.Stem, choices.Select(c => c.Text).ToArray(), [],
                answers, q.Explanation, "", "", PromptVi: prompt));
        }
        return result.ToArray();
    }

    internal static async Task<MixedExams.Template?> Resolve(string id, AcademyDbContext db)
    {
        if (!id.StartsWith("paper-") || !Guid.TryParseExact(id[6..], "D", out var guid)) return null;
        var paper = await db.ExamPapers.AsNoTracking().FirstOrDefaultAsync(p => p.Id == guid && p.Published);
        if (paper == null) return null;
        var items = await Build(Keys(paper), db);
        return items == null ? null : new(id, paper.Title, paper.Minutes, false, items);
    }

    private static void Audit(AcademyDbContext db, ClaimsPrincipal user, string action, Guid id, string title) =>
        db.AuditEvents.Add(new AuditEvent { ActorEmail = user.FindFirstValue(ClaimTypes.Email) ?? "unknown",
            EntityType = action.StartsWith("QUESTION") ? "Question" : "ExamPaper", Action = action, EntityId = id.ToString(), Summary = title });

    internal static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/exams/papers", async (AcademyDbContext db) =>
        {
            var papers = await db.ExamPapers.AsNoTracking().Where(p => p.Published).OrderByDescending(p => p.UpdatedAtUtc).ToListAsync();
            return papers.Select(p => new { id = $"paper-{p.Id}", name = p.Title, p.Minutes,
                count = Keys(p).Length, labs = Keys(p).Count(MixedExams.LabBank.ContainsKey) });
        });

        var admin = api.MapGroup("/admin").RequireAuthorization("AdminOnly");
        admin.MapGet("/bank", async (AcademyDbContext db) =>
        {
            var questions = await db.Questions.AsNoTracking().OrderByDescending(q => q.CreatedAtUtc).ToListAsync();
            var papers = await db.ExamPapers.AsNoTracking().OrderByDescending(p => p.UpdatedAtUtc).ToListAsync();
            return new {
                questions = questions.Select(q => new { q.Id, q.ExternalId, q.Stem, q.Status, q.Type, q.DomainTag, q.Language,
                    q.Difficulty, q.CliExhibit, choices = Choices(q), correctChoiceIds = Correct(q), q.Explanation, q.RightsStatus, q.InPractice }),
                labs = MixedExams.LabBank.Values.Select(q => new { id = q.Lab, q.Vi, en = q.Prompt }),
                papers = papers.Select(p => new { p.Id, p.Title, p.Minutes, p.Published, p.Revision, keys = Keys(p) })
            };
        });
        admin.MapPost("/questions/{id:guid}/withdraw", async (Guid id, AcademyDbContext db, ClaimsPrincipal user, Microsoft.Extensions.Caching.Memory.IMemoryCache cache) =>
        {
            var q = await db.Questions.FindAsync(id);
            if (q == null) return Results.NotFound();
            if (await db.ExamPapers.AnyAsync(p => p.Published && p.ItemKeysJson.Contains(id.ToString())))
                return Results.Conflict(new { message = "Unpublish the exam using this question first." });
            q.Status = "withdrawn";
            q.Revision++;
            Audit(db, user, "QUESTION_WITHDRAWN", id, q.ExternalId);
            await db.SaveChangesAsync();
            SiteEndpoints.Changed(cache);
            return Results.Ok(new { q.Id, q.Status });
        });
        admin.MapPost("/papers", async (PaperInput req, AcademyDbContext db, ClaimsPrincipal user) =>
        {
            var title = ContentSanitizer.SanitizeText(req.Title);
            if (title.Length is < 1 or > 120 || req.Minutes is < 1 or > 180 || await Build(req.Keys, db) == null)
                return Results.BadRequest(new { message = "Check title, duration, published questions and lab selection." });
            var paper = req.Id == null ? new ExamPaper() : await db.ExamPapers.FindAsync(req.Id.Value);
            if (paper == null) return Results.NotFound();
            if (paper.Revision != req.Revision) return Results.Conflict(new { message = "Reload the latest revision." });
            if (req.Id == null) db.ExamPapers.Add(paper);
            paper.Title = title;
            paper.Minutes = req.Minutes;
            paper.Published = req.Published;
            paper.ItemKeysJson = JsonSerializer.Serialize(req.Keys);
            paper.Revision++;
            paper.UpdatedAtUtc = DateTime.UtcNow;
            Audit(db, user, req.Published ? "PAPER_PUBLISHED" : "PAPER_DRAFT", paper.Id, title);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException) { return Results.Conflict(new { message = "Reload the latest revision." }); }
            return Results.Ok(new { paper.Id, paper.Revision });
        });
    }
}
