using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Academy.Api.Data;
using Academy.Api.Models;
using Academy.Api.Services.Admin;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Academy.Api.Endpoints;

/// <summary>What the pages ask for by themselves: the content administrators manage, and the count of a visit.</summary>
public static partial class SiteEndpoints
{
    private const string CacheKey = "site-content";
    internal sealed record Content(byte[] Body, string Tag, IReadOnlySet<(string Kind, string Key)> Hidden);
    internal sealed record VisitInput(string? View, string? From, string? Visitor, bool Phone, string? Language);

    [GeneratedRegex("^[a-z0-9][a-z0-9/-]{0,79}$")] private static partial Regex ViewName();
    [GeneratedRegex("^[a-z0-9-]+(\\.[a-z0-9-]+)+$")] private static partial Regex HostName();
    [GeneratedRegex("^[0-9a-f-]{16,64}$")] private static partial Regex VisitorId();

    internal static void Changed(IMemoryCache cache) => cache.Remove(CacheKey);

    internal static async Task<Content> LoadAsync(AcademyDbContext db, SiteSettings settings, IMemoryCache cache, CancellationToken ct)
    {
        if (cache.TryGetValue<Content>(CacheKey, out var known)) return known!;
        var labs = await db.SiteLabs.AsNoTracking().Where(l => l.Published).OrderByDescending(l => l.CreatedAtUtc).Select(l => l.DefinitionJson).ToListAsync(ct);
        var changes = await db.ContentChanges.AsNoTracking().ToListAsync(ct);
        var documents = await db.SiteDocuments.AsNoTracking().Where(d => d.Published).OrderBy(d => d.TitleVi)
            .Select(d => new { d.Id, d.TitleVi, d.TitleEn, d.Term, d.Pages }).ToListAsync(ct);
        var questions = await db.Questions.AsNoTracking().Where(q => q.InPractice && q.Status == "published").OrderBy(q => q.ExternalId).ToListAsync(ct);
        using var buffer = new MemoryStream();
        using (var json = new Utf8JsonWriter(buffer))
        {
            json.WriteStartObject();
            json.WriteStartArray("labs");
            foreach (var lab in labs) json.WriteRawValue(lab);
            json.WriteEndArray();
            json.WritePropertyName("hidden");
            JsonSerializer.Serialize(json, changes.Where(c => c.Hidden).GroupBy(c => c.Kind).ToDictionary(g => g.Key, g => g.Select(c => c.Key).Order().ToArray()));
            json.WritePropertyName("titles");
            JsonSerializer.Serialize(json, changes.Where(c => c.TitleVi != "" || c.TitleEn != "").ToDictionary(c => c.Key, c => new { vi = c.TitleVi, en = c.TitleEn }));
            json.WritePropertyName("documents");
            JsonSerializer.Serialize(json, documents.Select(d => new { file = DocumentFile(d.Id), vi = d.TitleVi, en = d.TitleEn, term = d.Term, pages = d.Pages }));
            json.WritePropertyName("questions");
            JsonSerializer.Serialize(json, questions.Select(q => new
            {
                externalId = q.ExternalId, type = q.Type, language = q.Language, domainTag = q.DomainTag, difficulty = q.Difficulty, stem = q.Stem, cliExhibit = q.CliExhibit,
                choices = JsonSerializer.Deserialize<JsonElement>(q.ChoicesJson).EnumerateArray().Select(c => new { id = Part(c, "Id"), text = Part(c, "Text") }),
                correctChoiceIds = JsonSerializer.Deserialize<string[]>(q.CorrectChoiceIdsJson), explanation = q.Explanation, rightsStatus = q.RightsStatus,
            }));
            json.WriteString("analytics", settings.Get("GA4_MEASUREMENT_ID"));
            json.WriteEndObject();
        }
        var body = buffer.ToArray();
        var content = new Content(body, "\"" + Convert.ToHexString(SHA256.HashData(body))[..24] + "\"", changes.Where(c => c.Hidden).Select(c => (c.Kind, c.Key)).ToHashSet());
        cache.Set(CacheKey, content, TimeSpan.FromMinutes(5));
        return content;
    }

    private static string? Part(JsonElement choice, string name) =>
        choice.TryGetProperty(name, out var v) || choice.TryGetProperty(name.ToLowerInvariant(), out v) ? v.GetString() : null;

    internal static string DocumentFile(Guid id) => $"doc-{id:N}.pdf";
    internal static Guid? DocumentId(string file) =>
        file.StartsWith("doc-", StringComparison.Ordinal) && file.EndsWith(".pdf", StringComparison.Ordinal) && Guid.TryParseExact(file[4..^4], "N", out var id) ? id : null;

    public static void MapSiteEndpoints(this RouteGroupBuilder api)
    {
        api.MapGet("/content", async (HttpContext http, AcademyDbContext db, SiteSettings settings, IMemoryCache cache, CancellationToken ct) =>
        {
            var content = await LoadAsync(db, settings, cache, ct);
            http.Response.Headers.CacheControl = "no-cache";
            http.Response.Headers.ETag = content.Tag;
            // nginx marks the tag as weak when it compresses the answer.
            return http.Request.Headers.IfNoneMatch.ToString().Contains(content.Tag, StringComparison.Ordinal)
                ? Results.StatusCode(StatusCodes.Status304NotModified) : Results.Bytes(content.Body, "application/json");
        }).RequireRateLimiting("page");

        api.MapPost("/visits", (VisitInput visit, Traffic traffic) =>
        {
            if (visit.View is null || !ViewName().IsMatch(visit.View) || visit.Visitor is null || !VisitorId().IsMatch(visit.Visitor)) return Results.BadRequest();
            var from = visit.From?.ToLowerInvariant() is { Length: <= 100 } host && HostName().IsMatch(host) ? host : null;
            traffic.Visit(visit.Visitor, visit.View, from, visit.Phone, visit.Language == "en" ? "en" : "vi");
            return Results.NoContent();
        }).RequireRateLimiting("page").WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(2048));

        // nginx sends /google….html here (deploy/nginx.conf): the file with which Search Console checks the owner.
        api.MapGet("/site-verification/{file}", (string file, SiteSettings settings) =>
            file.Length > 0 && file == settings.Get("GSC_VERIFICATION_FILE") ? Results.Text("google-site-verification: " + file, "text/html") : Results.NotFound())
            .RequireRateLimiting("page");
    }
}
