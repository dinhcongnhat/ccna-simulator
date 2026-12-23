import { SYSLOG_LEVELS, type SyslogLevel } from './system-extras';

/** Everything a device logs: the buffer, the console and VTY feeds, and the queue for syslog servers. */

export interface LogMessage {
  seq: number;
  /** Virtual time of the event. */
  at: number;
  /** 0 emergencies to 7 debugging. */
  severity: number;
  /** The line as printed, sequence number and timestamp included. */
  text: string;
}

/** The parts of `logging ...` that decide where a message goes. */
export interface LoggingConfig {
  enabled: boolean;
  hosts: string[];
  trap: SyslogLevel | undefined;
  buffered: boolean;
  bufferedSize: number | undefined;
  bufferedLevel: SyslogLevel | undefined;
  console: boolean;
  consoleLevel: SyslogLevel | undefined;
  monitor: boolean;
  monitorLevel: SyslogLevel | undefined;
  facility: number | undefined;
}

/** IOS facility local7, the default for `logging facility`. */
const LOCAL7 = 23;
export const DEFAULT_LOG_BUFFER = 8192;
/** Messages kept for terminals to catch up on. */
const FEED_LIMIT = 500;
/** Messages waiting for a route to the syslog server. */
const QUEUE_LIMIT = 100;

const levelNumber = (level: SyslogLevel | undefined, fallback: number) => (level ? SYSLOG_LEVELS.indexOf(level) : fallback);

/** `%OSPF-5-ADJCHG: ...` is severity 5. Undefined for a line that continues the message before it. */
function severityOf(line: string): number | undefined {
  const m = /^%[A-Z0-9_]+(?:-[A-Z0-9_]+)*?-([0-7])-[A-Z0-9_]+:/.exec(line);
  return m ? Number(m[1]) : undefined;
}

export class Syslog {
  seq = 0;
  readonly feed: LogMessage[] = [];
  readonly queue: LogMessage[] = [];
  readonly counts = { console: 0, monitor: 0, buffer: 0, trap: 0, dropped: 0 };
  private bufferBytes = 0;
  private lastSeverity = 6;
  /** Firewalls: another severity for a message, or undefined to drop it. */
  adjust?: (line: string, severity: number) => number | undefined;

  constructor(
    private readonly env: {
      now: () => number;
      config: () => LoggingConfig;
      /** Prefixes the sequence number and time the way `service ...` asks. */
      stamp: (line: string, seq: number, debug: boolean) => string;
      /** The buffer itself: the device's `log`, oldest first. */
      buffer: string[];
    },
  ) {}

  /** Logs lines as IOS would. Lines that do not start with `%FAC-n-NAME:` belong to the message above them. */
  log(...lines: string[]): void {
    for (const line of lines) {
      const usual = severityOf(line) ?? this.lastSeverity;
      const severity = this.adjust ? this.adjust(line, usual) : usual;
      if (severity === undefined) continue;
      this.lastSeverity = severity;
      this.record(line, severity, !line.startsWith('%'));
    }
  }

  /** Output of a `debug` command: severity 7. */
  debug(line: string): void {
    this.record(line, 7, false, true);
  }

  private record(line: string, severity: number, continues: boolean, debug = false): void {
    const c = this.env.config();
    const seq = ++this.seq;
    const text = continues ? line : this.env.stamp(line, seq, debug);
    const m: LogMessage = { seq, at: this.env.now(), severity, text };
    this.feed.push(m);
    if (this.feed.length > FEED_LIMIT) this.feed.splice(0, this.feed.length - FEED_LIMIT);
    if (this.onConsole(m)) this.counts.console++;
    if (!c.enabled) return;
    if (c.buffered && severity <= levelNumber(c.bufferedLevel, 7)) {
      Array.prototype.push.call(this.env.buffer, text);
      this.counts.buffer++;
      this.bufferBytes += text.length + 1;
      const limit = c.bufferedSize ?? DEFAULT_LOG_BUFFER;
      while (this.bufferBytes > limit && this.env.buffer.length > 1) this.bufferBytes -= this.env.buffer.shift()!.length + 1;
    }
    if (c.hosts.length && severity <= levelNumber(c.trap, 6)) {
      this.queue.push(m);
      if (this.queue.length > QUEUE_LIMIT) {
        this.queue.shift();
        this.counts.dropped++;
      }
    }
  }

