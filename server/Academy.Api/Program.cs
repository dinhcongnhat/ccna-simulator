using System.Security.Claims;
using System.Text.Json;
using System.Threading.RateLimiting;
using Academy.Api.Data;
using Academy.Api.Endpoints;
using Academy.Api.Models;
using Academy.Api.Services;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;

var builder = WebApplication.CreateBuilder(args);

var dbConn = builder.Configuration["ACADEMY_DB_CONNECTION"];
var useInMemory = string.Equals(builder.Configuration["ACADEMY_USE_INMEMORY_DB"], "true", StringComparison.OrdinalIgnoreCase);

builder.Services.AddDbContext<AcademyDbContext>(options =>
{
    if (useInMemory || string.IsNullOrWhiteSpace(dbConn))
    {
        var dbName = builder.Configuration["ACADEMY_INMEMORY_DB_NAME"] ?? "NetworkAcademyDev";
        options.UseInMemoryDatabase(dbName);
    }
    else
    {
        options.UseNpgsql(dbConn);
    }
});

AuthTokenService.EnsureProductionSecret(builder.Configuration, builder.Environment);
var tokenService = new AuthTokenService(builder.Configuration);
builder.Services.AddSingleton(tokenService);
// Read lazily from the final configuration (test hosts and secret stores add values after this point).
builder.Services.AddSingleton(sp => PlatformOptions.From(sp.GetRequiredService<IConfiguration>()));
builder.Services.AddMemoryCache();
builder.Services.AddHostedService<ExamExpiry>();
builder.Services.AddSingleton<LoginThrottle>();
builder.Services.AddSingleton<IEmailSender, SmtpEmailSender>();
builder.Services.AddHttpClient<IGoogleOAuthClient, GoogleOAuthClient>(c => c.Timeout = TimeSpan.FromSeconds(15));

// Behind the bundled Nginx (or another reverse proxy) the client IP arrives in X-Forwarded-For.
// Only trust it when the API is not reachable directly (ACADEMY_TRUST_FORWARDED_HEADERS=true).
if (string.Equals(builder.Configuration["ACADEMY_TRUST_FORWARDED_HEADERS"], "true", StringComparison.OrdinalIgnoreCase))
{
    builder.Services.Configure<ForwardedHeadersOptions>(o =>
    {
        o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
        o.KnownNetworks.Clear();
        o.KnownProxies.Clear();
        o.ForwardLimit = 1;
    });
}
builder.Services.AddSingleton<IPasswordHasher<AcademyUser>, PasswordHasher<AcademyUser>>();
builder.Services.AddHttpClient<IGraderClient, HttpGraderClient>();
builder.Services.AddHttpClient<ILlmGatewayService, HttpLlmGatewayService>();

builder.Services
    .AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options =>
    {
        options.Events = new JwtBearerEvents
        {
            OnTokenValidated = async context =>
            {
                var db = context.HttpContext.RequestServices.GetRequiredService<AcademyDbContext>();
                var role = context.Principal?.FindFirstValue(ClaimTypes.Role);
                if (!Guid.TryParse(context.Principal?.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ||
                    !Guid.TryParse(context.Principal?.FindFirstValue("security_stamp"), out var stamp) ||
                    !await db.Users.AsNoTracking().AnyAsync(
                        u => u.Id == id && u.IsActive && u.Role == role && u.SecurityStamp == stamp, context.HttpContext.RequestAborted))
                    context.Fail("Session revoked.");
            }
        };
        options.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidateAudience = true,
            ValidateLifetime = true,
            ValidateIssuerSigningKey = true,
            ValidIssuer = tokenService.Issuer,
            ValidAudience = tokenService.Audience,
            IssuerSigningKey = tokenService.SigningKey,
            ClockSkew = TimeSpan.FromSeconds(30)
        };
    });

builder.Services.AddAuthorizationBuilder()
    .AddPolicy("AdminOnly", p => p.RequireRole("admin"))
    .AddPolicy("InstructorOrAdmin", p => p.RequireRole("admin", "instructor"));

builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    // Reading, saving progress and taking an exam should not exhaust another learner's quota.
    options.AddPolicy("api-standard", http => RateLimitPartition.GetFixedWindowLimiter(
        http.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? http.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { Window = TimeSpan.FromMinutes(1), PermitLimit = 120, QueueLimit = 0 }));
    options.AddFixedWindowLimiter("grader-strict", opt =>
    {
        opt.Window = TimeSpan.FromMinutes(1);
        opt.PermitLimit = 20;
        opt.QueueLimit = 2;
    });
    // Sign-in, sign-up and reset requests: ACADEMY_AUTH_RATE_LIMIT (default 20) per minute per client IP.
    options.AddPolicy("auth", http =>
    {
        var cfg = http.RequestServices.GetRequiredService<IConfiguration>();
        var authLimit = int.TryParse(cfg["ACADEMY_AUTH_RATE_LIMIT"], out var al) && al > 0 ? al : 20;
        return RateLimitPartition.GetFixedWindowLimiter(
            http.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            _ => new FixedWindowRateLimiterOptions { Window = TimeSpan.FromMinutes(1), PermitLimit = authLimit, QueueLimit = 0 });
    });
    options.AddFixedWindowLimiter("llm-gateway", opt =>
    {
        opt.Window = TimeSpan.FromMinutes(1);
        opt.PermitLimit = 40;
        opt.QueueLimit = 0;
    });
});

builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c =>
{
    c.SwaggerDoc("v1", new() { Title = "OneNetLab API", Version = "v1" });
});

builder.Services.AddCors(options =>
{
    options.AddDefaultPolicy(policy =>
    {
        var origins = (builder.Configuration["ACADEMY_CORS_ORIGINS"] ?? "http://localhost:5173,http://localhost:4173")
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        policy.WithOrigins(origins).AllowAnyHeader().AllowAnyMethod().AllowCredentials();
    });
});

