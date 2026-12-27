using System.Text;
using System.Text.Json;

namespace Academy.Api.Services.Ai;

/// <summary>
/// Reads the event stream of a provider (OpenAI, Gemini or Anthropic shape) and passes on the text only:
/// no model, no provider, no reasoning. What Nori asks of its workbench is not text for the learner: it is
/// kept in <see cref="Request"/>.
/// </summary>
public sealed class NoriStream(Func<string, CancellationToken, Task> write)
{
    private const int MaxBytes = 4 * 1024 * 1024;
    private readonly StringBuilder _tail = new();

    public bool Started { get; private set; }
    public bool Finished { get; private set; }
    public long InputTokens { get; private set; }
    public long OutputTokens { get; private set; }
    private bool _closed;

    private static readonly string[] Open = [NoriHarness.WorkbenchOpen, "```workbench"];
    private const int MaxRequest = 12_000;
    /// <summary>The end of the text that may be the beginning of a mark.</summary>
    private string _held = "";
    private readonly StringBuilder _said = new();
    private StringBuilder? _request;

    /// <summary>Everything the model wrote, for the next round of the conversation.</summary>
    public string Said => _said.ToString();

    /// <summary>What Nori wants done on the workbench, or nothing when this was the answer.</summary>
    public string? Request
    {
        get
        {
            if (_request is null) return null;
            var text = _request.ToString();
            var end = text.IndexOf(NoriHarness.WorkbenchClose, StringComparison.OrdinalIgnoreCase);
            return (end < 0 ? text : text[..end]).Trim();
        }
    }

    public async Task RelayAsync(Stream source, CancellationToken ct)
    {
        using var reader = new StreamReader(source, Encoding.UTF8);
        var data = new StringBuilder();
        var total = 0;
        // The number of tokens may follow the last word. It is worth waiting for a moment, not longer.
        using var end = CancellationTokenSource.CreateLinkedTokenSource(ct);
        while (!_closed)
        {
            string? line;
            try { line = await reader.ReadLineAsync(end.Token); }
            catch (Exception ex) when (Finished && !ct.IsCancellationRequested && (ex is OperationCanceledException or IOException or HttpRequestException)) { return; }
            if (line is null) break;
            total += line.Length;
            if (total > MaxBytes) throw new InvalidDataException("Stream limit exceeded.");
            if (line.StartsWith("data:", StringComparison.Ordinal)) data.Append(line.AsSpan(5).TrimStart());
            else if (line.Length == 0 && data.Length > 0)
            {
                await EventAsync(data.ToString(), ct);
                data.Clear();
                if (Finished && InputTokens > 0) return;
                if (Finished && !_closed) end.CancelAfter(TimeSpan.FromSeconds(1));
            }
        }
        if (!Finished && data.Length > 0) await EventAsync(data.ToString(), ct);
    }

    private async Task EventAsync(string data, CancellationToken ct)
    {
        if (data.Trim() == "[DONE]") { Finished = _closed = true; return; }
        using var doc = JsonDocument.Parse(data);
        var root = doc.RootElement;
        if (root.TryGetProperty("error", out var err) && err.ValueKind != JsonValueKind.Null) throw new InvalidDataException("The provider reported an error.");
        if (root.TryGetProperty("usage", out var usage) && usage.ValueKind == JsonValueKind.Object)
        {
            InputTokens = usage.TryGetProperty("prompt_tokens", out var i) && i.TryGetInt64(out var a) ? a : InputTokens;
            OutputTokens = usage.TryGetProperty("completion_tokens", out var o) && o.TryGetInt64(out var b) ? b : OutputTokens;
        }
        if (Finished) return;
        var (text, end) = Read(root);
        if (!string.IsNullOrEmpty(text)) await TextAsync(text, ct);
        if (end) Finished = true;
    }

    public async Task TextAsync(string text, CancellationToken ct)
    {
        // The mark may arrive in pieces.
        _tail.Append(text);
        if (_tail.ToString().Contains(NoriHarness.Canary, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("Withheld.");
        if (_tail.Length > 200) _tail.Remove(0, _tail.Length - 100);
        if (_said.Length < 40_000) _said.Append(text);
        if (_request is not null)
        {
            if (_request.Length < MaxRequest) _request.Append(text);
            return;
        }
        var all = _held + text;
        foreach (var mark in Open)
        {
            var at = all.IndexOf(mark, StringComparison.OrdinalIgnoreCase);
            if (at < 0) continue;
            _held = "";
            _request = new StringBuilder(all[(at + mark.Length)..]);
            // A sentence before it is of no use to the learner: the answer is still to come.
            return;
        }
        var keep = Open.Max(mark => Enumerable.Range(1, Math.Min(mark.Length - 1, all.Length)).LastOrDefault(n => mark.StartsWith(all[^n..], StringComparison.OrdinalIgnoreCase)));
        _held = all[^keep..];
        await SendAsync(all[..^keep], ct);
    }

    /// <summary>The end of the text turned out not to be a mark.</summary>
    public async Task EndAsync(CancellationToken ct)
    {
        var rest = _held;
        _held = "";
        if (_request is null) await SendAsync(rest, ct);
    }

    private async Task SendAsync(string text, CancellationToken ct)
    {
        if (text.Length == 0) return;
        Started = true;
        await write(text, ct);
    }

    private static (string? Text, bool End) Read(JsonElement root)
    {
        if (root.TryGetProperty("choices", out var choices) && choices.ValueKind == JsonValueKind.Array)
        {
            if (choices.GetArrayLength() == 0) return (null, false);
            var c = choices[0];
            var text = c.TryGetProperty("delta", out var d) && d.ValueKind == JsonValueKind.Object && d.TryGetProperty("content", out var t) && t.ValueKind == JsonValueKind.String ? t.GetString() : null;
            return (text, c.TryGetProperty("finish_reason", out var f) && f.ValueKind == JsonValueKind.String);
        }
        if (root.TryGetProperty("candidates", out var candidates) && candidates.ValueKind == JsonValueKind.Array && candidates.GetArrayLength() > 0)
        {
            var c = candidates[0];
            var sb = new StringBuilder();
            if (c.TryGetProperty("content", out var content) && content.TryGetProperty("parts", out var parts) && parts.ValueKind == JsonValueKind.Array)
                foreach (var p in parts.EnumerateArray())
                    if (!(p.TryGetProperty("thought", out var th) && th.ValueKind == JsonValueKind.True) && p.TryGetProperty("text", out var t)) sb.Append(t.GetString());
            return (sb.ToString(), c.TryGetProperty("finishReason", out var f) && f.ValueKind == JsonValueKind.String);
        }
        if (root.TryGetProperty("type", out var type))
        {
            if (type.ValueEquals("error")) throw new InvalidDataException("The provider reported an error.");
            if (type.ValueEquals("message_stop")) return (null, true);
            if (root.TryGetProperty("delta", out var d) && d.TryGetProperty("type", out var dt) && dt.ValueEquals("text_delta") && d.TryGetProperty("text", out var t)) return (t.GetString(), false);
        }
        return (null, false);
    }
}
