using System.Collections.Concurrent;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Academy.Api.Data;
using Academy.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace Academy.Api.Services.Admin;

/// <summary>
/// Settings an administrator may change while the site runs. A value saved here wins over the environment
/// variable of the same name; without either the default counts. One API process serves the site, so the
/// values are kept in memory.
/// </summary>
public sealed partial class SiteSettings(IConfiguration config)
{
    public sealed record Rule(string Default, Func<string, bool> Valid, bool Secret = false);

    private static Rule Whole(int fallback, int min, int max) =>
        new(fallback.ToString(CultureInfo.InvariantCulture), v => int.TryParse(v, NumberStyles.None, CultureInfo.InvariantCulture, out var n) && n >= min && n <= max);
    private static Rule Flag(bool fallback) => new(fallback ? "true" : "false", v => v is "true" or "false");

    public static readonly IReadOnlyDictionary<string, Rule> Rules = new Dictionary<string, Rule>
    {
        ["ACADEMY_AI_ENABLED"] = Flag(true),
        ["ACADEMY_AI_MODEL"] = new("deepseek-ai/DeepSeek-V4.1-Flash-1214", v => ModelName().IsMatch(v)),
        ["ACADEMY_AI_REASONING"] = new("low", v => v is "none" or "low" or "medium" or "high"),
        ["ACADEMY_AI_MAX_TOKENS"] = Whole(3000, 256, 8192),
        ["ACADEMY_AI_TEMPERATURE"] = new("0.2", v => double.TryParse(v, NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var n) && n is >= 0 and <= 1.5),
        ["ACADEMY_AI_DAILY_LIMIT"] = Whole(10, 0, 1000),
        ["ACADEMY_AI_DAILY_PER_IP"] = Whole(400, 0, 100_000),
        ["ACADEMY_AI_DAILY_TOTAL"] = Whole(1000, 0, 1_000_000),
        ["ACADEMY_AI_PER_MINUTE"] = Whole(6, 1, 1000),
        ["ACADEMY_AI_ROUNDS"] = Whole(3, 0, 8),
        ["ACADEMY_ALLOW_REGISTRATION"] = Flag(true),
        ["GA4_MEASUREMENT_ID"] = new("", v => v == "" || Measurement().IsMatch(v)),
        ["GA4_PROPERTY_ID"] = new("", v => v == "" || Digits().IsMatch(v)),
        ["GSC_SITE"] = new("", v => v == "" || SearchSite().IsMatch(v)),
        ["GSC_VERIFICATION_FILE"] = new("", v => v == "" || VerificationFile().IsMatch(v)),
        ["GOOGLE_SERVICE_KEY"] = new("", v => v == "" || GoogleReports.ReadKey(v) is not null, Secret: true),
    };

    [GeneratedRegex(@"^[\w.:/-]{1,120}$")] private static partial Regex ModelName();
    [GeneratedRegex("^G-[A-Z0-9]{4,20}$")] private static partial Regex Measurement();
    [GeneratedRegex("^[0-9]{4,15}$")] private static partial Regex Digits();
    [GeneratedRegex(@"^(sc-domain:[a-z0-9.-]{3,200}|https://[a-z0-9.-]{3,200}/)$")] private static partial Regex SearchSite();
    [GeneratedRegex("^google[0-9a-f]{8,40}\\.html$")] private static partial Regex VerificationFile();

    private readonly ConcurrentDictionary<string, string> _saved = new();
    // Changing ACADEMY_JWT_SECRET makes saved secrets unreadable: they are entered again then.
    private readonly byte[] _key = HKDF.DeriveKey(HashAlgorithmName.SHA256, Encoding.UTF8.GetBytes(config["ACADEMY_JWT_SECRET"] ?? "development"), 32, info: "site-settings"u8.ToArray());

    public string Get(string name)
    {
        var rule = Rules[name];
        if (_saved.TryGetValue(name, out var saved)) return saved;
        var given = config[name]?.Trim() ?? "";
        if (rule.Default is "true" or "false") given = given.ToLowerInvariant();
        return given.Length > 0 && rule.Valid(given) ? given : rule.Default;
    }

    public int Int(string name) => int.Parse(Get(name), CultureInfo.InvariantCulture);
    public double Number(string name) => double.Parse(Get(name), CultureInfo.InvariantCulture);
    public bool On(string name) => Get(name) == "true";

    public async Task LoadAsync(AcademyDbContext db, ILogger log)
    {
        foreach (var row in await db.SiteSettings.AsNoTracking().ToListAsync())
        {
            if (!Rules.TryGetValue(row.Name, out var rule)) continue;
            var value = rule.Secret ? Decrypt(row.Value) : row.Value;
            if (value is not null && rule.Valid(value)) _saved[row.Name] = value;
            else log.LogWarning("The saved setting {Name} cannot be used. Enter it again on the admin page.", row.Name);
        }
    }

    /// <summary>Saves all or nothing. Null goes back to the value of the environment. Returns the name that is wrong.</summary>
    public async Task<string?> SaveAsync(AcademyDbContext db, IReadOnlyDictionary<string, string?> values, CancellationToken ct)
    {
        foreach (var (name, value) in values)
            if (!Rules.TryGetValue(name, out var rule) || value is not null && !rule.Valid(value.Trim())) return name;
        foreach (var (name, value) in values)
        {
            var row = await db.SiteSettings.FindAsync([name], ct);
            if (value is null) { if (row is not null) db.SiteSettings.Remove(row); continue; }
            if (row is null) db.SiteSettings.Add(row = new SiteSetting { Name = name });
            row.Value = Rules[name].Secret ? Encrypt(value.Trim()) : value.Trim();
            row.UpdatedAtUtc = DateTime.UtcNow;
        }
        await db.SaveChangesAsync(ct);
        foreach (var (name, value) in values)
            if (value is null) _saved.TryRemove(name, out _);
            else _saved[name] = value.Trim();
        return null;
    }

    private string Encrypt(string text)
    {
        var nonce = RandomNumberGenerator.GetBytes(12);
        var plain = Encoding.UTF8.GetBytes(text);
        var cipher = new byte[plain.Length];
        var tag = new byte[16];
        using var aes = new AesGcm(_key, 16);
        aes.Encrypt(nonce, plain, cipher, tag);
        return Convert.ToBase64String([.. nonce, .. tag, .. cipher]);
    }

    private string? Decrypt(string text)
    {
        try
        {
            var all = Convert.FromBase64String(text);
            var plain = new byte[all.Length - 28];
            using var aes = new AesGcm(_key, 16);
            aes.Decrypt(all.AsSpan(0, 12), all.AsSpan(28), all.AsSpan(12, 16), plain);
            return Encoding.UTF8.GetString(plain);
        }
        catch (Exception ex) when (ex is FormatException or CryptographicException or ArgumentException or OverflowException) { return null; }
    }
}
