/** Things a device does by itself: Embedded Event Manager applets and kron jobs. */

export type EemEvent =
  | { kind: 'syslog'; pattern: string }
  | { kind: 'track'; id: number; state: 'up' | 'down' | 'any' }
  | { kind: 'watchdog' | 'countdown'; seconds: number }
  | { kind: 'cron'; entry: string }
  | { kind: 'cli'; pattern: string; sync: boolean; skip: boolean }
  | { kind: 'none' };

export interface Applet {
  name: string;
  description?: string;
  event?: EemEvent;
  /** As typed, for the configuration. */
  eventLine?: string;
  /** By label; they run in the order of the labels. */
  actions: Map<string, string>;
  since: number;
  lastRun?: number;
}

export interface KronOccurrence {
  name: string;
  /** As typed: `in 1:00 recurring`, `at 3:00 recurring`. */
  when: string;
  recurring: boolean;
  next: number;
  every?: number;
  /** Policy lists it runs. */
  lists: string[];
  runs: number;
}

export interface AutomationHost {
  /** Virtual time. */
  now(): number;
  /** Device time, in milliseconds since 1970, in the zone of the device. */
  clock(): number;
  hostname(): string;
  log(line: string): void;
  shell(): { execute(line: string): string } | undefined;
  reload(reason: string): void;
}

type Vars = Record<string, string>;
interface Waiting {
  applet: Applet;
  vars: Vars;
}

const compareLabels = (a: string, b: string): number => a.localeCompare(b, 'en', { numeric: false });

/** The words of an action: quotes keep blanks together. */
function split(line: string): string[] {
  return [...line.matchAll(/"((?:[^"\\]|\\.)*)"|(\S+)/g)].map((m) => m[1] ?? m[2]!);
}

/** One field of a cron entry against a number: `*`, `5`, `1-5`, a step, `1,3`. */
export function cronField(field: string, value: number): boolean {
  return field.split(',').some((part) => {
    const [range = '*', step] = part.split('/');
    const every = step === undefined ? 1 : Number(step);
    if (range === '*') return value % every === 0;
    const [from, to = step === undefined ? from : '59'] = range.split('-');
    return value >= Number(from) && value <= Number(to) && (value - Number(from)) % every === 0;
  });
}

export function cronMatches(entry: string, clock: number): boolean {
  const d = new Date(clock);
  const [min, hour, day, month, week] = entry.trim().split(/\s+/) as [string, string, string, string, string];
  return cronField(min, d.getUTCMinutes()) && cronField(hour, d.getUTCHours()) && cronField(day, d.getUTCDate()) && cronField(month, d.getUTCMonth() + 1) && cronField(week, d.getUTCDay());
}

const HISTORY = 50;
const QUEUE = 20;

/** Where a waiting applet goes on, and with what. */
interface Paused {
  at: number;
  vars: Vars;
  branches: boolean[];
  shell?: { execute(line: string): string };
}

export class Automation {
  readonly applets = new Map<string, Applet>();
  readonly environment = new Map<string, string>();
  readonly policyLists = new Map<string, string[]>();
  readonly occurrences = new Map<string, KronOccurrence>();
  readonly history: { at: number; name: string; event: string }[] = [];
  private queue: Waiting[] = [];
  private lastMinute?: number;
  private running = false;
  /** Applets in the middle of `action <label> wait <seconds>`. */
  private sleeping: { until: number; applet: Applet; paused: Paused }[] = [];

  constructor(private readonly host: AutomationHost) {}

  private trigger(applet: Applet, vars: Vars): void {
    if (this.queue.length < QUEUE) this.queue.push({ applet, vars });
  }

  /** A line was logged. Messages of an applet itself do not start applets again. */
  logged(line: string): void {
    if (this.running || !this.applets.size || line.startsWith('%HA_EM-')) return;
    for (const a of this.applets.values()) if (a.event?.kind === 'syslog' && safeTest(a.event.pattern, line)) this.trigger(a, { _event_type_string: 'syslog', _syslog_msg: line });
  }

  tracked(id: number, up: boolean): void {
    for (const a of this.applets.values()) if (a.event?.kind === 'track' && a.event.id === id && (a.event.state === 'any' || (a.event.state === 'up') === up)) this.trigger(a, { _event_type_string: 'track', _track_number: String(id), _track_state: up ? 'up' : 'down' });
  }

