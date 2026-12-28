import { Worker } from 'node:worker_threads';

export interface PoolOptions {
  /** Longest run of one job, in milliseconds. */
  limit: number;
  /** A worker is replaced after so many jobs, whatever it has kept in memory. */
  reuse: number;
  memoryMb: number;
}

interface Done<T> {
  value?: T;
  error?: string;
  /** The worker cannot promise that the next job finds it clean. */
  spent?: boolean;
}

/**
 * Workers that stay: loading the simulator takes twenty times as long as grading with it. One job at a time
 * each. A worker that takes too long, runs out of memory or stops is thrown away with its job.
 */
export class Pool<T> {
  private readonly idle: Worker[] = [];
  private readonly all = new Set<Worker>();
  private readonly jobs = new Map<Worker, number>();
  private closed = false;

  constructor(
    private readonly script: URL,
    readonly size: number,
    private readonly options: PoolOptions,
  ) {
    while (this.all.size < size) this.idle.push(this.start());
  }

  private start(): Worker {
    const worker = new Worker(this.script, { workerData: { kind: 'pool' }, resourceLimits: { maxOldGenerationSizeMb: this.options.memoryMb } });
    // Between two jobs nobody else listens; `run` replaces a worker that has stopped by then.
    worker.on('error', () => this.drop(worker));
    worker.once('exit', () => this.drop(worker));
    worker.unref();
    this.all.add(worker);
    this.jobs.set(worker, 0);
    return worker;
  }

  private drop(worker: Worker) {
    this.all.delete(worker);
    this.jobs.delete(worker);
    const at = this.idle.indexOf(worker);
    if (at >= 0) this.idle.splice(at, 1);
  }

  /** The caller sees to it that no more than `size` jobs run at once (Turns). */
  async run(job: Uint8Array<ArrayBuffer>): Promise<T> {
    const worker = this.idle.shift() ?? this.start();
    let timer: NodeJS.Timeout | undefined;
    let stop = () => {};
    try {
      const done = await new Promise<Done<T>>((resolve, reject) => {
        const failed = (e: Error) => reject(e);
        const left = () => reject(new Error('Simulation stopped'));
        stop = () => void worker.off('message', resolve).off('error', failed).off('exit', left);
        timer = setTimeout(() => reject(new Error('Simulation exceeded time limit')), this.options.limit);
        worker.once('message', resolve).once('error', failed).once('exit', left);
        worker.postMessage(job, [job.buffer]);
      });
      const count = (this.jobs.get(worker) ?? 0) + 1;
      this.jobs.set(worker, count);
      if (done.spent || count >= this.options.reuse) this.replace(worker);
      else this.idle.push(worker);
      if (done.error !== undefined) throw new Error(done.error);
      return done.value as T;
    } catch (e) {
      if (!this.idle.includes(worker)) this.replace(worker);
      throw e;
    } finally {
      clearTimeout(timer);
      stop();
    }
  }

  /** The next one starts at once, so that nobody waits for it later. */
  private replace(worker: Worker) {
    this.drop(worker);
    void worker.terminate();
    if (!this.closed && this.all.size < this.size) this.idle.push(this.start());
  }

  async close() {
    this.closed = true;
    await Promise.all([...this.all].map((w) => w.terminate()));
  }
}
