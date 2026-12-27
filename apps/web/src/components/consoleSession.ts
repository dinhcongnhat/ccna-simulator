import type { Terminal } from '@xterm/xterm';
import { complaint, type Shell, type ShellJob } from '@ccna-sim/engine';

/**
 * One console window: the screen of a shell, the line being typed, and the command that is running.
 * It outlives the terminal component, so a device keeps its screen (and a running ping) while another
 * console is open.
 */

/** Keep about this much scrollback per device (xterm's own scrollback is 1000 lines). */
const MAX_LOG = 200_000;
const MAX_HISTORY = 256;
const MORE = ' --More-- ';

/**
 * Output that stands for a wait: a name lookup that found nothing ("Translating...", then the error),
 * or a TCP connection whose SYNs went unanswered ("Trying...", then the timeout). The terminal prints
 * the first part, pauses, then prints the rest, so the wait is felt without lasting the real 30 seconds.
 */
const SLOW_OUTPUTS: { pattern: RegExp; pauseMs: number }[] = [
  { pattern: /^(Translating "[^"\n]*"\.\.\.domain server \([^\n]*\))\n((?:% (?:Unknown command|Unrecognized host)|\?Invalid host)[\s\S]*)$/, pauseMs: 1500 },
  { pattern: /^([\s\S]*Trying [^\n]*\.\.\. ?)\n(% Connection timed out[\s\S]*)$/, pauseMs: 3000 },
];

const crlf = (text: string) => text.replace(/\r?\n/g, '\r\n');
/** One key press, or one character of pasted text. */
const KEYS = /\u001b\[[0-9;]*[A-Za-z~]|\u001bO[A-Z]|\u001b.|[\s\S]/gu;

/** Help lines longer than the window break between words, under the description. */
export function wrapHelp(text: string, cols: number): string {
  const wrap = (line: string): string => {
    if (line.length < cols) return line;
    const column = /^\s*\S+\s{2,}/.exec(line)?.[0].length ?? 0;
    const indent = column && column < cols / 2 ? column : 2;
    const at = line.lastIndexOf(' ', cols - 1);
    if (at <= indent) return line;
    return `${line.slice(0, at)}\n${wrap(' '.repeat(indent) + line.slice(at + 1))}`;
  };
  return text.split('\n').map(wrap).join('\n');
}

export interface ModeHint {
  line: string;
  prompt: string;
  where: NonNullable<ReturnType<NonNullable<Shell['elsewhere']>>>;
}

/** Whether this page already said that real IOS wants `do`. */
let toldDo = false;

export class ConsoleSession {
  private term?: Terminal;
  private log = '';
  /** One list of typed lines per group (IOS keeps EXEC and configuration commands apart). */
  private readonly histories = new Map<string, string[]>();
  private historyAt = 0;

  private get history(): string[] {
    const group = this.shell.historyGroup ?? '';
    let list = this.histories.get(group);
    if (!list) this.histories.set(group, (list = []));
    return list;
  }
  private line = '';
  /** Where the cursor is in `line`. */
  private at = 0;
  /** Columns from the start of the prompt to the cursor as last painted. */
  private painted = 0;
  private job?: ShellJob;
  private timer?: number;
  /** Lines held back at `--More--`. */
  private paged?: string[];
  /** The running line configures: its warnings print in full, only what a `show` prints is paged. */
  private configures = false;
  /** Keys typed or pasted while a command was running. */
  private queue: string[] = [];
  private pumping = false;
  private lastKey = '';
  /** Called after a command finishes: it may have changed the network. */
  changed: () => void = () => {};
  /** Called after each line: what was typed at the wrong prompt and where it belongs, or nothing. */
  hint: (hint?: ModeHint) => void = () => {};
  /** Called for each piece of a running command, so captures and counters follow along. */
  progress: () => void = () => {};

  constructor(
    readonly shell: Shell,
    greeting: string[],
  ) {
    for (const g of greeting) this.print(`${g}\n`);
  }

  /** The end of the screen as plain text. */
  recent(chars: number): string {
    // eslint-disable-next-line no-control-regex
    return this.log.slice(-chars).replace(/\u001b\[[0-9;]*[A-Za-z]/g, '').replace(/\r/g, '');
  }

  get busy(): boolean {
    return this.job !== undefined || this.timer !== undefined;
  }

  attach(term: Terminal): void {
    this.term = term;
    term.write(this.log);
    this.painted = 0;
    if (this.paged) term.write(MORE);
    else if (!this.busy) this.paint();
    this.refresh();
  }

  detach(term: Terminal): void {
    if (this.term === term) this.term = undefined;
  }

  // ---------------------------------------------------------------- the screen

  /** Prints finished output: it stays on the screen when the console is reopened. */
  private print(text: string): void {
    const t = crlf(text);
    this.log += t;
    if (this.log.length > MAX_LOG) {
      // Trim at a line break so the replay does not start mid-line.
      const cut = this.log.indexOf('\n', this.log.length - MAX_LOG);
      this.log = this.log.slice(cut + 1);
    }
    this.term?.write(t);
  }

  /** Goes back to the start of the prompt and clears from there. */
  private erase(): void {
    const cols = this.term?.cols ?? 80;
    const up = Math.floor(this.painted / cols);
    this.term?.write(`${up ? `\u001b[${up}A` : ''}\r\u001b[J`);
    this.painted = 0;
  }

  /** Draws the prompt and the line being typed, with the cursor where it belongs. */
  private paint(): void {
    if (!this.term) return;
    const cols = this.term.cols;
    const typed = this.shell.masked ? '' : this.line;
    const cursor = this.shell.masked ? 0 : this.at;
    const prompt = this.shell.prompt;
    const end = prompt.length + typed.length;
    const to = prompt.length + cursor;
    // A line that exactly fills the row leaves the cursor in the margin; a space moves it on.
    this.term.write(`${prompt}${typed}${end > 0 && end % cols === 0 ? ' \b' : ''}`);
    const back = Math.floor(end / cols) - Math.floor(to / cols);
    if (end !== to) this.term.write(`${back ? `\u001b[${back}A` : ''}\r${to % cols ? `\u001b[${to % cols}C` : ''}`);
    this.painted = to;
  }

  private repaint(): void {
    this.erase();
    this.paint();
  }

  /** Something arrived on its own (a log message, a reload): print it above the line being typed. */
  private interject(text: string): void {
    if (!text) return;
    this.erase();
    this.print(`${text}\n`);
    this.paint();
  }

  /** Prints what the device logged since the last look. Called every second and after changes. */
  refresh(): void {
    if (this.busy || this.paged) return;
    this.interject(this.shell.drain?.() ?? '');
  }

  sendBreak(): void {
    if (this.busy) return this.stop();
    this.line = '';
    this.at = 0;
    this.interject(this.shell.sendBreak?.() ?? '');
  }

  // ---------------------------------------------------------------- running commands

  private enter(): void {
    const { line, shell } = this;
    this.erase();
    this.print(`${shell.prompt}${shell.masked ? '' : line.replace('\u001a', '^Z')}\n`);
    if (line.trim() && !shell.masked && !shell.composing && this.history.at(-1) !== line) this.history.push(line);
    if (this.history.length > MAX_HISTORY) this.history.shift();
    this.historyAt = this.history.length;
    this.line = '';
    this.at = 0;
    const prompt = shell.prompt;
    this.configures = /\([^)]*\)#\s*$/.test(prompt) && !/^\s*(do|sh|sho|show)\s/.test(line);
    this.hint();
    this.refused = (out) => {
      const where = /Invalid input|Unknown command|Incomplete command/.test(out) ? shell.elsewhere?.(line) : undefined;
      if (where) this.hint({ line: line.trim(), prompt, where });
      // It ran without `do`, which real IOS insists on: said once, for the exam and the machine room.
      else if (!toldDo && !shell.masked && shell.elsewhere?.(line) === 'do') {
        toldDo = true;
        this.hint({ line: line.trim(), prompt, where: 'do' });
      }
    };
    if (!shell.start) {
      this.output(this.guard(() => shell.execute(line)));
      return;
    }
    try {
      this.job = shell.start(line);
    } catch (err) {
      this.output(complaint(err));
      return;
    }
    this.step();
  }

  /** An error the device did not expect is printed; the prompt always comes back. */
  private guard(run: () => string): string {
    try {
      return run();
    } catch (err) {
      return complaint(err);
    }
  }

  private step(): void {
    this.timer = undefined;
    const job = this.job;
    if (!job) return;
    let part: ReturnType<ShellJob['next']>;
    try {
      part = job.next();
    } catch (err) {
      part = { text: complaint(err), waitMs: 0, done: true };
    }
    const { text, waitMs, done } = part;
    if (done) {
      this.job = undefined;
      // Output of a finished command is paged; a ping's last lines just print.
      this.output(text.replace(/\n$/, ''));
      return;
    }
    this.print(text);
    this.progress();
    this.timer = window.setTimeout(() => this.step(), waitMs);
  }

  /** Ctrl+C, or Ctrl+Shift+6 on IOS. */
  private stop(): void {
    window.clearTimeout(this.timer);
    this.timer = undefined;
    const text = this.job?.cancel() ?? '';
    this.job = undefined;
    this.queue = [];
    this.print(text || '\n');
    this.ready();
  }

  private refused: (out: string) => void = () => {};

  /** Types a line for the learner, as if at the keyboard. */
  type(line: string): void {
    if (this.busy || this.paged) return;
    this.edit(line, line.length);
    this.enter();
  }

  private output(out: string): void {
    this.refused(out);
    this.refused = () => {};
    const slow = SLOW_OUTPUTS.map((s) => ({ m: s.pattern.exec(out), pauseMs: s.pauseMs })).find((s) => s.m);
    if (slow?.m) {
      const [, first, rest] = slow.m;
      this.print(`${first}\n`);
      this.timer = window.setTimeout(() => {
        this.timer = undefined;
        this.print(`${rest}\n`);
        this.ready();
      }, slow.pauseMs);
      return;
    }
    if (!out) return this.ready();
    const lines = out.split('\n');
    const page = this.configures ? 0 : this.pageLength();
    this.configures = false;
    if (page && lines.length > page) {
      this.print(`${lines.slice(0, page - 1).join('\n')}\n`);
      this.paged = lines.slice(page - 1);
      this.term?.write(MORE);
      return;
    }
    this.print(`${out}\n`);
    this.ready();
  }

  /** `terminal length`, or the rows on screen when there are fewer. 0: no paging (a PC, or `terminal length 0`). */
  private pageLength(): number {
    const length = this.shell.pageLength ?? 0;
    return length ? Math.max(4, Math.min(length, this.term?.rows ?? length)) : 0;
  }

  /** `--More--`: space for a page, Enter for a line, anything else to stop. */
  private more(key: string): void {
    const rest = this.paged!;
    this.term?.write(`\r${' '.repeat(MORE.length)}\r`);
    const take = key === ' ' ? this.pageLength() - 1 : key === '\r' ? 1 : 0;
    if (take > 0) this.print(`${rest.slice(0, take).join('\n')}\n`);
    this.paged = take > 0 && rest.length > take ? rest.slice(take) : undefined;
    if (this.paged) this.term?.write(MORE);
    else this.ready();
  }

  private ready(): void {
    // The command may have moved to a mode with a history of its own.
    this.historyAt = this.history.length;
    this.changed();
    const late = this.shell.drain?.() ?? '';
    if (late) this.print(`${late}\n`);
    this.paint();
    this.pump();
  }

  // ---------------------------------------------------------------- the keyboard

  input(data: string): void {
    this.queue.push(...(data.match(KEYS) ?? []));
    this.pump();
  }

  private pump(): void {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.queue.length) {
        if (this.busy) {
          const stop = this.queue.findIndex((k) => k === '\u0003' || k === '\u001e');
          if (stop < 0) return;
          this.stop();
          return;
        }
        const key = this.queue.shift()!;
        // CR LF is one Enter: the second half must not answer the next question, such as a password.
        const pair = key === '\n' && this.lastKey === '\r';
        const escape = this.lastKey === '\u001e' && key.toLowerCase() === 'x';
        this.lastKey = key;
        if (pair) continue;
        // Ctrl+Shift+6, then x: back to the device this telnet or SSH session was opened from.
        if (escape && !this.paged && this.leave()) continue;
        if (this.paged) this.more(key);
        else this.key(key);
      }
    } finally {
      this.pumping = false;
    }
  }

  private edit(line: string, at: number): void {
    this.line = line;
    this.at = Math.max(0, Math.min(line.length, at));
    this.repaint();
  }

  private key(k: string): void {
    const { line, at, shell } = this;
    switch (k) {
      case '\r':
      case '\n':
        return this.enter();
      case '\u007f':
      case '\b':
        return at > 0 ? this.edit(line.slice(0, at - 1) + line.slice(at), at - 1) : undefined;
      case '\u001b[3~':
      case '\u0004':
        return this.edit(line.slice(0, at) + line.slice(at + 1), at);
      case '\u001b[A':
      case '\u001bOA':
      case '\u0010':
        if (this.historyAt > 0 && !shell.masked) {
          const h = this.history[--this.historyAt] ?? '';
          this.edit(h, h.length);
        }
        return;
      case '\u001b[B':
      case '\u001bOB':
      case '\u000e':
        if (this.historyAt < this.history.length && !shell.masked) {
          const h = this.history[++this.historyAt] ?? '';
          this.edit(h, h.length);
        }
        return;
      case '\u001b[D':
      case '\u001bOD':
      case '\u0002':
        return this.edit(line, at - 1);
      case '\u001b[C':
      case '\u001bOC':
      case '\u0006':
        return this.edit(line, at + 1);
      case '\u001b[H':
      case '\u001bOH':
      case '\u001b[1~':
      case '\u0001':
        return this.edit(line, 0);
      case '\u001b[F':
      case '\u001bOF':
      case '\u001b[4~':
      case '\u0005':
        return this.edit(line, line.length);
      case '\u001bb':
        return this.edit(line, line.slice(0, at).search(/\S+\s*$/));
      case '\u001bf':
        return this.edit(line, at + (/^\s*\S+/.exec(line.slice(at))?.[0].length ?? 0));
      case '\u0017': {
        const cut = Math.max(0, line.slice(0, at).search(/\S+\s*$/));
        return this.edit(line.slice(0, cut) + line.slice(at), cut);
      }
      case '\u0015':
      case '\u0018':
        return this.edit(line.slice(at), 0);
      case '\u000b':
        return this.edit(line.slice(0, at), at);
      case '\u000c':
      case '\u0012':
        return this.repaint();
      case '\u0003':
      case '\u001a':
        return this.abandon(k === '\u001a');
      case '\t':
        return this.complete();
      case '?':
        if (shell.instantHelp) return this.help();
        break;
      default:
        break;
    }
    if (k < ' ' || k.startsWith('\u001b')) return;
    this.edit(line.slice(0, at) + k + line.slice(at), at + k.length);
  }

  /** Puts the telnet or SSH session in front aside; the device it came from shows its prompt again. */
  private leave(): boolean {
    const old = `${this.shell.prompt}${this.shell.masked ? '' : this.line}`;
    if (!this.shell.suspend?.()) return false;
    this.erase();
    this.print(`${old}\n\n`);
    this.line = '';
    this.at = 0;
    this.ready();
    return true;
  }

  /** Ctrl+C and Ctrl+Z: drop the line, and leave configuration mode like `end`. */
  private abandon(z: boolean): void {
    if (z && this.shell.composing) {
      // Ctrl+Z ends the text of `send` and the like, with what is on the line.
      this.line += '\u001a';
      return this.enter();
    }
    this.erase();
    this.print(`${this.shell.prompt}${this.shell.masked ? '' : this.line}${z ? '^Z' : '^C'}\n`);
    this.line = '';
    this.at = 0;
    if (this.shell.prompt.includes('(config')) {
      const out = this.shell.execute('end');
      if (out) this.print(`${out}\n`);
    }
    this.ready();
  }

  /** IOS shows help as soon as `?` is typed, without Enter. */
  private help(): void {
    const typed = this.line.slice(0, this.at);
    this.erase();
    this.print(`${this.shell.prompt}${typed}?\n`);
    const out = this.shell.execute(`${typed}?`);
    if (out) this.print(`${wrapHelp(out, this.term?.cols ?? 80)}\n\n`);
    this.paint();
  }

  /** Tab: finishes the keyword being typed, or reprints the line when it is ambiguous or unknown. */
  private complete(): void {
    if (this.shell.masked) return;
    const head = this.line.slice(0, this.at);
    const done = this.shell.complete?.(head);
    if (done === undefined) return;
    if (done !== head) return this.edit(done + this.line.slice(this.at), done.length);
    this.erase();
    this.print(`${this.shell.prompt}${this.line}\n`);
    this.paint();
  }
}

/** One session per shell: each device keeps its own screen, like separate console windows. */
export const sessions = new WeakMap<Shell, ConsoleSession>();

/** What was typed last on a console and what came back. */
export const consoleText = (shell: Shell | undefined, chars = 2500): string => (shell && sessions.get(shell)?.recent(chars)) ?? '';
