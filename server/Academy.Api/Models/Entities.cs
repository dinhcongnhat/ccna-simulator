using System.ComponentModel.DataAnnotations;

namespace Academy.Api.Models;

public sealed class AcademyUser
{
    public Guid Id { get; set; } = Guid.NewGuid();
    [MaxLength(160)] public string Email { get; set; } = string.Empty;
    [MaxLength(120)] public string DisplayName { get; set; } = string.Empty;
    public string PasswordHash { get; set; } = string.Empty;
    /// <summary>learner | instructor | editor | admin</summary>
    [MaxLength(32)] public string Role { get; set; } = "learner";
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
}

public sealed class Certification
{
    public Guid Id { get; set; } = Guid.NewGuid();
    [MaxLength(64)] public string Code { get; set; } = string.Empty;
    [MaxLength(160)] public string Name { get; set; } = string.Empty;
    [MaxLength(500)] public string Description { get; set; } = string.Empty;
    public List<BlueprintVersion> Blueprints { get; set; } = new();
}

public sealed class BlueprintVersion
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid CertificationId { get; set; }
    [MaxLength(64)] public string VersionCode { get; set; } = string.Empty;
    [MaxLength(160)] public string Title { get; set; } = string.Empty;
    public bool IsActive { get; set; } = true;
    public DateTime PublishedAtUtc { get; set; } = DateTime.UtcNow;
    public List<BlueprintDomain> Domains { get; set; } = new();
}

public sealed class BlueprintDomain
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid BlueprintVersionId { get; set; }
    [MaxLength(16)] public string DomainCode { get; set; } = string.Empty;
    [MaxLength(160)] public string Name { get; set; } = string.Empty;
    public int WeightPercent { get; set; }
}

public sealed class Course
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid BlueprintVersionId { get; set; }
    [MaxLength(160)] public string TitleVi { get; set; } = string.Empty;
    [MaxLength(160)] public string TitleEn { get; set; } = string.Empty;
    [MaxLength(32)] public string Status { get; set; } = "published";
    public List<Lesson> Lessons { get; set; } = new();
}

public sealed class Lesson
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid CourseId { get; set; }
    [MaxLength(96)] public string Slug { get; set; } = string.Empty;
    [MaxLength(16)] public string DomainCode { get; set; } = "1.0";
    [MaxLength(160)] public string TitleVi { get; set; } = string.Empty;
    [MaxLength(160)] public string TitleEn { get; set; } = string.Empty;
    public string ContentMarkdownVi { get; set; } = string.Empty;
    public string ContentMarkdownEn { get; set; } = string.Empty;
    [MaxLength(96)] public string? LinkedLabId { get; set; }
    [MaxLength(64)] public string RightsStatus { get; set; } = "original-academy";
    [MaxLength(32)] public string Status { get; set; } = "published";
    public int Revision { get; set; } = 1;
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
}

public sealed class Question
{
    public Guid Id { get; set; } = Guid.NewGuid();
    [MaxLength(128)] public string ExternalId { get; set; } = string.Empty;
    [MaxLength(512)] public string StemFingerprint { get; set; } = string.Empty;
    [MaxLength(32)] public string Type { get; set; } = "single-choice";
    [MaxLength(8)] public string Language { get; set; } = "vi";
    [MaxLength(32)] public string DomainTag { get; set; } = "1.0";
    [MaxLength(32)] public string Difficulty { get; set; } = "beginner";
    public string Stem { get; set; } = string.Empty;
    public string? CliExhibit { get; set; }
    public string ChoicesJson { get; set; } = "[]";
    /// <summary>PRIVATE: Never sent to client in exam attempt payload!</summary>
    public string CorrectChoiceIdsJson { get; set; } = "[]";
    public string? NumericAnswer { get; set; }
    /// <summary>PRIVATE during exam: Revealed only after exam submission.</summary>
    public string Explanation { get; set; } = string.Empty;
    [MaxLength(128)] public string RightsStatus { get; set; } = "original-academy";
    /// <summary>draft | needs_review | published | withdrawn</summary>
    [MaxLength(32)] public string Status { get; set; } = "published";
    public int Revision { get; set; } = 1;
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
}

