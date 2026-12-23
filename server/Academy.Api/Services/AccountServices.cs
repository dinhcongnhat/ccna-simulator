using System.Net;
using System.Net.Http.Headers;
using System.Net.Mail;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Extensions.Caching.Memory;

namespace Academy.Api.Services;

/// <summary>Deployment settings for sign-in, terms and outgoing mail, read once from configuration / env.</summary>
public sealed class PlatformOptions
{
    /// <summary>Public origin of the web app, e.g. https://netlab.example.com (no trailing slash).</summary>
    public string PublicUrl { get; init; } = "http://localhost:5173";
    public string? GoogleClientId { get; init; }
    public string? GoogleClientSecret { get; init; }
    public string GoogleRedirectUri { get; init; } = string.Empty;
    public string TermsVersion { get; init; } = "2026-12-21";
    public bool AllowRegistration { get; init; } = true;
    public SmtpSettings? Smtp { get; init; }

    public bool GoogleEnabled => GoogleClientId is not null && GoogleClientSecret is not null && GoogleConfigurationError is null;
    public string? GoogleConfigurationError
    {
        get
        {
            if (GoogleClientId is null && GoogleClientSecret is null) return null;
            if (string.IsNullOrWhiteSpace(GoogleClientId) || string.IsNullOrWhiteSpace(GoogleClientSecret))
                return "Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.";
            if (!GoogleClientId.EndsWith(".apps.googleusercontent.com", StringComparison.Ordinal) || GoogleClientId.Any(char.IsWhiteSpace))
                return "GOOGLE_CLIENT_ID must be a Google Web application client ID.";
            if (!ValidWebUrl(PublicUrl, "/"))
                return "ACADEMY_PUBLIC_URL must be an HTTPS origin or a local development origin.";
            if (!ValidWebUrl(GoogleRedirectUri, "/api/v1/auth/google/callback"))
                return "GOOGLE_REDIRECT_URI must point to the Google callback endpoint.";
            return null;
        }
    }

    private static bool ValidWebUrl(string value, string path) =>
        Uri.TryCreate(value, UriKind.Absolute, out var url) &&
        (url.Scheme == Uri.UriSchemeHttps || (url.Scheme == Uri.UriSchemeHttp && url.IsLoopback)) &&
        url.UserInfo.Length == 0 && url.AbsolutePath == path && url.Query.Length == 0 && url.Fragment.Length == 0;

    public bool PasswordResetEnabled => Smtp is not null;

    public static PlatformOptions From(IConfiguration c)
    {
        var publicUrl = (c["ACADEMY_PUBLIC_URL"] ?? "http://localhost:5173").Trim().TrimEnd('/');
        var smtpHost = c["SMTP_HOST"];
        return new PlatformOptions
        {
            PublicUrl = publicUrl,
            GoogleClientId = Blank(c["GOOGLE_CLIENT_ID"]),
            GoogleClientSecret = Blank(c["GOOGLE_CLIENT_SECRET"]),
            GoogleRedirectUri = Blank(c["GOOGLE_REDIRECT_URI"]) ?? $"{publicUrl}/api/v1/auth/google/callback",
            TermsVersion = Blank(c["ACADEMY_TERMS_VERSION"]) ?? "2026-12-21",
            AllowRegistration = !string.Equals(c["ACADEMY_ALLOW_REGISTRATION"], "false", StringComparison.OrdinalIgnoreCase),
            Smtp = string.IsNullOrWhiteSpace(smtpHost)
                ? null
                : new SmtpSettings(
                    smtpHost.Trim(),
                    int.TryParse(c["SMTP_PORT"], out var port) ? port : 587,
                    Blank(c["SMTP_USERNAME"]),
                    Blank(c["SMTP_PASSWORD"]),
                    Blank(c["SMTP_FROM"]) ?? "no-reply@localhost",
                    Blank(c["SMTP_FROM_NAME"]) ?? "OneNetLab",
                    !string.Equals(c["SMTP_USE_SSL"], "false", StringComparison.OrdinalIgnoreCase)),
        };
    }