var app = builder.Build();

var accountOptions = app.Services.GetRequiredService<PlatformOptions>();
if (accountOptions.GoogleConfigurationError is { } googleError)
    app.Logger.LogWarning("Google sign-in disabled. {Reason}", googleError);

// Ensure schema & original seed data exist on startup
using (var scope = app.Services.CreateScope())
{
    var db = scope.ServiceProvider.GetRequiredService<AcademyDbContext>();
    await db.Database.EnsureCreatedAsync();
    await SchemaUpgrader.UpgradeAsync(db, app.Logger);
    await SeedData.EnsureSeededAsync(db, builder.Configuration, app.Environment, app.Logger);
}

if (string.Equals(builder.Configuration["ACADEMY_TRUST_FORWARDED_HEADERS"], "true", StringComparison.OrdinalIgnoreCase))
{
    app.UseForwardedHeaders();
}
app.UseCors();
app.UseAuthentication();
app.UseRateLimiter();
app.UseAuthorization();
app.Use(async (ctx,next)=>{
    if ((ctx.Request.Path.StartsWithSegments("/api/v1/llm") || ctx.Request.Path.StartsWithSegments("/api/v1/tutor")) &&
        ctx.User.Identity?.IsAuthenticated==true) {
        var db=ctx.RequestServices.GetRequiredService<AcademyDbContext>();
        var uid=CurrentUserId(ctx.User);
        if(await db.ExamAttempts.AnyAsync(a=>a.OwnerUserId==uid && (MixedExams.Names.Contains(a.TemplateId) || a.TemplateId.StartsWith("paper-")) && a.Status=="in_progress")){
            ctx.Response.StatusCode=403;
            return;
        }
    }
    await next();
});

if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

var api = app.MapGroup("/api/v1").RequireRateLimiting("api-standard");

static Guid CurrentUserId(ClaimsPrincipal user) =>
    Guid.Parse(user.FindFirstValue(ClaimTypes.NameIdentifier) ?? throw new UnauthorizedAccessException());

static string CurrentUserEmail(ClaimsPrincipal user) =>
    user.FindFirstValue(ClaimTypes.Email) ?? "unknown";

static bool IsAdmin(ClaimsPrincipal user) =>
    string.Equals(user.FindFirstValue(ClaimTypes.Role), "admin", StringComparison.OrdinalIgnoreCase);

static async Task RecordAuditAsync(AcademyDbContext db, string actorEmail, string action, string entityType, string entityId, string summary)
{
    db.AuditEvents.Add(new AuditEvent
    {
        ActorEmail = actorEmail,
        Action = action,
        EntityType = entityType,
        EntityId = entityId,
        Summary = summary.Length > 380 ? summary[..380] : summary
    });
    await db.SaveChangesAsync();
}

// ============================================================================
// Health & OpenAPI
// ============================================================================
api.MapGet("/health", async (AcademyDbContext db, IGraderClient grader, CancellationToken ct) =>
{
    var dbProvider = db.Database.IsNpgsql() ? "PostgreSQL 16" : "InMemory";
    var dbOk = await db.Database.CanConnectAsync(ct);
    var graderStatus = await grader.CheckHealthAsync(ct);
    return Results.Ok(new
    {
        status = dbOk ? "healthy" : "degraded",
        version = "1.0.0",
        database = dbProvider,
        grader = graderStatus
    });
});

// ============================================================================
// Auth (PBKDF2 salted password hash + HMAC-SHA256 JWT)
// ============================================================================
api.MapAccountEndpoints();
api.MapMyLabEndpoints();

// ============================================================================
// Versioned Learning Catalog (Certifications, Blueprints, Courses, Lessons, Progress)
// ============================================================================
api.MapGet("/certifications", async (AcademyDbContext db) =>
    Results.Ok(await db.Certifications.Include(c => c.Blueprints).ThenInclude(b => b.Domains).AsNoTracking().ToListAsync()));

api.MapGet("/blueprints", async (AcademyDbContext db) =>
    Results.Ok(await db.BlueprintVersions.Include(b => b.Domains).AsNoTracking().ToListAsync()));

api.MapGet("/courses", async (AcademyDbContext db) =>
    Results.Ok(await db.Courses.Where(c => c.Status == "published").Include(c => c.Lessons.Where(l => l.Status == "published")).AsNoTracking().ToListAsync()));

api.MapGet("/lessons", async (string? domain, AcademyDbContext db) =>
{
    var q = db.Lessons.Where(l => l.Status == "published").AsNoTracking();
    if (!string.IsNullOrWhiteSpace(domain)) q = q.Where(l => l.DomainCode == domain);
    return Results.Ok(await q.OrderBy(l => l.DomainCode).ToListAsync());
});

api.MapPut("/progress/{lessonId:guid}", async (Guid lessonId, bool completed, bool bookmarked, int? quizScore, ClaimsPrincipal principal, AcademyDbContext db) =>
{
    var uid = CurrentUserId(principal);
    var existing = await db.UserProgress.FirstOrDefaultAsync(p => p.UserId == uid && p.LessonId == lessonId);
    if (existing is null)
    {
        existing = new UserProgress { UserId = uid, LessonId = lessonId };
        db.UserProgress.Add(existing);
    }
    existing.Completed = completed;
    existing.Bookmarked = bookmarked;
    existing.QuizScore = quizScore;
    existing.UpdatedAtUtc = DateTime.UtcNow;
    await db.SaveChangesAsync();
    return Results.Ok(existing);
}).RequireAuthorization();

