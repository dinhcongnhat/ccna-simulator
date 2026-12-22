/**
 * Discrete-event scheduler with a virtual clock. Devices never call each other directly;
 * they schedule deliveries here. That keeps runs deterministic and lets the UI step
 * through a simulation one event at a time (the packet view).
 */
export interface ScheduledEvent {
  at: number;
  seq: number;
  label: string;
  run: () => void;
}

export class Scheduler {
  private queue: ScheduledEvent[] = [];
  private seq = 0;
  /** Events set aside by `suspend`. */
  private waiting: ScheduledEvent[] = [];
  now = 0;

  schedule(delayMs: number, label: string, run: () => void): ScheduledEvent {
    const event = { at: this.now + delayMs, seq: this.seq++, label, run };
    // The queue stays sorted; a new event goes after every event due at the same time or earlier.
    let lo = 0;
    let hi = this.queue.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.queue[mid]!.at <= event.at) lo = mid + 1;
      else hi = mid;
    }
    this.queue.splice(lo, 0, event);
    return event;
  }

  /** Removes an event that has not run yet (a timer that is no longer needed). */
  cancel(event: ScheduledEvent): void {
    for (const list of [this.queue, this.waiting]) {
      const i = list.indexOf(event);
      if (i >= 0) list.splice(i, 1);
    }
  }

  /** Removes every pending event that matches (a device's timers when it reloads). */
  cancelWhere(match: (event: ScheduledEvent) => boolean): void {
    this.queue = this.queue.filter((e) => !match(e));
    this.waiting = this.waiting.filter((e) => !match(e));
  }

  /** Sets every pending event aside while `first` runs, then lets them follow it. */
  before(first: () => void): void {
    const held = this.waiting;
    this.waiting = this.queue;
    this.queue = [];
    try {
      first();
    } finally {
      for (const e of this.waiting) e.at = Math.max(e.at, this.now);
      this.queue = [...this.waiting, ...this.queue].sort((a, b) => a.at - b.at || a.seq - b.seq);
      this.waiting = held;
    }
  }

  /**
   * Lets virtual time pass: runs the events due by then and moves the clock to `time`. A forwarding
   * loop never runs out of events, so what is left after `maxEvents` is late and waits for the next call.
   */
  advanceTo(time: number, maxEvents = 10_000): void {
    let left = maxEvents;
    while (left-- > 0 && this.queue[0] && this.queue[0].at <= time) this.step();
    for (const e of this.queue) {
      if (e.at >= time) break;
      e.at = time;
    }
    this.now = Math.max(this.now, time);
  }

  /** Runs the next event. Returns false when the queue is empty. */
  step(): boolean {
    const next = this.queue.shift();
    if (!next) return false;
    this.now = next.at;
    next.run();
    return true;
  }

  /** Runs until idle or until the safety limit is hit (guards against forwarding loops). */
  runUntilIdle(maxEvents = 10_000): number {
    let count = 0;
    while (count < maxEvents && this.step()) count++;
    return count;
  }

  get pending(): number {
    return this.queue.length;
  }
}