  /** A command is about to run. Returns false when an applet stops it. */
  typed(command: string): boolean {
    if (this.running) return true;
    let go = true;
    for (const a of this.applets.values()) {
      if (a.event?.kind !== 'cli' || !safeTest(a.event.pattern, command)) continue;
      const vars: Vars = { _event_type_string: 'cli', _cli_msg: command };
      if (a.event.sync) go = this.run(a, vars)._exit_status === '1' && go;
      else {
        this.trigger(a, vars);
        if (a.event.skip) go = false;
      }
    }
    return go;
  }

  /** What became due since the last look. True when something ran. */
  due(): boolean {
    const now = this.host.now();
    const minute = Math.floor(this.host.clock() / 60_000);
    // Every minute that passed gets its look, up to an hour of them.
    const from = this.lastMinute === undefined ? minute : Math.max(this.lastMinute + 1, minute - 60);
    for (const a of this.applets.values()) {
      const e = a.event;
      if (e?.kind === 'watchdog' && now - (a.lastRun ?? a.since) >= e.seconds * 1000) this.trigger(a, { _event_type_string: 'timer', _timer_type: 'watchdog' });
      if (e?.kind === 'countdown' && a.lastRun === undefined && now - a.since >= e.seconds * 1000) this.trigger(a, { _event_type_string: 'timer', _timer_type: 'countdown' });
      if (e?.kind === 'cron' && this.lastMinute !== undefined) for (let m = from; m <= minute; m++) if (cronMatches(e.entry, m * 60_000)) this.trigger(a, { _event_type_string: 'timer', _timer_type: 'cron' });
    }
    this.lastMinute = minute;
    let ran = false;
    for (const k of [...this.occurrences.values()]) {
      if (k.next > now) continue;
      this.kron(k);
      k.runs++;
      ran = true;
      if (k.recurring && k.every) while (k.next <= now) k.next += k.every;
      else this.occurrences.delete(k.name);
    }
    const awake = this.sleeping.filter((w) => w.until <= now);
    this.sleeping = this.sleeping.filter((w) => w.until > now);
    for (const w of awake) if (this.applets.get(w.applet.name) === w.applet) this.run(w.applet, {}, w.paused), (ran = true);
    const work = this.queue;
    this.queue = [];
    for (const w of work) this.run(w.applet, w.vars), (ran = true);
    return ran;
  }

  private kron(k: KronOccurrence): void {
    const shell = this.host.shell();
    for (const list of k.lists) for (const line of this.policyLists.get(list) ?? []) shell?.execute(line);
  }