// ============================================================================
// Question Bank & Staged Import (RBAC + Duplicate Detection + Rights Confirmation)
// ============================================================================
api.MapGet("/questions", async (string? domain, string? difficulty, int page, int pageSize, AcademyDbContext db) =>
{
    var safePage = Math.Max(1, page == 0 ? 1 : page);
    var safeSize = Math.Clamp(pageSize == 0 ? 25 : pageSize, 1, 100);
    var q = db.Questions.Where(x => x.Status == "published").AsNoTracking();
    if (!string.IsNullOrWhiteSpace(domain)) q = q.Where(x => x.DomainTag == domain);
    if (!string.IsNullOrWhiteSpace(difficulty)) q = q.Where(x => x.Difficulty == difficulty);

    var total = await q.CountAsync();
    var items = await q.OrderBy(x => x.DomainTag).ThenBy(x => x.ExternalId)
        .Skip((safePage - 1) * safeSize)
        .Take(safeSize)
        .Select(x => new
        {
            x.Id,
            x.ExternalId,
            x.Type,
            x.Language,
            x.DomainTag,
            x.Difficulty,
            x.Stem,
            x.CliExhibit,
            Choices = JsonSerializer.Deserialize<List<ChoiceDto>>(x.ChoicesJson, (JsonSerializerOptions?)null) ?? new(),
            x.RightsStatus,
            x.Revision
        })
        .ToListAsync();

    return Results.Ok(new { page = safePage, pageSize = safeSize, total, items });
});

api.MapPost("/questions/imports", async (QuestionImportRequest req, ClaimsPrincipal principal, AcademyDbContext db) =>
{
    if (req.SchemaVersion != 1 || !req.RightsConfirmedByAdmin || req.Source is not { Length: > 0 and <= 256 } || req.RightsStatus is not { Length: > 0 and <= 128 })
    {
        return Results.BadRequest(new { message = "Rights confirmation is mandatory before staging question imports." });
    }
    if (req.Questions is not { Count: > 0 and <= 500 })
    {
        return Results.BadRequest(new { message = "Import batch must contain between 1 and 500 questions." });
    }

    var existingExt = new HashSet<string>(await db.Questions.Select(q => q.ExternalId).ToListAsync(), StringComparer.OrdinalIgnoreCase);
    var existingFp = new HashSet<string>(await db.Questions.Select(q => q.StemFingerprint).ToListAsync(), StringComparer.OrdinalIgnoreCase);

    int accepted = 0, duplicates = 0, rejected = 0;

    foreach (var item in req.Questions)
    {
        if (item is null) { rejected++; continue; }
        var stem = ContentSanitizer.SanitizeText(item.Stem);
        if (string.IsNullOrWhiteSpace(stem) || string.IsNullOrWhiteSpace(item.ExternalId))
        {
            rejected++;
            continue;
        }
        var fp = ContentSanitizer.NormalizeFingerprint(stem);
        if (existingExt.Contains(item.ExternalId.Trim()) || existingFp.Contains(fp))
        {
            duplicates++;
            continue;
        }
        if (!ExamPublishing.Valid(item) || item.RightsStatus is not { Length: > 0 and <= 128 })
        {
            rejected++;
            continue;
        }
        existingExt.Add(item.ExternalId.Trim());
        existingFp.Add(fp);

        db.Questions.Add(new Question
        {
            ExternalId = item.ExternalId.Trim(),
            StemFingerprint = fp,
            Type = item.Type,
            Language = item.Language,
            DomainTag = item.DomainTag,
            Difficulty = item.Difficulty,
            Stem = stem,
            CliExhibit = item.CliExhibit is null ? null : ContentSanitizer.SanitizeText(item.CliExhibit),
            ChoicesJson = ExamPublishing.CleanChoices(item.Choices),
            CorrectChoiceIdsJson = JsonSerializer.Serialize(item.CorrectChoiceIds),
            NumericAnswer = item.NumericAnswer,
            Explanation = ContentSanitizer.SanitizeText(item.Explanation),
            RightsStatus = ContentSanitizer.SanitizeText(item.RightsStatus),
            Status = "needs_review" // Never auto-publish untrusted imports
        });
        accepted++;
    }

    var job = new ImportJob
    {
        CreatedByUserId = CurrentUserId(principal),
        Source = ContentSanitizer.SanitizeText(req.Source),
        RightsStatus = ContentSanitizer.SanitizeText(req.RightsStatus),
        RightsConfirmedByAdmin = req.RightsConfirmedByAdmin,
        AcceptedCount = accepted,
        DuplicateCount = duplicates,
        RejectedCount = rejected,
        Status = "staged"
    };
    db.ImportJobs.Add(job);
    await db.SaveChangesAsync();
    await RecordAuditAsync(db, CurrentUserEmail(principal), "QUESTION_IMPORT_STAGED", "ImportJob", job.Id.ToString(),
        $"Staged {accepted} questions ({duplicates} duplicates, {rejected} rejected) from {job.Source}.");

    return Results.Created($"/api/v1/questions/imports/{job.Id}", new
    {
        importJobId = job.Id,
        accepted,
        duplicates,
        rejected,
        status = job.Status
    });
}).RequireAuthorization("AdminOnly");

api.MapPost("/questions/{id:guid}/publish", async (Guid id, ClaimsPrincipal principal, AcademyDbContext db) =>
{
    var q = await db.Questions.FindAsync(id);
    if (q is null) return Results.NotFound();
    if (!ExamPublishing.CanGrade(q)) return Results.BadRequest(new { message = "Invalid choices or answer key." });
    q.Status = "published";
    q.Revision++;
    await db.SaveChangesAsync();
    await RecordAuditAsync(db, CurrentUserEmail(principal), "QUESTION_PUBLISHED", "Question", q.Id.ToString(), $"Published {q.ExternalId} rev {q.Revision}.");
    return Results.Ok(new { q.Id, q.Status, q.Revision });
}).RequireAuthorization("AdminOnly");

