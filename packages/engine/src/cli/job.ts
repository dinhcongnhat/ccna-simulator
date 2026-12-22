/**
 * Commands whose output arrives over time: ping, traceroute, `ping -t`. A terminal calls `next`
 * for each piece, prints it, waits `waitMs` and calls again, so replies appear one by one as on a
 * real device. Scripts, labs and the grader keep using `execute`, which returns everything at once.
 */
export interface JobStep {
  /** Text to print as is: no line break is added. */
  text: string;
  /** How long to wait before the next step. */
  waitMs: number;
  done: boolean;
}

export interface ShellJob {
  next(): JobStep;
  /** Ctrl+C, or Ctrl+Shift+6 on IOS: what the command prints as it stops. */
  cancel(): string;
}

/** A job for output that is already complete. */
export function finished(text: string): ShellJob {
  return { next: () => ({ text: text ? `${text}\n` : '', waitMs: 0, done: true }), cancel: () => '' };
}

/** Runs a job to its end at once. For jobs that end on their own. */
export function runToEnd(job: ShellJob, maxSteps = 5_000): string {
  let out = '';
  for (let k = 0; k < maxSteps; k++) {
    const s = job.next();
    out += s.text;
    if (s.done) return out;
  }
  return out + job.cancel();
}
