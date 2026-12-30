using System.Security.Claims;
using System.Text.Json;
using Academy.Api.Data;
using Academy.Api.Models;
using Academy.Api.Services;
using Academy.Api.Services.Admin;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Academy.Api.Endpoints;

internal static class Learning
{
    internal record Book(string File, int Pages);
    internal record Update(string Kind, string Resource, int Position, bool Completed, bool Bookmarked = false, int? QuizScore = null);
    /// <summary>The chapters that come with the site, both languages.</summary>
    internal static Dictionary<string, Book> Books { get; private set; } = [];
    static Guid Owner(ClaimsPrincipal p) => Guid.Parse(p.FindFirstValue(ClaimTypes.NameIdentifier)!);

    internal static void Map(RouteGroupBuilder api)
    {
        var root = Environment.GetEnvironmentVariable("ACADEMY_BOOK_ROOT") ?? "/books";
        var catalog = File.Exists($"{root}/index.json")
            ? JsonSerializer.Deserialize<Book[]>(File.ReadAllText($"{root}/index.json"), new JsonSerializerOptions(JsonSerializerDefaults.Web))!
            : [];
        var books = catalog.Where(b => b.File == Path.GetFileName(b.File) && b.File.EndsWith(".pdf") && File.Exists(Path.Combine(root, b.File)))
            .ToDictionary(b => b.File);
        Books = books;
        api.MapGet("/admin/integrations", (PlatformOptions opt) => new
        {
            google = opt.GoogleEnabled, callback = opt.GoogleRedirectUri, error = opt.GoogleConfigurationError, books = books.Count
        }).RequireAuthorization("AdminOnly");

        api.MapGet("/textbooks/{file}", async (string file, HttpResponse response, ClaimsPrincipal p, AcademyDbContext db, SiteSettings settings, IMemoryCache cache, CancellationToken ct) =>
        {
            var admin = p.IsInRole("admin");
            response.Headers.CacheControl = "private, no-store";
            if (SiteEndpoints.DocumentId(file) is { } id)
            {
                if (!admin && !await db.SiteDocuments.AnyAsync(d => d.Id == id && d.Published, ct)) return Results.NotFound();
                // A reader asks for a PDF piece by piece.
                var bytes = await cache.GetOrCreateAsync("document:" + id, e =>
                {
                    e.SlidingExpiration = TimeSpan.FromMinutes(5);
                    return db.SiteDocuments.AsNoTracking().Where(d => d.Id == id).Select(d => d.Content).FirstOrDefaultAsync(ct);
                });
                return bytes is null ? Results.NotFound() : Results.File(bytes, "application/pdf", enableRangeProcessing: true);
            }
            // The English edition goes with the chapter.
            if (!books.ContainsKey(file) || !admin && (await SiteEndpoints.LoadAsync(db, settings, cache, ct)).Hidden.Contains(("book", file.Replace("-en.pdf", ".pdf")))) return Results.NotFound();
            return Results.File(Path.Combine(root, file), "application/pdf", enableRangeProcessing: true);
        }).RequireAuthorization();

        // Private, reviewed practice material only. Exam attempts use the separate server grader.
        api.MapGet("/practice/ccna/{part:int}/{number:int}", (int part, int number, IConfiguration config, HttpResponse response) =>
        {
            if (part is < 5 or > 11 || number is < 1 or > 108) return Results.NotFound();
            var directory = config["ACADEMY_PRACTICE_ROOT"] ?? "/practice";
            var file = new FileInfo(Path.Combine(directory, $"{part}-{number}.json"));
            if (!file.Exists || file.LinkTarget is not null || file.Length is <= 0 or > 3500000) return Results.NotFound();
            response.Headers.CacheControl = "private, no-store";
            response.Headers["X-Content-Type-Options"] = "nosniff";
            return Results.File(file.FullName, "application/json");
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
            async Task<int> PagesAsync(string file) =>
                books.TryGetValue(file, out var b) ? b.Pages : SiteEndpoints.DocumentId(file) is { } id ? await db.SiteDocuments.Where(d => d.Id == id && d.Published).Select(d => d.Pages).FirstOrDefaultAsync() : 0;
            if (input.Kind is not ("book" or "lab" or "lesson" or "question") ||
                input.Resource is not { Length: > 0 and <= 256 } || input.Resource.Any(char.IsControl) ||
                input.QuizScore is < 0 or > 100 ||
                input.Position is < 1 or > 10000 ||
                input.Kind == "book" && await PagesAsync(input.Resource) is var last && input.Position > last)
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
            row.Completed = input.Kind == "book" ? row.Furthest == await PagesAsync(input.Resource) :
                input.Completed || input.Kind == "lab" && row.Completed;
            row.UpdatedAtUtc = DateTime.UtcNow;
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateException) { return Results.Conflict(); }
            return Results.Ok(row);
        });
    }
}