// ============================================================================
// Server-Authoritative Exam Attempts (Zero Answer Key Leakage, Server Clock, Idempotent Submit)
// ============================================================================
MixedExams.Map(api);
ExamPublishing.Map(api);
Learning.Map(api);
api.MapPost("/exams/attempts", async (StartExamRequest req, ClaimsPrincipal principal, AcademyDbContext db) =>
{
    var uid = CurrentUserId(principal);
    if(req.TemplateId!=null)return await MixedExams.Start(req.TemplateId,uid,db);
    var poolQuery = db.Questions.Where(q => q.Status == "published").AsNoTracking();
    if (!string.IsNullOrWhiteSpace(req.DomainFilter))
    {
        poolQuery = poolQuery.Where(q => q.DomainTag == req.DomainFilter);
    }
    var pool = await poolQuery.OrderBy(q => q.ExternalId).ToListAsync();
    if (pool.Count == 0)
    {
        return Results.BadRequest(new { message = "No published questions available for the requested filter." });
    }

    var seed = req.Seed ?? Random.Shared.Next(1, 1_000_000);
    var rng = new Random(seed);
    var count = Math.Clamp(req.QuestionCount, 1, Math.Min(100, pool.Count));
    var drawn = pool.OrderBy(_ => rng.Next()).Take(count).ToList();
    var durationSeconds = Math.Clamp(req.DurationMinutes, 1, 180) * 60;
    var startedAt = DateTime.UtcNow;

    var attempt = new ExamAttempt
    {
        OwnerUserId = uid,
        TemplateId = string.IsNullOrWhiteSpace(req.DomainFilter) ? "ccna-mock-v2" : $"ccna-domain-{req.DomainFilter}",
        Seed = seed,
        StartedAtUtc = startedAt,
        ExpiresAtUtc = startedAt.AddSeconds(durationSeconds),
        Status = "in_progress",
        QuestionIdsJson = JsonSerializer.Serialize(drawn.Select(d => d.Id).ToList()),
        SavedAnswersJson = "{}",
        MaxScore = drawn.Count
    };

    db.ExamAttempts.Add(attempt);
    await db.SaveChangesAsync();

    // STRICTLY SANITIZED DTO: Zero correctChoiceIds, zero explanations!
    var sanitized = drawn.Select(q => new ExamQuestionClientDto(
        q.Id.ToString(),
        $"{q.Id}:r{q.Revision}",
        q.Type,
        q.DomainTag,
        q.Stem,
        q.CliExhibit,
        JsonSerializer.Deserialize<List<ChoiceDto>>(q.ChoicesJson) ?? new()
    )).ToList();

    return Results.Created($"/api/v1/exams/attempts/{attempt.Id}", new ExamAttemptClientResponse(
        attempt.Id,
        attempt.TemplateId,
        attempt.Seed,
        attempt.StartedAtUtc,
        attempt.ExpiresAtUtc,
        durationSeconds,
        attempt.Status,
        sanitized,
        new Dictionary<string, List<string>>()
    ));
}).RequireAuthorization();

api.MapPut("/exams/attempts/{id:guid}/answers", async (Guid id, SaveExamAnswerRequest req, ClaimsPrincipal principal, AcademyDbContext db) =>
{
    var uid = CurrentUserId(principal);
    var attempt = await db.ExamAttempts.FindAsync(id);
    if (attempt is null) return Results.NotFound();
    if (attempt.OwnerUserId != uid) return Results.Forbid();
    if(req.SelectedIds is null)return Results.BadRequest();
    if(MixedExams.IsMixed(attempt))
        return await MixedExams.EditAnswer(attempt,new(req.QuestionId,req.SelectedIds.ToArray(),[],req.Revision,req.Flagged),db);
    if (attempt.Status != "in_progress")
    {
        return Results.Conflict(new { message = "Exam attempt has already been submitted." });
    }
    if (DateTime.UtcNow > attempt.ExpiresAtUtc.AddSeconds(15))
    {
        return Results.Conflict(new { message = "Server exam timer has expired." });
    }

    var saved = JsonSerializer.Deserialize<Dictionary<string, List<string>>>(attempt.SavedAnswersJson) ?? new();
    saved[req.QuestionId] = req.SelectedIds;
    attempt.SavedAnswersJson = JsonSerializer.Serialize(saved);
    await db.SaveChangesAsync();
    return Results.Ok(new { saved = true });
}).RequireAuthorization();

