using System.Security.Claims;
using System.Text.Json;
using Academy.Api.Data;
using Academy.Api.Models;
using Academy.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace Academy.Api.Endpoints;

/// <summary>
/// "My Lab": labs a learner builds and runs privately, with restorable versions and an activity
/// history. Every query is scoped to the caller's user id; another user's lab id answers 404.
/// The server stores the lab definition as opaque JSON after a structural check — it never
/// executes it; the browser engine rebuilds the topology from it.
/// </summary>
public static class MyLabEndpoints
{
    public const int MaxLabsPerUser = 200;
    public const int MaxVersionsPerLab = 50;
    public const int MaxActivitiesPerLab = 300;
    /// <summary>As much as the app lets a lab grow to (MAX_IMPORT_BYTES in packages/contracts).</summary>
    public const int MaxDefinitionBytes = 16 * 1024 * 1024;
    /// <summary>Older versions of a lab go once all of them together are larger than this. The newest always stays.</summary>
    public const long MaxVersionCharsPerLab = 64L * 1024 * 1024;
    /// <summary>All labs of an account together. Only asked when a large lab is saved: small ones cannot reach it.</summary>
    public const long MaxCharsPerUser = 300L * 1024 * 1024;
    private const int LargeLab = 1024 * 1024;

    private static readonly HashSet<string> ActivityKinds = new(StringComparer.Ordinal)
    {
        "created", "opened", "saved", "version", "restored", "graded", "imported", "duplicated", "renamed",
    };

