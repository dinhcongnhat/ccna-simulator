using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Academy.Api.Data;
using Academy.Api.Models;
using Academy.Api.Services.Admin;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace Academy.Tests;

/// <summary>Google as far as the reports need it.</summary>
public sealed class FakeGoogleApi : HttpMessageHandler
{
    public List<(string Url, string Body)> Calls { get; } = [];
    public bool Refuse { get; set; }

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        var url = request.RequestUri!.ToString();
        var body = request.Content is null ? "" : await request.Content.ReadAsStringAsync(ct);
        lock (Calls) Calls.Add((url, body));
        HttpResponseMessage Json(string text, HttpStatusCode status = HttpStatusCode.OK) => new(status) { Content = new StringContent(text, Encoding.UTF8, "application/json") };
        if (url == "https://oauth2.googleapis.com/token") return Json("""{"access_token":"t-1","expires_in":3600}""");
        if (request.Headers.Authorization?.ToString() != "Bearer t-1") return Json("{}", HttpStatusCode.Unauthorized);
        if (Refuse) return Json("""{"error":{"code":403,"message":"User does not have sufficient permissions"}}""", HttpStatusCode.Forbidden);
        const string row = """{"rows":[{"dimensionValues":[{"value":"20261227"}],"metricValues":[{"value":"7"},{"value":"9"},{"value":"30"}]}]}""";
        if (url.EndsWith(":batchRunReports")) return Json($$"""{"reports":[{{row}},{{row}},{{row}},{{row}},{"rowCount":0}]}""");
        if (url.EndsWith(":runRealtimeReport")) return Json("""{"rows":[{"metricValues":[{"value":"3"}]}]}""");
        if (url.EndsWith("/sitemaps")) return Json("""{"sitemap":[{"path":"https://onenetlab.com/sitemap.xml","errors":"0","warnings":"1"}]}""");
        return Json("""{"rows":[{"keys":["ccna lab"],"clicks":4,"impressions":100,"ctr":0.04,"position":8.5}]}""");
    }
}

public sealed class AdminTests(AcademyFactory factory) : IClassFixture<AcademyFactory>
{
    private const string Root = "/api/v1/";
    private readonly AcademyFactory _factory = factory;

    private HttpClient Client(string? token = null)
    {
        var client = _factory.CreateClient();
        if (token is not null) client.DefaultRequestHeaders.Authorization = new("Bearer", token);
        return client;
    }

    [Fact]
    public async Task PracticeMaterialsRequireLoginAndAreNeverPubliclyCached()
    {
        var folder = Directory.CreateTempSubdirectory();
        try
        {
            await File.WriteAllTextAsync(Path.Combine(folder.FullName, "5-1.json"), """{"number":1}""");
            using var school = _factory.WithWebHostBuilder(host =>
                host.ConfigureAppConfiguration((_, cfg) => cfg.AddInMemoryCollection(
                    new Dictionary<string, string?> { ["ACADEMY_PRACTICE_ROOT"] = folder.FullName })));
            using var learner = school.CreateClient();
            const string path = Root + "practice/ccna/";
            Assert.Equal(HttpStatusCode.Unauthorized, (await learner.GetAsync(path + "5/1")).StatusCode);
            var login = await learner.PostAsJsonAsync(Root + "auth/register",
                new RegisterRequest($"user{Guid.NewGuid():N}@test.local", "StrongPass123!", "Practice", AcceptTerms: true));
            var auth = await login.EnsureSuccessStatusCode().Content.ReadFromJsonAsync<AuthResponse>();
            learner.DefaultRequestHeaders.Authorization = new("Bearer", auth!.Token);
            var result = await learner.GetAsync(path + "5/1");
            Assert.Equal(HttpStatusCode.OK, result.StatusCode);
            Assert.True(result.Headers.CacheControl!.NoStore && result.Headers.CacheControl.Private);
            Assert.Equal("application/json", result.Content.Headers.ContentType!.MediaType);
            foreach (var missing in new[] { "4/1", "5/2", "5/0", "12/1", "5/config.json" })
                Assert.Equal(HttpStatusCode.NotFound, (await learner.GetAsync(path + missing)).StatusCode);
        }
        finally { folder.Delete(true); }
    }

