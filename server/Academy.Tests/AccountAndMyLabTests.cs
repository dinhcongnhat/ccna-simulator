using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Web;
using Academy.Api.Models;
using Academy.Api.Services;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace Academy.Tests;

public sealed class AccountAndMyLabTests : IClassFixture<AcademyFactory>
{
    private readonly AcademyFactory _factory;
    private readonly HttpClient _client;

    private const string LabJson = """{"id":"my-1","title":"T","topology":{"devices":[{"hostname":"R1","kind":"router","at":[0,0]},{"hostname":"SW1","kind":"switch","at":[0,100],"ports":24}],"links":[["R1 g0/0","SW1 g0/1"]]},"objectives":[]}""";

    public AccountAndMyLabTests(AcademyFactory factory)
    {
        _factory = factory;
        _client = factory.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false, HandleCookies = false });
    }

    private async Task<AuthResponse> RegisterAsync(string email, string password = "StrongPass123")
    {
        var resp = await _client.PostAsJsonAsync("/api/v1/auth/register", new RegisterRequest(email, password, "Tester", AcceptTerms: true));
        Assert.Equal(HttpStatusCode.Created, resp.StatusCode);
        return (await resp.Content.ReadFromJsonAsync<AuthResponse>())!;
    }

    private HttpRequestMessage Authed(HttpMethod method, string url, string token, object? body = null)
    {
        var req = new HttpRequestMessage(method, url);
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        if (body is not null) req.Content = JsonContent.Create(body);
        return req;
    }

    // ---------------------------------------------------------------- auth

    [Fact]
    public async Task Providers_Report_Configured_Features()
    {
        var res = await _client.GetFromJsonAsync<AuthProvidersResponse>("/api/v1/auth/providers");
        Assert.NotNull(res);
        Assert.True(res!.Google);
        Assert.True(res.PasswordReset);
        Assert.True(res.Registration);
        Assert.False(string.IsNullOrEmpty(res.TermsVersion));
    }

    [Fact]
    public async Task Register_Requires_Terms_And_Strong_Password()
    {
        var noTerms = await _client.PostAsJsonAsync("/api/v1/auth/register", new RegisterRequest("terms@test.local", "StrongPass123", "No Terms"));
        Assert.Equal(HttpStatusCode.BadRequest, noTerms.StatusCode);

        var weak = await _client.PostAsJsonAsync("/api/v1/auth/register", new RegisterRequest("weak@test.local", "onlyletters", "Weak", AcceptTerms: true));
        Assert.Equal(HttpStatusCode.BadRequest, weak.StatusCode);

        var ok = await RegisterAsync("terms.ok@test.local");
        Assert.Equal("learner", ok.User.Role);
        Assert.True(ok.User.HasPassword);
    }

    [Fact]
    public async Task Login_Locks_After_Repeated_Failures()
    {
        await RegisterAsync("lock@test.local");
        for (var i = 0; i < 5; i++)
        {
            var bad = await _client.PostAsJsonAsync("/api/v1/auth/login", new LoginRequest("lock@test.local", "WrongPass999"));
            Assert.Equal(HttpStatusCode.Unauthorized, bad.StatusCode);
        }
        var locked = await _client.PostAsJsonAsync("/api/v1/auth/login", new LoginRequest("lock@test.local", "StrongPass123"));
        Assert.Equal(HttpStatusCode.TooManyRequests, locked.StatusCode);
    }

    [Fact]
    public async Task Password_Reset_Flow_Uses_Single_Use_Emailed_Token()
    {
        var me = await RegisterAsync("reset@test.local");
        var accepted = await _client.PostAsJsonAsync("/api/v1/auth/forgot-password", new ForgotPasswordRequest("reset@test.local"));
        Assert.Equal(HttpStatusCode.Accepted, accepted.StatusCode);
        var unknown = await _client.PostAsJsonAsync("/api/v1/auth/forgot-password", new ForgotPasswordRequest("nobody@test.local"));
        Assert.Equal(HttpStatusCode.Accepted, unknown.StatusCode);

        string text;
        lock (_factory.Mail.Sent) text = _factory.Mail.Sent.Last(m => m.To == "reset@test.local").Text;
        var link = text.Split('\n').First(l => l.Contains("reset-password?token="));
        var token = HttpUtility.UrlDecode(link[(link.IndexOf("token=", StringComparison.Ordinal) + 6)..].Trim());

        var reset = await _client.PostAsJsonAsync("/api/v1/auth/reset-password", new ResetPasswordRequest(token, "NewPass4567"));
        Assert.Equal(HttpStatusCode.NoContent, reset.StatusCode);
        var again = await _client.PostAsJsonAsync("/api/v1/auth/reset-password", new ResetPasswordRequest(token, "Another8910"));
        Assert.Equal(HttpStatusCode.BadRequest, again.StatusCode);

        Assert.Equal(HttpStatusCode.Unauthorized, (await _client.SendAsync(Authed(HttpMethod.Get, "/api/v1/auth/me", me.Token))).StatusCode);
        var login = await _client.PostAsJsonAsync("/api/v1/auth/login", new LoginRequest("reset@test.local", "NewPass4567"));
        Assert.Equal(HttpStatusCode.OK, login.StatusCode);
        var fresh = (await login.Content.ReadFromJsonAsync<AuthResponse>())!;
        Assert.Equal(HttpStatusCode.OK, (await _client.SendAsync(Authed(HttpMethod.Get, "/api/v1/auth/me", fresh.Token))).StatusCode);
    }

    [Theory]
    [InlineData("https://netlab.example.org/", "", true)]
    [InlineData("http://localhost:8080", "", true)]
    [InlineData("http://netlab.example.org", "", false)]
    [InlineData("https://netlab.example.org", "https://netlab.example.org/#/auth/callback", false)]
    public void Google_Provider_Requires_A_Usable_Callback(string origin, string redirect, bool enabled)
    {
        var cfg = new ConfigurationBuilder().AddInMemoryCollection().Build();
        cfg["ACADEMY_PUBLIC_URL"] = origin;
        cfg["GOOGLE_REDIRECT_URI"] = redirect;
        cfg["GOOGLE_CLIENT_ID"] = "demo.apps.googleusercontent.com";
        Assert.False(PlatformOptions.From(cfg).GoogleEnabled);
        cfg["GOOGLE_CLIENT_SECRET"] = "local-fixture";
        var options = PlatformOptions.From(cfg);
        Assert.Equal(enabled, options.GoogleEnabled);
        if (enabled) Assert.Equal(origin.TrimEnd('/') + "/api/v1/auth/google/callback", options.GoogleRedirectUri);
    }

    [Fact]
    public async Task Google_Cancellation_Preserves_The_Learner_Destination_And_Consumes_State()
    {
        var (state, cookie) = await StartGoogleAsync("#/exam");
        var request = new HttpRequestMessage(HttpMethod.Get, $"/api/v1/auth/google/callback?error=access_denied&state={Uri.EscapeDataString(state)}");
        request.Headers.Add("Cookie", cookie);
        var cancelled = await _client.SendAsync(request);
        Assert.Contains("error=google_cancelled", cancelled.Headers.Location!.OriginalString);
        Assert.Contains("next=%23%2Fexam", cancelled.Headers.Location.OriginalString);
        Assert.True(cancelled.Headers.CacheControl?.NoStore);
        Assert.Contains("error=google_state", (await CallbackAsync(state, cookie)).Headers.Location!.ToString());
    }

    private async Task<(string State, string Cookie)> StartGoogleAsync(string returnTo = "#/my-labs")
    {
        var start = await _client.GetAsync($"/api/v1/auth/google/start?returnTo={Uri.EscapeDataString(returnTo)}");
        Assert.Equal(HttpStatusCode.Redirect, start.StatusCode);
        var location = start.Headers.Location!.ToString();
        Assert.StartsWith("https://accounts.google.test/auth", location);
        var state = HttpUtility.ParseQueryString(new Uri(location).Query)["state"]!;
        var cookie = start.Headers.GetValues("Set-Cookie").First(c => c.StartsWith("cnet_oauth_state="));
        Assert.Contains("httponly", cookie, StringComparison.OrdinalIgnoreCase);
        return (state, cookie.Split(';')[0]);
    }

    private async Task<HttpResponseMessage> CallbackAsync(string state, string cookie, string code = "good-code")
    {
        var req = new HttpRequestMessage(HttpMethod.Get, $"/api/v1/auth/google/callback?code={code}&state={Uri.EscapeDataString(state)}");
        req.Headers.Add("Cookie", cookie);
        return await _client.SendAsync(req);
    }

    [Fact]
    public async Task Google_Sign_In_Creates_Account_And_Exchanges_One_Time_Code()
    {
        _factory.Google.Next = new GoogleUserInfo("g-sub-new", "New.Google@Test.local", true, "Google User", "https://lh3.googleusercontent.com/a/x");
        var (state, cookie) = await StartGoogleAsync();
        var cb = await CallbackAsync(state, cookie);
        Assert.Equal(HttpStatusCode.Redirect, cb.StatusCode);
        var target = cb.Headers.Location!.ToString();
        Assert.StartsWith("https://lab.test/#/auth/callback?code=", target);
        Assert.Contains("next=%23%2Fmy-labs", target);
        var code = HttpUtility.ParseQueryString(target[(target.IndexOf('?') + 1)..])["code"]!;

        var exchange = await _client.PostAsJsonAsync("/api/v1/auth/exchange", new OAuthExchangeRequest(code));
        Assert.Equal(HttpStatusCode.OK, exchange.StatusCode);
        var auth = (await exchange.Content.ReadFromJsonAsync<AuthResponse>())!;
        Assert.Equal("new.google@test.local", auth.User.Email);
        Assert.True(auth.User.GoogleLinked);
        Assert.False(auth.User.HasPassword);

        var replay = await _client.PostAsJsonAsync("/api/v1/auth/exchange", new OAuthExchangeRequest(code));
        Assert.Equal(HttpStatusCode.Unauthorized, replay.StatusCode);
    }

    [Fact]
    public async Task Concurrent_Google_Code_Redemption_Has_One_Winner()
    {
        _factory.Google.Next = new GoogleUserInfo("google-race", "race@test.local", true, "Tester", null);
        var (state, cookie) = await StartGoogleAsync();
        var callback = await CallbackAsync(state, cookie);
        var code = HttpUtility.ParseQueryString(callback.Headers.Location!.ToString().Split('?', 2)[1])["code"]!;
        var responses = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ =>
            _client.PostAsJsonAsync("/api/v1/auth/exchange", new OAuthExchangeRequest(code))));
        Assert.Single(responses, response => response.StatusCode == HttpStatusCode.OK);
        Assert.Equal(3, responses.Count(response => response.StatusCode == HttpStatusCode.Unauthorized));
    }

    [Fact]
    public async Task Password_Change_Invalidates_Pending_Google_Code()
    {
        var me = await RegisterAsync("pending@test.local");
        _factory.Google.Next = new GoogleUserInfo("google-pending", me.User.Email, true, "Tester", null);
        var (state, cookie) = await StartGoogleAsync();
        var callback = await CallbackAsync(state, cookie);
        var code = HttpUtility.ParseQueryString(callback.Headers.Location!.ToString().Split('?', 2)[1])["code"]!;
        var changed = await _client.SendAsync(Authed(HttpMethod.Post, "/api/v1/auth/change-password", me.Token,
            new ChangePasswordRequest("StrongPass123", "NewPassword234")));
        Assert.Equal(HttpStatusCode.NoContent, changed.StatusCode);
        var exchange = await _client.PostAsJsonAsync("/api/v1/auth/exchange", new OAuthExchangeRequest(code));
        Assert.Equal(HttpStatusCode.Unauthorized, exchange.StatusCode);
    }

    [Fact]
    public async Task Google_Callback_Rejects_Forged_State_And_Unverified_Email()
    {
        _factory.Google.Next = new GoogleUserInfo("g-sub-x", "x@test.local", true, "X", null);
        var (state, _) = await StartGoogleAsync();
        var forged = await CallbackAsync(state, "cnet_oauth_state=attacker");
        Assert.Contains("error=google_state", forged.Headers.Location!.ToString());

        _factory.Google.Next = new GoogleUserInfo("g-sub-unverified", "unverified@test.local", false, "U", null);
        var (s2, c2) = await StartGoogleAsync();
        var unverified = await CallbackAsync(s2, c2);
        Assert.Contains("error=google_unverified", unverified.Headers.Location!.ToString());

        // A used state cannot be replayed.
        _factory.Google.Next = new GoogleUserInfo("g-sub-y", "y@test.local", true, "Y", null);
        var (s3, c3) = await StartGoogleAsync();
        Assert.Contains("auth/callback", (await CallbackAsync(s3, c3)).Headers.Location!.ToString());
        Assert.Contains("error=google_state", (await CallbackAsync(s3, c3)).Headers.Location!.ToString());
    }

    [Fact]
    public async Task Google_Links_To_Existing_Password_Account_By_Verified_Email()
    {
        var existing = await RegisterAsync("link.me@test.local");
        _factory.Google.Next = new GoogleUserInfo("g-sub-link", "link.me@test.local", true, "Linked", null);
        var (state, cookie) = await StartGoogleAsync("#/dashboard");
        var cb = await CallbackAsync(state, cookie);
        var code = HttpUtility.ParseQueryString(cb.Headers.Location!.ToString().Split('?', 2)[1])["code"]!;
        var auth = (await (await _client.PostAsJsonAsync("/api/v1/auth/exchange", new OAuthExchangeRequest(code))).Content.ReadFromJsonAsync<AuthResponse>())!;
        Assert.Equal(existing.User.Id, auth.User.Id);
        Assert.True(auth.User.GoogleLinked);
        Assert.True(auth.User.HasPassword);
    }

    [Fact]
    public async Task Open_Redirect_Return_Targets_Are_Ignored()
    {
        _factory.Google.Next = new GoogleUserInfo("g-sub-redirect", "redir@test.local", true, "R", null);
        var (state, cookie) = await StartGoogleAsync("https://evil.example/");
        var cb = await CallbackAsync(state, cookie);
        Assert.Contains("next=%23%2Fdashboard", cb.Headers.Location!.ToString());
    }

    // ---------------------------------------------------------------- My Lab

    [Fact]
    public async Task My_Labs_Crud_Versions_And_Activity()
    {
        var me = await RegisterAsync("mylab.owner@test.local");
        var create = await _client.SendAsync(Authed(HttpMethod.Post, "/api/v1/my-labs", me.Token,
            new CreateUserLabRequest("VLAN lab", "My own VLAN practice", "vlan,trunk", LabJson)));
        Assert.Equal(HttpStatusCode.Created, create.StatusCode);
        var lab = (await create.Content.ReadFromJsonAsync<UserLabDetailDto>())!;
        Assert.Equal(2, lab.DeviceCount);
        Assert.Equal(1, lab.LinkCount);
        Assert.Equal(1, lab.Revision);

        // Autosave (no version) then an explicit checkpoint.
        var edited = LabJson.Replace("\"links\":[[\"R1 g0/0\",\"SW1 g0/1\"]]", "\"links\":[]");
        var autosave = await _client.SendAsync(Authed(HttpMethod.Put, $"/api/v1/my-labs/{lab.Id}", me.Token, new UpdateUserLabRequest(null, null, null, edited)));
        Assert.Equal(1, (await autosave.Content.ReadFromJsonAsync<UserLabDetailDto>())!.Revision);
        var checkpoint = await _client.SendAsync(Authed(HttpMethod.Put, $"/api/v1/my-labs/{lab.Id}", me.Token, new UpdateUserLabRequest("VLAN lab v2", null, null, null, CreateVersion: true, Note: "removed cable")));
        var cp = (await checkpoint.Content.ReadFromJsonAsync<UserLabDetailDto>())!;
        Assert.Equal(2, cp.Revision);
        Assert.Equal(0, cp.LinkCount);

        var versions = (await (await _client.SendAsync(Authed(HttpMethod.Get, $"/api/v1/my-labs/{lab.Id}/versions", me.Token))).Content.ReadFromJsonAsync<List<UserLabVersionDto>>())!;
        Assert.Equal(new[] { 2, 1 }, versions.Select(v => v.Revision));

        var restored = (await (await _client.SendAsync(Authed(HttpMethod.Post, $"/api/v1/my-labs/{lab.Id}/versions/1/restore", me.Token))).Content.ReadFromJsonAsync<UserLabDetailDto>())!;
        Assert.Equal(1, restored.LinkCount);
        Assert.Equal(3, restored.Revision);

        var log = await _client.SendAsync(Authed(HttpMethod.Post, $"/api/v1/my-labs/{lab.Id}/activity", me.Token, new AddUserLabActivityRequest("graded", "3/4 mục tiêu đạt")));
        Assert.Equal(HttpStatusCode.NoContent, log.StatusCode);
        var bogus = await _client.SendAsync(Authed(HttpMethod.Post, $"/api/v1/my-labs/{lab.Id}/activity", me.Token, new AddUserLabActivityRequest("<script>", "x")));
        Assert.Equal(HttpStatusCode.BadRequest, bogus.StatusCode);
        var activity = (await (await _client.SendAsync(Authed(HttpMethod.Get, $"/api/v1/my-labs/{lab.Id}/activity", me.Token))).Content.ReadFromJsonAsync<List<UserLabActivityDto>>())!;
        Assert.Contains(activity, a => a.Kind == "graded");
        Assert.Contains(activity, a => a.Kind == "restored");
        Assert.Contains(activity, a => a.Kind == "created");

        var dup = await _client.SendAsync(Authed(HttpMethod.Post, $"/api/v1/my-labs/{lab.Id}/duplicate", me.Token));
        Assert.Equal(HttpStatusCode.Created, dup.StatusCode);
        var list = (await (await _client.SendAsync(Authed(HttpMethod.Get, "/api/v1/my-labs", me.Token))).Content.ReadFromJsonAsync<List<UserLabSummaryDto>>())!;
        Assert.Equal(2, list.Count);

        var del = await _client.SendAsync(Authed(HttpMethod.Delete, $"/api/v1/my-labs/{lab.Id}", me.Token));
        Assert.Equal(HttpStatusCode.NoContent, del.StatusCode);
        var gone = await _client.SendAsync(Authed(HttpMethod.Get, $"/api/v1/my-labs/{lab.Id}", me.Token));
        Assert.Equal(HttpStatusCode.NotFound, gone.StatusCode);
    }

    [Fact]
    public async Task My_Labs_Are_Private_And_Validated()
    {
        var owner = await RegisterAsync("private.owner@test.local");
        var other = await RegisterAsync("private.other@test.local");
        var lab = (await (await _client.SendAsync(Authed(HttpMethod.Post, "/api/v1/my-labs", owner.Token,
            new CreateUserLabRequest("Secret", null, null, LabJson)))).Content.ReadFromJsonAsync<UserLabDetailDto>())!;

        Assert.Equal(HttpStatusCode.NotFound, (await _client.SendAsync(Authed(HttpMethod.Get, $"/api/v1/my-labs/{lab.Id}", other.Token))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _client.SendAsync(Authed(HttpMethod.Delete, $"/api/v1/my-labs/{lab.Id}", other.Token))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _client.SendAsync(Authed(HttpMethod.Get, $"/api/v1/my-labs/{lab.Id}/versions", other.Token))).StatusCode);
        var otherList = (await (await _client.SendAsync(Authed(HttpMethod.Get, "/api/v1/my-labs", other.Token))).Content.ReadFromJsonAsync<List<UserLabSummaryDto>>())!;
        Assert.Empty(otherList);

        Assert.Equal(HttpStatusCode.Unauthorized, (await _client.GetAsync("/api/v1/my-labs")).StatusCode);

        var invalid = await _client.SendAsync(Authed(HttpMethod.Post, "/api/v1/my-labs", owner.Token,
            new CreateUserLabRequest("Bad", null, null, "{\"nope\":true}")));
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
        var notJson = await _client.SendAsync(Authed(HttpMethod.Post, "/api/v1/my-labs", owner.Token,
            new CreateUserLabRequest("Bad", null, null, "not json")));
        Assert.Equal(HttpStatusCode.BadRequest, notJson.StatusCode);
    }

    [Fact]
    public async Task Profile_Update_And_Password_Change()
    {
        var me = await RegisterAsync("profile@test.local");
        var upd = await _client.SendAsync(Authed(HttpMethod.Put, "/api/v1/auth/me", me.Token, new UpdateProfileRequest("New Name")));
        Assert.Equal("New Name", (await upd.Content.ReadFromJsonAsync<AuthUserDto>())!.DisplayName);

        var wrong = await _client.SendAsync(Authed(HttpMethod.Post, "/api/v1/auth/change-password", me.Token, new ChangePasswordRequest("nope", "Changed12345")));
        Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);
        var ok = await _client.SendAsync(Authed(HttpMethod.Post, "/api/v1/auth/change-password", me.Token, new ChangePasswordRequest("StrongPass123", "Changed12345")));
        Assert.Equal(HttpStatusCode.NoContent, ok.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await _client.SendAsync(Authed(HttpMethod.Get, "/api/v1/auth/me", me.Token))).StatusCode);
        var login = await _client.PostAsJsonAsync("/api/v1/auth/login", new LoginRequest("profile@test.local", "Changed12345"));
        Assert.Equal(HttpStatusCode.OK, login.StatusCode);
        var fresh = (await login.Content.ReadFromJsonAsync<AuthResponse>())!;
        Assert.Equal(HttpStatusCode.OK, (await _client.SendAsync(Authed(HttpMethod.Get, "/api/v1/auth/me", fresh.Token))).StatusCode);
    }

    [Fact]
    public async Task Labs_With_Files_On_Their_Computers_Are_Kept_Up_To_16_MB_And_Old_Versions_Make_Room()
    {
        var me = await RegisterAsync("files@test.local");
        string Lab(int megabytes) => LabJson.Replace("\"objectives\":[]", $"\"objectives\":[],\"briefing\":\"{new string('a', megabytes * 1024 * 1024)}\"");

        var tooLarge = await _client.SendAsync(Authed(HttpMethod.Post, "/api/v1/my-labs", me.Token, new CreateUserLabRequest("Large", null, null, Lab(16))));
        Assert.Equal(HttpStatusCode.BadRequest, tooLarge.StatusCode);
        Assert.Contains("16 MB", await tooLarge.Content.ReadAsStringAsync());

        var created = await _client.SendAsync(Authed(HttpMethod.Post, "/api/v1/my-labs", me.Token, new CreateUserLabRequest("Files", null, null, Lab(15))));
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var lab = (await created.Content.ReadFromJsonAsync<UserLabDetailDto>())!;

        for (var i = 0; i < 4; i++)
        {
            var saved = await _client.SendAsync(Authed(HttpMethod.Put, $"/api/v1/my-labs/{lab.Id}?echo=false", me.Token, new UpdateUserLabRequest(null, null, null, Lab(15), CreateVersion: true)));
            Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
            // What was just sent does not come back.
            Assert.True(saved.Content.Headers.ContentLength < 2000);
        }
        var versions = (await (await _client.SendAsync(Authed(HttpMethod.Get, $"/api/v1/my-labs/{lab.Id}/versions", me.Token))).Content.ReadFromJsonAsync<List<UserLabVersionDto>>())!;
        Assert.Equal(new[] { 5, 4, 3, 2 }, versions.Select(v => v.Revision));

        var list = await _client.SendAsync(Authed(HttpMethod.Get, "/api/v1/my-labs", me.Token));
        Assert.True((await list.Content.ReadAsByteArrayAsync()).Length < 2000);
        var whole = (await (await _client.SendAsync(Authed(HttpMethod.Get, $"/api/v1/my-labs/{lab.Id}", me.Token))).Content.ReadFromJsonAsync<UserLabDetailDto>())!;
        Assert.True(whole.DefinitionJson.Length > 15 * 1024 * 1024);
    }
}
