/** When a key of a key chain may be used, and how it signs. Times are UTC milliseconds. */
export interface KeyLife {
  accept?: { from: number; to: number; text: string };
  send?: { from: number; to: number; text: string };
  algorithm?: string;
}

export const alive = (span: { from: number; to: number } | undefined, now: number): boolean => !span || (now >= span.from && now < span.to);

/** The keys of a chain that may be used right now. An algorithm other than MD5 makes a different signature. */
export function usableKeys(chain: string, keys: Map<number, string> | undefined, lives: Map<string, KeyLife>, use: 'accept' | 'send', now: number): Map<number, string> | undefined {
  if (!keys || !lives.size) return keys;
  return new Map([...keys].flatMap(([id, key]): [number, string][] => {
    const life = lives.get(`${chain}|${id}`);
    if (!alive(life?.[use], now)) return [];
    return [[id, life?.algorithm && life.algorithm !== 'md5' ? `${life.algorithm}|${key}` : key]];
  }));
}
