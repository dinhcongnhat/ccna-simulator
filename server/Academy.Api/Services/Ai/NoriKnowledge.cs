using System.Text;
using System.Text.RegularExpressions;

namespace Academy.Api.Services.Ai;

/// <summary>
/// What Nori knows about OneNetLab itself and about finding faults (docs/NORI_KNOWLEDGE.md). A question gets the
/// sections it is about, the learner's own words first.
/// </summary>
public static partial class NoriKnowledge
{
    private sealed record Section(string Name, Regex Seen, string Text);

    private const int MaxSections = 4;
    private const int MaxChars = 5_000;
    private static readonly Lazy<Section[]> All = new(Load);

    public static string For(string question, string context, string place)
    {
        // The first lines of the context hold the task, the marks and what was measured.
        var head = context.Length > 9_000 ? context[..9_000] : context;
        var practice = place is not ("general" or "lesson" or "book" or "question" or "review");
        var ranked = All.Value
            .Select((s, i) =>
            {
                var said = s.Seen.Matches(question).Count;
                // On a network the screen says as much as the question. Pages about the site need to be asked for.
                var seen = practice && !s.Name.StartsWith("site-", StringComparison.Ordinal) ? Math.Min(3, s.Seen.Matches(head).Count) : 0;
                return (Section: s, Score: said * 10 + seen, At: i);
            })
            .Where(x => x.Score > 0)
            .OrderByDescending(x => x.Score).ThenBy(x => x.At).Take(MaxSections);
        var sb = new StringBuilder();
        foreach (var (section, _, _) in ranked)
        {
            if (sb.Length + section.Text.Length > MaxChars) continue;
            if (sb.Length > 0) sb.Append("\n\n");
            sb.Append(section.Text);
        }
        return sb.ToString();
    }

    private static Section[] Load()
    {
        using var stream = typeof(NoriKnowledge).Assembly.GetManifestResourceStream("Nori.Knowledge.md");
        if (stream is null) return [];
        using var reader = new StreamReader(stream);
        return [.. Head().Matches(reader.ReadToEnd().ReplaceLineEndings("\n")).Select(m => new Section(
            m.Groups[1].Value,
            new Regex(m.Groups[2].Value.Trim(), RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled),
            m.Groups[3].Value.Trim()))];
    }

    [GeneratedRegex(@"^## ([\w-]+) \| (.+)\n([\s\S]*?)(?=^## |\z)", RegexOptions.Multiline)]
    private static partial Regex Head();
}
