using Academy.Api.Data;
using Academy.Api.Models;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace Academy.Tests;

public class SeedDataTests
{
    private sealed class Env(string name) : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = name;
        public string ApplicationName { get; set; } = "Academy.Api";
        public string ContentRootPath { get; set; } = AppContext.BaseDirectory;
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }

    private static AcademyDbContext NewDb() =>
        new(new DbContextOptionsBuilder<AcademyDbContext>().UseInMemoryDatabase($"seed-{Guid.NewGuid()}").Options);

    private static AcademyUser User(string email, string role, string password)
    {
        var u = new AcademyUser { Email = email, DisplayName = email, Role = role };
        u.PasswordHash = new PasswordHasher<AcademyUser>().HashPassword(u, password);
        return u;
    }

    private static IConfiguration Config(params (string Key, string Value)[] pairs) =>
        new ConfigurationBuilder().AddInMemoryCollection(pairs.Select(p => new KeyValuePair<string, string?>(p.Key, p.Value))).Build();

    [Fact]
    public async Task Production_disables_legacy_demo_accounts_that_still_use_published_passwords()
    {
        await using var db = NewDb();
        db.Users.AddRange(
            User("learner@network-academy.local", "learner", "LearnerDemo123!"),
            User("instructor@network-academy.local", "instructor", "InstructorDemo123!"),
            // Operator already changed this one: must stay active.
            User("admin@network-academy.local", "admin", "a-private-admin-passphrase"),
            User("someone@example.com", "learner", "LearnerDemo123!"));
        await db.SaveChangesAsync();

        await SeedData.EnsureSeededAsync(db, Config(), new Env("Production"), NullLogger.Instance);

        var byEmail = await db.Users.ToDictionaryAsync(u => u.Email);
        Assert.False(byEmail["learner@network-academy.local"].IsActive);
        Assert.False(byEmail["instructor@network-academy.local"].IsActive);
        Assert.True(byEmail["admin@network-academy.local"].IsActive);
        Assert.True(byEmail["someone@example.com"].IsActive);
        Assert.DoesNotContain(await db.Users.ToListAsync(), u => u.Email.EndsWith("@network-academy.local") && u.IsActive && u.Role != "admin");
    }

    [Fact]
    public async Task Production_bootstraps_admin_when_the_only_admin_was_a_disabled_demo_account()
    {
        await using var db = NewDb();
        db.Users.Add(User("admin@network-academy.local", "admin", "AdminDemo123!"));
        await db.SaveChangesAsync();

        var config = Config(("ACADEMY_SEED_ADMIN_EMAIL", "ops@example.com"), ("ACADEMY_SEED_ADMIN_PASSWORD", "correct-horse-battery-staple"));
        await SeedData.EnsureSeededAsync(db, config, new Env("Production"), NullLogger.Instance);

        Assert.False((await db.Users.SingleAsync(u => u.Email == "admin@network-academy.local")).IsActive);
        var ops = await db.Users.SingleAsync(u => u.Email == "ops@example.com");
        Assert.Equal("admin", ops.Role);
        Assert.True(ops.IsActive);
        Assert.NotEqual(
            PasswordVerificationResult.Failed,
            new PasswordHasher<AcademyUser>().VerifyHashedPassword(ops, ops.PasswordHash!, "correct-horse-battery-staple"));
    }

    [Fact]
    public async Task Production_never_seeds_demo_accounts()
    {
        await using var db = NewDb();
        await SeedData.EnsureSeededAsync(db, Config(), new Env("Production"), NullLogger.Instance);
        Assert.Empty(await db.Users.ToListAsync());
    }
}