public sealed class ImportJob
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid CreatedByUserId { get; set; }
    [MaxLength(256)] public string Source { get; set; } = string.Empty;
    [MaxLength(128)] public string RightsStatus { get; set; } = string.Empty;
    public bool RightsConfirmedByAdmin { get; set; }
    public int AcceptedCount { get; set; }
    public int DuplicateCount { get; set; }
    public int RejectedCount { get; set; }
    [MaxLength(32)] public string Status { get; set; } = "staged";
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
}

public sealed class ExamAttempt
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid OwnerUserId { get; set; }
    [MaxLength(64)] public string TemplateId { get; set; } = "ccna-mock-v2";
    public int Seed { get; set; }
    public DateTime StartedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime ExpiresAtUtc { get; set; }
    public DateTime? SubmittedAtUtc { get; set; }
    /// <summary>in_progress | submitted | expired</summary>
    [MaxLength(24)] public string Status { get; set; } = "in_progress";
    /// <summary>Ordered question IDs locked to specific revisions at start time.</summary>
    public string QuestionIdsJson { get; set; } = "[]";
    public string SavedAnswersJson { get; set; } = "{}";
    public int EarnedScore { get; set; }
    public int MaxScore { get; set; }
    public int ScaledScore { get; set; }
    public bool Passed { get; set; }
    public string? ResultBreakdownJson { get; set; }
}

public sealed class LabTemplate
{
    public Guid Id { get; set; } = Guid.NewGuid();
    [MaxLength(96)] public string Slug { get; set; } = string.Empty;
    [MaxLength(160)] public string Title { get; set; } = string.Empty;
    [MaxLength(16)] public string DomainCode { get; set; } = "2.0";
    public int Version { get; set; } = 1;
    public string SnapshotJson { get; set; } = "{}";
    /// <summary>PRIVATE server-authoritative typed check DSL JSON.</summary>
    public string ObjectivesJson { get; set; } = "[]";
    [MaxLength(128)] public string RightsStatus { get; set; } = "original-academy";
    [MaxLength(32)] public string Status { get; set; } = "published";
    public Guid CreatedByUserId { get; set; }
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
}

public sealed class LabSession
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid OwnerUserId { get; set; }
    [MaxLength(96)] public string ClientSessionKey { get; set; } = string.Empty;
    [MaxLength(160)] public string Title { get; set; } = string.Empty;
    public int Revision { get; set; } = 1;
    public string SnapshotJson { get; set; } = "{}";
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
}

public sealed class LabSubmission
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid OwnerUserId { get; set; }
    [MaxLength(96)] public string TemplateSlug { get; set; } = string.Empty;
    public int TemplateVersion { get; set; } = 1;
    [MaxLength(32)] public string Status { get; set; } = "graded";
    [MaxLength(64)] public string EngineCommit { get; set; } = string.Empty;
    [MaxLength(32)] public string AdapterRevision { get; set; } = string.Empty;
    public double EarnedPoints { get; set; }
    public double MaxPoints { get; set; }
    public bool Passed { get; set; }
    public string ResultJson { get; set; } = "{}";
    public DateTime SubmittedAtUtc { get; set; } = DateTime.UtcNow;
}

public sealed class UserProgress
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid UserId { get; set; }
    public Guid LessonId { get; set; }
    public bool Completed { get; set; }
    public bool Bookmarked { get; set; }
    public int? QuizScore { get; set; }
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
}

public sealed class AuditEvent
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    [MaxLength(160)] public string ActorEmail { get; set; } = string.Empty;
    [MaxLength(64)] public string Action { get; set; } = string.Empty;
    [MaxLength(64)] public string EntityType { get; set; } = string.Empty;
    [MaxLength(96)] public string EntityId { get; set; } = string.Empty;
    [MaxLength(400)] public string Summary { get; set; } = string.Empty;
}
