using Microsoft.EntityFrameworkCore;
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
                earnedPoints = payload.TemplateId.StartsWith("exam-") ? 0 : 100,
                maxPoints = payload.TemplateId.StartsWith("exam-") ? 1 : 100,
                passed = true,
                results = Array.Empty<object>()
            }
        });
        return Task.FromResult(JsonDocument.Parse(json));
    }
}

public sealed class FakeLlmUpstreamHandler : HttpMessageHandler
{
    public HttpRequestMessage? LastRequest { get; private set; }
    public string? LastBody { get; private set; }
    public bool FailNext { get; set; }
    /// <summary>The next answer is all thinking and no text.</summary>
    public bool SilentNext { get; set; }
    public string Answer { get; set; } = "VLAN";
    /// <summary>The next answers one after the other, each in pieces of seven characters.</summary>
    public Queue<string> Script { get; } = new();
    /// <summary>Answers instead of this provider, when it returns something.</summary>
    public Func<HttpRequestMessage, string?, HttpResponseMessage?>? Instead { get; set; }

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        LastRequest = request;
        LastBody = request.Content is null ? null : await request.Content.ReadAsStringAsync(cancellationToken);
        var url = request.RequestUri?.ToString() ?? string.Empty;
        if (Instead?.Invoke(request, LastBody) is { } other) return other;

        if (LastBody?.Contains("\"stream\":true") == true || url.Contains(":streamGenerateContent?alt=sse"))
        {
            if (FailNext) { FailNext = false; return new HttpResponseMessage(HttpStatusCode.PaymentRequired) { Content = new StringContent("{\"error\":{\"message\":\"No balance for " + request.Headers.Authorization?.Parameter + "\"}}") }; }
            if (SilentNext) { SilentNext = false; return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"secret thoughts\"},\"finish_reason\":\"length\"}]}\n\ndata: [DONE]\n\n", System.Text.Encoding.UTF8, "text/event-stream") }; }
            if (request.Headers.Authorization?.Parameter?.Contains("BADKEY") == true)
                return new HttpResponseMessage(HttpStatusCode.Unauthorized) { Content = new StringContent("{\"error\":{\"message\":\"Invalid key sk-BADKEY1234567890\"}}") };
            if (Script.TryDequeue(out var next))
            {
                var pieces = next.Chunk(7).Select(c => "data: " + System.Text.Json.JsonSerializer.Serialize(new { choices = new[] { new { delta = new { content = new string(c) } } } }) + "\n\n");
                return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(string.Concat(pieces) + "data: [DONE]\n\n", System.Text.Encoding.UTF8, "text/event-stream") };
            }
            var events = url.EndsWith("/messages")
                ? "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"Hello \"}}\n\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"VLAN\"}}\n\ndata: {\"type\":\"message_stop\"}\n\n"
                : url.Contains(":streamGenerateContent")
                    ? "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"secret thoughts\",\"thought\":true},{\"text\":\"Hello \"}]}}]}\n\ndata: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"VLAN\"}]},\"finishReason\":\"STOP\"}]}\n\n"
                    : "data: {\"model\":\"hidden-model\",\"choices\":[{\"delta\":{\"reasoning_content\":\"secret thoughts\"}}]}\n\ndata: {\"model\":\"hidden-model\",\"choices\":[{\"delta\":{\"content\":\"Hello \"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"" + Answer + "\"}}]}\n\ndata: [DONE]\n\n";
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(events, System.Text.Encoding.UTF8, "text/event-stream")
            };
        }

        // Simulate upstream error echoing key to verify redaction!
        if (request.Headers.TryGetValues("Authorization", out var authVals) && authVals.Any(v => v.Contains("BADKEY")))
        {
            return new HttpResponseMessage(HttpStatusCode.Unauthorized)
            {
                Content = new StringContent("{\"error\":{\"message\":\"Invalid key sk-BADKEY1234567890\"}}", System.Text.Encoding.UTF8, "application/json")
            };
        }

        if (request.Method == HttpMethod.Get && request.RequestUri!.AbsolutePath.EndsWith("/models"))
        {
            if (url.Contains("generativelanguage"))
            {
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(
                        "{\"models\":[{\"name\":\"models/gemini-4-neon\",\"displayName\":\"Gemini 4 Neon\"}]}",
                        System.Text.Encoding.UTF8, "application/json")
                };
            }
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(
                    "{\"data\":[{\"id\":\"deepseek-ai/DeepSeek-V4.1-Flash-1214\",\"owned_by\":\"deepseek-ai\"}]}",
                    System.Text.Encoding.UTF8, "application/json")
            };
        }

        if (url.Contains(":generateContent"))
        {
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(
                    "{\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"Gemini BYOK verified\"}]},\"finishReason\":\"STOP\"}],\"usageMetadata\":{\"promptTokenCount\":22,\"candidatesTokenCount\":8,\"totalTokenCount\":30}}",
                    System.Text.Encoding.UTF8, "application/json")
            };
        }

        if (url.EndsWith("/messages"))
        {
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(
                    "{\"content\":[{\"type\":\"text\",\"text\":\"Claude BYOK verified\"}],\"stop_reason\":\"end_turn\",\"usage\":{\"input_tokens\":25,\"output_tokens\":9}}",
                    System.Text.Encoding.UTF8, "application/json")
            };
        }

        return new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(
                "{\"choices\":[{\"message\":{\"content\":\"OpenAI-compat BYOK verified\"},\"finish_reason\":\"stop\"}],\"usage\":{\"prompt_tokens\":18,\"completion_tokens\":7,\"total_tokens\":25}}",
                System.Text.Encoding.UTF8, "application/json")
        };
    }
}

