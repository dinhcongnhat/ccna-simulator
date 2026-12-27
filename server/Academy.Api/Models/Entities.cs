using System.ComponentModel.DataAnnotations;

namespace Academy.Api.Models;

public sealed class AcademyUser
{
    public Guid Id { get; set; } = Guid.NewGuid();
    [MaxLength(160)] public string Email { get; set; } = string.Empty;
    [MaxLength(120)] public string DisplayName { get; set; } = string.Empty;
    public string PasswordHash { get; set; } = string.Empty;
    public Guid SecurityStamp { get; set; } = Guid.NewGuid();
    /// <summary>learner | instructor | editor | admin</summary>
    [MaxLength(32)] public string Role { get; set; } = "learner";
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    /// <summary>Google account subject ("sub") once the user signed in with Google.</summary>
    [MaxLength(64)] public string? GoogleSubject { get; set; }
    [MaxLength(512)] public string? AvatarUrl { get; set; }
    public bool EmailVerified { get; set; }
    public bool IsActive { get; set; } = true;
    /// <summary>Version of the Terms of Use the user accepted, and when.</summary>
    [MaxLength(32)] public string? TermsVersion { get; set; }
    public DateTime? TermsAcceptedAtUtc { get; set; }
    public DateTime? LastLoginAtUtc { get; set; }
    /// <summary>Turns a day with Nori for this person; null follows the setting of the site.</summary>
    public int? AiDailyLimit { get; set; }
}

/// <summary>Short-lived PKCE state or exchange grant, keyed by a hash of its typed handle.</summary>
public sealed class OAuthGrant
{
    [MaxLength(128)] public required string Id { get; set; }
    public string Verifier { get; set; } = string.Empty;
    public string ReturnTo { get; set; } = string.Empty;
    public Guid? UserId { get; set; }
    public Guid? SecurityStamp { get; set; }
    public DateTime ExpiresAtUtc { get; set; }
}

/// <summary>Single-use password reset token; only its SHA-256 hash is stored.</summary>
public sealed class PasswordResetToken
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid UserId { get; set; }
    [MaxLength(128)] public string TokenHash { get; set; } = string.Empty;
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime ExpiresAtUtc { get; set; }
    public DateTime? UsedAtUtc { get; set; }
}

/// <summary>A lab a learner built for themselves ("My Lab"): private to its owner.</summary>
public sealed class UserLab
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid OwnerUserId { get; set; }
    [MaxLength(160)] public string Title { get; set; } = string.Empty;
    [MaxLength(2000)] public string Description { get; set; } = string.Empty;
    [MaxLength(400)] public string Tags { get; set; } = string.Empty;
    /// <summary>Serialized engine LabDefinition (topology, device configs, objectives).</summary>
    public string DefinitionJson { get; set; } = "{}";
    public int DeviceCount { get; set; }
    public int LinkCount { get; set; }
    /// <summary>Latest saved version number (0 = autosave only).</summary>
    public int Revision { get; set; }
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime? LastOpenedAtUtc { get; set; }
}

/// <summary>A named checkpoint of a UserLab the owner can restore.</summary>
public sealed class UserLabVersion
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid UserLabId { get; set; }
    public int Revision { get; set; }
    [MaxLength(200)] public string Note { get; set; } = string.Empty;
    public string DefinitionJson { get; set; } = "{}";
    public int DeviceCount { get; set; }
    public int LinkCount { get; set; }
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
}

/// <summary>History entries for a UserLab: created, opened, saved, restored, graded.</summary>
public sealed class UserLabActivity
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid UserLabId { get; set; }
    [MaxLength(32)] public string Kind { get; set; } = string.Empty;
    [MaxLength(400)] public string Summary { get; set; } = string.Empty;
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
    /// <summary>Shown with its answer in the practice bank. Such a question is no secret in an exam any more.</summary>
    public bool InPractice { get; set; }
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
    [MaxLength(120)] public string? PaperTitle { get; set; }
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

public sealed class ExamPaper
{
    public Guid Id { get; set; } = Guid.NewGuid();
    [MaxLength(120)] public string Title { get; set; } = "";
    public int Minutes { get; set; }
    public bool Published { get; set; }
    public string ItemKeysJson { get; set; } = "[]";
    [System.ComponentModel.DataAnnotations.ConcurrencyCheck]
    public int Revision { get; set; }
    public DateTime UpdatedAtUtc { get; set; }
}

// Self-reported study progress, never used for exam scores.
public sealed class StudyMark
{
    public Guid UserId { get; set; }
    [MaxLength(12)] public string Kind { get; set; } = "";
    [MaxLength(256)] public string Resource { get; set; } = "";
    public int Position { get; set; }
    public int Furthest { get; set; }
    public bool Bookmarked { get; set; }
    public int? QuizScore { get; set; }
    public bool Completed { get; set; }
    public DateTime UpdatedAtUtc { get; set; }
}

/// <summary>Turns with Nori on the key of the site, by account, by hashed address ("ip:") and in total ("all").</summary>
public sealed class AiDailyUsage
{
    [MaxLength(80)] public string Subject { get; set; } = "";
    /// <summary>The day in Vietnam.</summary>
    public DateOnly Day { get; set; }
    public int Count { get; set; }
}

/// <summary>A setting changed on the admin page. It wins over the environment variable of the same name.</summary>
public sealed class SiteSetting
{
    [MaxLength(64)] public string Name { get; set; } = "";
    /// <summary>Encrypted when the setting is a secret.</summary>
    public string Value { get; set; } = "";
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
}

/// <summary>A lab of the public library that an administrator made.</summary>
public sealed class SiteLab
{
    [MaxLength(96)] public string Id { get; set; } = "";
    /// <summary>Engine LabDefinition.</summary>
    public string DefinitionJson { get; set; } = "{}";
    public bool Published { get; set; }
    public int DeviceCount { get; set; }
    [ConcurrencyCheck] public int Revision { get; set; }
    [MaxLength(160)] public string AuthorEmail { get; set; } = "";
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
}

/// <summary>What an administrator changed about something that comes with the site: a lab, chapter, question or exam.</summary>
public sealed class ContentChange
{
    /// <summary>lab | book | question | exam</summary>
    [MaxLength(16)] public string Kind { get; set; } = "";
    [MaxLength(128)] public string Key { get; set; } = "";
    public bool Hidden { get; set; }
    /// <summary>Another title for a chapter; empty keeps its own.</summary>
    [MaxLength(200)] public string TitleVi { get; set; } = "";
    [MaxLength(200)] public string TitleEn { get; set; } = "";
}

/// <summary>A PDF an administrator uploaded. It lies in the database, so the backups contain it.</summary>
public sealed class SiteDocument
{
    public Guid Id { get; set; } = Guid.NewGuid();
    [MaxLength(200)] public string TitleVi { get; set; } = "";
    [MaxLength(200)] public string TitleEn { get; set; } = "";
    public int Term { get; set; } = 1;
    public int Pages { get; set; }
    public bool Published { get; set; }
    public int Size { get; set; }
    public byte[] Content { get; set; } = [];
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
}

/// <summary>Numbers of the site by day: views, visitors, requests, turns of Nori. Never who.</summary>
public sealed class DailyCount
{
    public DateOnly Day { get; set; }
    [MaxLength(16)] public string Kind { get; set; } = "";
    [MaxLength(100)] public string Key { get; set; } = "";
    public long Count { get; set; }
}

/// <summary>Hashes of today's visitors, to count each once. Deleted after two days.</summary>
public sealed class DailyVisitor
{
    public DateOnly Day { get; set; }
    [MaxLength(64)] public string Hash { get; set; } = "";
}