api.MapPost("/exams/attempts/{id:guid}/submit", async (Guid id, ClaimsPrincipal principal, AcademyDbContext db, IGraderClient grader, CancellationToken ct) =>
{
    var uid = CurrentUserId(principal);
    var attempt = await db.ExamAttempts.FindAsync(id);
    if (attempt is null) return Results.NotFound();
    if (attempt.OwnerUserId != uid && !IsAdmin(principal)) return Results.Forbid();

    if(MixedExams.IsMixed(attempt))return await MixedExams.Grade(attempt,db,grader,ct);
    // Idempotent submit: return already-computed authoritative result without double scoring
    if (attempt.Status == "submitted" && !string.IsNullOrEmpty(attempt.ResultBreakdownJson))
    {
        var cached = JsonSerializer.Deserialize<ExamResultResponse>(attempt.ResultBreakdownJson);
        return Results.Ok(cached);
    }

    var qIds = JsonSerializer.Deserialize<List<Guid>>(attempt.QuestionIdsJson) ?? new();
    var saved = JsonSerializer.Deserialize<Dictionary<string, List<string>>>(attempt.SavedAnswersJson) ?? new();
    var questions = await db.Questions.Where(q => qIds.Contains(q.Id)).AsNoTracking().ToDictionaryAsync(q => q.Id);

    var items = new List<ExamResultItemDto>();
    var byDomain = new Dictionary<string, (int correct, int total)>();
    var earned = 0;

    foreach (var qid in qIds)
    {
        if (!questions.TryGetValue(qid, out var q)) continue;
        var expected = (JsonSerializer.Deserialize<List<string>>(q.CorrectChoiceIdsJson) ?? new())
            .Select(x => x.Trim().ToLowerInvariant()).OrderBy(x => x).ToList();
        var chosen = (saved.TryGetValue(qid.ToString(), out var list) ? list : new List<string>())
            .Select(x => x.Trim().ToLowerInvariant()).OrderBy(x => x).ToList();

        var isCorrect = q.Type == "subnetting"
            ? chosen.FirstOrDefault() == (q.NumericAnswer ?? string.Empty).Trim().ToLowerInvariant()
            : expected.Count > 0 && expected.SequenceEqual(chosen);

        if (isCorrect) earned++;

        var cur = byDomain.TryGetValue(q.DomainTag, out var d) ? d : (0, 0);
        byDomain[q.DomainTag] = (cur.Item1 + (isCorrect ? 1 : 0), cur.Item2 + 1);

        items.Add(new ExamResultItemDto(qid.ToString(), isCorrect, chosen, expected, q.Explanation));
    }

    var maxScore = Math.Max(1, items.Count);
    // Scaled score 300..1000 matching typical networking mock scale (clearly labeled practice/mock)
    var scaled = (int)Math.Round(300 + (700.0 * earned / maxScore));
    var passed = scaled >= 825;

    var breakdown = byDomain.OrderBy(kv => kv.Key)
        .Select(kv => new DomainBreakdownDto(kv.Key, kv.Value.correct, kv.Value.total, (int)Math.Round(100.0 * kv.Value.correct / Math.Max(1, kv.Value.total))))
        .ToList();

    attempt.SubmittedAtUtc = DateTime.UtcNow;
    attempt.Status = "submitted";
    attempt.EarnedScore = earned;
    attempt.MaxScore = items.Count;
    attempt.ScaledScore = scaled;
    attempt.Passed = passed;

    var result = new ExamResultResponse(
        attempt.Id,
        attempt.SubmittedAtUtc.Value,
        earned,
        items.Count,
        scaled,
        passed,
        breakdown,
        items
    );
    attempt.ResultBreakdownJson = JsonSerializer.Serialize(result);
    await db.SaveChangesAsync();

    return Results.Ok(result);
}).RequireAuthorization();

api.MapGet("/exams/attempts/{id:guid}/result", async (Guid id, ClaimsPrincipal principal, AcademyDbContext db) =>
{
    var uid = CurrentUserId(principal);
    var attempt = await db.ExamAttempts.FindAsync(id);
    if (attempt is null) return Results.NotFound();
    if (attempt.OwnerUserId != uid && !IsAdmin(principal)) return Results.Forbid();
    if (attempt.Status != "submitted" || string.IsNullOrEmpty(attempt.ResultBreakdownJson))
    {
        return Results.BadRequest(new { message = "Exam attempt has not been submitted yet." });
    }
    if(MixedExams.IsMixed(attempt))return Results.Content(attempt.ResultBreakdownJson,"application/json");
    return Results.Ok(JsonSerializer.Deserialize<ExamResultResponse>(attempt.ResultBreakdownJson));
}).RequireAuthorization();

// ============================================================================
// Lab Templates, Cloud Lab Sessions (Ownership + ETag Concurrency), Authoritative Lab Grading
// ============================================================================
api.MapGet("/lab-templates", async (AcademyDbContext db) =>
{
    // Never expose private server grading criteria in public template list
    var list = await db.LabTemplates.Where(t => t.Status == "published").AsNoTracking()
        .Select(t => new { t.Id, t.Slug, t.Title, t.DomainCode, t.Version, t.RightsStatus, t.UpdatedAtUtc })
        .ToListAsync();
    return Results.Ok(list);
});

api.MapPost("/lab-templates", async (CreateLabTemplateRequest req, ClaimsPrincipal principal, AcademyDbContext db) =>
{
    var maxVer = await db.LabTemplates.Where(t => t.Slug == req.Slug).MaxAsync(t => (int?)t.Version) ?? 0;
    var tpl = new LabTemplate
    {
        Slug = req.Slug.Trim().ToLowerInvariant(),
        Title = ContentSanitizer.SanitizeText(req.Title),
        DomainCode = req.DomainCode,
        Version = maxVer + 1,
        SnapshotJson = req.SnapshotJson,
        ObjectivesJson = req.ObjectivesJson,
        RightsStatus = ContentSanitizer.SanitizeText(req.RightsStatus),
        Status = "draft",
        CreatedByUserId = CurrentUserId(principal),
        UpdatedAtUtc = DateTime.UtcNow
    };
    db.LabTemplates.Add(tpl);
    await db.SaveChangesAsync();
    await RecordAuditAsync(db, CurrentUserEmail(principal), "LAB_TEMPLATE_CREATED", "LabTemplate", tpl.Id.ToString(), $"Created {tpl.Slug} v{tpl.Version}.");
    return Results.Created($"/api/v1/lab-templates/{tpl.Id}", new { tpl.Id, tpl.Slug, tpl.Version, tpl.Status });
}).RequireAuthorization("InstructorOrAdmin");

api.MapGet("/lab-sessions", async (ClaimsPrincipal principal, AcademyDbContext db) =>
{
    var uid = CurrentUserId(principal);
    var sessions = await db.LabSessions.Where(s => s.OwnerUserId == uid).OrderByDescending(s => s.UpdatedAtUtc)
        .Select(s => new { s.Id, s.ClientSessionKey, s.Title, s.Revision, s.UpdatedAtUtc })
        .ToListAsync();
    return Results.Ok(sessions);
}).RequireAuthorization();

api.MapGet("/lab-sessions/{id:guid}", async (Guid id, ClaimsPrincipal principal, AcademyDbContext db) =>
{
    var uid = CurrentUserId(principal);
    var session = await db.LabSessions.FindAsync(id);
    if (session is null) return Results.NotFound();
    if (session.OwnerUserId != uid && !IsAdmin(principal)) return Results.Forbid();
    return Results.Ok(session);
}).RequireAuthorization();

