using System.Security.Claims;
using Academy.Api.Data;
using Academy.Api.Models;
using Academy.Api.Services;
using Academy.Api.Services.Admin;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace Academy.Api.Endpoints;

/// <summary>Sign-up, sign-in (password and Google OAuth), profile, password change and reset.</summary>
public static class AccountEndpoints
{
    private const string StateCookie = "cnet_oauth_state";
    private const string StateCookiePath = "/api/v1/auth/google";

    // Only the request that deletes the row may redeem it, including across API instances.
    private static async Task<OAuthGrant?> ConsumeGrantAsync(AcademyDbContext db, string handle, CancellationToken ct)
    {
        var grant = await db.OAuthGrants.FindAsync([TokenUtil.Sha256(handle)], ct);
        if (grant is null) return null;
        db.OAuthGrants.Remove(grant);
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateConcurrencyException) { return null; }
        return grant.ExpiresAtUtc > DateTime.UtcNow ? grant : null;
    }

    public static AuthUserDto ToDto(AcademyUser u) =>
        new(u.Id, u.Email, u.DisplayName, u.Role, u.AvatarUrl, !string.IsNullOrEmpty(u.PasswordHash), u.GoogleSubject is not null, u.CreatedAtUtc);

    public static Guid? UserId(ClaimsPrincipal p) =>
        Guid.TryParse(p.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ? id : null;

    public static async Task AuditAsync(AcademyDbContext db, string actor, string action, string entityType, string entityId, string summary)
    {
        db.AuditEvents.Add(new AuditEvent
        {
            ActorEmail = actor,
            Action = action,
            EntityType = entityType,
            EntityId = entityId,
            Summary = summary.Length > 380 ? summary[..380] : summary,
        });
        await db.SaveChangesAsync();
    }

    /// <summary>Only in-app hash routes are allowed as a post-login destination (no open redirect).</summary>
    private static string SafeReturn(string? returnTo)
    {
        if (string.IsNullOrWhiteSpace(returnTo)) return "#/dashboard";
        var r = returnTo.Trim();
        if (!r.StartsWith("#/") || r.Contains("//") || r.Contains('\\') || r.Length > 200) return "#/dashboard";
        return r;
    }

    private static IResult LoginRedirect(PlatformOptions opt, string error, string? next = null) =>
        Results.Redirect($"{opt.PublicUrl}/#/login?error={Uri.EscapeDataString(error)}&next={Uri.EscapeDataString(SafeReturn(next))}");

    public static void MapAccountEndpoints(this RouteGroupBuilder api)
    {
        api.MapGet("/auth/providers", (PlatformOptions opt, SiteSettings settings) =>
            Results.Ok(new AuthProvidersResponse(true, opt.GoogleEnabled, opt.PasswordResetEnabled, settings.On("ACADEMY_ALLOW_REGISTRATION"), opt.TermsVersion)));

        // ------------------------------------------------------------------ register
        api.MapPost("/auth/register", async (RegisterRequest req, AcademyDbContext db, IPasswordHasher<AcademyUser> hasher, AuthTokenService tokens, PlatformOptions opt, SiteSettings settings) =>
        {
            if (!settings.On("ACADEMY_ALLOW_REGISTRATION"))
                return Results.Json(new { message = "Đăng ký tài khoản mới đang tạm đóng." }, statusCode: StatusCodes.Status403Forbidden);
            if (!req.AcceptTerms)
                return Results.BadRequest(new { message = "Bạn cần đồng ý Điều khoản sử dụng và Chính sách bảo mật." });
            var email = (req.Email ?? string.Empty).Trim().ToLowerInvariant();
            if (!MailAddressValid(email))
                return Results.BadRequest(new { message = "Email không hợp lệ." });
            if (PasswordPolicy.Validate(req.Password) is { } pwError)
                return Results.BadRequest(new { message = pwError });
            var name = ContentSanitizer.SanitizeText(req.DisplayName ?? string.Empty).Trim();
            if (name.Length < 2) name = email.Split('@')[0];
            if (await db.Users.AnyAsync(u => u.Email == email))
                return Results.Conflict(new { message = "Email này đã được đăng ký." });

            var user = new AcademyUser
            {
                Email = email,
                DisplayName = name.Length > 120 ? name[..120] : name,
                Role = "learner",
                TermsVersion = opt.TermsVersion,
                TermsAcceptedAtUtc = DateTime.UtcNow,
                LastLoginAtUtc = DateTime.UtcNow,
            };
            user.PasswordHash = hasher.HashPassword(user, req.Password);
            db.Users.Add(user);
            await db.SaveChangesAsync();
            await AuditAsync(db, user.Email, "AUTH_REGISTER", "User", user.Id.ToString(), $"Registered learner account; accepted terms {opt.TermsVersion}.");
            return Results.Created($"/api/v1/users/{user.Id}", new AuthResponse(tokens.IssueToken(user), ToDto(user)));
        }).RequireRateLimiting("register");

        // ------------------------------------------------------------------ login
        api.MapPost("/auth/login", async (LoginRequest req, AcademyDbContext db, IPasswordHasher<AcademyUser> hasher, AuthTokenService tokens, LoginThrottle throttle) =>
        {
            var email = (req.Email ?? string.Empty).Trim().ToLowerInvariant();
            if (throttle.LockedFor(email) is { } wait)
            {
                return Results.Json(
                    new { message = $"Đăng nhập sai quá nhiều lần. Thử lại sau {Math.Ceiling(wait.TotalMinutes)} phút." },
                    statusCode: StatusCodes.Status429TooManyRequests);
            }
            var user = await db.Users.FirstOrDefaultAsync(u => u.Email == email);
            if (user is null || string.IsNullOrEmpty(user.PasswordHash))
            {
                throttle.Fail(email);
                return Results.Json(new { message = "Email hoặc mật khẩu không đúng." }, statusCode: StatusCodes.Status401Unauthorized);
            }
            var verified = hasher.VerifyHashedPassword(user, user.PasswordHash, req.Password ?? string.Empty);
            if (verified == PasswordVerificationResult.Failed)
            {
                throttle.Fail(email);
                return Results.Json(new { message = "Email hoặc mật khẩu không đúng." }, statusCode: StatusCodes.Status401Unauthorized);
            }
            if (!user.IsActive)
                return Results.Json(new { message = "Tài khoản đã bị vô hiệu hóa. Liên hệ quản trị viên." }, statusCode: StatusCodes.Status403Forbidden);
            throttle.Succeed(email);
            if (verified == PasswordVerificationResult.SuccessRehashNeeded)
                user.PasswordHash = hasher.HashPassword(user, req.Password!);
            user.LastLoginAtUtc = DateTime.UtcNow;
            await db.SaveChangesAsync();
            await AuditAsync(db, user.Email, "AUTH_LOGIN", "User", user.Id.ToString(), "User authenticated with password.");
            return Results.Ok(new AuthResponse(tokens.IssueToken(user), ToDto(user)));
        }).RequireRateLimiting("auth");

        // ------------------------------------------------------------------ profile
        api.MapGet("/auth/me", async (ClaimsPrincipal principal, AcademyDbContext db) =>
        {
            var user = UserId(principal) is { } uid ? await db.Users.FindAsync(uid) : null;
            if (user is null || !user.IsActive) return Results.Unauthorized();
            return Results.Ok(ToDto(user));
        }).RequireAuthorization();

        api.MapPut("/auth/me", async (UpdateProfileRequest req, ClaimsPrincipal principal, AcademyDbContext db) =>
        {
            var user = UserId(principal) is { } uid ? await db.Users.FindAsync(uid) : null;
            if (user is null || !user.IsActive) return Results.Unauthorized();
            var name = ContentSanitizer.SanitizeText(req.DisplayName ?? string.Empty).Trim();
            if (name.Length < 2 || name.Length > 120) return Results.BadRequest(new { message = "Tên hiển thị từ 2 đến 120 ký tự." });
            user.DisplayName = name;
            await db.SaveChangesAsync();
            return Results.Ok(ToDto(user));
        }).RequireAuthorization();

        api.MapPost("/auth/change-password", async (ChangePasswordRequest req, ClaimsPrincipal principal, AcademyDbContext db, IPasswordHasher<AcademyUser> hasher) =>
        {
            var user = UserId(principal) is { } uid ? await db.Users.FindAsync(uid) : null;
            if (user is null || !user.IsActive) return Results.Unauthorized();
            if (!string.IsNullOrEmpty(user.PasswordHash) &&
                hasher.VerifyHashedPassword(user, user.PasswordHash, req.CurrentPassword ?? string.Empty) == PasswordVerificationResult.Failed)
            {
                return Results.BadRequest(new { message = "Mật khẩu hiện tại không đúng." });
            }
            if (PasswordPolicy.Validate(req.NewPassword) is { } pwError) return Results.BadRequest(new { message = pwError });
            user.PasswordHash = hasher.HashPassword(user, req.NewPassword);
            user.SecurityStamp = Guid.NewGuid();
            await db.SaveChangesAsync();
            await AuditAsync(db, user.Email, "AUTH_PASSWORD_CHANGED", "User", user.Id.ToString(), "Password changed by the account owner.");
            return Results.NoContent();
        }).RequireAuthorization();

        // ------------------------------------------------------------------ password reset
        api.MapPost("/auth/forgot-password", async (ForgotPasswordRequest req, AcademyDbContext db, PlatformOptions opt, IEmailSender mail, CancellationToken ct) =>
        {
            // Same answer whether or not the address exists, so this cannot be used to probe accounts.
            var accepted = Results.Accepted(value: new { message = "Nếu email tồn tại, liên kết đặt lại mật khẩu đã được gửi." });
            if (!opt.PasswordResetEnabled) return Results.Json(new { message = "Chức năng đặt lại mật khẩu chưa được cấu hình." }, statusCode: StatusCodes.Status503ServiceUnavailable);
            var email = (req.Email ?? string.Empty).Trim().ToLowerInvariant();
            var user = await db.Users.FirstOrDefaultAsync(u => u.Email == email, ct);
            if (user is null || !user.IsActive) return accepted;

            var now = DateTime.UtcNow;
            var recent = await db.PasswordResetTokens.CountAsync(t => t.UserId == user.Id && t.CreatedAtUtc > now.AddHours(-1), ct);
            if (recent >= 3) return accepted;
            foreach (var old in await db.PasswordResetTokens.Where(t => t.UserId == user.Id && t.UsedAtUtc == null).ToListAsync(ct))
                old.UsedAtUtc = now;
            var raw = TokenUtil.Random(32);
            db.PasswordResetTokens.Add(new PasswordResetToken { UserId = user.Id, TokenHash = TokenUtil.Sha256(raw), ExpiresAtUtc = now.AddMinutes(30) });
            await db.SaveChangesAsync(ct);

            var link = $"{opt.PublicUrl}/#/reset-password?token={Uri.EscapeDataString(raw)}";
            var text = $"Xin chào {user.DisplayName},\n\nBạn (hoặc ai đó) vừa yêu cầu đặt lại mật khẩu OneNetLab. Mở liên kết sau trong 30 phút để đặt mật khẩu mới:\n{link}\n\nNếu không phải bạn, hãy bỏ qua email này.";
            var html = $"<p>Xin chào {System.Net.WebUtility.HtmlEncode(user.DisplayName)},</p><p>Bạn (hoặc ai đó) vừa yêu cầu đặt lại mật khẩu OneNetLab. Liên kết có hiệu lực trong 30 phút:</p><p><a href=\"{System.Net.WebUtility.HtmlEncode(link)}\">Đặt lại mật khẩu</a></p><p>Nếu không phải bạn, hãy bỏ qua email này.</p>";
            await mail.SendAsync(user.Email, "OneNetLab — Đặt lại mật khẩu", text, html, ct);
            await AuditAsync(db, user.Email, "AUTH_RESET_REQUESTED", "User", user.Id.ToString(), "Password reset link issued.");
            return accepted;
        }).RequireRateLimiting("auth");

        api.MapPost("/auth/reset-password", async (ResetPasswordRequest req, AcademyDbContext db, IPasswordHasher<AcademyUser> hasher) =>
        {
            if (PasswordPolicy.Validate(req.Password) is { } pwError) return Results.BadRequest(new { message = pwError });
            var hash = TokenUtil.Sha256(req.Token ?? string.Empty);
            var token = await db.PasswordResetTokens.FirstOrDefaultAsync(t => t.TokenHash == hash);
            if (token is null || token.UsedAtUtc is not null || token.ExpiresAtUtc < DateTime.UtcNow)
                return Results.BadRequest(new { message = "Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn." });
            var user = await db.Users.FindAsync(token.UserId);
            if (user is null || !user.IsActive) return Results.BadRequest(new { message = "Tài khoản không khả dụng." });
            user.PasswordHash = hasher.HashPassword(user, req.Password);
            user.SecurityStamp = Guid.NewGuid();
            token.UsedAtUtc = DateTime.UtcNow;
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException) { return Results.BadRequest(new { message = "Liên kết đã được sử dụng." }); }
            await AuditAsync(db, user.Email, "AUTH_PASSWORD_RESET", "User", user.Id.ToString(), "Password reset with emailed token.");
            return Results.NoContent();
        }).RequireRateLimiting("auth");

        // ------------------------------------------------------------------ Google OAuth
        api.MapGet("/auth/google/start", async (HttpContext http, string? returnTo, PlatformOptions opt, IGoogleOAuthClient google, AcademyDbContext db, CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            if (!opt.GoogleEnabled) return Results.Redirect("/#/login?error=google_disabled");
            var state = TokenUtil.Random(24);
            var verifier = TokenUtil.Random(48);
            var now = DateTime.UtcNow;
            if (db.Database.IsRelational())
                await db.OAuthGrants.Where(g => g.ExpiresAtUtc <= now).ExecuteDeleteAsync(ct);
            else
                db.OAuthGrants.RemoveRange(db.OAuthGrants.Where(g => g.ExpiresAtUtc <= now));
            db.OAuthGrants.Add(new OAuthGrant
            {
                Id = TokenUtil.Sha256($"state:{state}"), Verifier = verifier,
                ReturnTo = SafeReturn(returnTo), ExpiresAtUtc = now.AddMinutes(10)
            });
            await db.SaveChangesAsync(ct);
            http.Response.Cookies.Append(StateCookie, state, new CookieOptions
            {
                HttpOnly = true,
                Secure = opt.PublicUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase),
                SameSite = SameSiteMode.Lax,
                Path = StateCookiePath,
                MaxAge = TimeSpan.FromMinutes(10),
            });
            return Results.Redirect(google.BuildAuthorizeUrl(state, TokenUtil.PkceChallenge(verifier)));
        }).RequireRateLimiting("auth");

        api.MapGet("/auth/google/callback", async (
            SiteSettings settings,
            HttpContext http, string? code, string? state, string? error,
            PlatformOptions opt, IGoogleOAuthClient google, AcademyDbContext db, CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            if (!opt.GoogleEnabled) return Results.Redirect("/#/login?error=google_disabled");
            var cookie = http.Request.Cookies[StateCookie];
            http.Response.Cookies.Delete(StateCookie, new CookieOptions { Path = StateCookiePath });
            if (string.IsNullOrEmpty(state) || string.IsNullOrEmpty(cookie) ||
                !TokenUtil.FixedTimeEquals(cookie, state))
            {
                return LoginRedirect(opt, "google_state");
            }
            var st = await ConsumeGrantAsync(db, $"state:{state}", ct);
            if (st is null) return LoginRedirect(opt, "google_state");

            if (error == "access_denied") return LoginRedirect(opt, "google_cancelled", st.ReturnTo);
            if (!string.IsNullOrEmpty(error) || string.IsNullOrEmpty(code)) return LoginRedirect(opt, "google_failed", st.ReturnTo);
            GoogleUserInfo? info;
            try { info = await google.CompleteAsync(code, st.Verifier, ct); }
            catch (Exception ex) when (!ct.IsCancellationRequested &&
                ex is HttpRequestException or OperationCanceledException or System.Text.Json.JsonException)
            {
                return LoginRedirect(opt, "google_failed", st.ReturnTo);
            }
            if (info is null || string.IsNullOrEmpty(info.Sub)) return LoginRedirect(opt, "google_failed", st.ReturnTo);
            if (string.IsNullOrEmpty(info.Email) || !info.EmailVerified) return LoginRedirect(opt, "google_unverified", st.ReturnTo);

            var email = info.Email.Trim().ToLowerInvariant();
            var now = DateTime.UtcNow;
            var user = await db.Users.FirstOrDefaultAsync(u => u.GoogleSubject == info.Sub, ct)
                       ?? await db.Users.FirstOrDefaultAsync(u => u.Email == email, ct);
            var avatar = info.Picture is { Length: > 0 and <= 512 } p && p.StartsWith("https://") ? p : null;
            if (user is null)
            {
                if (!settings.On("ACADEMY_ALLOW_REGISTRATION")) return LoginRedirect(opt, "registration_closed");
                var name = ContentSanitizer.SanitizeText(info.Name ?? email.Split('@')[0]).Trim();
                user = new AcademyUser
                {
                    Email = email,
                    DisplayName = name.Length is >= 2 and <= 120 ? name : email.Split('@')[0],
                    Role = "learner",
                    PasswordHash = string.Empty,
                    GoogleSubject = info.Sub,
                    AvatarUrl = avatar,
                    EmailVerified = true,
                    // The Google button sits under a notice that continuing accepts the Terms of Use.
                    TermsVersion = opt.TermsVersion,
                    TermsAcceptedAtUtc = now,
                };
                db.Users.Add(user);
                await db.SaveChangesAsync(ct);
                await AuditAsync(db, user.Email, "AUTH_REGISTER_GOOGLE", "User", user.Id.ToString(), $"Registered with Google; accepted terms {opt.TermsVersion}.");
            }
            else
            {
                if (!user.IsActive) return LoginRedirect(opt, "account_disabled");
                if (user.GoogleSubject is null) user.GoogleSubject = info.Sub;
                else if (user.GoogleSubject != info.Sub) return LoginRedirect(opt, "google_mismatch", st.ReturnTo);
                user.EmailVerified = true;
                user.AvatarUrl ??= avatar;
            }
            user.LastLoginAtUtc = now;
            await db.SaveChangesAsync(ct);
            await AuditAsync(db, user.Email, "AUTH_LOGIN_GOOGLE", "User", user.Id.ToString(), "User authenticated with Google.");

            var oneTime = TokenUtil.Random(32);
            db.OAuthGrants.Add(new OAuthGrant
            {
                Id = TokenUtil.Sha256($"code:{oneTime}"), UserId = user.Id,
                SecurityStamp = user.SecurityStamp, ExpiresAtUtc = DateTime.UtcNow.AddMinutes(2)
            });
            await db.SaveChangesAsync(ct);
            return Results.Redirect($"{opt.PublicUrl}/#/auth/callback?code={Uri.EscapeDataString(oneTime)}&next={Uri.EscapeDataString(st.ReturnTo)}");
        });

        api.MapPost("/auth/exchange", async (OAuthExchangeRequest req, AcademyDbContext db, AuthTokenService tokens, CancellationToken ct) =>
        {
            var grant = string.IsNullOrEmpty(req.Code) ? null : await ConsumeGrantAsync(db, $"code:{req.Code}", ct);
            if (grant?.UserId is not Guid uid)
                return Results.Json(new { message = "Phiên đăng nhập Google đã hết hạn. Vui lòng thử lại." }, statusCode: StatusCodes.Status401Unauthorized);
            var user = await db.Users.FindAsync([uid], ct);
            if (user is null || !user.IsActive || user.SecurityStamp != grant.SecurityStamp) return Results.Unauthorized();
            return Results.Ok(new AuthResponse(tokens.IssueToken(user), ToDto(user)));
        }).RequireRateLimiting("auth");
    }

    internal static bool MailAddressValid(string email)
    {
        if (email.Length is < 5 or > 160) return false;
        try
        {
            var addr = new System.Net.Mail.MailAddress(email);
            return addr.Address == email && email.Contains('.', StringComparison.Ordinal);
        }
        catch (FormatException)
        {
            return false;
        }
    }
}
