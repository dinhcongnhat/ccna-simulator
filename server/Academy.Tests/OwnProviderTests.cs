using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Academy.Api.Models;
using Academy.Api.Services;
using Academy.Api.Services.Admin;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Academy.Tests;

/// <summary>The API keys of learners: what is sent to each provider, and what comes of its errors.</summary>
public sealed class OwnProviderTests : IDisposable
{
    private const string Key = "own-key-1234567890";
    // One for each test: a visitor may try a key 20 times a minute.
    private readonly AcademyFactory _factory = new();
    private readonly HttpClient _client;

    public OwnProviderTests() => _client = _factory.CreateClient();
    public void Dispose() => _factory.Dispose();

    private Task<HttpResponseMessage> PostAsync(string path, object body, string key = Key)
    {
        var req = new HttpRequestMessage(HttpMethod.Post, "/api/v1" + path) { Content = JsonContent.Create(body) };
        req.Headers.TryAddWithoutValidation("X-LLM-API-Key", key);
        return _client.SendAsync(req);
    }

    private Task<HttpResponseMessage> TestAsync(string provider, string? url = null, string key = Key) => PostAsync("/llm/test", new LlmTestProxyRequest(provider, "m", url), key);

    private Task<HttpResponseMessage> AskAsync(string provider, string? url = null) =>
        PostAsync("/ai/chat", new { place = "general", action = "ask", question = "VLAN?", provider = new { providerId = provider, model = "m", baseUrl = url, maxTokens = 3000 } });

