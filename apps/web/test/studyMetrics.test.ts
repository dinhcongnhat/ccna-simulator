import { describe, expect, it } from 'vitest';
import { onlineResults, percent } from '../src/features/academy/studyMetrics';

describe('learning charts', () => {
  it('keeps zero distinct from an absent denominator', () => {
    expect([percent(0, 0), percent(0, 10), percent(2, 3), percent(10, 10)]).toEqual(['–', '0%', '67%', '100%']);
  });

  it('includes a submitted zero, ignores unfinished attempts and sorts without changing history', () => {
    const history = [
      { id: 'a', status: 'submitted', scaledScore: 0, startedAtUtc: '2026-12-11' },
      { id: 'b', status: 'in_progress', scaledScore: 0, startedAtUtc: '2026-12-15' },
      { id: 'c', status: 'submitted', scaledScore: 700, startedAtUtc: '2026-12-12' },
    ];
    expect(onlineResults(history).map((a) => a.id)).toEqual(['c', 'a']);
    expect(history[0]!.id).toBe('a');
  });
});
