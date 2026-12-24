import type { Transport } from './management';

/** A telnet or SSH session somebody has open on this device. */
export interface VtySession {
  /** 0 for `vty 0`. */
  vty: number;
  user?: string;
  /** The address it comes from. */
  from: string;
  protocol: Transport;
  /** Virtual time of the login, and of the last line typed. */
  since: number;
  lastInput: number;
  /** The device ends the session: the line was cleared, or sat idle too long. */
  hangUp(text?: string): void;
  /** A message from another line (`send`). */
  tell(text: string): void;
  /** Where the session itself went on to. */
  hosts(): string[];
}

/** The terminal lines of an IOS device: who is on them, since when, and how often each was used. */
export class Terminals {
  readonly vtys: VtySession[] = [];
  /** Connections per VTY line since the device started. */
  readonly uses = new Map<number, number>();
  /** The last line typed on the console, once somebody did, and what reaches that terminal. */
  console?: { lastInput: number; since: number; tell(text: string): void; hangUp(): void };

  /** The lowest VTY line nobody is on. */
  free(last: number): number | undefined {
    for (let n = 0; n <= last; n++) if (!this.vtys.some((v) => v.vty === n)) return n;
    return undefined;
  }

  add(session: VtySession): void {
    this.vtys.push(session);
    this.vtys.sort((a, b) => a.vty - b.vty);
    this.uses.set(session.vty, (this.uses.get(session.vty) ?? 0) + 1);
  }

  remove(session: VtySession): void {
    const at = this.vtys.indexOf(session);
    if (at >= 0) this.vtys.splice(at, 1);
  }

  /** `exec-timeout`: ends the sessions nobody typed in for this long. True when there were any. */
  expire(now: number, limitMs: number): boolean {
    if (!limitMs) return false;
    const idle = this.vtys.filter((v) => now - v.lastInput >= limitMs);
    for (const v of idle) v.hangUp();
    return idle.length > 0;
  }
}

/** `hh:mm:ss`, as the idle columns have it. */
export function clockSpan(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}
