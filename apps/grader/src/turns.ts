/** Lets a number of jobs run at once. The others wait for their turn, first come, first served. */
export class Turns {
  private active = 0;
  private readonly line: (() => void)[] = [];

  constructor(
    readonly limit: number,
    /** How many may wait. */
    private readonly places: number,
    /** How long one waits at most, in milliseconds. */
    private readonly patience: number,
  ) {}

  get running() {
    return this.active;
  }
  get waiting() {
    return this.line.length;
  }

  /**
   * True when the turn has come; the caller then has to call done(). False when the line is full,
   * the wait took too long, or the one who asked has left.
   */
  take(gone?: AbortSignal): Promise<boolean> {
    if (gone?.aborted) return Promise.resolve(false);
    if (this.active < this.limit) {
      this.active++;
      return Promise.resolve(true);
    }
    if (this.line.length >= this.places) return Promise.resolve(false);
    return new Promise((resolve) => {
      const finish = (come: boolean) => {
        clearTimeout(timer);
        gone?.removeEventListener('abort', leave);
        resolve(come);
      };
      const start = () => finish(true);
      const leave = () => {
        const place = this.line.indexOf(start);
        if (place < 0) return;
        this.line.splice(place, 1);
        finish(false);
      };
      const timer = setTimeout(leave, this.patience);
      gone?.addEventListener('abort', leave);
      this.line.push(start);
    });
  }

  /** The next in line takes over the place, so `running` only falls when nobody waits. */
  done() {
    const next = this.line.shift();
    if (next) next();
    else this.active--;
  }
}
