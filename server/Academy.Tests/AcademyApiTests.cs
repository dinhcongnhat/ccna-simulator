using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Academy.Api.Models;
using Academy.Api.Services;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Xunit;

namespace Academy.Tests;

public sealed class StubGraderClient : IGraderClient
{
    public Task<string> CheckHealthAsync(CancellationToken ct = default) => Task.FromResult("online-stub");

    public Task<JsonDocument> GradeAsync(GraderJobPayload payload, CancellationToken ct = default)
    {
        var json = JsonSerializer.Serialize(new
        {
            ok = true,
            submissionId = payload.SubmissionId,
            engineCommit = "f1bb32b50aff55925af42689b8ef7e0f84316c1b",
            adapterRevision = "1.0.0",
            durationMs = 12,
            report = new
            {
                gradedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                mode = "authoritative-exam",
                engineCommit = "f1bb32b50aff55925af42689b8ef7e0f84316c1b",
                adapterRevision = "1.0.0",
                earnedPoints = 100,
                maxPoints = 100,
                passed = true,
                results = Array.Empty<object>()
            }
        });
        return Task.FromResult(JsonDocument.Parse(json));
    }
}

public sealed class AcademyFactory : WebApplicationFactory<Program>
{
    private readonly string _dbName = $"AcademyTests_{Guid.NewGuid():N}";

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.ConfigureAppConfiguration((_, cfg) =>
        {
            cfg.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ACADEMY_USE_INMEMORY_DB"] = "true",
                ["ACADEMY_INMEMORY_DB_NAME"] = _dbName,
                ["ACADEMY_JWT_SECRET"] = "test-suite-signing-key-minimum-32-characters-long!",
            });
        });

        builder.ConfigureServices(services =>
        {
            services.RemoveAll<IGraderClient>();
            services.AddSingleton<IGraderClient, StubGraderClient>();
        });
    }
}

public sealed class AcademyApiTests : IClassFixture<AcademyFactory>
{
    private readonly HttpClient _client;

    public AcademyApiTests(AcademyFactory factory)
    {
        _client = factory.CreateClient();
    }

    private async Task<AuthResponse> RegisterAndAuthAsync(string email, string password, string name)
    {
        var resp = await _client.PostAsJsonAsync("/api/v1/auth/register", new RegisterRequest(email, password, name));
        resp.EnsureSuccessStatusCode();
        return (await resp.Content.ReadFromJsonAsync<AuthResponse>())!;
    }

    private async Task<AuthResponse> LoginAsync(string email, string password)
    {
        var resp = await _client.PostAsJsonAsync("/api/v1/auth/login", new LoginRequest(email, password));
        resp.EnsureSuccessStatusCode();
        return (await resp.Content.ReadFromJsonAsync<AuthResponse>())!;
    }

    [Fact]
    public async Task Health_And_Public_Catalog_Work()
    {
        var health = await _client.GetAsync("/api/v1/health");
        Assert.Equal(HttpStatusCode.OK, health.StatusCode);

        var certs = await _client.GetAsync("/api/v1/certifications");
        Assert.Equal(HttpStatusCode.OK, certs.StatusCode);
        var text = await certs.Content.ReadAsStringAsync();
        Assert.Contains("200-301-v2.0", text);
    }