  /** Runs an applet from its first action to its last. */
  run(a: Applet, vars: Vars, paused?: Paused): Vars {
    if (!paused) {
      a.lastRun = this.host.now();
      this.history.push({ at: this.host.clock(), name: a.name, event: vars._event_type_string ?? 'none' });
    }
    if (this.history.length > HISTORY) this.history.shift();
    const all: Vars = paused?.vars ?? { ...Object.fromEntries(this.environment), _event_pub_time: String(Math.floor(this.host.clock() / 1000)), _event_id: String(this.history.length), ...vars };
    const fill = (t: string) => t.replace(/\$\{?([A-Za-z_]\w*)\}?/g, (whole, name: string) => all[name] ?? whole);
    const lines = [...a.actions].sort(([x], [y]) => compareLabels(x, y)).map(([, line]) => line);
    // One entry for each open `if`: whether its branch runs.
    const branches: boolean[] = paused?.branches ?? [];
    let shell: { execute(line: string): string } | undefined = paused?.shell;
    const nested = this.running;
    this.running = true;
    try {
      for (let n = paused?.at ?? 0; n < lines.length; n++) {
        const line = lines[n]!;
        const [verb = '', ...raw] = split(line);
        const w = raw.map(fill);
        if (verb === 'if') {
          branches.push(branches.every(Boolean) && compare(w[0] ?? '', w[1] ?? '', w[2] ?? ''));
          continue;
        }
        if (verb === 'else') {
          if (branches.length) branches.push(!branches.pop()! && branches.every(Boolean));
          continue;
        }
        if (verb === 'end') {
          branches.pop();
          continue;
        }
        if (!branches.every(Boolean)) continue;
        switch (verb) {
          case 'syslog': {
            const at = w.indexOf('msg');
            const priority = w[0] === 'priority' ? (w[1] ?? 'informational') : 'informational';
            this.host.log(`%HA_EM-${LEVELS.findIndex((l) => l.startsWith(priority)) < 0 ? 6 : LEVELS.findIndex((l) => l.startsWith(priority))}-LOG: ${a.name}: ${w.slice(at + 1).join(' ')}`);
            break;
          }
          case 'cli': {
            shell ??= this.host.shell();
            all._cli_result = shell?.execute(w.slice(1, w.includes('pattern') ? w.indexOf('pattern') : undefined).join(' ')) ?? '';
            break;
          }
          case 'mail': {
            const server = w[w.indexOf('server') + 1] ?? '';
            // Nothing in the simulation takes mail, so the router reports what a real one does then.
            this.host.log(`%HA_EM-3-FMPD_SMTP: Error occurred when sending mail to SMTP server: ${server} : timeout error`);
            break;
          }
          case 'set':
            all[w[0] ?? ''] = w.slice(1).join(' ');
            break;
          case 'append':
            all[w[0] ?? ''] = (all[w[0] ?? ''] ?? '') + w.slice(1).join(' ');
            break;
          case 'increment':
          case 'decrement':
            all[w[0] ?? ''] = String(Number(all[w[0] ?? ''] ?? 0) + (verb === 'increment' ? 1 : -1) * Number(w[1] ?? 1));
            break;
          case 'regexp': {
            const m = safeMatch(raw[0] ?? '', w[1] ?? '');
            all._regexp_result = m ? '1' : '0';
            if (m && raw[2]) all[raw[2]] = m[0];
            if (m && raw[3]) all[raw[3]] = m[1] ?? '';
            break;
          }
          case 'info':
            all._info_routername = this.host.hostname();
            break;
          case 'puts':
            this.host.log(`%HA_EM-6-LOG: ${a.name}: ${w.join(' ')}`);
            break;
          case 'wait':
            this.sleeping.push({ until: this.host.now() + Math.max(0, Number(w[0]) || 0) * 1000, applet: a, paused: { at: n + 1, vars: all, branches, shell } });
            return all;
          case 'reload':
            this.host.reload(`EEM policy ${a.name}`);
            return all;
          case 'exit':
            all._exit_status = w[0] ?? '0';
            return all;
        }
      }
    } finally {
      this.running = nested;
    }
    return all;
  }

  config(): string[] {
    const out: string[] = [];
    for (const [n, lines] of this.policyLists) out.push(`kron policy-list ${n}`, ...lines.map((l) => ` cli ${l}`), '!');
    for (const k of this.occurrences.values()) out.push(`kron occurrence ${k.name} ${k.when}`, ...k.lists.map((l) => ` policy-list ${l}`), '!');
    for (const [n, v] of this.environment) out.push(`event manager environment ${n} ${v}`);
    for (const a of this.applets.values()) out.push(`event manager applet ${a.name}`, ...(a.description ? [` description ${a.description}`] : []), ...(a.eventLine ? [` event ${a.eventLine}`] : []), ...[...a.actions].sort(([x], [y]) => compareLabels(x, y)).map(([l, t]) => ` action ${l} ${t}`), '!');
    return out;
  }
}

const LEVELS = ['emergencies', 'alerts', 'critical', 'errors', 'warnings', 'notifications', 'informational', 'debugging'];
export const ACTIONS = ['syslog', 'cli', 'mail', 'set', 'append', 'increment', 'decrement', 'regexp', 'info', 'puts', 'wait', 'reload', 'exit', 'if', 'else', 'end'];

function safeMatch(pattern: string, text: string): RegExpExecArray | null {
  try {
    return new RegExp(pattern).exec(text);
  } catch {
    return null;
  }
}
const safeTest = (pattern: string, text: string): boolean => safeMatch(pattern, text) !== null;

function compare(a: string, op: string, b: string): boolean {
  const [x, y] = [Number(a), Number(b)];
  const both = a !== '' && b !== '' && !Number.isNaN(x) && !Number.isNaN(y);
  switch (op) {
    case 'eq':
    case '==':
      return both ? x === y : a === b;
    case 'ne':
    case '!=':
      return both ? x !== y : a !== b;
    case 'gt':
      return x > y;
    case 'ge':
      return x >= y;
    case 'lt':
      return x < y;
    case 'le':
      return x <= y;
    default:
      return false;
  }
}
