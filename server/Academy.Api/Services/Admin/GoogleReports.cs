using System.Globalization;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Caching.Memory;

namespace Academy.Api.Services.Admin;

/// <summary>Numbers of Google Analytics 4 and Search Console, read with a service account that may only look.</summary>
public sealed class GoogleReports(HttpClient http, SiteSettings settings, IMemoryCache cache)
{
    public sealed record ServiceKey(string Email, string Pem);
    public sealed record Row(string Key, double[] Values);
    public sealed record Report(string? Error, IReadOnlyDictionary<string, List<Row>> Tables);

    private const string TokenUrl = "https://oauth2.googleapis.com/token";
    private const string AnalyticsScope = "https://www.googleapis.com/auth/analytics.readonly";
    private const string SearchScope = "https://www.googleapis.com/auth/webmasters.readonly";

    /// <summary>Only the name and the key are used: addresses inside the file are never called.</summary>
    public static ServiceKey? ReadKey(string json)
    {
        if (json.Length > 10_000) return null;
        try
        {
            using var doc = JsonDocument.Parse(json);
            var email = doc.RootElement.GetProperty("client_email").GetString();
            var pem = doc.RootElement.GetProperty("private_key").GetString();
            if (email is not { Length: > 5 } || pem is null) return null;
            using var rsa = RSA.Create();
            rsa.ImportFromPem(pem);
            return new(email, pem);
        }
        catch (Exception ex) when (ex is JsonException or KeyNotFoundException or InvalidOperationException or ArgumentException or CryptographicException) { return null; }
    }

