import type { Device } from '../devices/device';
import { IosDevice } from '../devices/ios-device';
import type { ConnectResult, IpDevice } from '../devices/ip-device';
import type { Tcb } from '../core/tcp';
import type { ShellJob } from './job';
import type { Transport } from '../services/management';
import type { VtySession } from '../services/terminals';

/** Anything a terminal can drive: the IOS CLI, the PC command prompt, or a login prompt. */
export interface Shell {
  readonly prompt: string;
  /** True while the shell waits for a password, so the terminal does not echo keystrokes. */
  readonly masked?: boolean;
  /** True when `?` shows help at once (an IOS prompt, not a login prompt or a PC). */
  readonly instantHelp?: boolean;
  /** Set when a remote session ends with `exit`, so the shell that opened it takes over again. */
  readonly closed?: boolean;
  /** Which command history the arrow keys walk through; an IOS shell keeps two. */
  readonly historyGroup?: string;
  /** Lines per screen before `--More--` (`terminal length`). 0 or unset: output is not paged. */
  readonly pageLength?: number;
  execute(line: string): string;
  /** Runs a line for a terminal that can print output as it arrives (`ping`, `traceroute`). */
  start?(line: string): ShellJob;
  /**
   * Tab: the line with its last word completed. Returns the line unchanged when the word is
   * ambiguous or unknown (IOS reprints it), or undefined when this shell has no completion.
   */
  complete?(line: string): string | undefined;
  /** Where a line that was refused here would have been taken. */
  elsewhere?(line: string): 'do' | 'exec' | 'enable' | 'no-do' | 'config' | 'config-if' | 'config-line' | 'config-router' | undefined;
  /** Output that arrived on its own since the last command (a device reload, a remote session closing). */
  drain?(): string;
  /** The terminal's Break key (Ctrl+Break). */
  sendBreak?(): string;
  /** Ctrl+Shift+6, then x: back to the device the session was opened from, which stays connected. False when there is none. */
  suspend?(): boolean;
  /** True while lines of text are being taken down, up to Ctrl+Z (`send`). */
  readonly composing?: boolean;
  /** The device ends this session, or the terminal is gone. */
  hangUp?(text?: string): void;
  /** Prints a line on this terminal the next time it is looked at. */
  tell?(text: string): void;
  /** The hosts this session has connections to. */
  hosts?(): string[];
}

/** Lets a console, and those opened from it, run EXEC commands in configuration mode without `do`. */
export function takesExecEverywhere<S extends Shell>(shell: S): S {
  const { io } = shell as { io?: Interaction };
  if (io) io.direct = true;
  return shell;
}

/** A question the shell is waiting on, such as `Password:`. The next line typed is the answer. */
export interface Pending {
  prompt: string;
  masked?: boolean;
  /** Keep leading spaces (lines of a file being typed in). */
  raw?: boolean;
  /** Lines of text up to Ctrl+Z. */
  compose?: boolean;
  answer(line: string): string;
}

/** Which VTY line a session is on and where it comes from. */
export interface VtyPlace {
  vty: number;
  from: string;
}

/** Opens the CLI of the device logged into, at user EXEC or (privilege 15) privileged EXEC. */
export type OpenSession = (device: IosDevice, privilege: number, user?: string, place?: VtyPlace) => Shell;

/** A telnet or SSH session this terminal opened. */
export interface RemoteSession {
  shell: Shell;
  host: string;
  protocol?: Transport;
  /** AAA accounting stop, and the VTY line is free again. */
  onClose?: () => void;
  link?: SessionLink;
  /** Its line on the far device. */
  vty?: VtySession;
}

/**
 * The TCP connection under a Telnet or SSH session. Every line typed travels to the server as a
 * data segment and the output comes back the same way, so a capture shows a Telnet session (and
 * its password) in clear text and an SSH session as encrypted records. The session itself does
 * not depend on the segments arriving.
 */
export class SessionLink {
  constructor(
    readonly client: IpDevice,
    readonly conn: ConnectResult,
    readonly app: 'telnet' | 'ssh',
  ) {}

  /** The server's side of the connection. */
  private server(): { device: IosDevice; tcb: Tcb } | undefined {
    const c = this.conn.conn;
    const device = c && deviceAt(this.client, c.remote);
    const tcb = c && device?.tcp.find(c.remote, c.remotePort, c.local, c.localPort);
    return device && tcb ? { device, tcb } : undefined;
  }

