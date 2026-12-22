import type { Device } from '../devices/device';

/**
 * CPU load of a router, switch or firewall, worked out from the frames it really handled: a small
 * idle share, plus the packets per second it moved against what its platform can move. One sample a
 * second of virtual time, kept for the last 60 seconds, 60 minutes and 72 hours.
 */
export class CpuMeter {
  /** Newest first. */
  readonly seconds: number[] = [];
  readonly minutes: number[] = [];
  readonly hours: number[] = [];
  private last?: { at: number; frames: number };
  private minute: number[] = [];
  private hour: number[] = [];

  constructor(
    private readonly device: Pick<Device, 'interfaces'>,
    /** Packets per second that keep the CPU fully busy. */
    private readonly capacity: number,
  ) {}

  private frames(): number {
    return this.device.interfaces.reduce((n, i) => n + (i.kind === 'physical' ? i.counters.in + i.counters.out : 0), 0);
  }

  sample(now: number): void {
    const frames = this.frames();
    const last = (this.last ??= { at: now, frames });
    const elapsed = Math.floor((now - last.at) / 1000);
    if (elapsed < 1) return;
    // `clear counters` sets the counters back; that is not negative work.
    const pps = Math.max(0, frames - last.frames) / elapsed;
    const load = Math.min(100, 1 + Math.round((99 * pps) / this.capacity));
    this.last = { at: last.at + elapsed * 1000, frames };
    // A long jump of the clock counts as that many equal seconds, up to the hour that is kept.
    for (let k = 0; k < Math.min(elapsed, 3600); k++) this.push(load);
  }

  private push(load: number): void {
    keep(this.seconds, load, 60);
    this.minute.push(load);
    if (this.minute.length < 60) return;
    keep(this.minutes, Math.max(...this.minute), 60);
    this.hour.push(Math.max(...this.minute));
    this.minute = [];
    if (this.hour.length < 60) return;
    keep(this.hours, Math.max(...this.hour), 72);
    this.hour = [];
  }

  /** Averages over the last 5 seconds, minute and 5 minutes, in percent. */
  averages(): [number, number, number] {
    const mean = (list: number[]) => (list.length ? Math.round(list.reduce((a, b) => a + b, 0) / list.length) : 1);
    return [mean(this.seconds.slice(0, 5)), mean(this.seconds), mean([...this.seconds, ...this.minutes.slice(0, 4)])];
  }
}

function keep(list: number[], value: number, max: number): void {
  list.unshift(value);
  if (list.length > max) list.pop();
}

/** One of the three graphs of `show processes cpu history`: columns are samples, newest on the left. */
function graph(values: number[], width: number, unit: string, caption: string): string[] {
  const at = (k: number) => values[k] ?? 0;
  const digit = (k: number, place: number) => {
    const v = at(k);
    const d = Math.floor(v / place) % 10;
    return v >= place ? String(d) : ' ';
  };
  const cols = Array.from({ length: width }, (_, k) => k);
  const rows = [10, 1].map((place) => `      ${cols.map((k) => digit(k, place)).join('')}`);
  for (let level = 100; level >= 10; level -= 10) rows.push(`${String(level).padStart(3)}   ${cols.map((k) => (at(k) >= level - 5 ? '*' : ' ')).join('')}`.trimEnd());
  const ruler = cols.filter((k) => k % 5 === 4).map((k) => ((k + 1) % 10 === 5 ? '....5' : `....${Math.floor((k + 1) / 10) % 10}`)).join('');
  rows.push(`     0${ruler}`, `               ${caption}`, `               ${unit}`);
  return rows;
}

export function showCpuHistory(cpu: CpuMeter, hostname: string): string {
  return [
    hostname,
    '',
    ...graph(cpu.seconds, 60, '', 'CPU% per second (last 60 seconds)'),
    ...graph(cpu.minutes, 60, '* = maximum CPU%', 'CPU% per minute (last 60 minutes)'),
    ...graph(cpu.hours, 72, '* = maximum CPU%', 'CPU% per hour (last 72 hours)'),
  ].join('\n');
}