    private static string Url64(byte[] data) => Convert.ToBase64String(data).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private async Task<string> TokenAsync(ServiceKey key, string scope, CancellationToken ct)
    {
        var id = "google-token:" + scope + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key.Email + key.Pem)));
        if (cache.TryGetValue<string>(id, out var known)) return known!;
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var head = Url64("""{"alg":"RS256","typ":"JWT"}"""u8.ToArray());
        var body = Url64(JsonSerializer.SerializeToUtf8Bytes(new { iss = key.Email, scope, aud = TokenUrl, iat = now, exp = now + 3600 }));
        using var rsa = RSA.Create();
        rsa.ImportFromPem(key.Pem);
        var signature = Url64(rsa.SignData(Encoding.ASCII.GetBytes(head + "." + body), HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1));
        using var answer = await SendAsync(new HttpRequestMessage(HttpMethod.Post, TokenUrl)
        {
            Content = new FormUrlEncodedContent(new Dictionary<string, string> { ["grant_type"] = "urn:ietf:params:oauth:grant-type:jwt-bearer", ["assertion"] = $"{head}.{body}.{signature}" }),
        }, ct);
        var token = answer.RootElement.GetProperty("access_token").GetString()!;
        cache.Set(id, token, TimeSpan.FromMinutes(50));
        return token;
    }

    private async Task<JsonDocument> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        using var _ = request;
        using var response = await http.SendAsync(request, ct);
        var text = await response.Content.ReadAsStringAsync(ct);
        if (response.IsSuccessStatusCode) return JsonDocument.Parse(text);
        string? message = null;
        try
        {
            using var doc = JsonDocument.Parse(text);
            if (doc.RootElement.TryGetProperty("error", out var e))
                message = e.ValueKind == JsonValueKind.Object ? e.GetProperty("message").GetString() : doc.RootElement.TryGetProperty("error_description", out var d) ? d.GetString() : e.GetString();
        }
        catch (Exception ex) when (ex is JsonException or KeyNotFoundException or InvalidOperationException) { }
        message ??= "no details";
        throw new HttpRequestException($"Google {(int)response.StatusCode}: {(message.Length > 300 ? message[..300] : message)}");
    }

    private async Task<JsonDocument> AskAsync(ServiceKey key, string scope, string url, object? body, CancellationToken ct)
    {
        var request = new HttpRequestMessage(body is null ? HttpMethod.Get : HttpMethod.Post, url);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", await TokenAsync(key, scope, ct));
        if (body is not null) request.Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");
        return await SendAsync(request, ct);
    }

    private async Task<Report> CachedAsync(string id, TimeSpan life, bool fresh, Func<ServiceKey, Task<Dictionary<string, List<Row>>>> load)
    {
        var secret = settings.Get("GOOGLE_SERVICE_KEY");
        if (ReadKey(secret) is not { } key) return new("NOT_CONFIGURED", new Dictionary<string, List<Row>>());
        id += Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(secret)))[..16];
        if (!fresh && cache.TryGetValue<Report>(id, out var known)) return known!;
        Report report;
        try { report = new(null, await load(key)); }
        catch (HttpRequestException ex) { report = new(ex.Message, new Dictionary<string, List<Row>>()); }
        catch (OperationCanceledException) { report = new("Google did not answer in time.", new Dictionary<string, List<Row>>()); }
        catch (Exception ex) when (ex is JsonException or KeyNotFoundException or InvalidOperationException) { report = new("Google answered in an unknown form.", new Dictionary<string, List<Row>>()); }
        cache.Set(id, report, report.Error is null ? life : TimeSpan.FromSeconds(20));
        return report;
    }

    private static List<Row> Table(JsonElement report)
    {
        var rows = new List<Row>();
        if (report.TryGetProperty("rows", out var list))
            foreach (var r in list.EnumerateArray())
                rows.Add(new(r.TryGetProperty("dimensionValues", out var d) && d.GetArrayLength() > 0 ? d[0].GetProperty("value").GetString() ?? "" : "",
                    [.. r.GetProperty("metricValues").EnumerateArray().Select(m => double.Parse(m.GetProperty("value").GetString()!, CultureInfo.InvariantCulture))]));
        return rows;
    }

    public Task<Report> AnalyticsAsync(int days, bool fresh, CancellationToken ct)
    {
        var property = settings.Get("GA4_PROPERTY_ID");
        if (property == "") return Task.FromResult(new Report("NOT_CONFIGURED", new Dictionary<string, List<Row>>()));
        return CachedAsync($"ga4:{property}:{days}:", TimeSpan.FromMinutes(10), fresh, async key =>
        {
            var range = new[] { new { startDate = $"{days - 1}daysAgo", endDate = "today" } };
            object Ask(string? dimension, string[] metrics, int limit, bool byDate = false) => new
            {
                dateRanges = range,
                dimensions = dimension is null ? [] : new[] { new { name = dimension } },
                metrics = metrics.Select(name => new { name }),
                limit,
                orderBys = dimension is null ? [] : byDate ? new object[] { new { dimension = new { dimensionName = dimension } } } : [new { metric = new { metricName = metrics[0] }, desc = true }],
            };
            var root = $"https://analyticsdata.googleapis.com/v1beta/properties/{property}";
            using var batch = await AskAsync(key, AnalyticsScope, root + ":batchRunReports", new
            {
                requests = new[]
                {
                    Ask(null, ["activeUsers", "sessions", "screenPageViews", "averageSessionDuration", "newUsers"], 1),
                    Ask("date", ["activeUsers", "sessions", "screenPageViews"], 400, byDate: true),
                    Ask("pagePath", ["screenPageViews", "activeUsers"], 10),
                    Ask("sessionDefaultChannelGroup", ["sessions"], 10),
                    Ask("country", ["activeUsers"], 10),
                },
            }, ct);
            var reports = batch.RootElement.GetProperty("reports");
            using var now = await AskAsync(key, AnalyticsScope, root + ":runRealtimeReport", new { metrics = new[] { new { name = "activeUsers" } } }, ct);
            return new()
            {
                ["totals"] = Table(reports[0]), ["days"] = Table(reports[1]), ["pages"] = Table(reports[2]),
                ["channels"] = Table(reports[3]), ["countries"] = Table(reports[4]), ["now"] = Table(now.RootElement),
            };
        });
    }

    public Task<Report> SearchAsync(int days, bool fresh, CancellationToken ct)
    {
        var site = settings.Get("GSC_SITE");
        if (site == "") return Task.FromResult(new Report("NOT_CONFIGURED", new Dictionary<string, List<Row>>()));
        return CachedAsync($"gsc:{site}:{days}:", TimeSpan.FromMinutes(30), fresh, async key =>
        {
            var root = "https://www.googleapis.com/webmasters/v3/sites/" + Uri.EscapeDataString(site);
            // Search Console counts days in California time.
            var end = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(-8));
            async Task<List<Row>> Ask(string? dimension, int limit)
            {
                using var doc = await AskAsync(key, SearchScope, root + "/searchAnalytics/query", new
                {
                    startDate = end.AddDays(1 - days).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                    endDate = end.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                    dimensions = dimension is null ? [] : new[] { dimension },
                    rowLimit = limit,
                    dataState = "all",
                }, ct);
                return !doc.RootElement.TryGetProperty("rows", out var rows) ? [] : [.. rows.EnumerateArray().Select(r => new Row(
                    r.TryGetProperty("keys", out var k) && k.GetArrayLength() > 0 ? k[0].GetString() ?? "" : "",
                    [r.GetProperty("clicks").GetDouble(), r.GetProperty("impressions").GetDouble(), r.GetProperty("ctr").GetDouble(), r.GetProperty("position").GetDouble()]))];
            }
            using var maps = await AskAsync(key, SearchScope, root + "/sitemaps", null, ct);
            static double Whole(JsonElement e, string name) => e.TryGetProperty(name, out var v) && double.TryParse(v.ValueKind == JsonValueKind.String ? v.GetString() : v.GetRawText(), CultureInfo.InvariantCulture, out var n) ? n : 0;
            return new()
            {
                ["totals"] = await Ask(null, 1), ["days"] = await Ask("date", 400), ["queries"] = await Ask("query", 15), ["pages"] = await Ask("page", 10),
                ["sitemaps"] = !maps.RootElement.TryGetProperty("sitemap", out var list) ? [] : [.. list.EnumerateArray().Select(m => new Row(m.GetProperty("path").GetString() ?? "", [Whole(m, "errors"), Whole(m, "warnings")]))],
            };
        });
    }
}
