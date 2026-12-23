const plain = (v: unknown): v is Record<string, unknown> => {
  if (typeof v !== 'object' || v === null) return false;
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === Array.prototype || proto === null;
};
const idOf = (v: unknown): string | undefined => (plain(v) && typeof v.id === 'string' ? v.id : undefined);

/**
 * `now`, with every part that equals the matching part of `before` replaced by that older object.
 * What did not change is then the same object as last time, and what draws it can tell at a glance.
 * Items of a list are matched by their `id` when they have one. Neither argument is changed, and
 * class instances and functions only ever equal themselves.
 */
export function share<T>(before: unknown, now: T): T {
  if (Object.is(before, now) || !plain(before) || !plain(now)) return now;
  if (Array.isArray(now) !== Array.isArray(before)) return now;
  if (Array.isArray(now)) {
    const old = before as unknown as unknown[];
    const byId = old.length && idOf(old[0]) !== undefined ? new Map(old.map((x) => [idOf(x), x])) : undefined;
    let equal = old.length === now.length;
    const out = now.map((x: unknown, i) => {
      const id = idOf(x);
      const y = share(byId && id !== undefined ? byId.get(id) : old[i], x);
      equal &&= y === old[i];
      return y;
    });
    return (equal ? before : out) as T;
  }
  const keys = Object.keys(now);
  let equal = keys.length === Object.keys(before).length;
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    out[k] = share(before[k], now[k]);
    equal &&= k in before && Object.is(out[k], before[k]);
  }
  return (equal ? before : out) as T;
}
