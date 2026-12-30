using System.Security.Claims;
using System.Text.Json;
using System.Text.RegularExpressions;
using Academy.Api.Data;
using Academy.Api.Models;
using Academy.Api.Services;
using Academy.Api.Services.Admin;
using Academy.Api.Services.Ai;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Academy.Api.Endpoints;

/// <summary>The admin page: people, content, settings and numbers. Every change is written to the audit log.</summary>
public static partial class AdminEndpoints
{
    internal sealed record UserInput(string? Email, string? DisplayName, string? Role, bool? IsActive, bool SetAiLimit, int? AiDailyLimit);
    internal sealed record PasswordInput(string? Password);
    internal sealed record LabInput(JsonElement Definition, bool Published, int Revision);
    internal sealed record LearnerLabInput(string? Title, string? Description);
    internal sealed record ChangeInput(bool Hidden, string? TitleVi, string? TitleEn);
    internal sealed record DocumentInput(string? TitleVi, string? TitleEn, int Term, bool Published);

    private static readonly string[] Roles = ["learner", "instructor", "editor", "admin"];
    private const int PageSize = 25;
    private const int MostLabBytes = 2 * 1024 * 1024;
    private const int MostDocumentBytes = 25 * 1024 * 1024;

    [GeneratedRegex("^adm-[a-z0-9-]{1,80}$")] private static partial Regex LabId();
    [GeneratedRegex(@"^[\w.-]{1,128}$")] private static partial Regex ContentKey();

    private static string Clean(string? text, int max)
    {
        var t = ContentSanitizer.SanitizeText(text ?? "");
        return t.Length > max ? t[..max] : t;
    }

    private static IResult Bad(string vi, string en, HttpContext http) =>
        Results.BadRequest(new { message = http.Request.Headers.AcceptLanguage.ToString().StartsWith("en", StringComparison.OrdinalIgnoreCase) ? en : vi });

    private static void Audit(AcademyDbContext db, ClaimsPrincipal actor, string action, string type, string id, string summary) =>
        db.AuditEvents.Add(new AuditEvent
        {
            ActorEmail = actor.FindFirstValue(ClaimTypes.Email) ?? "unknown", Action = action, EntityType = type,
            EntityId = id.Length > 96 ? id[..96] : id, Summary = summary.Length > 380 ? summary[..380] : summary,
        });

    public static void MapAdminEndpoints(this RouteGroupBuilder api)
    {
        var admin = api.MapGroup("/admin").RequireAuthorization("AdminOnly");
        MapNumbers(admin);
        MapUsers(admin);
        MapContent(admin);
        MapSettings(admin);
    }

