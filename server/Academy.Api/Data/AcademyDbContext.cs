using Academy.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace Academy.Api.Data;

public sealed class AcademyDbContext : DbContext
{
    public AcademyDbContext(DbContextOptions<AcademyDbContext> options) : base(options) { }

    public DbSet<AcademyUser> Users => Set<AcademyUser>();
    public DbSet<Certification> Certifications => Set<Certification>();
    public DbSet<BlueprintVersion> BlueprintVersions => Set<BlueprintVersion>();
    public DbSet<BlueprintDomain> BlueprintDomains => Set<BlueprintDomain>();
    public DbSet<Course> Courses => Set<Course>();
    public DbSet<Lesson> Lessons => Set<Lesson>();
    public DbSet<Question> Questions => Set<Question>();
    public DbSet<ImportJob> ImportJobs => Set<ImportJob>();
    public DbSet<ExamAttempt> ExamAttempts => Set<ExamAttempt>();
    public DbSet<LabTemplate> LabTemplates => Set<LabTemplate>();
    public DbSet<LabSession> LabSessions => Set<LabSession>();
    public DbSet<LabSubmission> LabSubmissions => Set<LabSubmission>();
    public DbSet<UserProgress> UserProgress => Set<UserProgress>();
    public DbSet<AuditEvent> AuditEvents => Set<AuditEvent>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<AcademyUser>()
            .HasIndex(u => u.Email)
            .IsUnique();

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
    }
}
