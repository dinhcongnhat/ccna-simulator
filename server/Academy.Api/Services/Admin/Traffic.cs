using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using Academy.Api.Data;
using Academy.Api.Models;
using Academy.Api.Services.Ai;
using Microsoft.EntityFrameworkCore;

namespace Academy.Api.Services.Admin;

/// <summary>
/// Counts of the site by day in Vietnam, gathered in memory and written every few seconds.
/// No address, no account: a visitor is a hash of a random number the browser draws anew each day.
/// </summary>
public sealed class Traffic(IServiceScopeFactory scopes, IConfiguration config, ILogger<Traffic> log) : BackgroundService
{
    private const int MostKeys = 400;
    private readonly ConcurrentDictionary<(DateOnly Day, string Kind, string Key), long> _counts = new();
    private readonly ConcurrentDictionary<(DateOnly Day, string Hash), byte> _visitors = new();
    private readonly ConcurrentDictionary<string, DateTimeOffset> _active = new();
    private readonly ConcurrentDictionary<(DateOnly Day, string Kind), ConcurrentDictionary<string, byte>> _keys = new();
    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly byte[] _salt = SHA256.HashData(Encoding.UTF8.GetBytes("visitor:" + (config["ACADEMY_JWT_SECRET"] ?? "")));

    public static DateOnly Today => NoriQuota.Today(DateTimeOffset.UtcNow);

    public void Add(string kind, string key = "", long n = 1)
    {
        if (n <= 0) return;
        var day = Today;
        if (key.Length > 100) key = key[..100];
        // Made-up addresses must not fill the table.
        var known = _keys.GetOrAdd((day, kind), _ => new());
        if (!known.ContainsKey(key))
        {
            if (known.Count >= MostKeys) key = "other";
            known.TryAdd(key, 0);
        }
        _counts.AddOrUpdate((day, kind, key), n, (_, old) => old + n);
    }

    public void Visit(string visitor, string view, string? from, bool phone, string language)
    {
        var day = Today;
        var hash = Convert.ToHexString(HMACSHA256.HashData(_salt, Encoding.UTF8.GetBytes(day.ToString("O", CultureInfo.InvariantCulture) + visitor)))[..32];
        _visitors.TryAdd((day, hash), 0);
        if (_active.Count < 50_000) _active[hash] = DateTimeOffset.UtcNow;
        Add("view", view);
        Add("device", phone ? "phone" : "computer");
        Add("language", language);
        if (from is not null) Add("from", from);
    }

    /// <summary>Visitors who opened a page in the last five minutes.</summary>
    public int ActiveNow()
    {
        var old = DateTimeOffset.UtcNow.AddMinutes(-5);
        foreach (var (hash, seen) in _active) if (seen < old) _active.TryRemove(hash, out _);
        return _active.Count;
    }