    // ------------------------------------------------------------------ numbers
    private static void MapNumbers(RouteGroupBuilder admin)
    {
        admin.MapGet("/analytics", async (AcademyDbContext db) =>
        {
            var week = DateTime.UtcNow.AddDays(-7);
            var signIns = await db.AuditEvents
                .Where(a => a.CreatedAtUtc >= week && (a.Action == "AUTH_LOGIN_GOOGLE" || a.Action == "AUTH_LOGIN"))
                .GroupBy(a => a.Action).Select(g => new { g.Key, Count = g.Count() })
                .ToDictionaryAsync(g => g.Key, g => g.Count);
            var submitted = db.ExamAttempts.Where(e => e.Status == "submitted");
            return Results.Ok(new
            {
                googleSignIns = signIns.GetValueOrDefault("AUTH_LOGIN_GOOGLE"),
                passwordSignIns = signIns.GetValueOrDefault("AUTH_LOGIN"),
                totalUsers = await db.Users.CountAsync(),
                newUsers = await db.Users.CountAsync(u => u.CreatedAtUtc >= week),
                recentUsers = await db.Users.CountAsync(u => u.LastLoginAtUtc >= week),
                totalQuestions = await db.Questions.CountAsync(),
                pendingImportsCount = await db.Questions.CountAsync(q => q.Status == "needs_review"),
                siteLabs = await db.SiteLabs.CountAsync(),
                learnerLabs = await db.UserLabs.CountAsync(),
                examAttemptsCount = await db.ExamAttempts.CountAsync(),
                avgExamScaledScore = Math.Round(await submitted.AnyAsync() ? await submitted.AverageAsync(e => (double)e.ScaledScore) : 0, 1),
            });
        });

        admin.MapGet("/audit", async (AcademyDbContext db, string? q, string? action, int? page) =>
        {
            var rows = db.AuditEvents.AsNoTracking();
            if (!string.IsNullOrEmpty(action)) rows = rows.Where(a => a.Action == action);
            if (q?.Trim().ToLowerInvariant() is { Length: > 0 } find)
                rows = rows.Where(a => a.ActorEmail.ToLower().Contains(find) || a.Action.ToLower().Contains(find) || a.Summary.ToLower().Contains(find));
            var total = await rows.CountAsync();
            return Results.Ok(new { total, items = await rows.OrderByDescending(a => a.CreatedAtUtc).Skip(Skip(page)).Take(PageSize).ToListAsync() });
        });

        admin.MapGet("/traffic", async (AcademyDbContext db, Traffic traffic, int? days, CancellationToken ct) =>
        {
            await traffic.FlushAsync(ct);
            var length = Math.Clamp(days ?? 7, 1, 400);
            var first = Traffic.Today.AddDays(1 - length);
            var rows = await db.DailyCounts.AsNoTracking().Where(c => c.Day >= first).ToListAsync(ct);
            long Sum(string kind, DateOnly? day = null) => rows.Where(r => r.Kind == kind && (day is null || r.Day == day)).Sum(r => r.Count);
            object[] Top(string kind, int take = 10) => [.. rows.Where(r => r.Kind == kind).GroupBy(r => r.Key).Select(g => new { key = g.Key, count = g.Sum(r => r.Count) }).OrderByDescending(r => r.count).Take(take)];
            long Of(string kind, string key, DateOnly day) => rows.Where(r => r.Kind == kind && r.Key == key && r.Day == day).Sum(r => r.Count);
            return Results.Ok(new
            {
                activeNow = traffic.ActiveNow(),
                totals = new { visitors = Sum("visitor"), views = Sum("view"), requests = Sum("request"), bytes = Sum("bytes") },
                days = Enumerable.Range(0, length).Select(first.AddDays).Select(d => new
                {
                    day = d, visitors = Sum("visitor", d), views = Sum("view", d), requests = Sum("request", d),
                    refused = Of("request", "403", d), limited = Of("request", "429", d), failed = Of("request", "5xx", d), provider = Sum("provider", d),
                    questions = Of("nori", "asked", d), ownKey = Of("nori", "own key", d), inputTokens = Of("nori", "input tokens", d), outputTokens = Of("nori", "output tokens", d),
                }),
                views = Top("view", 15), from = Top("from"), devices = Top("device"), languages = Top("language"), requests = Top("request"), nori = Top("nori"), providers = Top("provider"),
            });
        });

        admin.MapGet("/google/analytics", async (GoogleReports google, int? days, bool? fresh, CancellationToken ct) =>
            Results.Ok(await google.AnalyticsAsync(Math.Clamp(days ?? 28, 1, 365), fresh == true, ct)));
        admin.MapGet("/google/search", async (GoogleReports google, int? days, bool? fresh, CancellationToken ct) =>
            Results.Ok(await google.SearchAsync(Math.Clamp(days ?? 28, 1, 365), fresh == true, ct)));

        admin.MapGet("/attempts", async (AcademyDbContext db, string? q, int? page) =>
        {
            var rows = from a in db.ExamAttempts.AsNoTracking() join u in db.Users on a.OwnerUserId equals u.Id into owners from u in owners.DefaultIfEmpty() select new { a, email = u == null ? "" : u.Email };
            if (q?.Trim().ToLowerInvariant() is { Length: > 0 } find) rows = rows.Where(r => r.email.ToLower().Contains(find) || r.a.TemplateId.ToLower().Contains(find) || r.a.PaperTitle != null && r.a.PaperTitle.ToLower().Contains(find));
            var total = await rows.CountAsync();
            return Results.Ok(new { total, items = await rows.OrderByDescending(r => r.a.StartedAtUtc).Skip(Skip(page)).Take(PageSize)
                .Select(r => new { r.a.Id, r.email, title = r.a.PaperTitle ?? r.a.TemplateId, r.a.Status, r.a.StartedAtUtc, r.a.SubmittedAtUtc, r.a.EarnedScore, r.a.MaxScore, r.a.ScaledScore, r.a.Passed }).ToListAsync() });
        });
        admin.MapDelete("/attempts/{id:guid}", async (Guid id, AcademyDbContext db, ClaimsPrincipal actor) =>
        {
            var row = await db.ExamAttempts.FindAsync(id);
            if (row is null) return Results.NotFound();
            db.ExamAttempts.Remove(row);
            Audit(db, actor, "ATTEMPT_DELETED", "ExamAttempt", id.ToString(), $"{row.PaperTitle ?? row.TemplateId}: {row.Status}, {row.ScaledScore}");
            await db.SaveChangesAsync();
            return Results.NoContent();
        });
    }

    private static int Skip(int? page) => (Math.Clamp(page ?? 1, 1, 100_000) - 1) * PageSize;