    private static async Task<string?> CodeAsync(HttpResponseMessage resp) => (await resp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString();

    private static HttpResponseMessage Json(int status, string body) => new((HttpStatusCode)status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
    private static HttpResponseMessage Events(string body) => new(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "text/event-stream") };

    public static TheoryData<string, string, string> Everyone() => new()
    {
        { "openai", "https://api.openai.com/v1/chat/completions", "max_completion_tokens" },
        { "gemini", "https://generativelanguage.googleapis.com/v1beta/models/m:streamGenerateContent?alt=sse", "maxOutputTokens" },
        { "anthropic", "https://api.anthropic.com/v1/messages", "max_tokens" },
        { "openrouter", "https://openrouter.ai/api/v1/chat/completions", "max_tokens" },
        { "deepinfra", "https://api.deepinfra.com/v1/openai/chat/completions", "max_tokens" },
        { "groq", "https://api.groq.com/openai/v1/chat/completions", "max_tokens" },
        { "together", "https://api.together.xyz/v1/chat/completions", "max_tokens" },
        { "deepseek", "https://api.deepseek.com/v1/chat/completions", "max_tokens" },
        { "mistral", "https://api.mistral.ai/v1/chat/completions", "max_tokens" },
        { "xai", "https://api.x.ai/v1/chat/completions", "max_tokens" },
        { "fireworks", "https://api.fireworks.ai/inference/v1/chat/completions", "max_tokens" },
        { "cerebras", "https://api.cerebras.ai/v1/chat/completions", "max_tokens" },
        { "perplexity", "https://api.perplexity.ai/chat/completions", "max_tokens" },
        { "cohere", "https://api.cohere.ai/compatibility/v1/chat/completions", "max_tokens" },
        { "moonshot", "https://api.moonshot.ai/v1/chat/completions", "max_completion_tokens" },
        { "custom", "https://api.example.com/v1/chat/completions", "max_tokens" },
    };

    [Theory]
    [MemberData(nameof(Everyone))]
    public async Task Each_Provider_Gets_Only_What_Its_Models_Accept(string provider, string url, string limit)
    {
        foreach (var send in new Func<Task<HttpResponseMessage>>[] { () => TestAsync(provider), () => AskAsync(provider) })
        {
            var resp = await send();
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
            Assert.Equal(url, _factory.LlmHandler.LastRequest!.RequestUri!.ToString());
            var body = _factory.LlmHandler.LastBody!;
            // Claude 5, GPT-6 and Kimi K3 answer 400 to any temperature but their own.
            Assert.DoesNotContain("temperature", body);
            Assert.Contains($"\"{limit}\":", body);
            if (limit != "max_tokens") Assert.DoesNotContain("\"max_tokens\":", body);
            if (provider != "gemini") Assert.Contains("\"stream\":true", body);
            var headers = _factory.LlmHandler.LastRequest.Headers.ToString();
            Assert.Contains(provider switch { "gemini" => "x-goog-api-key: " + Key, "anthropic" => "x-api-key: " + Key, _ => "Authorization: Bearer " + Key }, headers);
        }
    }

    [Theory]
    [InlineData(503, "{\"error\":{\"message\":\"The model is overloaded.\"}}", 424, "PROVIDER_BUSY", 2)]
    [InlineData(529, "{\"type\":\"error\",\"error\":{\"type\":\"overloaded_error\",\"message\":\"Overloaded\"}}", 424, "PROVIDER_BUSY", 2)]
    [InlineData(504, "{\"error\":{\"status\":\"DEADLINE_EXCEEDED\"}}", 424, "UPSTREAM_TIMEOUT", 1)]
    [InlineData(400, "{\"error\":{\"code\":400,\"message\":\"API key not valid. Please pass a valid API key.\"}}", 401, "AUTH_INVALID", 1)]
    [InlineData(400, "{\"code\":\"invalid-argument\",\"error\":\"Incorrect API key provided.\"}", 401, "AUTH_INVALID", 1)]
    [InlineData(401, "{\"detail\":\"Invalid API Key\"}", 401, "AUTH_INVALID", 1)]
    [InlineData(400, "{\"error\":{\"message\":\"Your credit balance is too low\"}}", 400, "NO_CREDIT", 1)]
    [InlineData(429, "{\"error\":{\"code\":\"insufficient_quota\",\"message\":\"You exceeded your current quota\"}}", 429, "NO_CREDIT", 1)]
    [InlineData(429, "{\"error\":{\"message\":\"Slow down\"}}", 429, "RATE_LIMITED", 1)]
    [InlineData(403, "{\"error\":{\"message\":\"Not in your country\"}}", 403, "PROVIDER_REFUSED", 1)]
    [InlineData(404, "{\"error\":{\"message\":\"No such model\"}}", 404, "MODEL_NOT_FOUND", 1)]
    [InlineData(307, "", 424, "UPSTREAM_ERROR", 1)]
    [InlineData(405, "<!doctype html><title>Example</title>", 405, "NOT_AN_API", 1)]
    [InlineData(502, "<html>Bad gateway</html>", 424, "PROVIDER_BUSY", 2)]
    [InlineData(200, "<html>Welcome</html>", 424, "NOT_AN_API", 1)]
    public async Task A_Failure_Is_Named_And_Is_Never_A_Server_Error(int upstream, string body, int status, string code, int requests)
    {
        foreach (var send in new Func<Task<HttpResponseMessage>>[] { () => TestAsync("custom"), () => AskAsync("custom") })
        {
            var n = 0;
            _factory.LlmHandler.Instead = (_, _) => { n++; return Json(upstream, body); };
            var resp = await send();
            Assert.Equal(status, (int)resp.StatusCode);
            Assert.Equal(code, await CodeAsync(resp));
            Assert.DoesNotContain("<", await resp.Content.ReadAsStringAsync());
            Assert.Equal(requests, n);
        }
    }

    [Fact]
    public async Task Slow_And_Unreachable_Providers_Are_Told_Apart_And_Counted_Apart_From_Server_Errors()
    {
        _factory.LlmHandler.Instead = (_, _) => throw new TaskCanceledException();
        Assert.Equal("UPSTREAM_TIMEOUT", await CodeAsync(await TestAsync("gemini")));
        _factory.LlmHandler.Instead = (_, _) => throw new HttpRequestException("Connection refused");
        var gone = await AskAsync("groq");
        Assert.Equal(424, (int)gone.StatusCode);
        Assert.Equal("PROVIDER_UNREACHABLE", await CodeAsync(gone));

        using var scope = _factory.Services.CreateScope();
        await scope.ServiceProvider.GetRequiredService<Traffic>().FlushAsync();
        var rows = scope.ServiceProvider.GetRequiredService<Academy.Api.Data.AcademyDbContext>().DailyCounts.Where(c => c.Kind == "provider").Select(c => c.Key).ToList();
        Assert.Contains("gemini UPSTREAM_TIMEOUT", rows);
        Assert.Contains("groq PROVIDER_UNREACHABLE", rows);
    }

    [Fact]
    public void Nothing_Ends_The_Wait_Before_The_One_Limit()
    {
        using var http = new HttpClient();
        _ = new HttpLlmGatewayService(http, new ConfigurationBuilder().Build());
        Assert.Equal(Timeout.InfiniteTimeSpan, http.Timeout);
        Assert.Equal(TimeSpan.FromMinutes(2), HttpLlmGatewayService.Longest);
    }

    [Fact]
    public async Task A_Provider_That_Is_Busy_For_A_Moment_Is_Asked_Once_More()
    {
        var n = 0;
        _factory.LlmHandler.Instead = (_, _) => n++ == 0 ? Json(503, "{}") : null;
        var resp = await AskAsync("openai");
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        Assert.Contains("VLAN", await resp.Content.ReadAsStringAsync());
        Assert.Equal(2, n);
    }

    [Fact]
    public async Task What_A_Model_Refuses_Is_Left_Out_The_Second_Time()
    {
        _factory.LlmHandler.Instead = (_, sent) => sent!.Contains("\"max_tokens\"") ? Json(400, "{\"error\":{\"message\":\"Unsupported parameter: 'max_tokens'. Use 'max_completion_tokens' instead.\"}}") : null;
        Assert.Equal(HttpStatusCode.OK, (await TestAsync("custom")).StatusCode);
        Assert.Contains("max_completion_tokens", _factory.LlmHandler.LastBody);

        // An OpenAI organization that may not stream gets the answer in one piece.
        _factory.LlmHandler.Instead = (_, sent) => sent!.Contains("\"stream\":true") ? Json(400, "{\"error\":{\"message\":\"Your organization must be verified to stream this model.\",\"param\":\"stream\"}}") : null;
        var text = await (await AskAsync("openai")).Content.ReadAsStringAsync();
        Assert.Contains("OpenAI-compat BYOK verified", text);
        Assert.Contains("\"done\":true", text);
    }

    [Fact]
    public async Task An_Error_Inside_The_Stream_Is_Named_Too()
    {
        _factory.LlmHandler.Instead = (_, _) => Events(": OPENROUTER PROCESSING\n\ndata: {\"error\":{\"code\":429,\"message\":\"Slow down\"},\"choices\":[]}\n\n");
        Assert.Equal("RATE_LIMITED", await CodeAsync(await TestAsync("openrouter")));
        _factory.LlmHandler.Instead = (_, _) => Events("event: error\ndata: {\"type\":\"error\",\"error\":{\"type\":\"overloaded_error\",\"message\":\"Overloaded\"}}\n\n");
        Assert.Equal("PROVIDER_BUSY", await CodeAsync(await AskAsync("anthropic")));
        // After the first words the answer has begun: the last frame says what happened.
        _factory.LlmHandler.Instead = (_, _) => Events("data: {\"choices\":[{\"delta\":{\"content\":\"Half\"}}]}\n\ndata: {\"error\":{\"code\":502,\"message\":\"Gone\"}}\n\n");
        var text = await (await AskAsync("openrouter")).Content.ReadAsStringAsync();
        Assert.Contains("Half", text);
        Assert.Contains("\"error\":\"PROVIDER_BUSY\"", text);
    }

    [Fact]
    public async Task A_Model_That_Only_Thinks_Passes_The_Test_And_Gets_More_Room_For_The_Answer()
    {
        const string thinking = "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"hm\"},\"finish_reason\":\"length\"}]}\n\ndata: [DONE]\n\n";
        _factory.LlmHandler.Instead = (_, _) => Events(thinking);
        Assert.Equal(HttpStatusCode.OK, (await TestAsync("groq")).StatusCode);
        _factory.LlmHandler.Instead = (_, _) => Json(200, "{\"choices\":[{\"message\":{\"content\":\"\"},\"finish_reason\":\"length\"}]}");
        Assert.Equal(HttpStatusCode.OK, (await TestAsync("groq")).StatusCode);
        _factory.LlmHandler.Instead = (_, sent) => sent!.Contains("\"max_tokens\":3000") ? Events(thinking) : null;
        Assert.Contains("VLAN", await (await AskAsync("groq")).Content.ReadAsStringAsync());
        Assert.Contains("\"max_tokens\":8192", _factory.LlmHandler.LastBody);
        _factory.LlmHandler.Instead = (_, _) => Events(thinking);
        Assert.Equal("EMPTY_ANSWER", await CodeAsync(await AskAsync("groq")));
    }

    [Theory]
    [InlineData("openai", "https://api.openai.com", "https://api.openai.com/v1/chat/completions")]
    [InlineData("custom", "https://llm.example.org/v1/chat/completions/", "https://llm.example.org/v1/chat/completions")]
    [InlineData("anthropic", "https://api.anthropic.com/v1/messages", "https://api.anthropic.com/v1/messages")]
    public async Task An_Address_Works_Whatever_Part_Of_It_Was_Pasted(string provider, string given, string used)
    {
        Assert.Equal(HttpStatusCode.OK, (await TestAsync(provider, given)).StatusCode);
        Assert.Equal(used, _factory.LlmHandler.LastRequest!.RequestUri!.ToString());
    }

    [Fact]
    public async Task A_Gemini_Model_May_Be_Named_With_Its_Folder()
    {
        Assert.Equal(HttpStatusCode.OK, (await PostAsync("/llm/test", new LlmTestProxyRequest("gemini", "models/gemini-4-hydrogen", null))).StatusCode);
        Assert.EndsWith("/v1beta/models/gemini-4-hydrogen:streamGenerateContent", _factory.LlmHandler.LastRequest!.RequestUri!.AbsolutePath);
    }

    [Fact]
    public async Task A_Pasted_Key_Is_Cleaned_And_Nonsense_Is_Not_Sent()
    {
        Assert.Equal(HttpStatusCode.OK, (await TestAsync("groq", key: "Bearer " + Key)).StatusCode);
        Assert.Equal(Key, _factory.LlmHandler.LastRequest!.Headers.Authorization!.Parameter);
        _factory.LlmHandler.Instead = (_, _) => throw new InvalidOperationException("Sent.");
        Assert.Equal("AUTH_INVALID", await CodeAsync(await TestAsync("groq", key: "my key is 123")));
    }

    [Fact]
    public async Task Models_Are_Listed_From_Every_Shape_And_Only_Those_That_Answer()
    {
        async Task<string[]> List(string provider) =>
            [.. (await (await PostAsync("/llm/models", new LlmModelsProxyRequest(provider, null))).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("models").EnumerateArray().Select(m => m.GetProperty("id").GetString()!)];

        _factory.LlmHandler.Instead = (_, _) => Json(200, "[{\"id\":\"b/two\"},{\"id\":\"a/one\"}]");
        Assert.Equal(["a/one", "b/two"], await List("together"));
        _factory.LlmHandler.Instead = (_, _) => Json(200, "{\"models\":[{\"name\":\"models/gemini-x\",\"supportedGenerationMethods\":[\"generateContent\"]},{\"name\":\"models/embed\",\"supportedGenerationMethods\":[\"embedContent\"]}]}");
        Assert.Equal(["gemini-x"], await List("gemini"));
        Assert.EndsWith("/models?pageSize=1000", _factory.LlmHandler.LastRequest!.RequestUri!.ToString());
        _factory.LlmHandler.Instead = null;
        await List("anthropic");
        Assert.EndsWith("/models?limit=1000", _factory.LlmHandler.LastRequest!.RequestUri!.ToString());
        _factory.LlmHandler.Instead = (_, _) => Json(503, "{}");
        var busy = await PostAsync("/llm/models", new LlmModelsProxyRequest("groq", null));
        Assert.Equal(424, (int)busy.StatusCode);
        Assert.Equal("PROVIDER_BUSY", await CodeAsync(busy));
    }
}