api.MapPut("/lab-sessions/{clientSessionKey}/snapshot", async (string clientSessionKey, SaveSnapshotRequest req, ClaimsPrincipal principal, AcademyDbContext db) =>
{
    if (req.SnapshotJson.Length > MyLabEndpoints.MaxDefinitionBytes)
    {
        return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
    }
    var uid = CurrentUserId(principal);
    var existing = await db.LabSessions.FirstOrDefaultAsync(s => s.OwnerUserId == uid && s.ClientSessionKey == clientSessionKey);
    if (existing is null)
    {
        existing = new LabSession
        {
            OwnerUserId = uid,
            ClientSessionKey = clientSessionKey,
            Title = ContentSanitizer.SanitizeText(req.Title),
            Revision = 1,
            SnapshotJson = req.SnapshotJson,
            UpdatedAtUtc = DateTime.UtcNow
        };
        db.LabSessions.Add(existing);
        await db.SaveChangesAsync();
        return Results.Created($"/api/v1/lab-sessions/{existing.Id}", new { existing.Id, existing.Revision, etag = $"W/\"{existing.Revision}\"" });
    }

    // Optimistic concurrency guard: never silently overwrite newer cloud snapshot!
    if (req.ExpectedRevision >= 0 && req.ExpectedRevision != existing.Revision)
    {
        return Results.Conflict(new
        {
            code = "SYNC_CONFLICT",
            message = $"Cloud revision is {existing.Revision}, client expected {req.ExpectedRevision}. Resolve conflict explicitly.",
            serverRevision = existing.Revision
        });
    }

    existing.Title = ContentSanitizer.SanitizeText(req.Title);
    existing.SnapshotJson = req.SnapshotJson;
    existing.Revision++;
    existing.UpdatedAtUtc = DateTime.UtcNow;
    await db.SaveChangesAsync();
    return Results.Ok(new { existing.Id, existing.Revision, etag = $"W/\"{existing.Revision}\"" });
}).RequireAuthorization();

api.MapPost("/lab-submissions", async (CreateLabSubmissionRequest req, ClaimsPrincipal principal, AcademyDbContext db, IGraderClient grader, CancellationToken ct) =>
{
    var uid = CurrentUserId(principal);
    var tpl = await db.LabTemplates.AsNoTracking()
        .FirstOrDefaultAsync(t => t.Slug == req.TemplateId && t.Version == req.TemplateVersion, ct);
    if (tpl is null)
    {
        return Results.NotFound(new { message = $"Lab template {req.TemplateId} v{req.TemplateVersion} not found." });
    }

    var objectives = JsonSerializer.Deserialize<List<JsonElement>>(tpl.ObjectivesJson) ?? new();
    var submission = new LabSubmission
    {
        OwnerUserId = uid,
        TemplateSlug = tpl.Slug,
        TemplateVersion = tpl.Version,
        Status = "grading"
    };

    try
    {
        using var gradeDoc = await grader.GradeAsync(new GraderJobPayload(
            submission.Id.ToString(),
            tpl.Slug,
            tpl.Version,
            req.SnapshotJson,
            objectives,
            10_000
        ), ct);

        var root = gradeDoc.RootElement;
        var report = root.GetProperty("report");
        submission.Status = "graded";
        submission.EngineCommit = root.GetProperty("engineCommit").GetString() ?? "";
        submission.AdapterRevision = root.GetProperty("adapterRevision").GetString() ?? "";
        submission.EarnedPoints = report.GetProperty("earnedPoints").GetDouble();
        submission.MaxPoints = report.GetProperty("maxPoints").GetDouble();
        submission.Passed = report.GetProperty("passed").GetBoolean();
        submission.ResultJson = report.GetRawText();

        db.LabSubmissions.Add(submission);
        await db.SaveChangesAsync(ct);

        return Results.Created($"/api/v1/lab-submissions/{submission.Id}", new
        {
            submissionId = submission.Id,
            status = submission.Status,
            engineCommit = submission.EngineCommit,
            adapterRevision = submission.AdapterRevision,
            earnedPoints = submission.EarnedPoints,
            maxPoints = submission.MaxPoints,
            passed = submission.Passed,
            report = JsonSerializer.Deserialize<JsonElement>(submission.ResultJson)
        });
    }
    catch (Exception)
    {
        return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
    }
}).RequireAuthorization().RequireRateLimiting("grader-strict");

api.MapGet("/lab-submissions/{id:guid}", async (Guid id, ClaimsPrincipal principal, AcademyDbContext db) =>
{
    var uid = CurrentUserId(principal);
    var sub = await db.LabSubmissions.FindAsync(id);
    if (sub is null) return Results.NotFound();
    if (sub.OwnerUserId != uid && !IsAdmin(principal)) return Results.Forbid();
    return Results.Ok(sub);
}).RequireAuthorization();

// ============================================================================
// Admin Analytics, RBAC Role Updates & Audit Log
// ============================================================================
api.MapGet("/admin/analytics", async (AcademyDbContext db) =>
{
    var submittedExams = db.ExamAttempts.Where(e => e.Status == "submitted");
    var avgScore = await submittedExams.AnyAsync() ? await submittedExams.AverageAsync(e => (double)e.ScaledScore) : 0.0;
    return Results.Ok(new AdminAnalyticsDto(
        TotalUsers: await db.Users.CountAsync(),
        TotalLessons: await db.Lessons.CountAsync(),
        TotalQuestions: await db.Questions.CountAsync(),
        PublishedLabTemplates: await db.LabTemplates.CountAsync(t => t.Status == "published"),
        ExamAttemptsCount: await db.ExamAttempts.CountAsync(),
        LabSubmissionsCount: await db.LabSubmissions.CountAsync(),
        AvgExamScaledScore: Math.Round(avgScore, 1),
        PendingImportsCount: await db.Questions.CountAsync(q => q.Status == "needs_review")
    ));
}).RequireAuthorization("AdminOnly");

