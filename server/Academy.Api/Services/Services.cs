using System.IdentityModel.Tokens.Jwt;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Academy.Api.Models;
using Microsoft.IdentityModel.Tokens;

namespace Academy.Api.Services;

public sealed class AuthTokenService
{
    private readonly string _secret;
    private readonly string _issuer;
    private readonly string _audience;

    public AuthTokenService(IConfiguration config)
    {
        _secret = config["ACADEMY_JWT_SECRET"]
            ?? DevFallbackSecret;
        _issuer = config["ACADEMY_JWT_ISSUER"] ?? "network-academy-api";
        _audience = config["ACADEMY_JWT_AUDIENCE"] ?? "network-academy-web";
    }

    private const string DevFallbackSecret = "dev-only-network-academy-jwt-signing-key-32chars-min!";
    private static readonly string[] KnownWeakSecrets =
    [
        DevFallbackSecret,
        "replace_with_at_least_32_characters_secret_key!",
        "REPLACE_WITH_AT_LEAST_32_CHARS_RANDOM_SECRET_KEY",
    ];

    /// <summary>Refuses to start outside Development without a strong, non-default JWT signing secret.</summary>
    public static void EnsureProductionSecret(IConfiguration config, IHostEnvironment env)
    {
        if (env.IsDevelopment()) return;
        var secret = config["ACADEMY_JWT_SECRET"];
        if (string.IsNullOrWhiteSpace(secret) || secret.Length < 32 || KnownWeakSecrets.Contains(secret, StringComparer.Ordinal))
        {
            throw new InvalidOperationException(
                "ACADEMY_JWT_SECRET must be set to a random value of at least 32 characters in non-Development environments " +
                "(e.g. `openssl rand -base64 48`).");
        }
    }

    public SymmetricSecurityKey SigningKey => new(Encoding.UTF8.GetBytes(_secret));
    public string Issuer => _issuer;
    public string Audience => _audience;

    public string IssueToken(AcademyUser user)
    {
        var claims = new[]
        {
            new Claim(JwtRegisteredClaimNames.Sub, user.Id.ToString()),
            new Claim(ClaimTypes.NameIdentifier, user.Id.ToString()),
            new Claim(JwtRegisteredClaimNames.Email, user.Email),
            new Claim(ClaimTypes.Email, user.Email),
            new Claim(ClaimTypes.Name, user.DisplayName),
            new Claim(ClaimTypes.Role, user.Role),
            new Claim("security_stamp", user.SecurityStamp.ToString()),
        };

        var creds = new SigningCredentials(SigningKey, SecurityAlgorithms.HmacSha256);
        var token = new JwtSecurityToken(
            issuer: _issuer,
            audience: _audience,
            claims: claims,
            expires: DateTime.UtcNow.AddHours(8),
            signingCredentials: creds
        );
        return new JwtSecurityTokenHandler().WriteToken(token);
    }
}

public static partial class ContentSanitizer
{
    [GeneratedRegex(@"<\s*(script|iframe|object|embed|svg)[^>]*>[\s\S]*?<\s*/\s*\1\s*>", RegexOptions.IgnoreCase)]
    private static partial Regex DangerousTagBlock();

    [GeneratedRegex(@"\son[a-z]+\s*=\s*(['""]).*?\1", RegexOptions.IgnoreCase)]
    private static partial Regex InlineEventAttr();

    [GeneratedRegex(@"javascript\s*:", RegexOptions.IgnoreCase)]
    private static partial Regex JavascriptUri();

    /// <summary>Strips executable HTML/SVG tags and inline event handlers from untrusted imported text.</summary>
    public static string SanitizeText(string input)
    {
        if (string.IsNullOrEmpty(input)) return string.Empty;
        var clean = DangerousTagBlock().Replace(input, string.Empty);
        clean = InlineEventAttr().Replace(clean, string.Empty);
        clean = JavascriptUri().Replace(clean, string.Empty);
        return clean.Trim();
    }

    public static string NormalizeFingerprint(string stem)
    {
        var cleaned = Regex.Replace(stem.ToLowerInvariant(), @"[^a-z0-9\p{L}]+", " ").Trim();
        return cleaned.Length > 500 ? cleaned[..500] : cleaned;
    }
}

public interface IGraderClient
{
    Task<string> CheckHealthAsync(CancellationToken ct = default);
    Task<JsonDocument> GradeAsync(GraderJobPayload payload, CancellationToken ct = default);
}

public sealed class HttpGraderClient : IGraderClient
{
    private readonly HttpClient _http;
    private readonly string _secret;

    public HttpGraderClient(HttpClient http, IConfiguration config)
    {
        _http = http;
        _http.BaseAddress = new Uri(config["GRADER_BASE_URL"] ?? "http://127.0.0.1:4190");
        // A job may wait a minute for its turn in the grader and then runs for up to ten seconds.
        _http.Timeout = TimeSpan.FromSeconds(90);
        _secret = config["GRADER_SHARED_SECRET"] ?? string.Empty;
    }

    public async Task<string> CheckHealthAsync(CancellationToken ct = default)
    {
        try
        {
            using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
            limit.CancelAfter(TimeSpan.FromSeconds(15));
            using var resp = await _http.GetAsync("/health", limit.Token);
            return resp.IsSuccessStatusCode ? "online" : $"error-{(int)resp.StatusCode}";
        }
        catch
        {
            return "offline";
        }
    }

    public async Task<JsonDocument> GradeAsync(GraderJobPayload payload, CancellationToken ct = default)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, "/grade")
        {
            Content = JsonContent.Create(payload, options: new JsonSerializerOptions
            {
                PropertyNamingPolicy = JsonNamingPolicy.CamelCase
            })
        };
        if (!string.IsNullOrEmpty(_secret))
        {
            req.Headers.Add("x-grader-secret", _secret);
        }
        using var resp = await _http.SendAsync(req, ct);
        var text = await resp.Content.ReadAsStringAsync(ct);
        if (!resp.IsSuccessStatusCode)
        {
            throw new InvalidOperationException($"Grader returned HTTP {(int)resp.StatusCode}: {text}");
        }
        return JsonDocument.Parse(text);
    }
}