  /** Keystrokes from the client (a line and its Enter). */
  typed(text: string): void {
    this.client.tcpSend(this.conn, { app: this.app, text: `${text}\r\n` });
    this.client.network?.run();
  }

  /** Output (and the next prompt) from the server. */
  printed(text: string): void {
    const s = this.server();
    if (!s || !text) return;
    s.device.tcpSend(s.tcb, { app: this.app, text });
    this.client.network?.run();
  }

  /** The server ends the session (`exit`): it sends the first FIN. */
  closeFromServer(): void {
    const s = this.server();
    if (s) s.device.tcpClose(s.tcb);
    else this.client.tcpClose(this.conn);
    // The server may be gone (reloaded): drop whatever the client still holds.
    const c = this.conn.conn;
    if (c && this.client.tcp.find(c.local, c.localPort, c.remote, c.remotePort)) this.client.tcp.forget(c);
  }
}

/**
 * What a shell is in the middle of: a question it asked, or a telnet/SSH session it opened. While
 * either is active, every line typed goes here instead of to the shell itself.
 */
export class Interaction {
  pending?: Pending;
  /** The telnet or SSH session in front; `onClose` runs when it ends. */
  remote?: RemoteSession;
  /** Every session this terminal has open, by connection number (from 1); the suspended ones too. */
  readonly connections: RemoteSession[] = [];
  /** The connection under a login that has not finished yet. */
  link?: SessionLink;
  /** `session-timeout` of the line this terminal is on, in milliseconds; 0 is never. */
  idleLimit: () => number = () => 0;
  /**
   * Configuration mode takes `show`, `ping` and the like without `do`, as NX-OS and the ASA do. IOS and
   * IOS XE refuse them, so this is off unless a console asks for it (`takesExecEverywhere`); the
   * sessions opened from there follow.
   */
  direct = false;

  get active(): boolean {
    return this.pending !== undefined || this.remote !== undefined;
  }

  get prompt(): string | undefined {
    return this.remote ? this.remote.shell.prompt : this.pending?.prompt;
  }

  get masked(): boolean {
    return this.remote ? Boolean(this.remote.shell.masked) : Boolean(this.pending?.masked);
  }

  get instantHelp(): boolean {
    return this.remote ? Boolean(this.remote.shell.instantHelp) : !this.pending;
  }

  /** A session on another device pages by that session's own `terminal length`. */
  get pageLength(): number | undefined {
    return this.remote ? (this.remote.shell.pageLength ?? 0) : undefined;
  }

  /** Tab inside a telnet or SSH session goes to the far end; a password prompt completes nothing. */
  complete(line: string): string | undefined {
    return this.remote ? this.remote.shell.complete?.(line) : undefined;
  }

  ask(prompt: string, answer: (line: string) => string, masked = false, raw = false, compose = false): void {
    this.pending = { prompt, masked, raw, compose, answer };
  }

  /** Puts a session in front; it keeps its connection number until it ends. */
  open(session: RemoteSession): void {
    if (this.direct) takesExecEverywhere(session.shell);
    this.remote = session;
    this.connections.push(session);
  }

  /** Ends a session: the far end closes the connection. */
  private end(session: RemoteSession | undefined): void {
    if (!session) return;
    session.onClose?.();
    session.link?.closeFromServer();
    const at = this.connections.indexOf(session);
    if (at >= 0) this.connections.splice(at, 1);
    if (this.remote === session) this.remote = undefined;
  }

  /** The sessions behind this terminal that are not in front. */
  get suspended(): RemoteSession[] {
    return this.connections.filter((c) => c !== this.remote);
  }

  /** Ctrl+Shift+6, then x. */
  suspend(): boolean {
    if (!this.remote) return false;
    this.remote = undefined;
    return true;
  }

  /** Puts a suspended session in front again. */
  resume(session: RemoteSession): void {
    const at = this.connections.indexOf(session);
    if (at < 0) return;
    this.remote = session;
  }

  /** Ends one session from this side. */
  disconnect(session: RemoteSession): void {
    session.shell.hangUp?.();
    this.end(session);
  }

