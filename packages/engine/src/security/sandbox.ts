import { utf8ToBytes } from '@noble/hashes/utils.js';
import type { Ipv4Address } from '../core/addressing';
import type { TcpPacket } from '../core/frames';
import { hex, sha } from './crypto';
import { detonate, type RunReport } from './detonate';

/**
 * File analysis. The firewall takes the files out of web and FTP traffic it can read, knows each by its SHA-256, and
 * sends one it has not seen to a sandbox. The sandbox takes a minute, then the verdict holds for every later copy.
 *
 * The sandbox opens the file on a virtual computer (detonate.ts) and scores what it does there. What is only written in
 * the file counts for little: a manual that names a dangerous command is not malware.
 */

export type SandboxMode = 'block' | 'hold' | 'monitor';
export type FileVerdict = 'malicious' | 'suspicious' | 'clean';

export const ANALYSIS_MS = 60_000;
const MAX_FILES = 200;

const EICAR = /EICAR-STANDARD-ANTIVIRUS-TEST-FILE/;
/** Words found in malware. On their own they only make a file worth a second look. */
const WORDS: [string, RegExp][] = [
  ['a command that deletes backups', /vssadmin\s+delete\s+shadows|wbadmin\s+delete/i],
  ['the name of a password stealer', /mimikatz|sekurlsa|lsass\.dmp/i],
  ['a ransom note', /(your|all) (\w+ )?files (have been|are) encrypted|encrypt-?files|\.locked\b/i],
  ['an encoded PowerShell command', /powershell(\.exe)?\s+.*-e(nc|ncodedcommand)?\s+[A-Za-z\d+/=]{16}/i],
  ['a place that starts programs', /CurrentVersion\\Run\b/i],
];
const WORD_SCORE = 20;
const MAX_WORD_SCORE = 40;

export interface SandboxFile {
  hash: string;
  name: string;
  size: number;
  since: number;
  /** Until this time the sandbox is busy with it. */
  ready: number;
  verdict?: FileVerdict;
  score: number;
  does: string[];
  report: RunReport;
  /** Who has a copy: it was let through before the verdict, or because it is only watched. */
  receivers: Set<Ipv4Address>;
  blocked: number;
}

export interface SeenFile {
  name: string;
  body: string;
}

const utf8Length = (text: string): number => utf8ToBytes(text).length;
const last = (path: string): string => path.split(/[?#]/)[0]!.split('/').filter(Boolean).at(-1) ?? 'file';

/** The file a segment carries, if it carries one. Web pages are not files. */
export function fileIn(p: TcpPacket, asked?: string): SeenFile | undefined {
  const { web } = p.data ?? {};
  if (web) return web.status === 200 && web.body && !web.contentType.startsWith('text/html') ? { name: last(asked ?? ''), body: web.body } : undefined;
  const t = p.transfer;
  return t?.protocol === 'ftp' && t.data ? { name: last(t.file), body: t.data } : undefined;
}

function judge(file: SeenFile): Pick<SandboxFile, 'score' | 'does' | 'report'> {
  const report = detonate(file.name, file.body);
  const words = WORDS.filter(([, re]) => re.test(file.body)).map(([what]) => `Contains ${what}`);
  const test = EICAR.test(file.body);
  const score = report.findings.reduce((n, f) => n + f.score, test ? 100 : 0) + Math.min(MAX_WORD_SCORE, words.length * WORD_SCORE);
  return { score: Math.min(100, score), does: [...(test ? ['Is the EICAR antivirus test file'] : []), ...report.findings.map((f) => f.does), ...words], report };
}

export class Sandbox {
  mode?: SandboxMode;
  /** By SHA-256, oldest first. */
  readonly files = new Map<string, SandboxFile>();

  constructor(private readonly host: { now(): number; log(line: string): void }) {}

  /** Whether the file has to be stopped, and why. With `dry` nothing is remembered. */
  check(file: SeenFile, src: Ipv4Address, to: Ipv4Address, dry: boolean): string | undefined {
    if (!this.mode) return undefined;
    this.finish();
    const hash = hex(sha(file.body));
    let f = this.files.get(hash);
    if (!f) {
      if (dry) return this.mode === 'hold' ? 'Unknown file, held until the sandbox has a verdict' : undefined;
      if (this.files.size >= MAX_FILES) this.files.delete(this.files.keys().next().value!);
      const now = this.host.now();
      this.files.set(hash, (f = { hash, name: file.name, size: utf8Length(file.body), since: now, ready: now + ANALYSIS_MS, ...judge(file), receivers: new Set(), blocked: 0 }));
      this.host.log(`%FW-6-430004: File ${f.name} (SHA-256 ${hash.slice(0, 16)}...) from ${src} to ${to} sent to the sandbox`);
    }
    const why = f.verdict === 'malicious' ? `Malware ${f.name}` : f.verdict === undefined && this.mode === 'hold' ? `Unknown file ${f.name}, held until the sandbox has a verdict` : undefined;
    const stop = why !== undefined && this.mode !== 'monitor';
    if (dry) return stop ? why : undefined;
    if (f.verdict === 'malicious') this.host.log(`%FW-2-430005: Malware ${f.name} (SHA-256 ${hash.slice(0, 16)}...) from ${src} to ${to}${stop ? ' (blocked)' : ''}`);
    if (stop) f.blocked++;
    else f.receivers.add(to);
    return stop ? why : undefined;
  }

  /** Gives the verdicts whose time has come, and names who already has a file that turns out to be bad. */
  finish(): void {
    const now = this.host.now();
    for (const f of this.files.values()) {
      if (f.verdict || f.ready > now) continue;
      f.verdict = f.score >= 70 ? 'malicious' : f.score >= 30 ? 'suspicious' : 'clean';
      this.host.log(`%FW-${f.verdict === 'malicious' ? 2 : f.verdict === 'suspicious' ? 4 : 6}-430006: Sandbox verdict for ${f.name}: ${f.verdict} (score ${f.score})`);
      if (f.verdict === 'malicious' && f.receivers.size) this.host.log(`%FW-1-430007: ${f.name} was let through before the verdict. Check ${[...f.receivers].join(', ')}`);
    }
  }
}
