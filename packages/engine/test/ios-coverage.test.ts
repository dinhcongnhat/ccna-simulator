import { describe, expect, it } from 'vitest';
import { probe, STANDARD } from './commands/probe';

describe('standard commands', () => {
  for (const s of STANDARD)
    it(s.title, () => {
      const tried = probe(s);
      expect(tried.filter((t) => t.refused && !t.leftOut).map((t) => `${t.line} => ${t.out.trim().split('\n').at(-1)}`)).toEqual([]);
      expect(tried.filter((t) => !t.refused && t.leftOut).map((t) => `${t.line} works now: drop its reason`)).toEqual([]);
    });
});