api.MapGet("/admin/audit", async (AcademyDbContext db) =>
    Results.Ok(await db.AuditEvents.OrderByDescending(a => a.CreatedAtUtc).Take(100).AsNoTracking().ToListAsync()))
    .RequireAuthorization("AdminOnly");

api.MapGet("/admin/users", async (AcademyDbContext db) =>
    Results.Ok(await db.Users
        .OrderByDescending(u => u.CreatedAtUtc)
        .Select(u => new AdminUserDto(u.Id, u.Email, u.DisplayName, u.Role, u.CreatedAtUtc))
        .AsNoTracking()
        .ToListAsync()))
    .RequireAuthorization("AdminOnly");

api.MapPost("/admin/users", async (AdminCreateUserRequest req, ClaimsPrincipal principal, AcademyDbContext db, IPasswordHasher<AcademyUser> hasher) =>
{
    var allowed = new[] { "learner", "instructor", "editor", "admin" };
    var email = req.Email.Trim().ToLowerInvariant();
    var role = req.Role.Trim().ToLowerInvariant();
    if (!allowed.Contains(role)) return Results.BadRequest(new { message = "Invalid role." });
    if (string.IsNullOrWhiteSpace(email) || req.Password.Length < 8)
    {
        return Results.BadRequest(new { message = "Valid email and password (min 8 chars) required." });
    }
    if (await db.Users.AnyAsync(u => u.Email == email))
    {
        return Results.Conflict(new { message = "An account with this email already exists." });
    }
    var user = new AcademyUser
    {
        Email = email,
        DisplayName = ContentSanitizer.SanitizeText(req.DisplayName),
        Role = role
    };
    user.PasswordHash = hasher.HashPassword(user, req.Password);
    db.Users.Add(user);
    await db.SaveChangesAsync();
    await RecordAuditAsync(db, CurrentUserEmail(principal), "USER_CREATED", "User", user.Id.ToString(), $"Admin created {user.Email} ({user.Role}).");
    return Results.Created($"/api/v1/admin/users/{user.Id}", new AdminUserDto(user.Id, user.Email, user.DisplayName, user.Role, user.CreatedAtUtc));
}).RequireAuthorization("AdminOnly");

api.MapPut("/admin/users/{id:guid}/role", async (Guid id, UpdateUserRoleRequest req, ClaimsPrincipal principal, AcademyDbContext db) =>
{
    var allowed = new[] { "learner", "instructor", "editor", "admin" };
    var nextRole = req.Role.Trim().ToLowerInvariant();
    if (!allowed.Contains(nextRole)) return Results.BadRequest(new { message = "Invalid role." });
    var target = await db.Users.FindAsync(id);
    if (target is null) return Results.NotFound();
    var oldRole = target.Role;
    if (target.Id == CurrentUserId(principal) && nextRole != "admin")
        return Results.BadRequest(new { message = "Cannot demote your own account." });
    if (oldRole != nextRole) target.SecurityStamp = Guid.NewGuid();
    target.Role = nextRole;
    await db.SaveChangesAsync();
    await RecordAuditAsync(db, CurrentUserEmail(principal), "USER_ROLE_CHANGED", "User", target.Id.ToString(), $"{target.Email}: {oldRole} -> {nextRole}");
    return Results.Ok(new AuthUserDto(target.Id, target.Email, target.DisplayName, target.Role));
}).RequireAuthorization("AdminOnly");

api.MapDelete("/admin/users/{id:guid}", async (Guid id, ClaimsPrincipal principal, AcademyDbContext db) =>
{
    var uid = CurrentUserId(principal);
    if (uid == id) return Results.BadRequest(new { message = "Cannot delete your own admin account." });
    var target = await db.Users.FindAsync(id);
    if (target is null) return Results.NotFound();
    var email = target.Email;
    db.Users.Remove(target);
    await db.SaveChangesAsync();
    await RecordAuditAsync(db, CurrentUserEmail(principal), "USER_DELETED", "User", id.ToString(), $"Deleted user {email}.");
    return Results.NoContent();
}).RequireAuthorization("AdminOnly");

api.MapPost("/admin/questions", async (AdminCreateQuestionRequest req, ClaimsPrincipal principal, AcademyDbContext db) =>
{
    var stem = ContentSanitizer.SanitizeText(req.Stem);
    if (string.IsNullOrWhiteSpace(stem) || string.IsNullOrWhiteSpace(req.ExternalId))
    {
        return Results.BadRequest(new { message = "ExternalId and Stem are required." });
    }
    if (!ExamPublishing.Valid(new QuestionImportItemDto(req.ExternalId, req.Type, req.Language, req.DomainTag,
        req.Difficulty, req.Stem, req.CliExhibit, req.Choices, req.CorrectChoiceIds, null, req.Explanation ?? "", "admin-authored")))
        return Results.BadRequest(new { message = "Invalid question, choices or answer key." });
    var fingerprint = ContentSanitizer.NormalizeFingerprint(stem);
    if (await db.Questions.AnyAsync(q => q.ExternalId == req.ExternalId.Trim() || q.StemFingerprint == fingerprint))
        return Results.Conflict(new { message = "Question already exists." });
    var q = new Question
    {
        ExternalId = req.ExternalId.Trim(),
        StemFingerprint = ContentSanitizer.NormalizeFingerprint(stem),
        Type = req.Type,
        Language = req.Language,
        DomainTag = req.DomainTag,
        Difficulty = req.Difficulty,
        Stem = stem,
        CliExhibit = req.CliExhibit is null ? null : ContentSanitizer.SanitizeText(req.CliExhibit),
        ChoicesJson = ExamPublishing.CleanChoices(req.Choices),
        CorrectChoiceIdsJson = JsonSerializer.Serialize(req.CorrectChoiceIds),
        Explanation = ContentSanitizer.SanitizeText(req.Explanation ?? string.Empty),
        RightsStatus = "admin-authored",
        Status = "needs_review"
    };
    db.Questions.Add(q);
    await db.SaveChangesAsync();
    await RecordAuditAsync(db, CurrentUserEmail(principal), "QUESTION_CREATED", "Question", q.ExternalId, $"Added {q.DomainTag} question {q.ExternalId}.");
    return Results.Created($"/api/v1/admin/questions/{q.Id}", new { q.Id, q.ExternalId, q.Status });
}).RequireAuthorization("AdminOnly");