    /// <summary>Checks the JSON is a lab definition with a topology, and counts its devices and links.</summary>
    internal static (bool Ok, string? Error, int Devices, int Links) Inspect(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return (false, "Thiếu nội dung lab.", 0, 0);
        if (System.Text.Encoding.UTF8.GetByteCount(json) > MaxDefinitionBytes) return (false, "Lab vượt quá 16 MB.", 0, 0);
        try
        {
            using var doc = JsonDocument.Parse(json, new JsonDocumentOptions { MaxDepth = 64 });
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object ||
                !root.TryGetProperty("topology", out var topo) || topo.ValueKind != JsonValueKind.Object ||
                !topo.TryGetProperty("devices", out var devices) || devices.ValueKind != JsonValueKind.Array ||
                !topo.TryGetProperty("links", out var links) || links.ValueKind != JsonValueKind.Array)
            {
                return (false, "Định dạng lab không hợp lệ (thiếu topology.devices / topology.links).", 0, 0);
            }
            if (devices.GetArrayLength() > 300) return (false, "Lab tối đa 300 thiết bị.", 0, 0);
            return (true, null, devices.GetArrayLength(), links.GetArrayLength());
        }
        catch (JsonException)
        {
            return (false, "Nội dung lab không phải JSON hợp lệ.", 0, 0);
        }
    }

    private static string Clean(string? text, int max)
    {
        var t = ContentSanitizer.SanitizeText(text ?? string.Empty).Trim();
        return t.Length > max ? t[..max] : t;
    }

    private static UserLabDetailDto Detail(UserLab l) =>
        new(l.Id, l.Title, l.Description, l.Tags, l.DefinitionJson, l.DeviceCount, l.LinkCount, l.Revision, l.CreatedAtUtc, l.UpdatedAtUtc, l.LastOpenedAtUtc);

    private static async Task<UserLab?> OwnedAsync(AcademyDbContext db, ClaimsPrincipal p, Guid id, CancellationToken ct)
    {
        var uid = AccountEndpoints.UserId(p);
        if (uid is null) return null;
        return await db.UserLabs.FirstOrDefaultAsync(l => l.Id == id && l.OwnerUserId == uid, ct);
    }

    private static async Task LogAsync(AcademyDbContext db, Guid labId, string kind, string summary, CancellationToken ct)
    {
        db.UserLabActivities.Add(new UserLabActivity { UserLabId = labId, Kind = kind, Summary = Clean(summary, 400) });
        await db.SaveChangesAsync(ct);
        var count = await db.UserLabActivities.CountAsync(a => a.UserLabId == labId, ct);
        if (count > MaxActivitiesPerLab)
        {
            var stale = await db.UserLabActivities.Where(a => a.UserLabId == labId)
                .OrderBy(a => a.CreatedAtUtc).Take(count - MaxActivitiesPerLab).ToListAsync(ct);
            db.UserLabActivities.RemoveRange(stale);
            await db.SaveChangesAsync(ct);
        }
    }

    private static async Task AddVersionAsync(AcademyDbContext db, UserLab lab, string note, CancellationToken ct)
    {
        lab.Revision++;
        db.UserLabVersions.Add(new UserLabVersion
        {
            UserLabId = lab.Id,
            Revision = lab.Revision,
            Note = Clean(string.IsNullOrWhiteSpace(note) ? $"Phiên bản {lab.Revision}" : note, 200),
            DefinitionJson = lab.DefinitionJson,
            DeviceCount = lab.DeviceCount,
            LinkCount = lab.LinkCount,
        });
        await db.SaveChangesAsync(ct);
        // Only their sizes are read: the versions themselves can be megabytes each.
        var kept = await db.UserLabVersions.Where(v => v.UserLabId == lab.Id).OrderByDescending(v => v.Revision)
            .Select(v => new { v.Id, Size = (long)v.DefinitionJson.Length }).ToListAsync(ct);
        long total = 0;
        var stale = kept.Where((v, i) => (total += v.Size) > MaxVersionCharsPerLab && i > 0 || i >= MaxVersionsPerLab).ToList();
        if (stale.Count > 0)
        {
            foreach (var v in stale) db.UserLabVersions.Remove(new UserLabVersion { Id = v.Id });
            await db.SaveChangesAsync(ct);
        }
    }

    /// <summary>Whether an account has room for a lab of this size, next to its other labs.</summary>
    private static async Task<bool> HasRoomAsync(AcademyDbContext db, Guid owner, Guid? except, int size, CancellationToken ct)
    {
        if (size <= LargeLab) return true;
        var used = await db.UserLabs.Where(l => l.OwnerUserId == owner && l.Id != except).SumAsync(l => (long)l.DefinitionJson.Length, ct);
        return used + size <= MaxCharsPerUser;
    }

    private static IResult NoRoom() => Results.BadRequest(new { message = "Tài khoản đã hết 300 MB chỗ lưu lab. Hãy xóa bớt lab hoặc tệp lớn." });

    public static void MapMyLabEndpoints(this RouteGroupBuilder api)
    {
        var g = api.MapGroup("/my-labs").RequireAuthorization();

        g.MapGet("", async (ClaimsPrincipal p, AcademyDbContext db, CancellationToken ct) =>
        {
            var uid = AccountEndpoints.UserId(p);
            if (uid is null) return Results.Unauthorized();
            // Without the labs themselves: a list of them would be megabytes for nothing.
            var labs = await db.UserLabs.Where(l => l.OwnerUserId == uid).AsNoTracking()
                .OrderByDescending(l => l.UpdatedAtUtc)
                .Select(l => new UserLabSummaryDto(l.Id, l.Title, l.Description, l.Tags, l.DeviceCount, l.LinkCount, l.Revision, l.CreatedAtUtc, l.UpdatedAtUtc, l.LastOpenedAtUtc))
                .ToListAsync(ct);
            return Results.Ok(labs);
        });

        g.MapPost("", async (CreateUserLabRequest req, ClaimsPrincipal p, AcademyDbContext db, CancellationToken ct) =>
        {
            var uid = AccountEndpoints.UserId(p);
            if (uid is null) return Results.Unauthorized();
            var check = Inspect(req.DefinitionJson);
            if (!check.Ok) return Results.BadRequest(new { message = check.Error });
            var title = Clean(req.Title, 160);
            if (title.Length == 0) return Results.BadRequest(new { message = "Tên lab không được để trống." });
            if (await db.UserLabs.CountAsync(l => l.OwnerUserId == uid, ct) >= MaxLabsPerUser)
                return Results.BadRequest(new { message = $"Mỗi tài khoản tối đa {MaxLabsPerUser} lab." });
            if (!await HasRoomAsync(db, uid.Value, null, req.DefinitionJson.Length, ct)) return NoRoom();

            var lab = new UserLab
            {
                OwnerUserId = uid.Value,
                Title = title,
                Description = Clean(req.Description, 2000),
                Tags = Clean(req.Tags, 400),
                DefinitionJson = req.DefinitionJson,
                DeviceCount = check.Devices,
                LinkCount = check.Links,
            };
            db.UserLabs.Add(lab);
            await db.SaveChangesAsync(ct);
            await AddVersionAsync(db, lab, "Tạo lab", ct);
            await LogAsync(db, lab.Id, "created", $"Tạo lab \"{lab.Title}\" ({lab.DeviceCount} thiết bị, {lab.LinkCount} kết nối).", ct);
            return Results.Created($"/api/v1/my-labs/{lab.Id}", Detail(lab));
        });

        g.MapGet("/{id:guid}", async (Guid id, ClaimsPrincipal p, AcademyDbContext db, CancellationToken ct) =>
        {
            var lab = await OwnedAsync(db, p, id, ct);
            return lab is null ? Results.NotFound() : Results.Ok(Detail(lab));
        });

        g.MapPut("/{id:guid}", async (Guid id, UpdateUserLabRequest req, ClaimsPrincipal p, AcademyDbContext db, CancellationToken ct, bool echo = true) =>
        {
            var lab = await OwnedAsync(db, p, id, ct);
            if (lab is null) return Results.NotFound();
            var renamed = false;
            if (req.Title is not null)
            {
                var title = Clean(req.Title, 160);
                if (title.Length == 0) return Results.BadRequest(new { message = "Tên lab không được để trống." });
                renamed = title != lab.Title;
                lab.Title = title;
            }
            if (req.Description is not null) lab.Description = Clean(req.Description, 2000);
            if (req.Tags is not null) lab.Tags = Clean(req.Tags, 400);
            if (req.DefinitionJson is not null)
            {
                var check = Inspect(req.DefinitionJson);
                if (!check.Ok) return Results.BadRequest(new { message = check.Error });
                if (!await HasRoomAsync(db, lab.OwnerUserId, lab.Id, req.DefinitionJson.Length, ct)) return NoRoom();
                lab.DefinitionJson = req.DefinitionJson;
                lab.DeviceCount = check.Devices;
                lab.LinkCount = check.Links;
            }
            lab.UpdatedAtUtc = DateTime.UtcNow;
            await db.SaveChangesAsync(ct);
            if (req.CreateVersion)
            {
                await AddVersionAsync(db, lab, req.Note ?? string.Empty, ct);
                await LogAsync(db, lab.Id, "version", $"Lưu phiên bản {lab.Revision}{(string.IsNullOrWhiteSpace(req.Note) ? "" : $": {req.Note}")}.", ct);
            }
            else if (renamed)
            {
                await LogAsync(db, lab.Id, "renamed", $"Đổi tên thành \"{lab.Title}\".", ct);
            }
            // Who saves a lab every few seconds has it already.
            return Results.Ok(echo ? Detail(lab) : Detail(lab) with { DefinitionJson = string.Empty });
        });

        g.MapDelete("/{id:guid}", async (Guid id, ClaimsPrincipal p, AcademyDbContext db, CancellationToken ct) =>
        {
            var lab = await OwnedAsync(db, p, id, ct);
            if (lab is null) return Results.NotFound();
            db.UserLabVersions.RemoveRange(db.UserLabVersions.Where(v => v.UserLabId == id));
            db.UserLabActivities.RemoveRange(db.UserLabActivities.Where(a => a.UserLabId == id));
            db.UserLabs.Remove(lab);
            await db.SaveChangesAsync(ct);
            return Results.NoContent();
        });

        g.MapPost("/{id:guid}/duplicate", async (Guid id, ClaimsPrincipal p, AcademyDbContext db, CancellationToken ct) =>
        {
            var lab = await OwnedAsync(db, p, id, ct);
            if (lab is null) return Results.NotFound();
            if (await db.UserLabs.CountAsync(l => l.OwnerUserId == lab.OwnerUserId, ct) >= MaxLabsPerUser)
                return Results.BadRequest(new { message = $"Mỗi tài khoản tối đa {MaxLabsPerUser} lab." });
            if (!await HasRoomAsync(db, lab.OwnerUserId, null, lab.DefinitionJson.Length, ct)) return NoRoom();
            var copy = new UserLab
            {
                OwnerUserId = lab.OwnerUserId,
                Title = Clean($"{lab.Title} (bản sao)", 160),
                Description = lab.Description,
                Tags = lab.Tags,
                DefinitionJson = lab.DefinitionJson,
                DeviceCount = lab.DeviceCount,
                LinkCount = lab.LinkCount,
            };
            db.UserLabs.Add(copy);
            await db.SaveChangesAsync(ct);
            await AddVersionAsync(db, copy, "Nhân bản", ct);
            await LogAsync(db, copy.Id, "duplicated", $"Nhân bản từ \"{lab.Title}\".", ct);
            return Results.Created($"/api/v1/my-labs/{copy.Id}", Detail(copy));
        });

        g.MapGet("/{id:guid}/versions", async (Guid id, ClaimsPrincipal p, AcademyDbContext db, CancellationToken ct) =>
        {
            var lab = await OwnedAsync(db, p, id, ct);
            if (lab is null) return Results.NotFound();
            var versions = await db.UserLabVersions.Where(v => v.UserLabId == id).AsNoTracking()
                .OrderByDescending(v => v.Revision)
                .Select(v => new UserLabVersionDto(v.Revision, v.Note, v.DeviceCount, v.LinkCount, v.CreatedAtUtc))
                .ToListAsync(ct);
            return Results.Ok(versions);
        });

        g.MapGet("/{id:guid}/versions/{revision:int}", async (Guid id, int revision, ClaimsPrincipal p, AcademyDbContext db, CancellationToken ct) =>
        {
            var lab = await OwnedAsync(db, p, id, ct);
            if (lab is null) return Results.NotFound();
            var v = await db.UserLabVersions.AsNoTracking().FirstOrDefaultAsync(x => x.UserLabId == id && x.Revision == revision, ct);
            return v is null ? Results.NotFound() : Results.Ok(new { v.Revision, v.Note, v.DefinitionJson, v.CreatedAtUtc });
        });

        g.MapPost("/{id:guid}/versions/{revision:int}/restore", async (Guid id, int revision, ClaimsPrincipal p, AcademyDbContext db, CancellationToken ct) =>
        {
            var lab = await OwnedAsync(db, p, id, ct);
            if (lab is null) return Results.NotFound();
            var v = await db.UserLabVersions.AsNoTracking().FirstOrDefaultAsync(x => x.UserLabId == id && x.Revision == revision, ct);
            if (v is null) return Results.NotFound();
            lab.DefinitionJson = v.DefinitionJson;
            lab.DeviceCount = v.DeviceCount;
            lab.LinkCount = v.LinkCount;
            lab.UpdatedAtUtc = DateTime.UtcNow;
            await db.SaveChangesAsync(ct);
            await AddVersionAsync(db, lab, $"Khôi phục từ phiên bản {revision}", ct);
            await LogAsync(db, lab.Id, "restored", $"Khôi phục phiên bản {revision}.", ct);
            return Results.Ok(Detail(lab));
        });

        g.MapGet("/{id:guid}/activity", async (Guid id, ClaimsPrincipal p, AcademyDbContext db, CancellationToken ct) =>
        {
            var lab = await OwnedAsync(db, p, id, ct);
            if (lab is null) return Results.NotFound();
            var items = await db.UserLabActivities.Where(a => a.UserLabId == id).AsNoTracking()
                .OrderByDescending(a => a.CreatedAtUtc).Take(200)
                .Select(a => new UserLabActivityDto(a.Kind, a.Summary, a.CreatedAtUtc))
                .ToListAsync(ct);
            return Results.Ok(items);
        });

        g.MapPost("/{id:guid}/activity", async (Guid id, AddUserLabActivityRequest req, ClaimsPrincipal p, AcademyDbContext db, CancellationToken ct) =>
        {
            var lab = await OwnedAsync(db, p, id, ct);
            if (lab is null) return Results.NotFound();
            if (!ActivityKinds.Contains(req.Kind)) return Results.BadRequest(new { message = "Loại hoạt động không hợp lệ." });
            if (req.Kind == "opened")
            {
                lab.LastOpenedAtUtc = DateTime.UtcNow;
                await db.SaveChangesAsync(ct);
            }
            await LogAsync(db, lab.Id, req.Kind, req.Summary ?? req.Kind, ct);
            return Results.NoContent();
        });
    }
}
