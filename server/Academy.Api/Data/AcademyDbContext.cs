using Academy.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace Academy.Api.Data;

public sealed class AcademyDbContext : DbContext
{
    public AcademyDbContext(DbContextOptions<AcademyDbContext> options) : base(options) { }

    public DbSet<OAuthGrant> OAuthGrants => Set<OAuthGrant>();
    public DbSet<AcademyUser> Users => Set<AcademyUser>();
    public DbSet<Certification> Certifications => Set<Certification>();
    public DbSet<BlueprintVersion> BlueprintVersions => Set<BlueprintVersion>();
    public DbSet<BlueprintDomain> BlueprintDomains => Set<BlueprintDomain>();
    public DbSet<Course> Courses => Set<Course>();
    public DbSet<Lesson> Lessons => Set<Lesson>();
    public DbSet<Question> Questions => Set<Question>();
    public DbSet<ImportJob> ImportJobs => Set<ImportJob>();
    public DbSet<ExamAttempt> ExamAttempts => Set<ExamAttempt>();
    public DbSet<ExamPaper> ExamPapers => Set<ExamPaper>();
    public DbSet<StudyMark> StudyMarks => Set<StudyMark>();
    public DbSet<LabTemplate> LabTemplates => Set<LabTemplate>();
    public DbSet<LabSession> LabSessions => Set<LabSession>();
    public DbSet<LabSubmission> LabSubmissions => Set<LabSubmission>();
    public DbSet<UserProgress> UserProgress => Set<UserProgress>();
    public DbSet<AuditEvent> AuditEvents => Set<AuditEvent>();
    public DbSet<PasswordResetToken> PasswordResetTokens => Set<PasswordResetToken>();
    public DbSet<UserLab> UserLabs => Set<UserLab>();
    public DbSet<UserLabVersion> UserLabVersions => Set<UserLabVersion>();
    public DbSet<AiDailyUsage> AiDailyUsage => Set<AiDailyUsage>();
    public DbSet<SiteSetting> SiteSettings => Set<SiteSetting>();
    public DbSet<SiteLab> SiteLabs => Set<SiteLab>();
    public DbSet<ContentChange> ContentChanges => Set<ContentChange>();
    public DbSet<SiteDocument> SiteDocuments => Set<SiteDocument>();
    public DbSet<DailyCount> DailyCounts => Set<DailyCount>();
    public DbSet<DailyVisitor> DailyVisitors => Set<DailyVisitor>();
    public DbSet<UserLabActivity> UserLabActivities => Set<UserLabActivity>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<AiDailyUsage>().HasKey(u => new { u.Subject, u.Day });
        modelBuilder.Entity<SiteSetting>().HasKey(s => s.Name);
        modelBuilder.Entity<ContentChange>().HasKey(c => new { c.Kind, c.Key });
        modelBuilder.Entity<DailyCount>().HasKey(c => new { c.Day, c.Kind, c.Key });
        modelBuilder.Entity<DailyVisitor>().HasKey(v => new { v.Day, v.Hash });
        modelBuilder.Entity<AuditEvent>().HasIndex(a => a.CreatedAtUtc);
        modelBuilder.Entity<AuditEvent>().HasIndex(a => new { a.EntityId, a.CreatedAtUtc });
        modelBuilder.Entity<StudyMark>().HasKey(m => new { m.UserId, m.Kind, m.Resource });
        modelBuilder.Entity<StudyMark>().HasOne<AcademyUser>().WithMany().HasForeignKey(m => m.UserId).OnDelete(DeleteBehavior.Cascade);
        modelBuilder.Entity<ExamAttempt>().HasIndex(a => new { a.OwnerUserId, a.StartedAtUtc });
        modelBuilder.Entity<ExamAttempt>().HasIndex(a => a.StartedAtUtc);
        // Only the running ones: a few rows, however many exams were taken.
        modelBuilder.Entity<ExamAttempt>().HasIndex(a => a.ExpiresAtUtc).HasFilter("\"Status\" = 'in_progress'");
        modelBuilder.Entity<ExamAttempt>().Property(a => a.Status).IsConcurrencyToken();
        modelBuilder.Entity<ExamAttempt>().Property(a => a.SavedAnswersJson).IsConcurrencyToken();
        modelBuilder.Entity<OAuthGrant>().HasIndex(g => g.ExpiresAtUtc);
        modelBuilder.Entity<PasswordResetToken>().Property(t => t.UsedAtUtc).IsConcurrencyToken();
        modelBuilder.Entity<AcademyUser>()
            .HasIndex(u => u.Email)
            .IsUnique();

        modelBuilder.Entity<AcademyUser>()
            .HasIndex(u => u.CreatedAtUtc);

        modelBuilder.Entity<Question>()
            .HasIndex(q => q.ExternalId)
            .IsUnique();

        modelBuilder.Entity<Question>()
            .HasIndex(q => q.StemFingerprint);

        modelBuilder.Entity<LabTemplate>()
            .HasIndex(t => new { t.Slug, t.Version })
            .IsUnique();

        modelBuilder.Entity<LabSession>()
            .HasIndex(s => new { s.OwnerUserId, s.ClientSessionKey })
            .IsUnique();

        modelBuilder.Entity<UserProgress>()
            .HasIndex(p => new { p.UserId, p.LessonId })
            .IsUnique();

        modelBuilder.Entity<AcademyUser>()
            .HasIndex(u => u.GoogleSubject)
            .IsUnique();

        modelBuilder.Entity<PasswordResetToken>()
            .HasIndex(t => t.TokenHash)
            .IsUnique();

        modelBuilder.Entity<UserLab>()
            .HasIndex(l => new { l.OwnerUserId, l.UpdatedAtUtc });

        modelBuilder.Entity<UserLabVersion>()
            .HasIndex(v => new { v.UserLabId, v.Revision })
            .IsUnique();

        modelBuilder.Entity<UserLabActivity>()
            .HasIndex(a => new { a.UserLabId, a.CreatedAtUtc });
    }
}