public sealed class FakeGoogleClient : IGoogleOAuthClient
{
    /// <summary>The account the next callback signs in as (null simulates a failed exchange).</summary>
    public GoogleUserInfo? Next { get; set; }
    public string? LastVerifier { get; private set; }

    public string BuildAuthorizeUrl(string state, string codeChallenge) =>
        $"https://accounts.google.test/auth?state={Uri.EscapeDataString(state)}&code_challenge={codeChallenge}";

    public Task<GoogleUserInfo?> CompleteAsync(string code, string codeVerifier, CancellationToken ct)
    {
        LastVerifier = codeVerifier;
        return Task.FromResult(code == "good-code" ? Next : null);
    }
}

public sealed class CapturingEmailSender : IEmailSender
{
    public List<(string To, string Subject, string Text)> Sent { get; } = new();

    public Task<bool> SendAsync(string to, string subject, string textBody, string htmlBody, CancellationToken ct)
    {
        lock (Sent) Sent.Add((to, subject, textBody));
        return Task.FromResult(true);
    }
}

public sealed class AcademyFactory : WebApplicationFactory<Program>
{
    public const string SystemKey = "site-key-for-tests-0123456789";
    private readonly string _dbName = $"AcademyTests_{Guid.NewGuid():N}";
    private static readonly string? Real = Environment.GetEnvironmentVariable("ACADEMY_TEST_DB");
    public FakeLlmUpstreamHandler LlmHandler { get; } = new();
    public FakeGoogleClient Google { get; } = new();
    public FakeGoogleApi GoogleApi { get; } = new();
    public CapturingEmailSender Mail { get; } = new();

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.ConfigureAppConfiguration((_, cfg) =>
        {
            cfg.AddInMemoryCollection(new Dictionary<string, string?>
            {
                // With ACADEMY_TEST_DB (a PostgreSQL server without a database name) each class gets a database of its own.
                ["ACADEMY_USE_INMEMORY_DB"] = Real is null ? "true" : "false",
                ["ACADEMY_DB_CONNECTION"] = Real is null ? null : $"{Real};Database={_dbName.ToLowerInvariant()}",
                ["ACADEMY_INMEMORY_DB_NAME"] = _dbName,
                ["ACADEMY_JWT_SECRET"] = "test-suite-signing-key-minimum-32-characters-long!",
                ["ACADEMY_LLM_SKIP_DNS_CHECK"] = "true",
                ["ACADEMY_AUTH_RATE_LIMIT"] = "1000",
                ["ACADEMY_REGISTER_RATE_LIMIT"] = "1000",
                ["ACADEMY_AI_PER_MINUTE"] = "1000",
                ["DEEPINFRA_API_KEY"] = SystemKey,
                ["ACADEMY_PUBLIC_URL"] = "https://lab.test",
                ["GOOGLE_CLIENT_ID"] = "test-client-id.apps.googleusercontent.com",
                ["GOOGLE_CLIENT_SECRET"] = "test-client-secret",
                ["SMTP_HOST"] = "smtp.test",
            });
        });

