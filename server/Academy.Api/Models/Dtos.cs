using System.ComponentModel.DataAnnotations;
using System.Text.Json;

namespace Academy.Api.Models;

public sealed record RegisterRequest(
    [Required, EmailAddress, MaxLength(160)] string Email,
    [Required, MinLength(8), MaxLength(128)] string Password,
    [Required, MinLength(2), MaxLength(120)] string DisplayName
);

public sealed record LoginRequest(
    [Required, EmailAddress] string Email,
    [Required] string Password
);

public sealed record AuthUserDto(Guid Id, string Email, string DisplayName, string Role);
public sealed record AuthResponse(string Token, AuthUserDto User);

public sealed record ChoiceDto(string Id, string Text);

/// <summary>Strictly sanitized question sent to exam taker — NEVER includes answer keys or private explanations.</summary>
public sealed record ExamQuestionClientDto(
    string QuestionId,
    string RevisionId,
    string Type,
    string DomainTag,
    string Stem,
    string? CliExhibit,
    List<ChoiceDto> Choices
);

public sealed record StartExamRequest(
    string? DomainFilter,
    int QuestionCount = 5,
    int DurationMinutes = 15,
    int? Seed = null
);

public sealed record SaveExamAnswerRequest(
    [Required] string QuestionId,
    [Required] List<string> SelectedIds
);

public sealed record ExamAttemptClientResponse(
    Guid AttemptId,
    string TemplateId,
    int Seed,
    DateTime StartedAtUtc,
    DateTime ExpiresAtUtc,
    int DurationSeconds,
    string Status,
    List<ExamQuestionClientDto> Questions,
    Dictionary<string, List<string>> SavedAnswers
);

public sealed record DomainBreakdownDto(string Domain, int Correct, int Total, int Percentage);

public sealed record ExamResultItemDto(
    string QuestionId,
    bool Correct,
    List<string> ChosenIds,
    List<string> CorrectChoiceIds,
    string Explanation
);

public sealed record ExamResultResponse(
    Guid AttemptId,
    DateTime SubmittedAtUtc,
    int EarnedScore,
    int MaxScore,
    int ScaledScore,
    bool Passed,
    List<DomainBreakdownDto> DomainBreakdown,
    List<ExamResultItemDto> Items
);

public sealed record QuestionImportItemDto(
    string ExternalId,
    string Type,
    string Language,
    string DomainTag,
    string Difficulty,
    string Stem,
    string? CliExhibit,
    List<ChoiceDto> Choices,
    List<string> CorrectChoiceIds,
    string? NumericAnswer,
    string Explanation,
    string RightsStatus
);

public sealed record QuestionImportRequest(
    int SchemaVersion,
    string Source,
    string RightsStatus,
    bool RightsConfirmedByAdmin,
    List<QuestionImportItemDto> Questions
);

public sealed record SaveSnapshotRequest(
    [Required, MaxLength(160)] string Title,
    int ExpectedRevision,
    [Required] string SnapshotJson
);

public sealed record CreateLabTemplateRequest(
    [Required, MaxLength(96)] string Slug,
    [Required, MaxLength(160)] string Title,
    [Required, MaxLength(16)] string DomainCode,
    [Required] string SnapshotJson,
    [Required] string ObjectivesJson,
    [Required, MaxLength(128)] string RightsStatus
);

public sealed record CreateLabSubmissionRequest(
    [Required, MaxLength(96)] string TemplateId,
    int TemplateVersion,
    [Required] string SnapshotJson
);

public sealed record UpdateUserRoleRequest([Required] string Role);

public sealed record TutorAskRequest(
    [Required, MaxLength(1000)] string Question,
    [MaxLength(4000)] string ContextSummary,
    [Required] string Mode
);

public sealed record LlmMessageDto(
    [Required, MaxLength(16)] string Role,
    [Required, MaxLength(36000)] string Content
);

public sealed record LlmChatProxyRequest(
    [Required, MaxLength(40)] string ProviderId,
    [Required, MaxLength(160)] string Model,
    [MaxLength(400)] string? BaseUrl,
    [Required, MaxLength(24)] string Mode,
    [Required, MaxLength(12000)] string SystemPrompt,
    [Required] List<LlmMessageDto> Messages,
    double Temperature = 0.2,
    int MaxTokens = 1400
);

public sealed record LlmTestProxyRequest(
    [Required, MaxLength(40)] string ProviderId,
    [Required, MaxLength(160)] string Model,
    [MaxLength(400)] string? BaseUrl
);

public sealed record LlmModelsProxyRequest(
    [Required, MaxLength(40)] string ProviderId,
    [MaxLength(400)] string? BaseUrl
);

public sealed record LlmDiscoveredModelDto(
    string Id,
    string? Name,
    string? OwnedBy
);

public sealed record LlmUsageDto(
    int? PromptTokens,
    int? CompletionTokens,
    int? TotalTokens
);

public sealed record LlmChatProxyResponse(
    string ProviderId,
    string ProviderName,
    string Model,
    string Answer,
    int LatencyMs,
    LlmUsageDto? Usage,
    string? FinishReason
);

public sealed record AdminAnalyticsDto(
    int TotalUsers,
    int TotalLessons,
    int TotalQuestions,
    int PublishedLabTemplates,
    int ExamAttemptsCount,
    int LabSubmissionsCount,
    double AvgExamScaledScore,
    int PendingImportsCount
);

public sealed record GraderJobPayload(
    string SubmissionId,
    string TemplateId,
    int TemplateVersion,
    string SnapshotJson,
    List<JsonElement> Objectives,
    int TimeoutMs
);
