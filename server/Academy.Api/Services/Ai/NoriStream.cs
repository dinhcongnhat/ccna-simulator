using System.Text;
using System.Text.Json;

namespace Academy.Api.Services.Ai;

/// <summary>
/// Reads the event stream of a provider (OpenAI, Gemini or Anthropic shape) and passes on the text only:
/// no model, no provider, no reasoning.
/// </summary>
public sealed class NoriStream(Func<string, CancellationToken, Task> write)
{
    private const int MaxBytes = 4 * 1024 * 1024;
    private readonly StringBuilder _tail = new();

    public bool Started { get; private set; }
    public bool Finished { get; private set; }

    public async Task RelayAsync(Stream source, CancellationToken ct)
    {
        using var reader = new StreamReader(source, Encoding.UTF8);
        var data = new StringBuilder();
        var total = 0;
        while (!Finished && await reader.ReadLineAsync(ct) is { } line)
        {
            total += line.Length;
            if (total > MaxBytes) throw new InvalidDataException("Stream limit exceeded.");
            if (line.StartsWith("data:", StringComparison.Ordinal)) data.Append(line.AsSpan(5).TrimStart());
            else if (line.Length == 0 && data.Length > 0)
            {
                await EventAsync(data.ToString(), ct);
                data.Clear();
            }
        }
        if (!Finished && data.Length > 0) await EventAsync(data.ToString(), ct);
    }

    private async Task EventAsync(string data, CancellationToken ct)
    {
        if (data.Trim() == "[DONE]") { Finished = true; return; }
        using var doc = JsonDocument.Parse(data);
        var root = doc.RootElement;
        if (root.TryGetProperty("error", out var err) && err.ValueKind != JsonValueKind.Null) throw new InvalidDataException("The provider reported an error.");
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