    private async Task<HttpClient> AdminAsync()
    {
        var res = await Client().PostAsJsonAsync(Root + "auth/login", new LoginRequest("admin@network-academy.local", "AdminDemo123!"));
        return Client((await res.EnsureSuccessStatusCode().Content.ReadFromJsonAsync<AuthResponse>())!.Token);
    }

    private async Task<(HttpClient Client, Guid Id, string Email)> LearnerAsync()
    {
        var email = $"l{Guid.NewGuid():N}@test.local";
        var res = await Client().PostAsJsonAsync(Root + "auth/register", new RegisterRequest(email, "StrongPass123!", "A learner", AcceptTerms: true));
        var auth = (await res.EnsureSuccessStatusCode().Content.ReadFromJsonAsync<AuthResponse>())!;
        return (Client(auth.Token), auth.User.Id, email);
    }

    private static async Task<JsonElement> Read(HttpResponseMessage res)
    {
        Assert.True(res.IsSuccessStatusCode, $"{(int)res.StatusCode} {await res.Content.ReadAsStringAsync()}");
        return await res.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static object Lab(string id, string title = "VLAN lab", int devices = 1) => new
    {
        id, title, domain = "2.0", blueprint = new[] { "2.1" }, difficulty = 1, kind = "guided", summary = "s", briefing = "b",
        topology = new { devices = Enumerable.Range(1, devices).Select(i => new { hostname = "SW" + i, kind = "switch", at = new[] { 0, 0 } }), links = Array.Empty<object>() },
        objectives = Array.Empty<object>(), solution = new { },
    };

    [Fact]
    public async Task Every_Admin_Address_Refuses_Guests_And_Learners()
    {
        var (learner, id, _) = await LearnerAsync();
        var guest = Client();
        // Taken from the running app, so an address added later is tested as well.
        var routes = _factory.Services.GetServices<Microsoft.AspNetCore.Routing.EndpointDataSource>().SelectMany(s => s.Endpoints).OfType<Microsoft.AspNetCore.Routing.RouteEndpoint>()
            .Where(e => e.RoutePattern.RawText!.Contains("/admin/"))
            .SelectMany(e => e.Metadata.GetMetadata<Microsoft.AspNetCore.Routing.HttpMethodMetadata>()!.HttpMethods.Select(m => (Method: m, Path: e.RoutePattern.RawText!)))
            .Distinct().ToList();
        Assert.True(routes.Count >= 35, routes.Count.ToString());
        foreach (var (method, path) in routes)
        {
            var url = path.Replace("{id:guid}", id.ToString()).Replace("{id}", "adm-x").Replace("{kind}", "lab").Replace("{key}", "x") + "?on=true&title=x&pages=1";
            HttpRequestMessage Ask() => new(new HttpMethod(method), url) { Content = method == "GET" ? null : JsonContent.Create(new { }) };
            Assert.True(HttpStatusCode.Unauthorized == (await guest.SendAsync(Ask())).StatusCode, method + " " + path);
            Assert.True(HttpStatusCode.Forbidden == (await learner.SendAsync(Ask())).StatusCode, method + " " + path);
        }
    }

    [Fact]
    public async Task An_Admin_May_Ask_More_Often_Than_A_Learner()
    {
        async Task<int> Refused(HttpClient client)
        {
            var refused = 0;
            for (var i = 0; i < 260; i++) if ((await client.GetAsync(Root + "auth/me")).StatusCode == HttpStatusCode.TooManyRequests) refused++;
            return refused;
        }
        Assert.Equal(0, await Refused(await AdminAsync()));
        Assert.True(await Refused((await LearnerAsync()).Client) > 0);
    }

    [Fact]
    public async Task What_The_Admin_Changes_Reaches_Every_Visitor()
    {
        var admin = await AdminAsync();
        var guest = Client();
        var first = await guest.GetAsync(Root + "content");
        var saved = await Read(await admin.PutAsJsonAsync(Root + "admin/labs/adm-vlan-1", new { definition = Lab("adm-vlan-1"), published = true, revision = 0 }));
        Assert.Equal(1, saved.GetProperty("revision").GetInt32());
        (await admin.PutAsJsonAsync(Root + "admin/content/lab/router-basics", new { hidden = true })).EnsureSuccessStatusCode();
        (await admin.PutAsJsonAsync(Root + "admin/content/book/ONL-1-01.pdf", new { hidden = false, titleVi = "Tên mới" })).EnsureSuccessStatusCode();

        var res = await guest.GetAsync(Root + "content");
        var content = await Read(res);
        Assert.Equal("VLAN lab", content.GetProperty("labs").EnumerateArray().Single(l => l.GetProperty("id").GetString() == "adm-vlan-1").GetProperty("title").GetString());
        Assert.Contains("router-basics", content.GetProperty("hidden").GetProperty("lab").ToString());
        Assert.Equal("Tên mới", content.GetProperty("titles").GetProperty("ONL-1-01.pdf").GetProperty("vi").GetString());
        Assert.NotEqual(first.Headers.ETag, res.Headers.ETag);
        var again = new HttpRequestMessage(HttpMethod.Get, Root + "content");
        again.Headers.TryAddWithoutValidation("If-None-Match", "W/" + res.Headers.ETag);
        Assert.Equal(HttpStatusCode.NotModified, (await guest.SendAsync(again)).StatusCode);

        // Two people edit: the second is told. Bad labs are refused.
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PutAsJsonAsync(Root + "admin/labs/adm-vlan-1", new { definition = Lab("adm-vlan-1"), published = true, revision = 0 })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PutAsJsonAsync(Root + "admin/labs/adm-two", new { definition = Lab("adm-other"), published = true, revision = 0 })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PutAsJsonAsync(Root + "admin/labs/router-basics", new { definition = Lab("router-basics"), published = true, revision = 0 })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PutAsJsonAsync(Root + "admin/labs/adm-two", new { definition = new { id = "adm-two", topology = new { devices = Array.Empty<object>(), links = Array.Empty<object>() } }, published = true, revision = 0 })).StatusCode);