    public async Task FlushAsync(CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct);
        try
        {
            if (_counts.IsEmpty && _visitors.IsEmpty) return;
            await using var scope = scopes.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<AcademyDbContext>();
            foreach (var visitor in _visitors.Keys)
            {
                bool added;
                if (db.Database.IsNpgsql())
                    added = await db.Database.ExecuteSqlRawAsync("""INSERT INTO "DailyVisitors" ("Day", "Hash") VALUES ({0}, {1}) ON CONFLICT DO NOTHING""", [visitor.Day, visitor.Hash], ct) > 0;
                else if (added = await db.DailyVisitors.FindAsync([visitor.Day, visitor.Hash], ct) is null)
                {
                    db.DailyVisitors.Add(new DailyVisitor { Day = visitor.Day, Hash = visitor.Hash });
                    await db.SaveChangesAsync(ct);
                }
                _visitors.TryRemove(visitor, out _);
                if (added) _counts.AddOrUpdate((visitor.Day, "visitor", ""), 1, (_, old) => old + 1);
            }
            foreach (var at in _counts.Keys)
            {
                if (!_counts.TryRemove(at, out var n)) continue;
                try
                {
                    if (db.Database.IsNpgsql())
                        await db.Database.ExecuteSqlRawAsync("""
                            INSERT INTO "DailyCounts" ("Day", "Kind", "Key", "Count") VALUES ({0}, {1}, {2}, {3})
                            ON CONFLICT ("Day", "Kind", "Key") DO UPDATE SET "Count" = "DailyCounts"."Count" + EXCLUDED."Count"
                            """, [at.Day, at.Kind, at.Key, n], ct);
                    else
                    {
                        var row = await db.DailyCounts.FindAsync([at.Day, at.Kind, at.Key], ct);
                        if (row is null) db.DailyCounts.Add(row = new DailyCount { Day = at.Day, Kind = at.Kind, Key = at.Key });
                        row.Count += n;
                        await db.SaveChangesAsync(ct);
                    }
                }
                catch
                {
                    // Not written: count it with the next round.
                    _counts.AddOrUpdate(at, n, (_, more) => more + n);
                    throw;
                }
            }
        }
        finally { _gate.Release(); }
    }

    private async Task CleanAsync(CancellationToken ct)
    {
        var today = Today;
        foreach (var at in _keys.Keys) if (at.Day < today) _keys.TryRemove(at, out _);
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AcademyDbContext>();
        if (!db.Database.IsNpgsql()) return;
        await db.DailyVisitors.Where(v => v.Day < today.AddDays(-1)).ExecuteDeleteAsync(ct);
        await db.DailyCounts.Where(c => c.Day < today.AddDays(-400)).ExecuteDeleteAsync(ct);
    }

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(15));
        var cleaned = DateOnly.MinValue;
        try
        {
            while (await timer.WaitForNextTickAsync(ct))
            {
                try
                {
                    await FlushAsync(ct);
                    if (cleaned != Today) { await CleanAsync(ct); cleaned = Today; }
                }
                catch (Exception ex) when (!ct.IsCancellationRequested) { log.LogWarning(ex, "Traffic counts are kept for the next round."); }
            }
        }
        catch (OperationCanceledException) { }
    }

    public override async Task StopAsync(CancellationToken ct)
    {
        await base.StopAsync(ct);
        try { await FlushAsync(ct); } catch (Exception ex) { log.LogWarning(ex, "The last traffic counts were not written."); }
    }
}

/// <summary>
/// nginx sends "status bytes" for every request it answered (deploy/nginx.conf), also for those the firewall or a
/// limit refused, which never reach the API. The port is open inside the container network only.
/// </summary>
public sealed class RequestLog(Traffic traffic, IConfiguration config, ILogger<RequestLog> log) : BackgroundService
{
    public static (int Status, long Bytes)? Read(ReadOnlySpan<byte> packet)
    {
        var text = Encoding.ASCII.GetString(packet);
        var at = text.LastIndexOf("onl:", StringComparison.Ordinal);
        if (at < 0) return null;
        var parts = text[(at + 4)..].Trim().Split(' ');
        return parts.Length == 2 && int.TryParse(parts[0], out var status) && status is >= 100 and < 600 && long.TryParse(parts[1], out var bytes) && bytes >= 0 ? (status, bytes) : null;
    }

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        if (!int.TryParse(config["ACADEMY_REQUEST_LOG_PORT"], out var port) || port <= 0) return;
        try
        {
            using var udp = new UdpClient(new IPEndPoint(IPAddress.Any, port));
            while (!ct.IsCancellationRequested)
            {
                if (Read((await udp.ReceiveAsync(ct)).Buffer) is not { } line) continue;
                traffic.Add("request", line.Status switch { 403 => "403", 429 => "429", >= 500 => "5xx", >= 400 => "4xx", _ => "ok" });
                traffic.Add("bytes", "", line.Bytes);
            }
        }
        catch (OperationCanceledException) { }
        catch (SocketException ex) { log.LogWarning(ex, "Requests are not counted."); }
    }
}