    [Fact]
    public async Task Exam_Never_Leaks_Answer_Keys_And_Is_Idempotent_On_Submit_A14()
    {
        var learner = await RegisterAndAuthAsync("exam.user@test.local", "StrongPass123!", "Exam Taker");
        using var req = new HttpRequestMessage(HttpMethod.Post, "/api/v1/exams/attempts")
        {
            Content = JsonContent.Create(new StartExamRequest(null, 3, 15, 42))
        };
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", learner.Token);
        var startResp = await _client.SendAsync(req);
        Assert.Equal(HttpStatusCode.Created, startResp.StatusCode);

        var rawBody = await startResp.Content.ReadAsStringAsync();
        // CRITICAL SECURITY ASSERTION (A14): Answer keys & explanations MUST NOT appear in client payload!
        Assert.DoesNotContain("correctChoiceIds", rawBody, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("explanation", rawBody, StringComparison.OrdinalIgnoreCase);

        var attempt = JsonSerializer.Deserialize<ExamAttemptClientResponse>(rawBody, new JsonSerializerOptions { PropertyNameCaseInsensitive = true })!;
        Assert.Equal(3, attempt.Questions.Count);

        // Answer first question & submit twice -> idempotent server-authoritative result!
        using var ansReq = new HttpRequestMessage(HttpMethod.Put, $"/api/v1/exams/attempts/{attempt.AttemptId}/answers")
        {
            Content = JsonContent.Create(new SaveExamAnswerRequest(attempt.Questions[0].QuestionId, ["b"]))
        };
        ansReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", learner.Token);
        Assert.Equal(HttpStatusCode.OK, (await _client.SendAsync(ansReq)).StatusCode);

        using var sub1 = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/exams/attempts/{attempt.AttemptId}/submit");
        sub1.Headers.Authorization = new AuthenticationHeaderValue("Bearer", learner.Token);
        var r1 = await (await _client.SendAsync(sub1)).Content.ReadFromJsonAsync<ExamResultResponse>();

        using var sub2 = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/exams/attempts/{attempt.AttemptId}/submit");
        sub2.Headers.Authorization = new AuthenticationHeaderValue("Bearer", learner.Token);
        var r2 = await (await _client.SendAsync(sub2)).Content.ReadFromJsonAsync<ExamResultResponse>();

        Assert.NotNull(r1);
        Assert.NotNull(r2);
        Assert.Equal(r1!.ScaledScore, r2!.ScaledScore);
        Assert.Equal(r1.EarnedScore, r2.EarnedScore);
    }

    [Fact]
    public async Task Enforces_Strict_IDOR_Ownership_And_Optimistic_Concurrency_A17()
    {
        var userA = await RegisterAndAuthAsync("usera@test.local", "StrongPass123!", "User A");
        var userB = await RegisterAndAuthAsync("userb@test.local", "StrongPass123!", "User B");

        // User B creates a cloud lab session snapshot
        using var createReq = new HttpRequestMessage(HttpMethod.Put, "/api/v1/lab-sessions/my-rack-1/snapshot")
        {
            Content = JsonContent.Create(new SaveSnapshotRequest("User B Private Lab", 0, "{\"schemaVersion\":1}"))
        };
        createReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", userB.Token);
        var createResp = await _client.SendAsync(createReq);
        Assert.Equal(HttpStatusCode.Created, createResp.StatusCode);
        var created = await createResp.Content.ReadFromJsonAsync<JsonElement>();
        var sessionId = created.GetProperty("id").GetGuid();

        // A17: User A attempts to access User B's lab session -> MUST BE 403 FORBIDDEN!
        using var idorReq = new HttpRequestMessage(HttpMethod.Get, $"/api/v1/lab-sessions/{sessionId}");
        idorReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", userA.Token);
        var idorResp = await _client.SendAsync(idorReq);
        Assert.Equal(HttpStatusCode.Forbidden, idorResp.StatusCode);

        // Optimistic concurrency: stale expectedRevision (0 instead of 1) -> 409 CONFLICT!
        using var staleReq = new HttpRequestMessage(HttpMethod.Put, "/api/v1/lab-sessions/my-rack-1/snapshot")
        {
            Content = JsonContent.Create(new SaveSnapshotRequest("Stale Write", 0, "{\"schemaVersion\":1}"))
        };
        staleReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", userB.Token);
        var staleResp = await _client.SendAsync(staleReq);
        Assert.Equal(HttpStatusCode.Conflict, staleResp.StatusCode);
    }

    [Fact]
    public async Task Enforces_RBAC_On_Admin_Import_Staging_And_Tutor_Exam_Block()
    {
        var learner = await RegisterAndAuthAsync("regular@test.local", "StrongPass123!", "Regular Learner");
        var admin = await LoginAsync("admin@network-academy.local", "AdminDemo123!");

        // Learner blocked from admin analytics & question staging (403 Forbidden)
        using var learnerAdminReq = new HttpRequestMessage(HttpMethod.Get, "/api/v1/admin/analytics");
        learnerAdminReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", learner.Token);
        Assert.Equal(HttpStatusCode.Forbidden, (await _client.SendAsync(learnerAdminReq)).StatusCode);

        // Tutor blocked in exam mode (403 Forbidden)
        using var examTutorReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/tutor/ask")
        {
            Content = JsonContent.Create(new TutorAskRequest("Tell me the answer", "{}", "exam"))
        };
        examTutorReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", learner.Token);
        Assert.Equal(HttpStatusCode.Forbidden, (await _client.SendAsync(examTutorReq)).StatusCode);

        // Admin stages question import with XSS sanitization + duplicate detection
        var batch = new QuestionImportRequest(
            SchemaVersion: 1,
            Source: "Instructor Set A",
            RightsStatus: "original-academy",
            RightsConfirmedByAdmin: true,
            Questions:
            [
                new QuestionImportItemDto(
                    "imp-001", "single-choice", "vi", "1.0", "beginner",
                    "What is 1U height?<script>alert(1)</script>", null,
                    [new ChoiceDto("a", "44.45mm"), new ChoiceDto("b", "90mm")],
                    ["a"], null, "1U = 44.45mm", "original-academy"
                ),
                new QuestionImportItemDto(
                    "imp-001", "single-choice", "vi", "1.0", "beginner",
                    "Duplicate ID should be skipped", null,
                    [new ChoiceDto("a", "Yes")], ["a"], null, "Dup", "original-academy"
                )
            ]
        );
        using var impReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/questions/imports")
        {
            Content = JsonContent.Create(batch)
        };
        impReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", admin.Token);
        var impResp = await _client.SendAsync(impReq);
        Assert.Equal(HttpStatusCode.Created, impResp.StatusCode);
        var impBody = await impResp.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(1, impBody.GetProperty("accepted").GetInt32());
        Assert.Equal(1, impBody.GetProperty("duplicates").GetInt32());

        // Authoritative lab submission persists verified grade from grader client
        using var subReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/lab-submissions")
        {
            Content = JsonContent.Create(new CreateLabSubmissionRequest("rack-vlan-vertical-slice", 1, "{\"schemaVersion\":1}"))
        };
        subReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", learner.Token);
        var subResp = await _client.SendAsync(subReq);
        Assert.Equal(HttpStatusCode.Created, subResp.StatusCode);
        var subJson = await subResp.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(subJson.GetProperty("passed").GetBoolean());
        Assert.Equal(100, subJson.GetProperty("earnedPoints").GetDouble());
    }
}