  /** This terminal is gone, and with it every session it opened. */
  hangUp(): void {
    for (const c of [...this.connections]) this.disconnect(c);
    this.pending = undefined;
    this.link?.closeFromServer();
    this.link = undefined;
  }

  /** What happened to the sessions on their own: the far end reloaded, cleared the line or gave up waiting. */
  drain(): string {
    const out: string[] = [];
    for (const c of this.suspended) {
      if (!c.shell.closed) continue;
      this.end(c);
      out.push(`[Connection to ${c.host} closed by foreign host]`);
    }
    const front = this.remote;
    if (!front) return out.join('\n');
    const { shell, host, vty, link } = front;
    const inner = shell.drain?.() ?? '';
    if (inner) out.push(inner);
    if (shell.closed) {
      this.end(front);
      out.push(`[Connection to ${host} closed by foreign host]`);
    } else {
      const limit = this.idleLimit();
      if (limit && vty && (link?.client.network?.scheduler.now ?? 0) - vty.lastInput >= limit) {
        this.disconnect(front);
        out.push(`[Connection to ${host} idle too long; timed out]`);
      }
    }
    return out.join('\n');
  }

  execute(line: string): string {
    // It ended while nobody looked: the line typed is lost with it.
    if (this.remote?.shell.closed) return this.drain();
    if (this.remote) {
      const front = this.remote;
      const { shell, host, link, vty } = front;
      if (vty) vty.lastInput = link?.client.network?.scheduler.now ?? vty.lastInput;
      link?.typed(line);
      const out = shell.execute(line);
      if (!shell.closed) {
        link?.printed(`${out ? `${out}\r\n` : ''}${shell.prompt}`);
        return out;
      }
      link?.printed(out);
      this.end(front);
      return [out, `\n[Connection to ${host} closed by foreign host]`].filter(Boolean).join('\n');
    }
    const p = this.pending!;
    this.pending = undefined;
    const link = this.link;
    link?.typed(line);
    const out = p.answer(p.raw ? line.replace(/\r$/, '') : line.trim());
    if (link && this.link === link) {
      // Still logging in: the server's answer and its next prompt.
      if (!this.pending && !this.remote) {
        this.link = undefined;
        link.printed(out);
        link.closeFromServer();
      } else link.printed(`${out ? `${out}\r\n` : ''}${this.prompt ?? ''}`);
    }
    return out;
  }
}

/** The router or switch that owns `ip`, if any. */
export function deviceAt(from: Device, ip: string): IosDevice | undefined {
  return [...(from.network?.devices.values() ?? [])].find((d): d is IosDevice => d instanceof IosDevice && d.answersTo(ip));
}

/**
 * The login after a telnet or SSH connection opened: asks for a username and password as the far
 * end's VTY lines demand, then hands every further line to a session on that device. Returns the
 * text to print now; the prompts follow through `io`.
 */
