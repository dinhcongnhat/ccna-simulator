using System.Net;
using System.Security.Cryptography;
using System.Text;
using Academy.Api.Data;
using Academy.Api.Models;
using Academy.Api.Services.Admin;
using Microsoft.EntityFrameworkCore;

namespace Academy.Api.Services.Ai;

public enum NoriVerdict { Allowed, PersonLimit, SharedLimit }

public sealed record NoriTicket(NoriVerdict Verdict, int Used, int Limit, DateOnly Day, IReadOnlyList<string> Subjects);

/// <summary>
/// Turns on the site's own AI key: so many a day for a person, for an address and for the whole site.
/// A day starts at midnight in Vietnam. Only counts are kept, never questions.
/// </summary>
public sealed class NoriQuota(AcademyDbContext db, IConfiguration config, SiteSettings settings)
{
    /// <summary>Vietnam has no daylight saving time.</summary>
    private static readonly TimeSpan Vietnam = TimeSpan.FromHours(7);
    private static readonly SemaphoreSlim InMemoryGate = new(1, 1);

    public int PerPerson => settings.Int("ACADEMY_AI_DAILY_LIMIT");
    public int PerAddress => settings.Int("ACADEMY_AI_DAILY_PER_IP");
    public int WholeSite => settings.Int("ACADEMY_AI_DAILY_TOTAL");

    /// <summary>The limit of this person: their own when an administrator gave them one.</summary>
    public async Task<int> LimitOfAsync(Guid user, CancellationToken ct) =>
        await db.Users.AsNoTracking().Where(u => u.Id == user).Select(u => u.AiDailyLimit).FirstOrDefaultAsync(ct) ?? PerPerson;

    public static DateOnly Today(DateTimeOffset now) => DateOnly.FromDateTime(now.ToOffset(Vietnam).DateTime);

    public static DateTimeOffset NextReset(DateTimeOffset now) =>
        new DateTimeOffset(Today(now).AddDays(1).ToDateTime(TimeOnly.MinValue), Vietnam).ToUniversalTime();

    public static string Person(Guid user) => "u:" + user.ToString("N");

    /// <summary>
    /// The address as a keyed hash. Nothing for a private one: then the proxy did not pass the visitor's
    /// address on, and one count would be shared by everybody.
    /// </summary>
    private string? Address(IPAddress? ip)
    {
        if (ip is null || HttpLlmGatewayService.IsBlockedIp(ip)) return null;
        // One household or class has a whole /64 of IPv6 addresses.
        var bytes = ip.IsIPv4MappedToIPv6 ? ip.MapToIPv4().GetAddressBytes() : ip.GetAddressBytes();
        if (bytes.Length == 16) bytes = bytes[..8];
        var key = Encoding.UTF8.GetBytes("nori-address:" + (config["ACADEMY_JWT_SECRET"] ?? ""));
        return "ip:" + Convert.ToHexString(HMACSHA256.HashData(key, bytes))[..32];
    }

    public async Task<int> UsedAsync(Guid user, CancellationToken ct)
    {
        var day = Today(DateTimeOffset.UtcNow);
        var subject = Person(user);
        return await db.AiDailyUsage.AsNoTracking().Where(u => u.Subject == subject && u.Day == day).Select(u => u.Count).FirstOrDefaultAsync(ct);
    }

    /// <summary>Counts one turn, or says which limit is reached and counts nothing.</summary>
    public Task<NoriTicket> TakeAsync(Guid user, IPAddress? ip, CancellationToken ct) => TakeAsync(user, ip, DateTimeOffset.UtcNow, ct);

    public async Task<NoriTicket> TakeAsync(Guid user, IPAddress? ip, DateTimeOffset now, CancellationToken ct)
    {
        var day = Today(now);
        var own = await LimitOfAsync(user, ct);
        var limits = new List<(string Subject, int Limit, NoriVerdict Verdict)> { (Person(user), own, NoriVerdict.PersonLimit) };
        if (Address(ip) is { } address) limits.Add((address, PerAddress, NoriVerdict.SharedLimit));
        limits.Add(("all", WholeSite, NoriVerdict.SharedLimit));

        if (!db.Database.IsNpgsql()) return await TakeInMemoryAsync(limits, day, ct);

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var used = 0;
        foreach (var (subject, limit, verdict) in limits)
        {
            // One statement adds and compares, so turns asked for at the same moment cannot pass the limit.
            var count = limit <= 0 ? [] : await db.Database.SqlQueryRaw<int>(
                """
                INSERT INTO "AiDailyUsage" ("Subject", "Day", "Count") VALUES ({0}, {1}, 1)
                ON CONFLICT ("Subject", "Day") DO UPDATE SET "Count" = "AiDailyUsage"."Count" + 1 WHERE "AiDailyUsage"."Count" < {2}
                RETURNING "Count" AS "Value"
                """, subject, day, limit).ToListAsync(ct);
            if (count.Count == 0)
            {
                await tx.RollbackAsync(ct);
                return new(verdict, own, own, day, []);
            }
            if (subject.StartsWith("u:", StringComparison.Ordinal)) used = count[0];
            if (subject == "all" && count[0] == 1)
                await db.Database.ExecuteSqlRawAsync("""DELETE FROM "AiDailyUsage" WHERE "Day" < {0}""", [day.AddDays(-30)], ct);
        }
        await tx.CommitAsync(ct);
        return new(NoriVerdict.Allowed, used, own, day, limits.Select(l => l.Subject).ToList());
    }

    /// <summary>Gives a turn back when Nori failed before saying anything.</summary>
    public async Task ReturnAsync(NoriTicket ticket)
    {
        if (ticket.Verdict != NoriVerdict.Allowed) return;
        if (db.Database.IsNpgsql())
        {
            foreach (var subject in ticket.Subjects)
                await db.Database.ExecuteSqlRawAsync("""UPDATE "AiDailyUsage" SET "Count" = "Count" - 1 WHERE "Subject" = {0} AND "Day" = {1} AND "Count" > 0""", subject, ticket.Day);
            return;
        }
        await InMemoryGate.WaitAsync();
        try
        {
            foreach (var row in await db.AiDailyUsage.Where(u => u.Day == ticket.Day && ticket.Subjects.Contains(u.Subject)).ToListAsync()) row.Count = Math.Max(0, row.Count - 1);
            await db.SaveChangesAsync();
        }
        finally { InMemoryGate.Release(); }
    }

    /// <summary>The database of development and tests has no SQL.</summary>
    private async Task<NoriTicket> TakeInMemoryAsync(List<(string Subject, int Limit, NoriVerdict Verdict)> limits, DateOnly day, CancellationToken ct)
    {
        await InMemoryGate.WaitAsync(ct);
        try
        {
            var rows = new List<AiDailyUsage>();
            foreach (var (subject, limit, verdict) in limits)
            {
                var row = await db.AiDailyUsage.FirstOrDefaultAsync(u => u.Subject == subject && u.Day == day, ct);
                if ((row?.Count ?? 0) >= limit) return new(verdict, limits[0].Limit, limits[0].Limit, day, []);
                if (row is null) db.AiDailyUsage.Add(row = new AiDailyUsage { Subject = subject, Day = day });
                rows.Add(row);
            }
            foreach (var row in rows) row.Count++;
            await db.SaveChangesAsync(ct);
            return new(NoriVerdict.Allowed, rows[0].Count, limits[0].Limit, day, limits.Select(l => l.Subject).ToList());
        }
        finally
        {
            db.ChangeTracker.Clear();
            InMemoryGate.Release();
        }
    }
}
