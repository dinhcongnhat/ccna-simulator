import { describe, expect, it } from 'vitest';
import type { Shell } from '@ccna-sim/engine';
import { ConsoleSession, wrapHelp } from '../src/components/consoleSession';

describe('the console', () => {
  it('takes CR LF as one Enter, so that it does not answer the next question', () => {
    const lines: string[] = [];
    const session = new ConsoleSession({ prompt: '>', execute: (l: string) => (lines.push(l), '') } as unknown as Shell, []);
    session.input('ssh -l an 10.0.0.1\r');
    session.input('\n');
    session.input('secret\r\n\r');
    expect(lines).toEqual(['ssh -l an 10.0.0.1', 'secret', '']);
  });

  it('breaks long help lines between words', () => {
    expect(wrapHelp('  eigrp  Enhanced Interior Gateway Routing Protocol (EIGRP)\n  ospf   OSPF', 36)).toBe('  eigrp  Enhanced Interior Gateway\n         Routing Protocol (EIGRP)\n  ospf   OSPF');
    expect(wrapHelp('x'.repeat(50), 20)).toBe('x'.repeat(50));
  });
});