  private onConsole(m: LogMessage): boolean {
    const c = this.env.config();
    // `no logging on` still leaves the console, as IOS does.
    return c.console && m.severity <= levelNumber(c.consoleLevel, 7);
  }

  /** What a terminal shows of the messages after `from` (and up to `to`): the console, or a VTY after `terminal monitor`. */
  since(from: number, line: 'console' | { monitor: boolean }, to = this.seq): string[] {
    if (from >= to) return [];
    const c = this.env.config();
    const wanted = (m: LogMessage) => (line === 'console' ? this.onConsole(m) : line.monitor && c.enabled && c.monitor && m.severity <= levelNumber(c.monitorLevel, 7));
    return this.feed.filter((m) => m.seq > from && m.seq <= to && wanted(m)).map((m) => m.text);
  }

  /** `clear logging`. */
  clear(): void {
    this.env.buffer.length = 0;
    this.bufferBytes = 0;
  }

  /** The end of the buffer, small enough to save with a lab. */
  saved(): string[] {
    return this.env.buffer.slice(-300).map((l) => l.slice(0, 500));
  }

  /** Puts back a buffer saved with a lab, or the one from before an edit that was rolled back. */
  restore(lines: readonly string[]): void {
    this.clear();
    for (const l of lines) {
      Array.prototype.push.call(this.env.buffer, l);
      this.bufferBytes += l.length + 1;
    }
  }

  /** Sends what is waiting. `send` says whether the message could leave. Returns how many left. */
  flush(send: (host: string, priority: number, m: LogMessage) => boolean): number {
    const hosts = this.env.config().hosts;
    let sent = 0;
    while (this.queue.length) {
      const m = this.queue[0]!;
      const ok = hosts.map((h) => send(h, (this.env.config().facility ?? LOCAL7) * 8 + m.severity, m));
      if (hosts.length && !ok.some(Boolean)) break;
      this.queue.shift();
      if (hosts.length) {
        sent++;
        this.counts.trap++;
      }
    }
    return sent;
  }

  show(): string {
    const c = this.env.config();
    const level = (on: boolean, l: SyslogLevel | undefined, count: number, fallback = 'debugging') => (on ? `level ${l ?? fallback}, ${count} messages logged, xml disabled,` : 'disabled');
    const out = [
      `Syslog logging: ${c.enabled ? 'enabled' : 'disabled'} (${this.counts.dropped} messages dropped, 0 messages rate-limited,`,
      '                0 flushes, 0 overruns, xml disabled, filtering disabled)',
      '',
      'No Active Message Discriminator.',
      '',
      '',
      'No Inactive Message Discriminator.',
      '',
      '',
      `    Console logging: ${level(c.console, c.consoleLevel, this.counts.console)}`,
      ...(c.console ? ['                     filtering disabled'] : []),
      `    Monitor logging: ${level(c.monitor, c.monitorLevel, this.counts.monitor)}`,
      ...(c.monitor ? ['                     filtering disabled'] : []),
      `    Buffer logging:  ${level(c.buffered, c.bufferedLevel, this.counts.buffer)}`,
      ...(c.buffered ? ['                    filtering disabled'] : []),
      '    Exception Logging: size (4096 bytes)',
      '    Count and timestamp logging messages: disabled',
      '    Persistent logging: disabled',
      '',
      'No active filter modules.',
      '',
      `    Trap logging: level ${c.trap ?? 'informational'}, ${this.counts.trap} message lines logged`,
    ];
    for (const h of c.hosts) out.push(`        Logging to ${h}  (udp port 514, audit disabled,`, '              link up),', `              ${this.counts.trap} message lines logged, `, '              0 message lines rate-limited, ', '              0 message lines dropped-by-MD, ', '              xml disabled, sequence number disabled', '              filtering disabled');
    if (c.buffered) out.push('', `Log Buffer (${c.bufferedSize ?? DEFAULT_LOG_BUFFER} bytes):`, '', ...this.env.buffer);
    return out.join('\n');
  }
}
