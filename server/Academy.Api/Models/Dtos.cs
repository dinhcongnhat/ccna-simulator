using System.ComponentModel.DataAnnotations;
using System.Text.Json;

namespace Academy.Api.Models;

public sealed record RegisterRequest(
    [Required, EmailAddress, MaxLength(160)] string Email,
    [Required, MinLength(8), MaxLength(128)] string Password,
    [Required, MinLength(2), MaxLength(120)] string DisplayName,
    bool AcceptTerms = false
);

public sealed record LoginRequest(
    [Required, EmailAddress] string Email,
    [Required] string Password
);

public sealed record AuthUserDto(
    Guid Id,
    string Email,
    string DisplayName,
    string Role,
    string? AvatarUrl = null,
    bool HasPassword = true,
    bool GoogleLinked = false,
    DateTime? CreatedAtUtc = null
);
public sealed record AuthResponse(string Token, AuthUserDto User);

public sealed record AuthProvidersResponse(bool Password, bool Google, bool PasswordReset, bool Registration, string TermsVersion);
public sealed record UpdateProfileRequest([Required, MinLength(2), MaxLength(120)] string DisplayName);
public sealed record ChangePasswordRequest(string? CurrentPassword, [Required] string NewPassword);
public sealed record ForgotPasswordRequest([Required, EmailAddress] string Email);
public sealed record ResetPasswordRequest([Required] string Token, [Required] string Password);
public sealed record OAuthExchangeRequest([Required] string Code);

// ---- My Lab ---------------------------------------------------------------
public sealed record UserLabSummaryDto(
    Guid Id, string Title, string Description, string Tags, int DeviceCount, int LinkCount,
    int Revision, DateTime CreatedAtUtc, DateTime UpdatedAtUtc, DateTime? LastOpenedAtUtc);
public sealed record UserLabDetailDto(
    Guid Id, string Title, string Description, string Tags, string DefinitionJson, int DeviceCount, int LinkCount,
    int Revision, DateTime CreatedAtUtc, DateTime UpdatedAtUtc, DateTime? LastOpenedAtUtc);
public sealed record CreateUserLabRequest(
    [Required, MinLength(1), MaxLength(160)] string Title,
    [MaxLength(2000)] string? Description,
    [MaxLength(400)] string? Tags,
    [Required] string DefinitionJson);
public sealed record UpdateUserLabRequest(
    [MaxLength(160)] string? Title,
    [MaxLength(2000)] string? Description,
    [MaxLength(400)] string? Tags,
    string? DefinitionJson,
    /// <summary>When true, also records a restorable version with this note.</summary>
    bool CreateVersion = false,
    [MaxLength(200)] string? Note = null);
public sealed record UserLabVersionDto(int Revision, string Note, int DeviceCount, int LinkCount, DateTime CreatedAtUtc);
public sealed record UserLabActivityDto(string Kind, string Summary, DateTime CreatedAtUtc);
public sealed record AddUserLabActivityRequest([Required, MaxLength(32)] string Kind, [MaxLength(400)] string? Summary);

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
    int? Seed = null,
    string? TemplateId = null
);

public sealed record SaveExamAnswerRequest(
    [Required] string QuestionId,
    [Required] List<string> SelectedIds,
    long Revision = -1, bool Flagged = false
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

public sealed record AdminCreateUserRequest(
    [Required, EmailAddress, MaxLength(160)] string Email,
    [Required, MinLength(8), MaxLength(128)] string Password,
    [Required, MinLength(2), MaxLength(120)] string DisplayName,
    [Required] string Role
);

public sealed record AdminUserDto(Guid Id, string Email, string DisplayName, string Role, DateTime CreatedAtUtc);

public sealed record AdminCreateQuestionRequest(
    [Required, MaxLength(128)] string ExternalId,
    [Required] string Type,
    [Required] string Language,
    [Required] string DomainTag,
    [Required] string Difficulty,
    [Required] string Stem,
    string? CliExhibit,
    [Required] List<ChoiceDto> Choices,
    [Required] List<string> CorrectChoiceIds,
    string? Explanation
);

/// <summary>A question to Nori. The instructions are not part of it: the server adds them.</summary>
public sealed record NoriChatRequest(
    string? Place,
    string? Action,
    string? Language,
    string? Question,
    string? Context,
    List<LlmMessageDto>? History,
    NoriProvider? Provider,
    /// <summary>The page can run a copy of the network for Nori to try commands on.</summary>
    bool Workbench = false
);

/// <summary>What the copy of the network answered. <c>Check</c>: the commands of the answer were tried and did not work.</summary>
public sealed record NoriResultRequest(string? Result, bool Check = false);

/// <summary>The learner's own provider; the key travels in the X-LLM-API-Key header.</summary>
public sealed record NoriProvider(string? ProviderId, string? Model, string? BaseUrl, int? MaxTokens);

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
    /// <summary>Left out for the provider of a learner: many models refuse any value but their own.</summary>
    double? Temperature = null,
    int MaxTokens = 1400
)
{
    /// <summary>Only for the model of the site.</summary>
    public string? ReasoningEffort { get; init; }
}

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
