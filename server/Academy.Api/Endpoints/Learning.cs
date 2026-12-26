using System.Security.Claims;
using System.Text.Json;
using Academy.Api.Data;
using Academy.Api.Models;
using Academy.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace Academy.Api.Endpoints;

internal static class Learning
{
    internal record Book(string File, int Pages);
    internal record Update(string Kind, string Resource, int Position, bool Completed, bool Bookmarked = false, int? QuizScore = null);
    static Guid Owner(ClaimsPrincipal p) => Guid.Parse(p.FindFirstValue(ClaimTypes.NameIdentifier)!);

    internal static void Map(RouteGroupBuilder api)
    {
        var root = Environment.GetEnvironmentVariable("ACADEMY_BOOK_ROOT") ?? "/books";
        var catalog = File.Exists($"{root}/index.json")
            ? JsonSerializer.Deserialize<Book[]>(File.ReadAllText($"{root}/index.json"), new JsonSerializerOptions(JsonSerializerDefaults.Web))!
            : [];
        var books = catalog.Where(b => b.File == Path.GetFileName(b.File) && b.File.EndsWith(".pdf") && File.Exists(Path.Combine(root, b.File)))
            .ToDictionary(b => b.File);
        api.MapGet("/admin/integrations", (PlatformOptions opt) => new
        {
            google = opt.GoogleEnabled, callback = opt.GoogleRedirectUri, error = opt.GoogleConfigurationError, books = books.Count
        }).RequireAuthorization("AdminOnly");

        api.MapGet("/textbooks/{file}", (string file, HttpResponse response) =>
        {
            if (!books.ContainsKey(file)) return Results.NotFound();
            response.Headers.CacheControl = "private, no-store";
            return Results.File(Path.Combine(root, file), "application/pdf", enableRangeProcessing: true);
        }).RequireAuthorization();

        var group = api.MapGroup("/me/progress").RequireAuthorization();
        group.MapGet("", async (AcademyDbContext db, ClaimsPrincipal p) =>
        {
            var uid = Owner(p);
            return await db.StudyMarks.AsNoTracking().Where(m => m.UserId == uid).OrderByDescending(m => m.UpdatedAtUtc).ToListAsync();
        });
        group.MapDelete("/labs", async (AcademyDbContext db, ClaimsPrincipal p) =>
        {
            var uid = Owner(p);
            db.StudyMarks.RemoveRange(await db.StudyMarks.Where(m => m.UserId == uid && m.Kind == "lab").ToListAsync());
            await db.SaveChangesAsync();
            return Results.NoContent();
        });
        group.MapPut("", async (Update input, AcademyDbContext db, ClaimsPrincipal p) =>
        {
            if (input.Kind is not ("book" or "lab" or "lesson" or "question") ||
                input.Resource is not { Length: > 0 and <= 256 } || input.Resource.Any(char.IsControl) ||
                input.QuizScore is < 0 or > 100 ||
                input.Position is < 1 or > 10000 ||
                input.Kind == "book" && (!books.TryGetValue(input.Resource, out var b) || input.Position > b.Pages))
                return Results.BadRequest();
            var uid = Owner(p);
            var row = await db.StudyMarks.FindAsync(uid, input.Kind, input.Resource);
            if (row == null)
            {
                if (await db.StudyMarks.CountAsync(m => m.UserId == uid) >= 5000) return Results.BadRequest();
                row = new StudyMark { UserId = uid, Kind = input.Kind, Resource = input.Resource };
                db.StudyMarks.Add(row);
            }
            row.Position = input.Position;
            if (input.Kind == "lesson")
            {
                row.Bookmarked = input.Bookmarked;
                row.QuizScore = input.QuizScore;
            }
            row.Furthest = Math.Max(row.Furthest, input.Position);
            row.Completed = input.Kind == "book" ? row.Furthest == books[input.Resource].Pages :
                input.Completed || input.Kind == "lab" && row.Completed;
            row.UpdatedAtUtc = DateTime.UtcNow;
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateException) { return Results.Conflict(); }
            return Results.Ok(row);
        });
    }
}
