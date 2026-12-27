using System.Collections.Concurrent;
using System.Security.Cryptography;
using Academy.Api.Models;

namespace Academy.Api.Services.Ai;

/// <summary>
/// One question that is still being worked on: Nori asked for something on its workbench, which runs in the
/// browser, and goes on when the result comes back. All rounds together are one turn of the learner.
/// </summary>
public sealed class NoriTurn
{
    public required string Id { get; init; }
    /// <summary>Who asked. Only they can go on with it.</summary>
    public required string Who { get; init; }
    public required LlmChatProxyRequest Request { get; init; }
    public required List<LlmMessageDto> Messages { get; init; }
    public required bool Own { get; init; }
    public required string Language { get; init; }
    public NoriTicket? Ticket { get; set; }
    public int RoundsLeft { get; set; }
    /// <summary>The answer was tried and did not work, and Nori has been told so once.</summary>
    public bool Repaired { get; set; }
    /// <summary>An answer has been given: only a repair may follow.</summary>
    public bool Answered { get; set; }
    internal DateTimeOffset Until { get; set; }
}

/// <summary>The questions being worked on, in memory only. They are gone after a few minutes.</summary>
public sealed class NoriTurns
{
    private const int Most = 2_000;
    private static readonly TimeSpan Keep = TimeSpan.FromMinutes(3);
    private readonly ConcurrentDictionary<string, NoriTurn> _turns = new();

    public static string NewId() => Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();

    public void Put(NoriTurn turn)
    {
        var now = DateTimeOffset.UtcNow;
        foreach (var old in _turns.Values.Where(t => t.Until < now)) _turns.TryRemove(old.Id, out _);
        // Better to forget the oldest question than to grow without end.
        if (_turns.Count >= Most && _turns.Values.MinBy(t => t.Until) is { } oldest) _turns.TryRemove(oldest.Id, out _);
        turn.Until = now + Keep;
        _turns[turn.Id] = turn;
    }

    /// <summary>Takes a question out to go on with it, so that two requests cannot do so at once.</summary>
    public NoriTurn? Take(string id, string who) =>
        _turns.TryGetValue(id, out var turn) && turn.Who == who && turn.Until > DateTimeOffset.UtcNow && _turns.TryRemove(id, out _) ? turn : null;
}