// ============================================================================
// Stateless BYOK Multi-Provider LLM API Gateway
// - Users supply their own API Key in `X-LLM-API-Key` header (never stored or logged)
// - Enforces SSRF IP/DNS protections, Exam-Mode 403 block, and rate limiting
// ============================================================================
api.MapGet("/llm/providers", (ILlmGatewayService gateway) =>
    Results.Ok(new { providers = gateway.ListProviders() })
);

api.MapPost("/llm/chat", async (
    LlmChatProxyRequest req,
    HttpRequest httpRequest,
    ILlmGatewayService gateway,
    CancellationToken ct) =>
{
    var apiKey = httpRequest.Headers["X-LLM-API-Key"].FirstOrDefault();
    var response = httpRequest.HttpContext.Response;
    async Task Relay(Stream source, CancellationToken token)
    {
        response.ContentType = "text/event-stream";
        response.Headers.CacheControl = "no-store";
        response.Headers["X-Accel-Buffering"] = "no";
        var buffer = new byte[8192];
        var total = 0;
        int count;
        while ((count = await source.ReadAsync(buffer, token)) > 0)
        {
            total += count;
            if (total > 4 * 1024 * 1024) throw new InvalidDataException("Stream limit exceeded.");
            await response.Body.WriteAsync(buffer.AsMemory(0, count), token);
            await response.Body.FlushAsync(token);
        }
        if (total == 0) throw new InvalidDataException("Empty stream.");
    }

    var stream = httpRequest.GetTypedHeaders().Accept?.Any(t => t.MediaType == "text/event-stream" && t.Quality != 0) == true;
    var res = await gateway.ExecuteAsync(req, apiKey, ct, stream ? Relay : null);
    // Truncated streams are detected by the client via the missing completion event.
    if (response.HasStarted) return Results.Empty;
    if (!res.Ok)
    {
        return Results.Json(
            new { code = res.ErrorCode, message = res.ErrorMessage },
            statusCode: res.StatusCode
        );
    }
    return Results.Ok(res.Data);
}).RequireRateLimiting("llm-gateway");

api.MapPost("/llm/test", async (
    LlmTestProxyRequest req,
    HttpRequest httpRequest,
    ILlmGatewayService gateway,
    CancellationToken ct) =>
{
    var apiKey = httpRequest.Headers["X-LLM-API-Key"].FirstOrDefault();
    var pingReq = new LlmChatProxyRequest(
        ProviderId: req.ProviderId,
        Model: req.Model,
        BaseUrl: req.BaseUrl,
        Mode: "practice",
        SystemPrompt: "Reply strictly with the single word OK.",
        Messages: [new LlmMessageDto("user", "ping")],
        Temperature: 0,
        MaxTokens: 32
    );
    var res = await gateway.ExecuteAsync(pingReq, apiKey, ct);
    if (!res.Ok)
    {
        return Results.Json(
            new { ok = false, code = res.ErrorCode, message = res.ErrorMessage },
            statusCode: res.StatusCode
        );
    }
    return Results.Ok(new { ok = true, res.Data!.ProviderId, res.Data.ProviderName, res.Data.Model, res.Data.LatencyMs });
}).RequireRateLimiting("llm-gateway");

api.MapPost("/llm/models", async (
    LlmModelsProxyRequest req,
    HttpRequest httpRequest,
    ILlmGatewayService gateway,
    CancellationToken ct) =>
{
    var apiKey = httpRequest.Headers["X-LLM-API-Key"].FirstOrDefault();
    var res = await gateway.ListModelsAsync(req, apiKey, ct);
    if (!res.Ok)
    {
        return Results.Json(
            new { ok = false, code = res.ErrorCode, message = res.ErrorMessage },
            statusCode: res.StatusCode
        );
    }
    return Results.Ok(new { ok = true, models = res.Models });
}).RequireRateLimiting("llm-gateway");

// ============================================================================
// Optional AI Tutor Endpoint (Strictly Disabled in Exam Mode, Read-Only)
// ============================================================================
api.MapPost("/tutor/ask", async (TutorAskRequest req, AcademyDbContext db) =>
{
    if (string.Equals(req.Mode, "exam", StringComparison.OrdinalIgnoreCase))
    {
        return Results.StatusCode(StatusCodes.Status403Forbidden);
    }
    var lessons = await db.Lessons.Where(l => l.Status == "published").AsNoTracking().Take(5).ToListAsync();
    var citations = lessons.Select(l => l.TitleVi).ToList();
    return Results.Ok(new
    {
        provider = "academy-grounded-readonly",
        answer = $"[Read-Only Tutor] Đã đọc ngữ cảnh trạng thái Lab (không thay đổi cấu hình thiết bị và không truy cập đáp án thi). Gợi ý: kiểm tra `show ip interface brief`, `show vlan brief`, `show interfaces trunk` và đối chiếu trạng thái cổng/dây cáp Patch Panel trên thiết bị liên quan tới câu hỏi: \"{ContentSanitizer.SanitizeText(req.Question)}\".",
        citations
    });
}).RequireAuthorization();

app.Run();

public partial class Program { }