        builder.ConfigureServices(services =>
        {
            services.RemoveAll<IGraderClient>();
            services.AddSingleton<IGraderClient, StubGraderClient>();
            services.RemoveAll<IGoogleOAuthClient>();
            services.AddSingleton<IGoogleOAuthClient>(Google);
            services.AddHttpClient<Academy.Api.Services.Admin.GoogleReports>().ConfigurePrimaryHttpMessageHandler(() => GoogleApi);
            services.RemoveAll<IEmailSender>();
            services.AddSingleton<IEmailSender>(Mail);
            services.RemoveAll<ILlmGatewayService>();
            services.AddSingleton<ILlmGatewayService>(sp =>
                new HttpLlmGatewayService(new HttpClient(LlmHandler), sp.GetRequiredService<IConfiguration>()));
        });
    }
}

public sealed class AcademyApiTests : IClassFixture<AcademyFactory>
{
    private readonly HttpClient _client;
    private readonly AcademyFactory _factory;

    public AcademyApiTests(AcademyFactory factory)
    {
        _factory = factory;
        _client = factory.CreateClient();
    }

    private async Task<AuthResponse> RegisterAndAuthAsync(string email, string password, string name)
    {
        var resp = await _client.PostAsJsonAsync("/api/v1/auth/register", new RegisterRequest(email, password, name, AcceptTerms: true));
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
    public async Task Study_Progress_Is_Account_Scoped_And_Books_Are_Protected()
    {
        const string path = "/api/v1/me/progress";
        Assert.Equal(HttpStatusCode.Unauthorized, (await _client.GetAsync("/api/v1/textbooks/ONL-1-01.pdf")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await _client.GetAsync(path)).StatusCode);
        var one = await RegisterAndAuthAsync("study-owner@test.local", "StrongPass123!", "Study owner");
        var two = await RegisterAndAuthAsync("study-other@test.local", "StrongPass123!", "Study other");
        _client.DefaultRequestHeaders.Authorization = new("Bearer", one.Token);
        Assert.Equal(HttpStatusCode.NotFound, (await _client.GetAsync("/api/v1/textbooks/index.json")).StatusCode);
        foreach (var completed in new[]{ true, false })
            (await _client.PutAsJsonAsync(path, new { kind="lab", resource="sl-dev-cli-001", completed, position=1, userId=two.User.Id })).EnsureSuccessStatusCode();
        var data = await _client.GetFromJsonAsync<StudyMark[]>(path);
        Assert.True(Assert.Single(data!).Completed);
        (await _client.PutAsJsonAsync(path, new { kind="lesson", resource="intro", completed=true, position=1, bookmarked=true, quizScore=100 })).EnsureSuccessStatusCode();
        var lesson = (await _client.GetFromJsonAsync<StudyMark[]>(path))!.Single(m => m.Kind == "lesson");
        Assert.True(lesson.Bookmarked);
        Assert.Equal(100, lesson.QuizScore);
        _client.DefaultRequestHeaders.Authorization = new("Bearer", two.Token);
        Assert.Empty((await _client.GetFromJsonAsync<StudyMark[]>(path))!);
    }

    [Fact]
    public async Task Only_Admin_Can_Approve_And_Publish_Ordered_Exams_Without_Exposing_Keys()
    {
        var admin = await LoginAsync("admin@network-academy.local", "AdminDemo123!");
        var student = await RegisterAndAuthAsync("paper@test.local", "StrongPass123!", "Paper student");
        var teacher = await LoginAsync("instructor@network-academy.local", "InstructorDemo123!");
        const string root = "/api/v1/";
        var input = new AdminCreateQuestionRequest("test-ordered-1", "single-choice", "vi", "2.0", "beginner",
            "Test ordered items", null, [new("aa","A"),new("bb","B")], ["bb"], "Private explanation");
        foreach (var actor in new[]{student,teacher})
        {
            _client.DefaultRequestHeaders.Authorization = new("Bearer",actor.Token);
            Assert.Equal(HttpStatusCode.Forbidden,(await _client.PostAsJsonAsync(root+"admin/questions",input)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden,(await _client.PostAsJsonAsync(root+"questions/imports",new {})).StatusCode);
            foreach (var route in new[] { "bank", "integrations", "analytics", "audit", "users" })
                Assert.Equal(HttpStatusCode.Forbidden, (await _client.GetAsync(root+"admin/"+route)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden,(await _client.PostAsJsonAsync(root+"admin/papers",new {})).StatusCode);
        }
        _client.DefaultRequestHeaders.Authorization = new("Bearer", admin.Token);
        var q = await (await _client.PostAsJsonAsync(root+"admin/questions",input)).EnsureSuccessStatusCode().Content.ReadFromJsonAsync<JsonElement>();
        var key = q.GetProperty("id").GetString()!;
        var body = new { title="Test paper", minutes=25, published=true, keys=new[]{key,"exam-office"} };
        Assert.Equal(HttpStatusCode.BadRequest,(await _client.PostAsJsonAsync(root+"admin/papers",body)).StatusCode);
        (await _client.PostAsync(root+"questions/"+key+"/publish",null)).EnsureSuccessStatusCode();
        var paper = await (await _client.PostAsJsonAsync(root+"admin/papers",body)).EnsureSuccessStatusCode().Content.ReadFromJsonAsync<JsonElement>();
        var id = paper.GetProperty("id").GetString();
        Assert.Equal(HttpStatusCode.Conflict,(await _client.PostAsync(root+"admin/questions/"+key+"/withdraw",null)).StatusCode);
        _client.DefaultRequestHeaders.Authorization = new("Bearer",student.Token);
        var catalog = await _client.GetStringAsync(root+"exams/papers");
        Assert.Contains("Test paper",catalog);
        Assert.DoesNotContain(key,catalog);
        var attempt = await (await _client.PostAsJsonAsync(root+"exams/attempts",new {templateId="paper-"+id})).EnsureSuccessStatusCode().Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(key,attempt.GetProperty("item").GetProperty("id").GetString());
        Assert.DoesNotContain("Private explanation",attempt.ToString());
        Assert.Equal("Test paper",attempt.GetProperty("attempt").GetProperty("paperTitle").GetString());
        var path = root+"exams/attempts/"+attempt.GetProperty("attempt").GetProperty("id").GetString();
        (await _client.PutAsJsonAsync(path+"/answers",new {questionId=key,selectedIds=new[]{"b"},revision=0})).EnsureSuccessStatusCode();
        var next = await (await _client.PostAsJsonAsync(path+"/next",new {questionId=key,target=1,revision=1})).EnsureSuccessStatusCode().Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("exam-office",next.GetProperty("item").GetProperty("lab").GetString());
        Assert.Contains("Test paper",await _client.GetStringAsync(root+"exams/history"));
        _client.DefaultRequestHeaders.Authorization = new("Bearer",admin.Token);
        (await _client.PostAsJsonAsync(root+"admin/papers",new {id,revision=1,body.title,body.minutes,published=false,body.keys})).EnsureSuccessStatusCode();
        Assert.DoesNotContain("Test paper",await _client.GetStringAsync(root+"exams/papers"));
        _client.DefaultRequestHeaders.Authorization = new("Bearer",student.Token);
        Assert.Contains("exam-office",await _client.GetStringAsync(path));
    }

    [Fact]
    public async Task ForwardOnlyExam_Resumes_Owned_Revision_And_Locks_Old_Item()
    {
        const string path="/api/v1/exams/attempts";
        var input=new {templateId="mixed-ccna-free-v1"};
        Assert.Equal(HttpStatusCode.Unauthorized,(await _client.PostAsJsonAsync(path,input)).StatusCode);
        var owner=await RegisterAndAuthAsync("forward@test.local","StrongPass123!","Candidate");
        var other=await RegisterAndAuthAsync("other.mixed@test.local","StrongPass123!","Other");
        _client.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",owner.Token);
        var res=await _client.PostAsJsonAsync(path,input);
        res.EnsureSuccessStatusCode();
        var json=await res.Content.ReadAsStringAsync();
        Assert.DoesNotContain("\"answers\"",json);
        Assert.DoesNotContain("explanation",json,StringComparison.OrdinalIgnoreCase);
        var view=JsonDocument.Parse(json).RootElement;
        var uri=path+"/"+view.GetProperty("attempt").GetProperty("id").GetString();
        var q=view.GetProperty("item").GetProperty("id").GetString();
        Assert.Equal(100,view.GetProperty("attempt").GetProperty("maxScore").GetInt32());
        var update=new{questionId=q,selectedIds=Array.Empty<string>(),commands=new[]{new{device="edge",line="show ip route"}},revision=0};
        var save=uri+"/items/"+q+"/lab";
        var invalid=update with {commands=new[]{new{device="missing",line="show ip route"}}};
        Assert.Equal(HttpStatusCode.BadRequest,(await _client.PutAsJsonAsync(save,invalid)).StatusCode);
        (await _client.PutAsJsonAsync(save,update)).EnsureSuccessStatusCode();
        Assert.Contains("show ip route",await _client.GetStringAsync(uri));
        Assert.Equal(HttpStatusCode.Conflict,(await _client.PutAsJsonAsync(save,update)).StatusCode);
        (await _client.PostAsJsonAsync(uri+"/next",new{questionId=q,revision=1,target=1})).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Conflict,(await _client.PostAsJsonAsync(uri+"/next",new{questionId="CCNA-L2-01",revision=2,target=0})).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden,(await _client.PostAsJsonAsync("/api/v1/ai/chat",new{place="general",action="ask",question="OSPF?"})).StatusCode);
        _client.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",other.Token);
        Assert.Equal(HttpStatusCode.Forbidden,(await _client.GetAsync(uri)).StatusCode);
    }

    [Fact]
    public async Task Expiry_Locks_Answers_And_Allows_One_Result_Even_Before_Last_Item()
    {
        const string path = "/api/v1/exams/attempts";
        var owner = await RegisterAndAuthAsync("deadline@test.local", "StrongPass123!", "Learner");
        _client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", owner.Token);
        var response = await _client.PostAsJsonAsync(path, new { templateId = "mixed-ccna-free-v1" });
        response.EnsureSuccessStatusCode();
        var view = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;
        var attempt = view.GetProperty("attempt");
        var id = attempt.GetProperty("id").GetGuid();
        var uri = path + "/" + id;
        Assert.Equal(TimeSpan.FromMinutes(120), attempt.GetProperty("expiresAtUtc").GetDateTime() - attempt.GetProperty("startedAtUtc").GetDateTime());
        Assert.Equal(HttpStatusCode.Conflict, (await _client.PostAsync(uri + "/submit", null)).StatusCode);
        await using (var scope = _factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<Academy.Api.Data.AcademyDbContext>();
            var record = await db.ExamAttempts.FindAsync(id);
            record!.ExpiresAtUtc = DateTime.UtcNow.AddSeconds(-1);
            await db.SaveChangesAsync();
        }
        var next = new { questionId = view.GetProperty("item").GetProperty("id").GetString(), target=1, revision=0 };
        Assert.Equal(HttpStatusCode.Conflict, (await _client.PostAsJsonAsync(uri + "/next", next)).StatusCode);
        var result = await _client.PostAsync(uri + "/submit", null);
        result.EnsureSuccessStatusCode();
        var json = await result.Content.ReadAsStringAsync();
        Assert.Equal(100, JsonDocument.Parse(json).RootElement.GetProperty("marks").GetArrayLength());
        Assert.Equal(json, await (await _client.PostAsync(uri + "/submit", null)).Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task A_Class_That_Lets_The_Time_Run_Out_Is_Graded_Without_Waiting_For_Rounds()
    {
        var owner = await RegisterAndAuthAsync("class-deadline@test.local", "StrongPass123!", "Learner");
        _client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", owner.Token);
        (await _client.PostAsJsonAsync("/api/v1/exams/attempts", new { templateId = "mixed-cnetlab-v1" })).EnsureSuccessStatusCode();
        var ids = new List<Guid>();
        async Task<T> InDb<T>(Func<Academy.Api.Data.AcademyDbContext, Task<T>> work)
        {
            await using var scope = _factory.Services.CreateAsyncScope();
            return await work(scope.ServiceProvider.GetRequiredService<Academy.Api.Data.AcademyDbContext>());
        }
        await InDb(async db =>
        {
            var one = await db.ExamAttempts.AsNoTracking().SingleAsync(a => a.TemplateId == "mixed-cnetlab-v1" && a.Status == "in_progress" && a.StartedAtUtc > DateTime.UtcNow.AddMinutes(-1));
            for (var i = 0; i < 90; i++)
            {
                var copy = new ExamAttempt { OwnerUserId = Guid.NewGuid(), TemplateId = one.TemplateId, StartedAtUtc = one.StartedAtUtc, ExpiresAtUtc = DateTime.UtcNow.AddSeconds(-1), QuestionIdsJson = i == 7 ? "broken" : one.QuestionIdsJson, SavedAnswersJson = one.SavedAnswersJson, MaxScore = one.MaxScore };
                ids.Add(copy.Id);
                db.ExamAttempts.Add(copy);
            }
            return await db.SaveChangesAsync();
        });
        var expiry = new Academy.Api.Endpoints.ExamExpiry(_factory.Services.GetRequiredService<IServiceScopeFactory>(), Microsoft.Extensions.Logging.Abstractions.NullLogger<Academy.Api.Endpoints.ExamExpiry>.Instance);
        for (var round = 0; round < 3; round++) await expiry.RoundAsync(default);
        var left = await InDb(db => db.ExamAttempts.AsNoTracking().Where(a => ids.Contains(a.Id) && a.Status != "submitted").Select(a => a.Id).ToListAsync());
        // The broken one stays for later and did not stop the others.
        Assert.Equal([ids[7]], left);
        Assert.Equal(1, await InDb(async db => { db.ExamAttempts.Remove((await db.ExamAttempts.FindAsync(ids[7]))!); return await db.SaveChangesAsync(); }));
    }

    [Fact]
    public void Database_Connections_Stay_Below_What_PostgreSQL_Allows()
    {
        var open = new Npgsql.NpgsqlConnectionStringBuilder(Academy.Api.Data.Database.Tuned("Host=db;Username=a;Password=b c;Database=d"));
        Assert.Equal((60, 4, 100, "b c"), (open.MaxPoolSize, open.MinPoolSize, open.MaxAutoPrepare, open.Password));
        var named = new Npgsql.NpgsqlConnectionStringBuilder(Academy.Api.Data.Database.Tuned("Host=db;Maximum Pool Size=7;MinPoolSize=0;max auto prepare=0"));
        Assert.Equal((7, 0, 0), (named.MaxPoolSize, named.MinPoolSize, named.MaxAutoPrepare));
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
    public async Task Enforces_RBAC_On_Admin_Import_Staging()
    {
        var learner = await RegisterAndAuthAsync("regular@test.local", "StrongPass123!", "Regular Learner");
        var admin = await LoginAsync("admin@network-academy.local", "AdminDemo123!");

        // Learner blocked from admin analytics & question staging (403 Forbidden)
        using var learnerAdminReq = new HttpRequestMessage(HttpMethod.Get, "/api/v1/admin/analytics");
        learnerAdminReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", learner.Token);
        Assert.Equal(HttpStatusCode.Forbidden, (await _client.SendAsync(learnerAdminReq)).StatusCode);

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

    [Fact]
    public async Task Own_Provider_Setup_Lists_Models_Refuses_Private_Hosts_And_Redacts_Keys()
    {
        var provJson = await _client.GetFromJsonAsync<JsonElement>("/api/v1/llm/providers");
        Assert.True(provJson.GetProperty("providers").GetArrayLength() >= 17);

        async Task<HttpResponseMessage> Test(string provider, string? url, string? key)
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, "/api/v1/llm/test") { Content = JsonContent.Create(new LlmTestProxyRequest(provider, "m", url)) };
            if (key is not null) req.Headers.Add("X-LLM-API-Key", key);
            return await _client.SendAsync(req);
        }
        foreach (var badUrl in new[] { "http://169.254.169.254/latest/meta-data", "https://127.0.0.1:4190", "https://10.0.0.5/v1", "https://[::1]/v1", "https://[64:ff9b::a00:5]/v1", "https://224.0.0.1/v1" })
            Assert.Equal(HttpStatusCode.BadRequest, (await Test("custom", badUrl, "sk-test-valid1234567890")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Test("groq", null, null)).StatusCode);
        foreach (var provider in new[] { "openrouter", "gemini", "anthropic" })
            Assert.Equal(HttpStatusCode.OK, (await Test(provider, null, "sk-valid-user-key-999999")).StatusCode);

        using var modelsReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/llm/models") { Content = JsonContent.Create(new LlmModelsProxyRequest("deepinfra", null)) };
        modelsReq.Headers.Add("X-LLM-API-Key", "di-valid-key-999999");
        var modelsResp = await _client.SendAsync(modelsReq);
        Assert.Equal("deepseek-ai/DeepSeek-V4.1-Flash-1214", (await modelsResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("models")[0].GetProperty("id").GetString());

        var bad = await Test("openai", null, "sk-BADKEY1234567890");
        Assert.Equal(HttpStatusCode.Unauthorized, bad.StatusCode);
        var errText = await bad.Content.ReadAsStringAsync();
        Assert.DoesNotContain("sk-BADKEY1234567890", errText);
        Assert.Contains("REDACTED_KEY", errText);

        // The old relay that took instructions from the browser is gone.
        Assert.Equal(HttpStatusCode.NotFound, (await _client.PostAsJsonAsync("/api/v1/llm/chat", new { })).StatusCode);
    }
}