export function beginLogin(io: Interaction, from: IpDevice, host: string, protocol: Transport, username: string | undefined, open: OpenSession, conn?: ConnectResult): string {
  // Telnet prints the login exchange a couple of lines below "Open"; SSH goes straight to the prompt.
  const lead = protocol === 'telnet' ? '\n\n' : '';
  const target = deviceAt(from, host);
  const closed = `\n[Connection to ${host} closed by foreign host]`;
  const link = conn?.conn ? new SessionLink(from, conn, protocol) : undefined;
  // The session is over before it started: the server says why and closes the connection.
  const refuse = (text: string): string => {
    link?.printed(text);
    link?.closeFromServer();
    return text;
  };
  if (!target) return refuse(`${lead}${closed.trimStart()}`);
  const mgmt = target.mgmt;
  if (target.loginGuard.blocks(target.network?.scheduler.now ?? 0, (acl) => target.lets(acl, conn?.conn?.local ?? '0.0.0.0'))) return refuse(`${lead}% Connection refused by remote host`);
  const trace = (line: string) => protocol === 'ssh' && target.debug.event('ip ssh', line);
  trace('SSH0: starting SSH control process\nSSH0: sent protocol version id SSH-2.0-Cisco-1.25\nSSH0: protocol version id is - SSH-2.0-Cisco-1.25');
  const finish = (user: string | undefined, password: string | undefined): string => {
    const result = target.login('vty', protocol, user, password, conn?.conn?.local);
    trace(`SSH2 0: Using method = password\n${result.ok ? `SSH2 0: authentication successful for ${user ?? ''}` : `SSH2 0: password authentication failed for ${user ?? ''}`}`);
    const logins = target.extras.loginLog;
    const where = `[user: ${user ?? ''}] [Source: ${conn?.conn?.local ?? 'UNKNOWN'}] [localport: ${protocol === 'ssh' ? 22 : 23}]`;
    if (result.ok && logins.success) target.log.push(`%SEC_LOGIN-5-LOGIN_SUCCESS: Login Success ${where} at ${target.ntp.format(target.ntp.time)}`);
    if (!result.ok && logins.failure) target.log.push(`%SEC_LOGIN-4-LOGIN_FAILED: Login failed ${where} [Reason: Login Authentication Failed] at ${target.ntp.format(target.ntp.time)}`);
    if (!result.ok) return `${result.reason}\n${closed}`;
    const lines = target.terminals;
    const vty = lines.free(mgmt.vtyLast) ?? mgmt.vtyLast;
    const source = conn?.conn?.local ?? 'unknown';
    const shell = open(target, result.privilege, user, { vty, from: source });
    const clock = target.network?.scheduler.now ?? 0;
    let over = false;
    const onClose = () => {
      if (over) return;
      over = true;
      lines.remove(place);
      trace('SSH0: Session terminated normally');
      if (target.aaa.newModel) target.aaa.account('stop', user);
    };
    const hangUp = (text?: string) => {
      shell.hangUp?.(text);
      onClose();
    };
    const place: VtySession = { vty, user, from: source, protocol, since: clock, lastInput: clock, hangUp, tell: (text) => shell.tell?.(text), hosts: () => shell.hosts?.() ?? [] };
    lines.add(place);
    io.open({ shell, host, protocol, onClose, link, vty: place });
    io.link = undefined;
    const auto = (user !== undefined ? mgmt.users.get(user)?.autocommand : undefined) ?? target.setting('line vty', 'autocommand');
    if (auto && result.ok) {
      const out = shell.execute(auto);
      io.connections.pop();
      io.remote = undefined;
      link?.closeFromServer();
      onClose();
      return `${out}${closed}`;
    }
    return '';
  };
  const steps = target.loginPrompts('vty', protocol);
  const lineOnly = !target.aaa.newModel && mgmt.vty.login === 'line';
  if (protocol === 'telnet' && lineOnly && mgmt.vty.password === undefined) return refuse(`${lead}Password required, but none set\n${closed}`);
  /** SSH asks again after a wrong or empty password, three times in all unless `ip ssh authentication-retries` says otherwise. */
  const tries = protocol === 'ssh' ? Math.max(1, Number(target.setting('', 'ip ssh authentication-retries') ?? 3)) : 1;
  const askPassword = (user: string | undefined, left = tries): void =>
    io.ask(
      'Password: ',
      (pw) => {
        const out = finish(user, pw);
        const blocked = () => target.loginGuard.blocks(target.network?.scheduler.now ?? 0, (acl) => target.lets(acl, conn?.conn?.local ?? '0.0.0.0'));
        if (left <= 1 || !out.endsWith(closed) || !out.startsWith('% Authentication failed') || blocked()) return out;
        askPassword(user, left - 1);
        return out.slice(0, -closed.length).trimEnd();
      },
      true,
    );
  if (!steps.length) {
    const out = finish(username, undefined);
    if (!io.remote) return refuse(`${lead}${out}`);
    io.remote.link?.printed(io.remote.shell.prompt);
    return `${lead}${out}`;
  }
  io.link = link;
  if (steps[0] === 'username') {
    io.ask('Username: ', (user) => {
      askPassword(user);
      return '';
    });
  } else askPassword(username);
  const banner = protocol === 'telnet' ? `${lead}User Access Verification\n` : '';
  link?.printed(`${banner}\r\n${io.prompt ?? ''}`);
  return banner;
}

/** Parses `ssh -l <user> [-v 2] <ip>`. */
export function parseSsh(args: string[]): { user?: string; host?: string } {
  let user: string | undefined;
  let host: string | undefined;
  for (let k = 0; k < args.length; k++) {
    const a = args[k]!;
    if (a === '-l') user = args[++k];
    else if (a === '-v' || a === '-p' || a === '-c' || a === '-m') k++;
    else host = a;
  }
  return { user, host };
}