    private static string? Blank(string? v) => string.IsNullOrWhiteSpace(v) ? null : v.Trim();
}

public sealed record SmtpSettings(string Host, int Port, string? Username, string? Password, string From, string FromName, bool UseSsl);

/// <summary>Rules shared by registration, password change and password reset.</summary>
public static class PasswordPolicy
{
    public const int MinLength = 8;

    /// <summary>Null when acceptable, otherwise a message for the user.</summary>
    public static string? Validate(string? password)
    {
        if (string.IsNullOrEmpty(password) || password.Length < MinLength)
            return $"Mật khẩu tối thiểu {MinLength} ký tự.";
        if (password.Length > 128) return "Mật khẩu tối đa 128 ký tự.";
        if (!password.Any(char.IsLetter) || !password.Any(char.IsDigit))
            return "Mật khẩu cần có cả chữ và số.";
        return null;
    }
}

/// <summary>Per-account brute-force protection: 5 failures in 15 minutes lock the account for 15 minutes.</summary>
public sealed class LoginThrottle(IMemoryCache cache)
{
    private const int MaxFailures = 5;
    private static readonly TimeSpan Window = TimeSpan.FromMinutes(15);

    private sealed class Counter
    {
        public int Failures;
        public DateTimeOffset? LockedUntil;
    }

    private static string Key(string email) => $"login-fail:{email}";

    public TimeSpan? LockedFor(string email)
    {
        if (cache.TryGetValue<Counter>(Key(email), out var c) && c?.LockedUntil is { } until && until > DateTimeOffset.UtcNow)
            return until - DateTimeOffset.UtcNow;
        return null;
    }

    public void Fail(string email)
    {
        var c = cache.GetOrCreate(Key(email), e =>
        {
            e.AbsoluteExpirationRelativeToNow = Window;
            return new Counter();
        })!;
        c.Failures++;
        if (c.Failures >= MaxFailures) c.LockedUntil = DateTimeOffset.UtcNow.Add(Window);
    }

    public void Succeed(string email) => cache.Remove(Key(email));
}

public interface IEmailSender
{
    Task<bool> SendAsync(string to, string subject, string textBody, string htmlBody, CancellationToken ct);
}

public sealed class SmtpEmailSender(PlatformOptions options, ILogger<SmtpEmailSender> logger) : IEmailSender
{
    public async Task<bool> SendAsync(string to, string subject, string textBody, string htmlBody, CancellationToken ct)
    {
        var smtp = options.Smtp;
        if (smtp is null)
        {
            logger.LogWarning("Email to {Recipient} not sent: SMTP is not configured (set SMTP_HOST).", MaskEmail(to));
            return false;
        }
        try
        {
            using var message = new MailMessage
            {
                From = new MailAddress(smtp.From, smtp.FromName, Encoding.UTF8),
                Subject = subject,
                SubjectEncoding = Encoding.UTF8,
                Body = textBody,
                BodyEncoding = Encoding.UTF8,
            };
            message.To.Add(to);
            message.AlternateViews.Add(AlternateView.CreateAlternateViewFromString(htmlBody, Encoding.UTF8, "text/html"));
            using var client = new SmtpClient(smtp.Host, smtp.Port) { EnableSsl = smtp.UseSsl };
            if (smtp.Username is not null)
                client.Credentials = new NetworkCredential(smtp.Username, smtp.Password);
            await client.SendMailAsync(message, ct);
            return true;
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Failed to send email to {Recipient}.", MaskEmail(to));
            return false;
        }
    }

    private static string MaskEmail(string email)
    {
        var at = email.IndexOf('@');
        return at <= 1 ? "***" : $"{email[0]}***{email[at..]}";
    }
}

public sealed record GoogleUserInfo(
    [property: JsonPropertyName("sub")] string Sub,
    [property: JsonPropertyName("email")] string? Email,
    [property: JsonPropertyName("email_verified")] bool EmailVerified,
    [property: JsonPropertyName("name")] string? Name,
    [property: JsonPropertyName("picture")] string? Picture);

