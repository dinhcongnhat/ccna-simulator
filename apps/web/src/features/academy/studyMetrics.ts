type Score = { id: string; startedAtUtc: string; scaledScore: number; status: string };

export function onlineResults(history: readonly Score[]) {
  return history.filter((a) => a.status === 'submitted' && Number.isFinite(a.scaledScore))
    .sort((a, b) => Date.parse(b.startedAtUtc) - Date.parse(a.startedAtUtc));
}

export function percent(done: number, total: number) {
  return total ? Math.round(100 * done / total) + '%' : '–';
}
