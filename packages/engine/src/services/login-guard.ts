/** Protection of logins: `login block-for`, `login delay`, quiet mode and locked local users. */

export interface LoginFailure {
  user: string;
  source: string;
  port: number;
  /** Device time, for the log. */
  at: number;
  /** Virtual time, for the watch window. */
  when: number;
}

export class LoginGuard {
  delay?: number;
  /** `login quiet-mode access-class`: who may still log in while logins are blocked. */
  quietAcl?: string;
  /** `aaa local authentication attempts max-fail`. */
  maxFail?: number;
  /** Locked users and when that happened, in device time. */
  readonly locked = new Map<string, number>();
  readonly failures: LoginFailure[] = [];
  /** Logins refused until this virtual time. */
  quietUntil?: number;
  logins = 0;
  private readonly wrong = new Map<string, number>();

  recent(now: number, within: number): number {
    return this.failures.filter((f) => now - f.when <= within * 1000).length;
  }

  unlock(user: string): void {
    this.locked.delete(user);
    this.wrong.delete(user);
  }

  succeeded(user: string | undefined): void {
    this.logins++;
    if (user) this.wrong.delete(user);
  }

  /** Counts a wrong login; returns the messages it causes. */
  failed(f: LoginFailure, localUser: boolean, block: { seconds: number; attempts: number; within: number } | undefined, format: (at: number) => string): string[] {
    const out: string[] = [];
    this.failures.push(f);
    if (this.failures.length > 50) this.failures.shift();
    if (localUser && this.maxFail !== undefined && !this.locked.has(f.user)) {
      const n = (this.wrong.get(f.user) ?? 0) + 1;
      this.wrong.set(f.user, n);
      if (n >= this.maxFail) {
        this.locked.set(f.user, f.at);
        out.push(`%AAA-5-USER_LOCKED: User ${f.user} locked out on authentication failure`);
      }
    }
    if (block && !(this.quietUntil !== undefined && this.quietUntil > f.when) && this.recent(f.when, block.within) >= block.attempts) {
      this.quietUntil = f.when + block.seconds * 1000;
      out.push(`%SEC_LOGIN-1-QUIET_MODE_ON: Still timeleft for watching failures is ${block.within} secs, [user: ${f.user}] [Source: ${f.source}] [localport: ${f.port}] [Reason: Login Authentication Failed] [ACL: ${this.quietAcl ?? 'sl_def_acl'}] at ${format(f.at)}`);
    }
    return out;
  }

  /** Whether a connection from here is refused now. */
  blocks(now: number, permitted: (acl: string) => boolean): boolean {
    return this.quietUntil !== undefined && this.quietUntil > now && !(this.quietAcl !== undefined && permitted(this.quietAcl));
  }

  config(): string[] {
    return [...(this.maxFail !== undefined ? [`aaa local authentication attempts max-fail ${this.maxFail}`] : []), ...(this.delay !== undefined ? [`login delay ${this.delay}`] : []), ...(this.quietAcl ? [`login quiet-mode access-class ${this.quietAcl}`] : [])];
  }
}