    // ------------------------------------------------------------------ people
    private static void MapUsers(RouteGroupBuilder admin)
    {
        admin.MapGet("/users", async (AcademyDbContext db, string? q, string? role, bool? google, int? page) =>
        {
            var rows = db.Users.AsNoTracking();
            if (q?.Trim().ToLowerInvariant() is { Length: > 0 } find) rows = rows.Where(u => u.Email.Contains(find) || u.DisplayName.ToLower().Contains(find));
            if (google is { } linked) rows = rows.Where(u => (u.GoogleSubject != null) == linked);
            if (role == "locked") rows = rows.Where(u => !u.IsActive);
            else if (!string.IsNullOrEmpty(role)) rows = rows.Where(u => u.Role == role);
            var week = DateTime.UtcNow.AddDays(-7);
            var summary = await rows.GroupBy(u => 1).Select(g => new
            {
                total = g.Count(), linked = g.Count(u => u.GoogleSubject != null),
                recent = g.Count(u => u.LastLoginAtUtc >= week), locked = g.Count(u => !u.IsActive),
            }).SingleOrDefaultAsync() ?? new { total = 0, linked = 0, recent = 0, locked = 0 };
            var items = await rows.OrderByDescending(u => u.CreatedAtUtc).ThenBy(u => u.Id).Skip(Skip(page)).Take(PageSize)
                .Select(u => new { u.Id, u.Email, u.DisplayName, u.Role, u.IsActive, u.AiDailyLimit, u.CreatedAtUtc, u.LastLoginAtUtc, google = u.GoogleSubject != null,
                    // Email can change. A Google link alone does not establish the method of the last login.
                    lastSignIn = db.AuditEvents.Where(a => a.EntityType == "User" && a.EntityId == u.Id.ToString()
                            && (a.Action == "AUTH_LOGIN" || a.Action == "AUTH_LOGIN_GOOGLE"))
                        .OrderByDescending(a => a.CreatedAtUtc).Select(a => a.Action).FirstOrDefault(),
                    labs = db.UserLabs.Count(l => l.OwnerUserId == u.Id), attempts = db.ExamAttempts.Count(a => a.OwnerUserId == u.Id) })
                .ToListAsync();
            var day = NoriQuota.Today(DateTimeOffset.UtcNow);
            var subjects = items.Select(u => NoriQuota.Person(u.Id)).ToList();
            var used = await db.AiDailyUsage.AsNoTracking().Where(a => a.Day == day && subjects.Contains(a.Subject)).ToDictionaryAsync(a => a.Subject, a => a.Count);
            return Results.Ok(new { summary.total, summary, items = items.Select(u => new { u.Id, u.Email, u.DisplayName, u.Role, u.IsActive, u.AiDailyLimit, u.CreatedAtUtc, u.LastLoginAtUtc, u.google, u.lastSignIn, u.labs, u.attempts, aiUsed = used.GetValueOrDefault(NoriQuota.Person(u.Id)) }) });
        });

        admin.MapPost("/users", async (AdminCreateUserRequest req, ClaimsPrincipal actor, AcademyDbContext db, IPasswordHasher<AcademyUser> hasher, HttpContext http) =>
        {
            var email = (req.Email ?? "").Trim().ToLowerInvariant();
            var role = (req.Role ?? "").Trim().ToLowerInvariant();
            var name = Clean(req.DisplayName, 120);
            if (!Roles.Contains(role)) return Results.BadRequest(new { message = "Invalid role." });
            if (!AccountEndpoints.MailAddressValid(email) || email.Length > 160 || name.Length < 2) return Bad("Kiểm tra email và họ tên.", "Check the email and the name.", http);
            if (PasswordPolicy.Validate(req.Password) is { } wrong) return Results.BadRequest(new { message = wrong });
            if (await db.Users.AnyAsync(u => u.Email == email)) return Results.Conflict(new { message = "Email này đã được đăng ký." });
            var user = new AcademyUser { Email = email, DisplayName = name, Role = role };
            user.PasswordHash = hasher.HashPassword(user, req.Password);
            db.Users.Add(user);
            Audit(db, actor, "USER_CREATED", "User", user.Id.ToString(), $"{user.Email} ({user.Role})");
            await db.SaveChangesAsync();
            return Results.Created($"/api/v1/admin/users/{user.Id}", new AdminUserDto(user.Id, user.Email, user.DisplayName, user.Role, user.CreatedAtUtc));
        });

        admin.MapPut("/users/{id:guid}/role", (Guid id, UpdateUserRoleRequest req, ClaimsPrincipal actor, AcademyDbContext db, HttpContext http) =>
            ChangeUserAsync(id, new(null, null, req.Role, null, false, null), actor, db, http));
        admin.MapPut("/users/{id:guid}", ChangeUserAsync);

        admin.MapPost("/users/{id:guid}/password", async (Guid id, PasswordInput req, ClaimsPrincipal actor, AcademyDbContext db, IPasswordHasher<AcademyUser> hasher) =>
        {
            if (PasswordPolicy.Validate(req.Password) is { } wrong) return Results.BadRequest(new { message = wrong });
            var user = await db.Users.FindAsync(id);
            if (user is null) return Results.NotFound();
            user.PasswordHash = hasher.HashPassword(user, req.Password!);
            user.SecurityStamp = Guid.NewGuid();
            Audit(db, actor, "USER_PASSWORD_SET", "User", id.ToString(), user.Email);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        admin.MapPost("/users/{id:guid}/sign-out", async (Guid id, ClaimsPrincipal actor, AcademyDbContext db) =>
        {
            var user = await db.Users.FindAsync(id);
            if (user is null) return Results.NotFound();
            user.SecurityStamp = Guid.NewGuid();
            Audit(db, actor, "USER_SIGNED_OUT", "User", id.ToString(), user.Email);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        admin.MapPost("/users/{id:guid}/ai-reset", async (Guid id, ClaimsPrincipal actor, AcademyDbContext db) =>
        {
            var user = await db.Users.FindAsync(id);
            if (user is null) return Results.NotFound();
            var (day, subject) = (NoriQuota.Today(DateTimeOffset.UtcNow), NoriQuota.Person(id));
            db.AiDailyUsage.RemoveRange(await db.AiDailyUsage.Where(a => a.Subject == subject && a.Day == day).ToListAsync());
            Audit(db, actor, "USER_AI_RESET", "User", id.ToString(), user.Email);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        admin.MapDelete("/users/{id:guid}", async (Guid id, ClaimsPrincipal actor, AcademyDbContext db, HttpContext http) =>
        {
            if (AccountEndpoints.UserId(actor) == id) return Bad("Không thể xóa tài khoản đang đăng nhập.", "You cannot delete your own account.", http);
            var user = await db.Users.FindAsync(id);
            if (user is null) return Results.NotFound();
            // Everything that belongs to the person goes as well, all or nothing.
            var labs = await db.UserLabs.Where(l => l.OwnerUserId == id).Select(l => l.Id).ToListAsync();
            var subject = NoriQuota.Person(id);
            await using var tx = db.Database.IsNpgsql() ? await db.Database.BeginTransactionAsync() : null;
            async Task Drop<T>(IQueryable<T> rows) where T : class
            {
                if (db.Database.IsNpgsql()) await rows.ExecuteDeleteAsync();
                else db.Set<T>().RemoveRange(await rows.ToListAsync());
            }
            await Drop(db.UserLabVersions.Where(v => labs.Contains(v.UserLabId)));
            await Drop(db.UserLabActivities.Where(v => labs.Contains(v.UserLabId)));
            await Drop(db.UserLabs.Where(l => l.OwnerUserId == id));
            await Drop(db.ExamAttempts.Where(a => a.OwnerUserId == id));
            await Drop(db.LabSessions.Where(a => a.OwnerUserId == id));
            await Drop(db.LabSubmissions.Where(a => a.OwnerUserId == id));
            await Drop(db.UserProgress.Where(a => a.UserId == id));
            await Drop(db.StudyMarks.Where(a => a.UserId == id));
            await Drop(db.PasswordResetTokens.Where(a => a.UserId == id));
            await Drop(db.OAuthGrants.Where(a => a.UserId == id));
            await Drop(db.AiDailyUsage.Where(a => a.Subject == subject));
            db.Users.Remove(user);
            Audit(db, actor, "USER_DELETED", "User", id.ToString(), $"{user.Email}, {labs.Count} lab");
            await db.SaveChangesAsync();
            if (tx is not null) await tx.CommitAsync();
            return Results.NoContent();
        });

        admin.MapGet("/user-labs", async (AcademyDbContext db, string? q, Guid? owner, int? page) =>
        {
            var rows = from l in db.UserLabs.AsNoTracking() join u in db.Users on l.OwnerUserId equals u.Id into owners from u in owners.DefaultIfEmpty() select new { l, email = u == null ? "" : u.Email };
            if (owner is { } id) rows = rows.Where(r => r.l.OwnerUserId == id);
            if (q?.Trim().ToLowerInvariant() is { Length: > 0 } find) rows = rows.Where(r => r.email.ToLower().Contains(find) || r.l.Title.ToLower().Contains(find));
            var summary = await rows.GroupBy(r => 1).Select(g => new
            {
                total = g.Count(), owners = g.Select(r => r.l.OwnerUserId).Distinct().Count(),
                devices = g.Sum(r => r.l.DeviceCount), links = g.Sum(r => r.l.LinkCount),
            }).SingleOrDefaultAsync() ?? new { total = 0, owners = 0, devices = 0, links = 0 };
            return Results.Ok(new { summary.total, summary, items = await rows.OrderByDescending(r => r.l.UpdatedAtUtc).ThenBy(r => r.l.Id).Skip(Skip(page)).Take(PageSize)
                .Select(r => new { r.l.Id, r.email, r.l.Title, r.l.Description, r.l.DeviceCount, r.l.LinkCount, r.l.UpdatedAtUtc, size = r.l.DefinitionJson.Length }).ToListAsync() });
        });
        admin.MapGet("/user-labs/{id:guid}", async (Guid id, AcademyDbContext db, ClaimsPrincipal actor) =>
        {
            var lab = await db.UserLabs.AsNoTracking().FirstOrDefaultAsync(l => l.Id == id);
            if (lab is null) return Results.NotFound();
            // Looking into the work of a learner leaves a trace.
            Audit(db, actor, "LEARNER_LAB_READ", "UserLab", id.ToString(), lab.Title);
            await db.SaveChangesAsync();
            return Results.Ok(new { lab.Id, lab.Title, lab.Description, lab.DefinitionJson });
        });
        admin.MapPut("/user-labs/{id:guid}", async (Guid id, LearnerLabInput req, AcademyDbContext db, ClaimsPrincipal actor, HttpContext http) =>
        {
            var lab = await db.UserLabs.FindAsync(id);
            if (lab is null) return Results.NotFound();
            var title = Clean(req.Title, 160);
            if (title.Length == 0) return Bad("Nhập tên lab.", "Enter a title.", http);
            (lab.Title, lab.Description, lab.UpdatedAtUtc) = (title, Clean(req.Description, 2000), DateTime.UtcNow);
            Audit(db, actor, "LEARNER_LAB_CHANGED", "UserLab", id.ToString(), title);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });
        admin.MapDelete("/user-labs/{id:guid}", async (Guid id, AcademyDbContext db, ClaimsPrincipal actor) =>
        {
            var lab = await db.UserLabs.FindAsync(id);
            if (lab is null) return Results.NotFound();
            db.UserLabVersions.RemoveRange(db.UserLabVersions.Where(v => v.UserLabId == id));
            db.UserLabActivities.RemoveRange(db.UserLabActivities.Where(v => v.UserLabId == id));
            db.UserLabs.Remove(lab);
            Audit(db, actor, "LEARNER_LAB_DELETED", "UserLab", id.ToString(), lab.Title);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });
    }

    private static async Task<IResult> ChangeUserAsync(Guid id, UserInput req, ClaimsPrincipal actor, AcademyDbContext db, HttpContext http)
    {
        var user = await db.Users.FindAsync(id);
        if (user is null) return Results.NotFound();
        var self = AccountEndpoints.UserId(actor) == id;
        var changes = new List<string>();
        if (req.Role is not null)
        {
            var role = req.Role.Trim().ToLowerInvariant();
            if (!Roles.Contains(role)) return Results.BadRequest(new { message = "Invalid role." });
            if (self && role != "admin") return Bad("Không thể hạ quyền tài khoản đang đăng nhập.", "Cannot demote your own account.", http);
            if (role != user.Role)
            {
                changes.Add($"{user.Role} -> {role}");
                user.Role = role;
                user.SecurityStamp = Guid.NewGuid();
            }
        }
        if (req.IsActive is { } active && active != user.IsActive)
        {
            if (self) return Bad("Không thể khóa tài khoản đang đăng nhập.", "You cannot lock your own account.", http);
            user.IsActive = active;
            user.SecurityStamp = Guid.NewGuid();
            changes.Add(active ? "unlocked" : "locked");
        }
        if (req.DisplayName is not null)
        {
            var name = Clean(req.DisplayName, 120);
            if (name.Length < 2) return Bad("Họ tên cần ít nhất 2 ký tự.", "The name needs at least 2 characters.", http);
            if (name != user.DisplayName) { user.DisplayName = name; changes.Add("name"); }
        }
        if (req.Email is not null)
        {
            var email = req.Email.Trim().ToLowerInvariant();
            if (!AccountEndpoints.MailAddressValid(email) || email.Length > 160) return Bad("Email không hợp lệ.", "Invalid email.", http);
            if (email != user.Email)
            {
                if (await db.Users.AnyAsync(u => u.Email == email)) return Results.Conflict(new { message = "Email này đã được đăng ký." });
                changes.Add($"{user.Email} -> {email}");
                user.Email = email;
                user.EmailVerified = false;
                // The admin who renames themselves keeps the session; the token names the old address until the next sign-in.
                if (!self) user.SecurityStamp = Guid.NewGuid();
            }
        }
        if (req.SetAiLimit)
        {
            if (req.AiDailyLimit is < 0 or > 1000) return Bad("Số lượt từ 0 đến 1000.", "Between 0 and 1000 turns.", http);
            if (req.AiDailyLimit != user.AiDailyLimit) { user.AiDailyLimit = req.AiDailyLimit; changes.Add($"AI {req.AiDailyLimit?.ToString() ?? "default"}"); }
        }
        if (changes.Count > 0) Audit(db, actor, "USER_CHANGED", "User", id.ToString(), $"{user.Email}: {string.Join(", ", changes)}");
        await db.SaveChangesAsync();
        return Results.Ok(AccountEndpoints.ToDto(user));
    }

    // ------------------------------------------------------------------ labs, chapters, questions
    private static void MapContent(RouteGroupBuilder admin)
    {
        admin.MapGet("/labs", async (AcademyDbContext db) =>
        {
            var labs = await db.SiteLabs.AsNoTracking().OrderByDescending(l => l.UpdatedAtUtc).ToListAsync();
            return Results.Ok(labs.Select(l => new { l.Id, l.Published, l.Revision, l.AuthorEmail, l.UpdatedAtUtc, definition = JsonSerializer.Deserialize<JsonElement>(l.DefinitionJson) }));
        });
        admin.MapPut("/labs/{id}", async (string id, LabInput req, AcademyDbContext db, ClaimsPrincipal actor, IMemoryCache cache, HttpContext http) =>
        {
            if (!LabId().IsMatch(id)) return Bad("Mã lab không hợp lệ.", "Invalid lab id.", http);
            var json = req.Definition.GetRawText();
            var check = MyLabEndpoints.Inspect(json);
            if (!check.Ok) return Results.BadRequest(new { message = check.Error });
            // Every visitor loads the library, so a published lab stays small.
            if (System.Text.Encoding.UTF8.GetByteCount(json) > MostLabBytes) return Bad("Lab công khai tối đa 2 MB.", "A public lab may have 2 MB.", http);
            var d = req.Definition;
            static string? Text(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
            if (Text(d, "id") != id || Text(d, "title") is not { Length: > 0 and <= 160 } title || Text(d, "domain") is not { Length: > 0 and <= 16 } ||
                Text(d, "kind") is not ("guided" or "troubleshoot" or "challenge") || Text(d, "summary") is null || Text(d, "briefing") is null ||
                !d.TryGetProperty("difficulty", out var level) || !level.TryGetInt32(out var n) || n is < 1 or > 3 ||
                !d.TryGetProperty("objectives", out var goals) || goals.ValueKind != JsonValueKind.Array || !d.TryGetProperty("blueprint", out var print) || print.ValueKind != JsonValueKind.Array ||
                !d.TryGetProperty("solution", out var solution) || solution.ValueKind != JsonValueKind.Object)
                return Bad("Lab thiếu tên, chủ đề, loại bài, độ khó hoặc mục tiêu.", "The lab lacks a title, domain, kind, level or objectives.", http);
            var lab = await db.SiteLabs.FindAsync(id);
            if (lab is null)
            {
                if (await db.SiteLabs.CountAsync() >= 300) return Bad("Tối đa 300 lab.", "At most 300 labs.", http);
                db.SiteLabs.Add(lab = new SiteLab { Id = id, AuthorEmail = actor.FindFirstValue(ClaimTypes.Email) ?? "" });
            }
            else if (lab.Revision != req.Revision) return Results.Conflict(new { message = "Lab đã được sửa ở nơi khác. Hãy tải lại." });
            (lab.DefinitionJson, lab.Published, lab.DeviceCount, lab.UpdatedAtUtc) = (json, req.Published, check.Devices, DateTime.UtcNow);
            lab.Revision++;
            Audit(db, actor, lab.Revision == 1 ? "LAB_CREATED" : "LAB_CHANGED", "SiteLab", id, $"{title}{(req.Published ? "" : " (hidden)")}");
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException) { return Results.Conflict(new { message = "Lab đã được sửa ở nơi khác. Hãy tải lại." }); }
            SiteEndpoints.Changed(cache);
            return Results.Ok(new { lab.Id, lab.Revision, lab.Published });
        }).WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(MostLabBytes * 2));
        admin.MapDelete("/labs/{id}", async (string id, AcademyDbContext db, ClaimsPrincipal actor, IMemoryCache cache) =>
        {
            var lab = await db.SiteLabs.FindAsync(id);
            if (lab is null) return Results.NotFound();
            db.SiteLabs.Remove(lab);
            Audit(db, actor, "LAB_DELETED", "SiteLab", id, id);
            await db.SaveChangesAsync();
            SiteEndpoints.Changed(cache);
            return Results.NoContent();
        });

        admin.MapGet("/content", async (AcademyDbContext db) => Results.Ok(new
        {
            changes = await db.ContentChanges.AsNoTracking().ToListAsync(),
            books = Learning.Books.Values.Select(b => b.File).Order(),
            exams = MixedExams.BuiltIn,
        }));
        admin.MapPut("/content/{kind}/{key}", async (string kind, string key, ChangeInput req, AcademyDbContext db, ClaimsPrincipal actor, IMemoryCache cache) =>
        {
            if (kind is not ("lab" or "book" or "question" or "exam") || !ContentKey().IsMatch(key)) return Results.BadRequest();
            var row = await db.ContentChanges.FindAsync(kind, key);
            var (vi, en) = (Clean(req.TitleVi, 200), Clean(req.TitleEn, 200));
            if (!req.Hidden && vi == "" && en == "") { if (row is not null) db.ContentChanges.Remove(row); }
            else
            {
                if (row is null) db.ContentChanges.Add(row = new ContentChange { Kind = kind, Key = key });
                (row.Hidden, row.TitleVi, row.TitleEn) = (req.Hidden, vi, en);
            }
            Audit(db, actor, req.Hidden ? "CONTENT_HIDDEN" : "CONTENT_SHOWN", kind, key, $"{kind} {key} {vi}".Trim());
            await db.SaveChangesAsync();
            SiteEndpoints.Changed(cache);
            return Results.NoContent();
        });

        admin.MapGet("/documents", async (AcademyDbContext db) =>
        {
            var rows = await db.SiteDocuments.AsNoTracking().OrderByDescending(d => d.UpdatedAtUtc).Select(d => new { d.Id, d.TitleVi, d.TitleEn, d.Term, d.Pages, d.Published, d.Size, d.UpdatedAtUtc }).ToListAsync();
            return Results.Ok(rows.Select(d => new { d.Id, file = SiteEndpoints.DocumentFile(d.Id), d.TitleVi, d.TitleEn, d.Term, d.Pages, d.Published, d.Size, d.UpdatedAtUtc }));
        });
        admin.MapPost("/documents", async (HttpRequest request, string title, int pages, AcademyDbContext db, ClaimsPrincipal actor, HttpContext http, CancellationToken ct) =>
        {
            title = Clean(title, 200);
            if (title.Length == 0 || pages is < 1 or > 5000) return Bad("Kiểm tra tên và số trang.", "Check the title and the pages.", http);
            if (await db.SiteDocuments.SumAsync(d => (long)d.Size, ct) > 500L * 1024 * 1024) return Bad("Tài liệu đã dùng hết 500 MB.", "Documents use all of their 500 MB.", http);
            using var buffer = new MemoryStream();
            await request.Body.CopyToAsync(buffer, ct);
            var bytes = buffer.ToArray();
            if (bytes.Length < 5 || !bytes.AsSpan(0, 5).SequenceEqual("%PDF-"u8)) return Bad("Tệp không phải PDF.", "The file is not a PDF.", http);
            var row = new SiteDocument { TitleVi = title, Term = 1, Pages = pages, Size = bytes.Length, Content = bytes };
            db.SiteDocuments.Add(row);
            Audit(db, actor, "DOCUMENT_ADDED", "SiteDocument", row.Id.ToString(), title);
            await db.SaveChangesAsync(ct);
            return Results.Created($"/api/v1/admin/documents/{row.Id}", new { row.Id });
        }).WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(MostDocumentBytes));
        admin.MapPut("/documents/{id:guid}", async (Guid id, DocumentInput req, AcademyDbContext db, ClaimsPrincipal actor, IMemoryCache cache, HttpContext http) =>
        {
            var title = Clean(req.TitleVi, 200);
            if (title.Length == 0 || req.Term is < 1 or > 3) return Bad("Kiểm tra tên và học kỳ.", "Check the title and the term.", http);
            // The PDF itself stays in the database: only the other columns are written.
            var row = await db.SiteDocuments.Where(d => d.Id == id).Select(d => new SiteDocument { Id = d.Id, TitleVi = d.TitleVi, TitleEn = d.TitleEn, Term = d.Term, Pages = d.Pages, Published = d.Published, Size = d.Size, UpdatedAtUtc = d.UpdatedAtUtc }).AsNoTracking().FirstOrDefaultAsync();
            if (row is null) return Results.NotFound();
            db.SiteDocuments.Attach(row);
            (row.TitleVi, row.TitleEn, row.Term, row.Published, row.UpdatedAtUtc) = (title, Clean(req.TitleEn, 200), req.Term, req.Published, DateTime.UtcNow);
            Audit(db, actor, "DOCUMENT_CHANGED", "SiteDocument", id.ToString(), title);
            await db.SaveChangesAsync();
            SiteEndpoints.Changed(cache);
            return Results.NoContent();
        });
        admin.MapDelete("/documents/{id:guid}", async (Guid id, AcademyDbContext db, ClaimsPrincipal actor, IMemoryCache cache) =>
        {
            var row = await db.SiteDocuments.FindAsync(id);
            if (row is null) return Results.NotFound();
            db.SiteDocuments.Remove(row);
            Audit(db, actor, "DOCUMENT_DELETED", "SiteDocument", id.ToString(), row.TitleVi);
            await db.SaveChangesAsync();
            cache.Remove("document:" + id);
            SiteEndpoints.Changed(cache);
            return Results.NoContent();
        });

        admin.MapPut("/questions/{id:guid}", async (Guid id, AdminCreateQuestionRequest req, AcademyDbContext db, ClaimsPrincipal actor, IMemoryCache cache, HttpContext http) =>
        {
            var q = await db.Questions.FindAsync(id);
            if (q is null) return Results.NotFound();
            if (!ExamPublishing.Valid(new QuestionImportItemDto(q.ExternalId, req.Type, req.Language, req.DomainTag, req.Difficulty, req.Stem, req.CliExhibit, req.Choices, req.CorrectChoiceIds, null, req.Explanation ?? "", q.RightsStatus)))
                return Bad("Câu hỏi hoặc đáp án không hợp lệ.", "Invalid question, choices or answer key.", http);
            if (await UsedAsync(db, id)) return Results.Conflict(new { message = "Câu hỏi đang nằm trong đề đã mở. Hãy gỡ đề trước." });
            var stem = ContentSanitizer.SanitizeText(req.Stem);
            var print = ContentSanitizer.NormalizeFingerprint(stem);
            if (await db.Questions.AnyAsync(x => x.Id != id && x.StemFingerprint == print)) return Results.Conflict(new { message = "Đã có câu hỏi giống nội dung này." });
            (q.Type, q.Language, q.DomainTag, q.Difficulty, q.Stem, q.StemFingerprint) = (req.Type, req.Language, req.DomainTag, req.Difficulty, stem, print);
            q.CliExhibit = req.CliExhibit is null ? null : ContentSanitizer.SanitizeText(req.CliExhibit);
            q.ChoicesJson = ExamPublishing.CleanChoices(req.Choices);
            q.CorrectChoiceIdsJson = JsonSerializer.Serialize(req.CorrectChoiceIds);
            q.Explanation = ContentSanitizer.SanitizeText(req.Explanation ?? "");
            q.Status = "needs_review";
            q.Revision++;
            Audit(db, actor, "QUESTION_CHANGED", "Question", id.ToString(), q.ExternalId);
            await db.SaveChangesAsync();
            SiteEndpoints.Changed(cache);
            return Results.Ok(new { q.Id, q.Status });
        });
        admin.MapPost("/questions/{id:guid}/practice", async (Guid id, bool on, AcademyDbContext db, ClaimsPrincipal actor, IMemoryCache cache) =>
        {
            var q = await db.Questions.FindAsync(id);
            if (q is null) return Results.NotFound();
            // The practice bank shows the answer.
            if (on && await UsedAsync(db, id)) return Results.Conflict(new { message = "Câu hỏi đang nằm trong đề đã mở, đưa vào kho luyện sẽ lộ đáp án." });
            q.InPractice = on;
            Audit(db, actor, on ? "QUESTION_IN_PRACTICE" : "QUESTION_OUT_OF_PRACTICE", "Question", id.ToString(), q.ExternalId);
            await db.SaveChangesAsync();
            SiteEndpoints.Changed(cache);
            return Results.NoContent();
        });
        admin.MapDelete("/questions/{id:guid}", async (Guid id, AcademyDbContext db, ClaimsPrincipal actor, IMemoryCache cache) =>
        {
            var q = await db.Questions.FindAsync(id);
            if (q is null) return Results.NotFound();
            if (await db.ExamPapers.AnyAsync(p => p.ItemKeysJson.Contains(id.ToString()))) return Results.Conflict(new { message = "Câu hỏi đang nằm trong một đề. Hãy bỏ khỏi đề trước." });
            db.Questions.Remove(q);
            Audit(db, actor, "QUESTION_DELETED", "Question", id.ToString(), q.ExternalId);
            await db.SaveChangesAsync();
            SiteEndpoints.Changed(cache);
            return Results.NoContent();
        });
        admin.MapDelete("/papers/{id:guid}", async (Guid id, AcademyDbContext db, ClaimsPrincipal actor) =>
        {
            // Attempts carry their own copy of the questions, so results stay readable.
            var paper = await db.ExamPapers.FindAsync(id);
            if (paper is null) return Results.NotFound();
            db.ExamPapers.Remove(paper);
            Audit(db, actor, "PAPER_DELETED", "ExamPaper", id.ToString(), paper.Title);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });
    }

    private static Task<bool> UsedAsync(AcademyDbContext db, Guid question) => db.ExamPapers.AnyAsync(p => p.Published && p.ItemKeysJson.Contains(question.ToString()));

    // ------------------------------------------------------------------ settings
    private static void MapSettings(RouteGroupBuilder admin)
    {
        object View(SiteSettings settings, IConfiguration config)
        {
            var key = GoogleReports.ReadKey(settings.Get("GOOGLE_SERVICE_KEY"));
            return new
            {
                // A secret is never sent back, only that it is there.
                values = SiteSettings.Rules.Where(r => !r.Value.Secret).ToDictionary(r => r.Key, r => settings.Get(r.Key)),
                aiKey = AiEndpoints.SystemKey(config) is not null,
                serviceAccount = key?.Email,
            };
        }
        admin.MapGet("/settings", (SiteSettings settings, IConfiguration config) => Results.Ok(View(settings, config)));
        admin.MapPut("/settings", async (Dictionary<string, string?> req, SiteSettings settings, IConfiguration config, AcademyDbContext db, ClaimsPrincipal actor, IMemoryCache cache, CancellationToken ct) =>
        {
            if (req.Count is 0 or > 40) return Results.BadRequest();
            Audit(db, actor, "SETTINGS_CHANGED", "Settings", "site", string.Join(", ", req.Select(r => SiteSettings.Rules.TryGetValue(r.Key, out var rule) && !rule.Secret ? $"{r.Key}={r.Value}" : r.Key)));
            if (await settings.SaveAsync(db, req, ct) is { } wrong)
            {
                db.ChangeTracker.Clear();
                return Results.BadRequest(new { message = $"Giá trị không hợp lệ: {wrong}", field = wrong });
            }
            SiteEndpoints.Changed(cache);
            return Results.Ok(View(settings, config));
        });
        admin.MapPost("/ai/test", async (SiteSettings settings, IConfiguration config, ILlmGatewayService gateway, CancellationToken ct) =>
        {
            if (AiEndpoints.SystemKey(config) is not { } key) return Results.Ok(new { ok = false, message = "DEEPINFRA_API_KEY chưa có trên máy chủ." });
            var clock = System.Diagnostics.Stopwatch.StartNew();
            var result = await gateway.ExecuteAsync(new LlmChatProxyRequest(AiEndpoints.Provider, settings.Get("ACADEMY_AI_MODEL"), null, "practice", "Answer in one short sentence.", [new("user", "What is a VLAN?")], settings.Number("ACADEMY_AI_TEMPERATURE"), settings.Int("ACADEMY_AI_MAX_TOKENS")) { ReasoningEffort = settings.Get("ACADEMY_AI_REASONING") }, key, ct);
            return Results.Ok(new { ok = result.Ok, message = result.Ok ? result.Data!.Answer : HttpLlmGatewayService.RedactSecrets(result.ErrorMessage ?? "", key), milliseconds = clock.ElapsedMilliseconds, outputTokens = result.Data?.Usage?.CompletionTokens });
        });
    }
}