public interface IGoogleOAuthClient
{
    string BuildAuthorizeUrl(string state, string codeChallenge);
    /// <summary>Exchanges the authorization code and returns the signed-in Google account, or null.</summary>
    Task<GoogleUserInfo?> CompleteAsync(string code, string codeVerifier, CancellationToken ct);
}

/// <summary>
/// Google OAuth 2.0 authorization-code flow with PKCE, run server-side so the client secret never
/// reaches the browser. The profile comes from the userinfo endpoint using the access token Google
/// returned to us directly over TLS in exchange for the code and our secret.
/// </summary>
public sealed class GoogleOAuthClient(HttpClient http, PlatformOptions options, ILogger<GoogleOAuthClient> logger) : IGoogleOAuthClient
{
    private const string AuthorizeEndpoint = "https://accounts.google.com/o/oauth2/v2/auth";
    private const string TokenEndpoint = "https://oauth2.googleapis.com/token";
    private const string UserInfoEndpoint = "https://openidconnect.googleapis.com/v1/userinfo";

    public string BuildAuthorizeUrl(string state, string codeChallenge)
    {
        var q = new Dictionary<string, string>
        {
            ["client_id"] = options.GoogleClientId ?? string.Empty,
            ["redirect_uri"] = options.GoogleRedirectUri,
            ["response_type"] = "code",
            ["scope"] = "openid email profile",
            ["state"] = state,
            ["code_challenge"] = codeChallenge,
            ["code_challenge_method"] = "S256",
            ["prompt"] = "select_account",
            ["access_type"] = "online",
        };
        return AuthorizeEndpoint + "?" + string.Join("&", q.Select(kv => $"{kv.Key}={Uri.EscapeDataString(kv.Value)}"));
    }

    public async Task<GoogleUserInfo?> CompleteAsync(string code, string codeVerifier, CancellationToken ct)
    {
        using var tokenResp = await http.PostAsync(TokenEndpoint, new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["code"] = code,
            ["client_id"] = options.GoogleClientId ?? string.Empty,
            ["client_secret"] = options.GoogleClientSecret ?? string.Empty,
            ["redirect_uri"] = options.GoogleRedirectUri,
            ["grant_type"] = "authorization_code",
            ["code_verifier"] = codeVerifier,
        }), ct);
        if (!tokenResp.IsSuccessStatusCode)
        {
            logger.LogWarning("Google token exchange failed with HTTP {Status}.", (int)tokenResp.StatusCode);
            return null;
        }
        using var tokenDoc = JsonDocument.Parse(await tokenResp.Content.ReadAsStringAsync(ct));
        if (!tokenDoc.RootElement.TryGetProperty("access_token", out var at) || at.GetString() is not { Length: > 0 } accessToken)
            return null;

        using var req = new HttpRequestMessage(HttpMethod.Get, UserInfoEndpoint);
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        using var infoResp = await http.SendAsync(req, ct);
        if (!infoResp.IsSuccessStatusCode)
        {
            logger.LogWarning("Google userinfo failed with HTTP {Status}.", (int)infoResp.StatusCode);
            return null;
        }
        return await infoResp.Content.ReadFromJsonAsync<GoogleUserInfo>(cancellationToken: ct);
    }
}

public static class TokenUtil
{
    /// <summary>URL-safe random token of <paramref name="bytes"/> bytes.</summary>
    public static string Random(int bytes = 32) =>
        Convert.ToBase64String(RandomNumberGenerator.GetBytes(bytes)).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    public static string Sha256(string value) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value)));

    /// <summary>PKCE S256 challenge for a verifier.</summary>
    public static string PkceChallenge(string verifier) =>
        Convert.ToBase64String(SHA256.HashData(Encoding.ASCII.GetBytes(verifier))).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    public static bool FixedTimeEquals(string a, string b) =>
        CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(a), Encoding.UTF8.GetBytes(b));
}