        (await admin.PutAsJsonAsync(Root + "admin/labs/adm-vlan-1", new { definition = Lab("adm-vlan-1", "Renamed"), published = false, revision = 1 })).EnsureSuccessStatusCode();
        Assert.DoesNotContain("adm-vlan-1", await guest.GetStringAsync(Root + "content"));
        Assert.Contains("Renamed", await admin.GetStringAsync(Root + "admin/labs"));
        (await admin.DeleteAsync(Root + "admin/labs/adm-vlan-1")).EnsureSuccessStatusCode();
        Assert.DoesNotContain("adm-vlan-1", await admin.GetStringAsync(Root + "admin/labs"));
        (await admin.PutAsJsonAsync(Root + "admin/content/lab/router-basics", new { hidden = false })).EnsureSuccessStatusCode();
        Assert.DoesNotContain("router-basics", await guest.GetStringAsync(Root + "content"));

        // A built-in exam can be closed.
        var exam = (await Read(await guest.GetAsync(Root + "exams/templates")))[0].GetProperty("id").GetString()!;
        (await admin.PutAsJsonAsync(Root + "admin/content/exam/" + exam, new { hidden = true })).EnsureSuccessStatusCode();
        Assert.DoesNotContain($"\"{exam}\"", await guest.GetStringAsync(Root + "exams/templates"));
        var (learner, _, _) = await LearnerAsync();
        Assert.Equal(HttpStatusCode.BadRequest, (await learner.PostAsJsonAsync(Root + "exams/attempts", new { templateId = exam })).StatusCode);
        (await admin.PutAsJsonAsync(Root + "admin/content/exam/" + exam, new { hidden = false })).EnsureSuccessStatusCode();
    }

    [Fact]
    public async Task Questions_Are_Edited_Practised_And_Deleted_Without_Leaking_An_Exam()
    {
        var admin = await AdminAsync();
        var input = new AdminCreateQuestionRequest("admin-q-1", "single-choice", "vi", "2.0", "beginner", "Trunk là gì hả bạn?", null, [new("a", "Một"), new("b", "Hai")], ["b"], "Vì thế");
        var id = (await Read(await admin.PostAsJsonAsync(Root + "admin/questions", input))).GetProperty("id").GetString();
        var path = Root + "admin/questions/" + id;
        (await admin.PostAsync(path + "/practice?on=true", null)).EnsureSuccessStatusCode();
        // Not before it is approved.
        Assert.DoesNotContain("admin-q-1", await Client().GetStringAsync(Root + "content"));
        (await admin.PostAsync(Root + "questions/" + id + "/publish", null)).EnsureSuccessStatusCode();
        var shown = (await Read(await Client().GetAsync(Root + "content"))).GetProperty("questions").EnumerateArray().Single(q => q.GetProperty("externalId").GetString() == "admin-q-1");
        Assert.Equal("Hai", shown.GetProperty("choices")[1].GetProperty("text").GetString());
        Assert.Equal("b", shown.GetProperty("correctChoiceIds")[0].GetString());

        (await admin.PutAsJsonAsync(path, input with { Stem = "Trunk dùng để làm gì?" })).EnsureSuccessStatusCode();
        Assert.DoesNotContain("admin-q-1", await Client().GetStringAsync(Root + "content")); // to be approved again
        (await admin.PostAsync(path + "/practice?on=false", null)).EnsureSuccessStatusCode();
        (await admin.PostAsync(Root + "questions/" + id + "/publish", null)).EnsureSuccessStatusCode();
        var paper = (await Read(await admin.PostAsJsonAsync(Root + "admin/papers", new { title = "P", minutes = 10, published = true, keys = new[] { id } }))).GetProperty("id").GetString();
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsync(path + "/practice?on=true", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PutAsJsonAsync(path, input)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.DeleteAsync(path)).StatusCode);
        (await admin.DeleteAsync(Root + "admin/papers/" + paper)).EnsureSuccessStatusCode();
        (await admin.DeleteAsync(path)).EnsureSuccessStatusCode();
        Assert.DoesNotContain("admin-q-1", await admin.GetStringAsync(Root + "admin/bank"));
    }

    [Fact]
    public async Task An_Uploaded_Pdf_Is_Read_In_Pieces_By_Learners_Once_Published()
    {
        var admin = await AdminAsync();
        var (learner, _, _) = await LearnerAsync();
        HttpContent Pdf(string text) => new ByteArrayContent(Encoding.ASCII.GetBytes(text)) { Headers = { ContentType = new MediaTypeHeaderValue("application/pdf") } };
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsync(Root + "admin/documents?title=x&pages=3", Pdf("<html>"))).StatusCode);
        var id = (await Read(await admin.PostAsync(Root + "admin/documents?title=Extra&pages=3", Pdf("%PDF-1.7 body")))).GetProperty("id").GetGuid();
        var file = $"textbooks/doc-{id:N}.pdf";
        Assert.Equal(HttpStatusCode.NotFound, (await learner.GetAsync(Root + file)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync(Root + file)).StatusCode);
        (await admin.PutAsJsonAsync(Root + "admin/documents/" + id, new { titleVi = "Tài liệu", titleEn = "Extra", term = 2, published = true })).EnsureSuccessStatusCode();
        Assert.Contains($"doc-{id:N}.pdf", await Client().GetStringAsync(Root + "content"));
        Assert.Equal(HttpStatusCode.Unauthorized, (await Client().GetAsync(Root + file)).StatusCode);
        var piece = new HttpRequestMessage(HttpMethod.Get, Root + file);
        piece.Headers.Range = new RangeHeaderValue(0, 4);
        var res = await learner.SendAsync(piece);
        Assert.Equal(HttpStatusCode.PartialContent, res.StatusCode);
        Assert.Equal("%PDF-", await res.Content.ReadAsStringAsync());
        object Mark(int page) => new { kind = "book", resource = $"doc-{id:N}.pdf", position = page, completed = false };
        Assert.True((await Read(await learner.PutAsJsonAsync(Root + "me/progress", Mark(3)))).GetProperty("completed").GetBoolean());
        Assert.Equal(HttpStatusCode.BadRequest, (await learner.PutAsJsonAsync(Root + "me/progress", Mark(4))).StatusCode);
        (await admin.DeleteAsync(Root + "admin/documents/" + id)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.NotFound, (await learner.GetAsync(Root + file)).StatusCode);
    }

    [Fact]
    public async Task Linked_Google_Account_Can_Last_Have_Signed_In_With_A_Password()
    {
        var admin = await AdminAsync();
        var (_, id, email) = await LearnerAsync();
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AcademyDbContext>();
        (await db.Users.SingleAsync(u => u.Id == id)).GoogleSubject = "private-provider-id";
        async Task<JsonElement> Row() => (await Read(await admin.GetAsync(Root + "admin/users?google=true&q=" + email))).GetProperty("items").EnumerateArray().Single();
        await db.SaveChangesAsync();
        Assert.Equal(JsonValueKind.Null, (await Row()).GetProperty("lastSignIn").ValueKind);
        foreach (var days in new[] { 1, 9 })
            db.AuditEvents.Add(new AuditEvent { ActorEmail = email, EntityType = "User", EntityId = id.ToString(),
                CreatedAtUtc = DateTime.UtcNow.AddDays(-days), Action = "AUTH_LOGIN_GOOGLE" });
        await db.SaveChangesAsync();
        Assert.Equal("AUTH_LOGIN_GOOGLE", (await Row()).GetProperty("lastSignIn").GetString());
        (await Client().PostAsJsonAsync(Root + "auth/login", new LoginRequest(email, "StrongPass123!"))).EnsureSuccessStatusCode();
        var row = await Row();
        Assert.True(row.GetProperty("google").GetBoolean());
        Assert.DoesNotContain("private-provider-id", row.ToString());
        Assert.Equal("AUTH_LOGIN", row.GetProperty("lastSignIn").GetString());
        Assert.Equal(0, (await Read(await admin.GetAsync(Root + "admin/users?google=false&q=" + email))).GetProperty("total").GetInt32());
        var log = await Read(await admin.GetAsync(Root + "admin/audit?action=AUTH_LOGIN_GOOGLE&q=" + email));
        Assert.Equal(2, log.GetProperty("total").GetInt32());
        var stats = await Read(await admin.GetAsync(Root + "admin/analytics"));
        Assert.Equal(1, stats.GetProperty("googleSignIns").GetInt32());
        Assert.True(stats.GetProperty("passwordSignIns").GetInt32() > 0);
    }

    [Fact]
    public async Task People_Are_Managed_And_Leave_Nothing_Behind()
    {
        var admin = await AdminAsync();
        var (learner, id, email) = await LearnerAsync();
        var path = Root + "admin/users/" + id;
        async Task<JsonElement> Row() => (await Read(await admin.GetAsync(Root + "admin/users?q=" + email))).GetProperty("items").EnumerateArray().Single();

        (await learner.PostAsJsonAsync(Root + "my-labs", new { title = "Mine", definitionJson = JsonSerializer.Serialize(Lab("x")) })).EnsureSuccessStatusCode();
        (await admin.PutAsJsonAsync(path, new { displayName = "New name", setAiLimit = true, aiDailyLimit = 3 })).EnsureSuccessStatusCode();
        var row = await Row();
        Assert.Equal(("New name", 3, 1), (row.GetProperty("displayName").GetString(), row.GetProperty("aiDailyLimit").GetInt32(), row.GetProperty("labs").GetInt32()));
        Assert.DoesNotContain("assword", row.ToString());
        var status = await Read(await learner.GetAsync(Root + "ai/status"));
        Assert.Equal((3, 3), (status.GetProperty("limit").GetInt32(), status.GetProperty("remaining").GetInt32()));

        // Three turns of one's own, then none; the admin gives them back.
        Task<HttpResponseMessage> Ask() => learner.PostAsJsonAsync(Root + "ai/chat", new { place = "general", action = "ask", question = "VLAN?" });
        for (var i = 2; i >= 0; i--) Assert.Contains($"\"remaining\":{i}", await (await Ask()).Content.ReadAsStringAsync());
        Assert.Equal(HttpStatusCode.TooManyRequests, (await Ask()).StatusCode);
        Assert.Equal(3, (await Row()).GetProperty("aiUsed").GetInt32());
        (await admin.PostAsync(path + "/ai-reset", null)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.OK, (await Ask()).StatusCode);

        // The work of a learner can be looked at, which is recorded, and renamed.
        var labs = await Read(await admin.GetAsync(Root + "admin/user-labs?owner=" + id));
        Assert.Equal(1, labs.GetProperty("summary").GetProperty("owners").GetInt32());
        Assert.Equal(1, labs.GetProperty("summary").GetProperty("devices").GetInt32());
        var lab = labs.GetProperty("items")[0].GetProperty("id").GetString();
        Assert.Contains("SW1", (await Read(await admin.GetAsync(Root + "admin/user-labs/" + lab))).GetProperty("definitionJson").GetString());
        Assert.Contains("LEARNER_LAB_READ", await admin.GetStringAsync(Root + "admin/audit?q=learner_lab"));
        (await admin.PutAsJsonAsync(Root + "admin/user-labs/" + lab, new { title = "Theirs" })).EnsureSuccessStatusCode();
        Assert.Contains("Theirs", await learner.GetStringAsync(Root + "my-labs"));

        // Locking ends the session at once and keeps the person out.
        (await admin.PutAsJsonAsync(path, new { isActive = false })).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Unauthorized, (await learner.GetAsync(Root + "auth/me")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await Client().PostAsJsonAsync(Root + "auth/login", new LoginRequest(email, "StrongPass123!"))).StatusCode);
        (await admin.PutAsJsonAsync(path, new { isActive = true })).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync(path + "/password", new { password = "short" })).StatusCode);
        (await admin.PostAsJsonAsync(path + "/password", new { password = "Another123!" })).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.OK, (await Client().PostAsJsonAsync(Root + "auth/login", new LoginRequest(email, "Another123!"))).StatusCode);

        (await admin.DeleteAsync(path)).EnsureSuccessStatusCode();
        await using var scope = _factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AcademyDbContext>();
        Assert.False(await db.UserLabs.AnyAsync(l => l.OwnerUserId == id));
        Assert.False(await db.UserLabVersions.AnyAsync(v => v.UserLabId == Guid.Parse(lab!)));
        Assert.False(await db.AiDailyUsage.AnyAsync(a => a.Subject == "u:" + id.ToString("N")));

        // The admin cannot shut themselves out.
        var self = (await Read(await admin.GetAsync(Root + "auth/me"))).GetProperty("id").GetString();
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PutAsJsonAsync(Root + "admin/users/" + self, new { isActive = false })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PutAsJsonAsync(Root + "admin/users/" + self, new { role = "learner" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.DeleteAsync(Root + "admin/users/" + self)).StatusCode);
    }

    [Fact]
    public async Task Settings_Of_The_Ai_Count_At_Once()
    {
        var admin = await AdminAsync();
        var (learner, _, _) = await LearnerAsync();
        try
        {
            (await admin.PutAsJsonAsync(Root + "admin/settings", new Dictionary<string, string?> { ["ACADEMY_AI_MAX_TOKENS"] = "777", ["ACADEMY_AI_MODEL"] = "some/other-model", ["ACADEMY_AI_REASONING"] = "none", ["ACADEMY_AI_DAILY_LIMIT"] = "4" })).EnsureSuccessStatusCode();
            Assert.Contains("\"remaining\":3", await (await learner.PostAsJsonAsync(Root + "ai/chat", new { place = "general", action = "ask", question = "VLAN?" })).Content.ReadAsStringAsync());
            var sent = JsonDocument.Parse(_factory.LlmHandler.LastBody!).RootElement;
            Assert.Equal((777, "some/other-model", "none"), (sent.GetProperty("max_tokens").GetInt32(), sent.GetProperty("model").GetString(), sent.GetProperty("reasoning_effort").GetString()));
            Assert.True(sent.GetProperty("stream_options").GetProperty("include_usage").GetBoolean());

            foreach (var (name, value) in new[] { ("ACADEMY_AI_MAX_TOKENS", "99999"), ("ACADEMY_AI_DAILY_LIMIT", "-1"), ("ACADEMY_AI_MODEL", "a b"), ("GA4_MEASUREMENT_ID", "<script>"), ("ACADEMY_JWT_SECRET", "x"), ("GOOGLE_SERVICE_KEY", "{}") })
                Assert.True(HttpStatusCode.BadRequest == (await admin.PutAsJsonAsync(Root + "admin/settings", new Dictionary<string, string?> { ["ACADEMY_AI_TEMPERATURE"] = "1", [name] = value })).StatusCode, name);
            // All or nothing.
            Assert.Equal("0.2", (await Read(await admin.GetAsync(Root + "admin/settings"))).GetProperty("values").GetProperty("ACADEMY_AI_TEMPERATURE").GetString());

            (await admin.PutAsJsonAsync(Root + "admin/settings", new Dictionary<string, string?> { ["ACADEMY_AI_ENABLED"] = "false", ["ACADEMY_ALLOW_REGISTRATION"] = "false" })).EnsureSuccessStatusCode();
            Assert.False((await Read(await learner.GetAsync(Root + "ai/status"))).GetProperty("available").GetBoolean());
            Assert.Equal(HttpStatusCode.ServiceUnavailable, (await learner.PostAsJsonAsync(Root + "ai/chat", new { place = "general", action = "ask", question = "VLAN?" })).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await Client().PostAsJsonAsync(Root + "auth/register", new RegisterRequest("closed@test.local", "StrongPass123!", "No", AcceptTerms: true))).StatusCode);
        }
        finally
        {
            (await admin.PutAsJsonAsync(Root + "admin/settings", new[] { "ACADEMY_AI_ENABLED", "ACADEMY_AI_MAX_TOKENS", "ACADEMY_AI_MODEL", "ACADEMY_AI_REASONING", "ACADEMY_AI_DAILY_LIMIT", "ACADEMY_ALLOW_REGISTRATION" }.ToDictionary(n => n, _ => (string?)null))).EnsureSuccessStatusCode();
        }
        Assert.Equal("10", (await Read(await admin.GetAsync(Root + "admin/settings"))).GetProperty("values").GetProperty("ACADEMY_AI_DAILY_LIMIT").GetString());
    }

    [Fact]
    public async Task Visits_Are_Counted_Once_A_Day_And_Without_Names()
    {
        var admin = await AdminAsync();
        var guest = Client();
        async Task<(long, long)> Totals()
        {
            var t = (await Read(await admin.GetAsync(Root + "admin/traffic?days=1"))).GetProperty("totals");
            return (t.GetProperty("visitors").GetInt64(), t.GetProperty("views").GetInt64());
        }
        var (visitors, views) = await Totals();
        var one = Guid.NewGuid().ToString();
        Task<HttpResponseMessage> Visit(object body) => guest.PostAsJsonAsync(Root + "visits", body);
        for (var i = 0; i < 3; i++) Assert.Equal(HttpStatusCode.NoContent, (await Visit(new { view = "labs", from = "www.google.com", visitor = one, phone = true, language = "vi" })).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await Visit(new { view = "home", from = "<bad>", visitor = Guid.NewGuid().ToString() })).StatusCode);
        foreach (var bad in new object[] { new { view = "a b", visitor = one }, new { view = "labs", visitor = "me" }, new { } }) Assert.Equal(HttpStatusCode.BadRequest, (await Visit(bad)).StatusCode);
        Assert.Equal((visitors + 2, views + 4), await Totals());
        var traffic = await admin.GetStringAsync(Root + "admin/traffic?days=7");
        Assert.Contains("www.google.com", traffic);
        Assert.DoesNotContain("bad", traffic);
        await using var scope = _factory.Services.CreateAsyncScope();
        Assert.DoesNotContain(await scope.ServiceProvider.GetRequiredService<AcademyDbContext>().DailyVisitors.Select(v => v.Hash).ToListAsync(), h => h.Contains(one[..8]));

        Assert.Equal((403, 153L), RequestLog.Read("<190>Dec 27 20:00:00 nginx: onl:403 153"u8));
        Assert.Null(RequestLog.Read("<190>Dec 27 20:00:00 nginx: onl:abc 1"u8));
        Assert.Null(RequestLog.Read("noise"u8));
    }

    [Fact]
    public async Task Google_Reports_Are_Read_With_A_Key_That_Never_Comes_Back()
    {
        var admin = await AdminAsync();
        Assert.Equal("NOT_CONFIGURED", (await Read(await admin.GetAsync(Root + "admin/google/analytics"))).GetProperty("error").GetString());
        using var rsa = RSA.Create(2048);
        var pem = rsa.ExportPkcs8PrivateKeyPem();
        // An address inside the file must not be used.
        var key = JsonSerializer.Serialize(new { client_email = "reader@project.iam.gserviceaccount.com", private_key = pem, token_uri = "https://evil.test/token" });
        var saved = await (await admin.PutAsJsonAsync(Root + "admin/settings", new Dictionary<string, string?> { ["GOOGLE_SERVICE_KEY"] = key, ["GA4_PROPERTY_ID"] = "123456789", ["GA4_MEASUREMENT_ID"] = "G-ABC1234567", ["GSC_SITE"] = "sc-domain:onenetlab.com", ["GSC_VERIFICATION_FILE"] = "google0123456789abcdef.html" })).EnsureSuccessStatusCode().Content.ReadAsStringAsync();
        Assert.Contains("reader@project", saved);
        foreach (var text in new[] { saved, await admin.GetStringAsync(Root + "admin/settings"), await admin.GetStringAsync(Root + "admin/audit?q=settings"), await Client().GetStringAsync(Root + "content") })
            Assert.DoesNotContain("PRIVATE KEY", text);
        await using (var scope = _factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AcademyDbContext>();
            Assert.DoesNotContain("PRIVATE", (await db.SiteSettings.FindAsync("GOOGLE_SERVICE_KEY"))!.Value);
            // A new process reads it again; one with another secret does not, and still starts.
            IConfiguration Config(string secret) => new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["ACADEMY_JWT_SECRET"] = secret }).Build();
            var same = new SiteSettings(Config("test-suite-signing-key-minimum-32-characters-long!"));
            await same.LoadAsync(db, NullLogger.Instance);
            Assert.Equal(key, same.Get("GOOGLE_SERVICE_KEY"));
            var other = new SiteSettings(Config("another"));
            await other.LoadAsync(db, NullLogger.Instance);
            Assert.Equal("", other.Get("GOOGLE_SERVICE_KEY"));
        }

        var ga = await Read(await admin.GetAsync(Root + "admin/google/analytics?days=7"));
        Assert.Equal(JsonValueKind.Null, ga.GetProperty("error").ValueKind);
        Assert.Equal(3, ga.GetProperty("tables").GetProperty("now")[0].GetProperty("values")[0].GetInt32());
        var search = await Read(await admin.GetAsync(Root + "admin/google/search?days=7"));
        Assert.Equal("ccna lab", search.GetProperty("tables").GetProperty("queries")[0].GetProperty("key").GetString());
        Assert.All(_factory.GoogleApi.Calls, c => Assert.Contains("googleapis.com", new Uri(c.Url).Host));
        var assertion = Uri.UnescapeDataString(_factory.GoogleApi.Calls.First(c => c.Url.EndsWith("/token")).Body.Split("assertion=")[1]).Split('.');
        byte[] Decode(string s) => Convert.FromBase64String(s.Replace('-', '+').Replace('_', '/').PadRight((s.Length + 3) / 4 * 4, '='));
        Assert.True(rsa.VerifyData(Encoding.ASCII.GetBytes(assertion[0] + "." + assertion[1]), Decode(assertion[2]), HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1));

        // Asked again it comes from memory; a refusal by Google is shown as Google words it.
        var calls = _factory.GoogleApi.Calls.Count;
        await admin.GetAsync(Root + "admin/google/search?days=7");
        Assert.Equal(calls, _factory.GoogleApi.Calls.Count);
        _factory.GoogleApi.Refuse = true;
        Assert.Contains("sufficient permissions", (await Read(await admin.GetAsync(Root + "admin/google/search?days=7&fresh=true"))).GetProperty("error").GetString());
        _factory.GoogleApi.Refuse = false;

        Assert.Equal("G-ABC1234567", (await Read(await Client().GetAsync(Root + "content"))).GetProperty("analytics").GetString());
        Assert.Equal("google-site-verification: google0123456789abcdef.html", await Client().GetStringAsync(Root + "site-verification/google0123456789abcdef.html"));
        Assert.Equal(HttpStatusCode.NotFound, (await Client().GetAsync(Root + "site-verification/google1.html")).StatusCode);
    }
}
