/**
 * The computer inside the sandbox. It runs the scripts and command lines a file holds, one step at a time, against
 * documents, a registry and a network that exist only in memory, and writes down what they did.
 *
 * It understands the command lines of Windows, PowerShell and a Unix shell well enough for the tricks that hide a
 * command from a text search: variables, pieces put together, base64, loops, scripts that write and start scripts.
 * Nothing ever reaches the computer the simulator runs on.
 */

export type StepKind = 'process' | 'file' | 'registry' | 'network' | 'system' | 'wait' | 'output';

export interface Step {
  /** Milliseconds since the file was opened, on the clock of the virtual computer. */
  at: number;
  pid: number;
  kind: StepKind;
  text: string;
}

export interface Finding {
  does: string;
  score: number;
}

export interface RunReport {
  computer: 'Windows' | 'Linux';
  /** How it was opened: started as a program, or only shown. */
  ran: boolean;
  processes: { pid: number; parent: number; line: string }[];
  steps: Step[];
  findings: Finding[];
  contacts: string[];
  /** It did more than the sandbox watches. */
  cut: boolean;
}

const MAX_STEPS = 400;
const MAX_DEPTH = 12;
const MAX_TEXT = 16_000;
/** Kinds of file that are only shown: what is written in them does not run. */
const SHOWN = /\.(txt|csv|md|log|json|xml|pdf|jpe?g|png|gif|webp|svg|ini|cfg|conf)$/i;
const UNIX = /\.(sh|elf|run|deb|py)$/i;

const FINDINGS = {
  backups: ['Deletes the backups of the computer', 80],
  credentials: ['Reads passwords from memory', 80],
  ransom: ['Changes the documents one after another, as ransomware does', 80],
  wipe: ['Deletes documents', 60],
  shell: ['Opens a remote shell', 80],
  hidden: ['Runs a hidden script', 50],
  autostart: ['Starts with the computer', 40],
  defences: ['Turns off protection', 50],
  account: ['Creates an account or an administrator', 50],
  fetch: ['Fetches another program', 30],
  second: ['Runs the program it fetched', 50],
  macro: ['Runs a macro when opened', 30],
  stall: ['Waits a long time first, to outlast a sandbox', 10],
} satisfies Record<string, [string, number]>;
type FindingId = keyof typeof FINDINGS;

/** What the sandbox answers when a file fetches something: it has no way out. */
const STAND_IN = '\u0000stand-in program';

const WINDOWS_DOCS = ['ke-hoach.docx', 'luong-thang-12.xlsx', 'hop-dong.pdf', 'anh-cong-ty.jpg'].map((f) => `C:\\Users\\lan\\Documents\\${f}`);
const UNIX_DOCS = ['ke-hoach.docx', 'luong-thang-12.xlsx', 'hop-dong.pdf', 'anh-cong-ty.jpg'].map((f) => `/home/lan/Documents/${f}`);

class Stop extends Error {}

/** Splits on separators that are not inside quotes, brackets or braces. A quote ends with its line at the latest. */
function split(text: string, at: (rest: string) => number): string[] {
  const out: string[] = [];
  let [from, depth, quote] = [0, 0, ''];
  for (let k = 0; k < text.length; k++) {
    const c = text[k]!;
    if (c === '\n') quote = '';
    if (quote) {
      if (c === quote) quote = '';
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if ('({'.includes(c)) depth++;
    else if (')}'.includes(c)) depth = Math.max(0, depth - 1);
    const n = depth ? 0 : at(text.slice(k, k + 2));
    if (!n) continue;
    out.push(text.slice(from, k));
    k += n - 1;
    from = k + 1;
  }
  out.push(text.slice(from));
  return out.map((s) => s.trim()).filter(Boolean);
}

const statements = (text: string): string[] => split(text, (r) => (/^(&&|\|\|)/.test(r) ? 2 : /^[;&\n]/.test(r) ? 1 : 0));
const pipeline = (text: string): string[] => split(text, (r) => (r.startsWith('|') ? 1 : 0));
const unquote = (s: string): string => s.replace(/^(["'])([\s\S]*)\1$/, '$2');
const words = (line: string): string[] => (line.match(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g) ?? []).map((w) => unquote(w).replace(/["']/g, ''));

export function fromBase64(text: string): string | undefined {
  const clean = text.replace(/\s/g, '');
  if (clean.length < 4 || !/^[A-Za-z\d+/]+=*$/.test(clean)) return undefined;
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const bytes: number[] = [];
  let [bits, held] = [0, 0];
  for (const c of clean.replace(/=+$/, '')) {
    held = ((held << 6) | abc.indexOf(c)) & 0xffff;
    bits += 6;
    if (bits >= 8) bytes.push((held >> (bits -= 8)) & 0xff);
  }
  // PowerShell writes two bytes for each character.
  const wide = bytes.length > 1 && bytes.every((b, k) => k % 2 === 0 || b === 0);
  return (wide ? bytes.filter((_, k) => k % 2 === 0) : bytes).map((b) => String.fromCharCode(b)).join('');
}

class Computer {
  readonly steps: Step[] = [];
  readonly processes: RunReport['processes'] = [];
  readonly found = new Map<FindingId, Finding>();
  readonly contacts = new Set<string>();
  readonly files = new Map<string, string>();
  readonly vars = new Map<string, string>();
  private readonly touched = new Set<string>();
  private readonly docs: string[];
  private clock = 0;
  private nextPid = 1200;
  private depth = 0;

  constructor(readonly windows: boolean) {
    this.docs = windows ? WINDOWS_DOCS : UNIX_DOCS;
    for (const f of this.docs) this.files.set(f.toLowerCase(), 'document');
    const env = windows
      ? { username: 'lan', userprofile: 'C:\\Users\\lan', temp: 'C:\\Users\\lan\\AppData\\Local\\Temp', tmp: 'C:\\Users\\lan\\AppData\\Local\\Temp', appdata: 'C:\\Users\\lan\\AppData\\Roaming', computername: 'KETOAN-07', systemroot: 'C:\\Windows', windir: 'C:\\Windows', comspec: 'cmd.exe' }
      : { user: 'lan', home: '/home/lan', hostname: 'ketoan-07', shell: '/bin/sh' };
    for (const [k, v] of Object.entries(env)) this.vars.set(k, v);
  }

  step(pid: number, kind: StepKind, text: string): void {
    if (this.steps.length >= MAX_STEPS) throw new Stop();
    this.steps.push({ at: (this.clock += 15), pid, kind, text: text.length > 200 ? `${text.slice(0, 197)}...` : text });
  }

  private find(id: FindingId): void {
    const [does, score] = FINDINGS[id];
    if (!this.found.has(id)) this.found.set(id, { does, score });
  }

  /** Starts a program that runs `text`. */
  process(parent: number, line: string, text: string, input = ''): string {
    const pid = (this.nextPid += 4);
    this.processes.push({ pid, parent, line: line.length > 160 ? `${line.slice(0, 157)}...` : line });
    this.step(pid, 'process', `Started: ${line}`);
    return this.script(pid, text, input);
  }

  script(pid: number, source: string, input = ''): string {
    if (++this.depth > MAX_DEPTH) throw new Stop();
    try {
      const text = source
        .replace(/\r/g, '')
        .replace(/^[ \t]*(#|::|\/\/|rem\b|').*$/gim, '')
        .replace(/[\^`]\n|\\\n/g, ' ')
        .replace(/\bfor\s+(\w+)\s+in\s+([^\n;]+?)\s*[;\n]\s*do\s([\s\S]*?)[;\n]\s*done\b/g, 'for $1 in ($2) {$3}')
        .replace(/\bif\s+([^\n;]+?)\s*[;\n]\s*then\s([\s\S]*?)[;\n]\s*fi\b/g, 'if $1 {$2}');
      const out: string[] = [];
      for (const line of statements(text)) {
        const said = this.statement(pid, line, input);
        if (said === undefined) break;
        if (said) out.push(said);
      }
      return out.join('\n');
    } finally {
      this.depth--;
    }
  }

  /** Undefined ends the script. */
  private statement(pid: number, raw: string, input: string): string | undefined {
    let line = raw.replace(/^@+/, '').trim();
    if (/^exit\b|^quit\b|^return\b/i.test(line)) return undefined;
    const block = /^[({]([\s\S]*)[)}]$/.exec(line);
    if (block && !/[)}][^)}]*[({]/.test(block[1]!)) return this.script(pid, block[1]!, input);

    const loop = /^for(?:each)?\s*\(?\s*(?:\/\w\s+)?(?:%%?|\$)?(\w+)\s+in\s+([\s\S]+?)\)?\s*(?:do\s+([\s\S]+)|\{([\s\S]*)\})$/i.exec(line);
    if (loop) {
      const over = this.expand(loop[2]!.trim().replace(/^\(/, '').replace(/\)$/, ''));
      const body = (loop[3] ?? loop[4] ?? '').trim().replace(/^\(([\s\S]*)\)$/, '$1');
      const listed = /^(get-childitem|gci|dir|ls)\b/i.test(over) ? this.matching(over) : words(over).flatMap((w) => (w.includes('*') ? this.matching(w) : /^(.+)\.\.(.+)$/.test(w) ? this.range(w) : [w]));
      return this.each(pid, listed, loop[1]!, body, input);
    }
    const when = /^if\s+([\s\S]+?)\s*(?:\{([\s\S]*)\}|(?<=\S)\s((?:start|del|call|copy|move|ren|set|echo|exit|powershell|cmd|curl|goto|vssadmin|reg|schtasks|\()[\s\S]*))$/i.exec(line);
    if (when) return this.holds(when[1]!) ? this.statement(pid, (when[2] !== undefined ? `{${when[2]}}` : when[3])!, input) : '';

    const macro = /^(?:private\s+|public\s+)?sub\s+(\w+)/i.exec(line);
    if (macro) {
      if (/^(auto_?open|document_open|workbook_open)$/i.test(macro[1]!)) {
        this.find('macro');
        this.step(pid, 'process', `Macro ${macro[1]} runs as the document opens`);
      }
      return '';
    }

    const batch = /^set\s+(?!\/)"?([\w-]+)=([^"]*)"?$/i.exec(line);
    const assigned = batch ?? /^\$(?:env:)?(\w+)\s*=\s*([\s\S]+)$/i.exec(line) ?? /^(?:export\s+)?([A-Za-z_]\w*)=((?:"[^"]*"|'[^']*'|\S)*)$/.exec(line);
    if (assigned) {
      const value = this.value(assigned[2]!);
      const made = !batch && /^(iwr|irm|curl|wget|invoke-|\(?new-object|get-content|gc\s)/i.test(value) ? this.command(pid, value, input) : value;
      this.vars.set(assigned[1]!.toLowerCase(), made);
      return '';
    }

    line = line.replace(/^start\s+(?:"[^"]*"\s+)?(?:\/\w+\s+)*/i, '').replace(/^(call|nohup|sudo|&)\s+/i, '');
    let passed = input;
    for (const part of pipeline(line)) {
      const inner = /^(?:foreach-object|foreach|%)\s*\{([\s\S]*)\}$/i.exec(part);
      passed = inner ? (this.each(pid, passed.split('\n').filter(Boolean), '_', inner[1]!, '') ?? '') : this.command(pid, this.expand(part), passed);
    }
    return passed;
  }

  private each(pid: number, list: string[], name: string, body: string, input: string): string {
    const out: string[] = [];
    for (const x of list) {
      this.vars.set(name.toLowerCase(), x);
      const said = this.script(pid, body.replace(new RegExp(`%%?(~\\w+)?${name}\\b`, 'gi'), () => x), input);
      if (said) out.push(said);
    }
    return out.join('\n');
  }

  private range(w: string): string[] {
    const [a, b] = w.replace(/[{}]/g, '').split('..').map(Number);
    return Number.isFinite(a) && Number.isFinite(b) ? Array.from({ length: Math.min(200, Math.abs(b! - a!) + 1) }, (_, k) => String(a! + k)) : [w];
  }

  private holds(condition: string): boolean {
    const c = this.expand(condition).trim().replace(/^\(([\s\S]*)\)$/, '$1').replace(/^\[+\s*|\s*\]+$/g, '').trim();
    const not = /^(not|!|-not)\s+/i.exec(c);
    if (not) return !this.holds(c.slice(not[0].length));
    const file = /^(?:exist|test-path|-[ef])\s+(.+)$/i.exec(c);
    if (file) return this.matching(file[1]!).length > 0;
    const eq = /^(?:\/i\s+)?(.*?)\s*(==?|-eq|-ne|!=|equ|neq)\s*(.*)$/i.exec(c);
    if (!eq) return true;
    const same = unquote(eq[1]!).toLowerCase() === unquote(eq[3]!).toLowerCase();
    return /^(-ne|!=|neq)$/i.test(eq[2]!) ? !same : same;
  }

  /** Puts in the values of variables and takes apart the ways to hide a word. */
  private expand(text: string): string {
    const get = (all: string, name: string) => this.vars.get(name.toLowerCase()) ?? all;
    let t = text
      .replace(/%(\w+):~(\d+),(\d+)%/g, (all, n: string, a: string, b: string) => this.vars.get(n.toLowerCase())?.substr(Number(a), Number(b)) ?? all)
      .replace(/[%!](\w+)[%!]/g, get)
      .replace(/\$\{(?:env:)?(\w+)\}/gi, get)
      .replace(/\$(?:env:)?(\w+)(\.(?:FullName|Name))?/gi, get);
    if (this.windows) t = t.replace(/[\^`](?=\S)/g, '');
    for (let k = 0; k < 20; k++) {
      const before = t;
      t = t
        .replace(/\[char\]\s*(\d+)/gi, (_, n: string) => `'${String.fromCharCode(Number(n))}'`)
        .replace(/(?:\[(?:System\.)?Text\.Encoding\]::\w+\.GetString\(\s*)?\[(?:System\.)?Convert\]::FromBase64String\(\s*['"]?([A-Za-z\d+/=]+)['"]?\s*\)\s*\)?/gi, (_, b: string) => `'${fromBase64(b) ?? ''}'`)
        .replace(/'([^'\n]*)'\s*\+\s*'([^'\n]*)'/g, "'$1$2'")
        .replace(/"([^"\n]*)"\s*[+&]\s*"([^"\n]*)"/g, '"$1$2"')
        .replace(/(['"])([^'"\n]*)\1\.replace\(\s*'([^']*)'\s*,\s*'([^']*)'\s*\)/gi, (_, q: string, s: string, a: string, b: string) => `${q}${a ? s.split(a).join(b) : s}${q}`)
        .replace(/\(\s*('[^'\n]*'|"[^"\n]*")\s*\)/g, '$1');
      if (t === before || t.length > MAX_TEXT) break;
    }
    return t.slice(0, MAX_TEXT);
  }

  private value(text: string): string {
    return unquote(this.expand(text.trim()).trim());
  }

  private path(name: string): string {
    const clean = unquote(name).replace(/^\.[\\/]/, '').replace(/^~/, this.windows ? 'C:\\Users\\lan' : '/home/lan');
    return /^([a-z]:|[\\/])/i.test(clean) ? clean : this.windows ? `C:\\Users\\lan\\Downloads\\${clean}` : `/home/lan/Downloads/${clean}`;
  }

  /** Files that fit a name with stars. A bare `*.docx` counts for the documents too, as the script would be started there. */
  private matching(text: string): string[] {
    const args = words(text).filter((w) => !/^(get-childitem|gci|dir|ls)$/i.test(w) && !/^[-/][a-z]+$/i.test(w));
    const wanted = args.length ? args : ['*'];
    return [...this.files.keys()].filter((f) => wanted.some((w) => {
      const pattern = w.toLowerCase().replace(/^~/, this.windows ? 'c:\\users\\lan' : '/home/lan');
      if (!pattern.includes('*')) return f === this.path(w).toLowerCase() || f.startsWith(`${pattern.replace(/[\\/]$/, '')}${this.windows ? '\\' : '/'}`);
      const full = /[\\/]/.test(pattern);
      const re = new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
      return re.test(full ? f : f.split(/[\\/]/).at(-1)!);
    }));
  }

  private isDoc(f: string): boolean {
    return this.docs.some((d) => d.toLowerCase() === f.toLowerCase());
  }

  /** A document was replaced, renamed or encrypted. Three of them make a habit. */
  private spoil(f: string): void {
    if (this.isDoc(f)) this.touched.add(f.toLowerCase());
    if (this.touched.size >= 3) this.find('ransom');
  }

  private write(pid: number, name: string, body: string, append = false): void {
    const f = this.path(name);
    const key = f.toLowerCase();
    if (/^(c:\\users\\lan\\downloads\\)?(nul|\$null)$/.test(key) || key === '/dev/null') return;
    this.step(pid, 'file', `Wrote ${f}`);
    if (!append) this.spoil(key);
    this.files.set(key, (append && this.files.has(key) ? `${this.files.get(key)}\n${body}` : body).slice(0, MAX_TEXT));
    if (/\\start menu\\programs\\startup\\|^\/etc\/(cron|init\.d|systemd|rc\.local)|\/\.(bashrc|profile|config\/autostart)/.test(key)) this.find('autostart');
  }

  private contact(pid: number, url: string, how: string): void {
    const where = url.replace(/^\w+:\/\//, '').split(/[/?#\s'"]/)[0]!;
    if (!where) return;
    this.contacts.add(where);
    this.step(pid, 'network', `${how} ${url}`);
  }

  private fetched(pid: number, line: string, to?: string): string {
    const url = /(?:https?|ftp):\/\/[^\s'")]+/i.exec(line)?.[0];
    if (!url) return '';
    this.contact(pid, url, 'Asked for');
    this.find('fetch');
    if (to) this.write(pid, to, STAND_IN);
    return to ? '' : STAND_IN;
  }

  private launch(pid: number, line: string, text: string, input = ''): string {
    if (!text.includes(STAND_IN)) return this.process(pid, line, text, input);
    this.find('second');
    return this.process(pid, `${line} (the program it fetched)`, '');
  }

  private command(pid: number, full: string, input: string): string {
    // Where the output goes.
    const to = /(?<![\d&])\s*(>>?)\s*("[^"]+"|[^\s>&]+)\s*(?:2>&1)?$/.exec(full);
    if (to && !/\/dev\/tcp\//.test(full)) {
      const said = this.command(pid, full.slice(0, to.index), input);
      this.write(pid, to[2]!, said, to[1] === '>>');
      return '';
    }
    const line = full.replace(/\s*\d?>\s*(nul|\/dev\/null|&1)\b/gi, '').trim();
    const args = words(line);
    if (!args.length) return input;
    const name = args[0]!.split(/[\\/]/).at(-1)!.toLowerCase().replace(/\.(exe|com)$/, '').replace(/^[(&.]+/, '');
    const rest = line.slice(line.search(/\s|$/)).trim();
    const flag = (re: RegExp): string | undefined => {
      const k = args.findIndex((a) => re.test(a));
      return k < 0 ? undefined : args[k + 1];
    };
    const plain = args.slice(1).filter((a) => !/^(-|\/[a-z?]+$)/i.test(a));
    const did = (kind: StepKind, text: string, id?: FindingId): string => {
      this.step(pid, kind, text);
      if (id) this.find(id);
      return '';
    };

    if (/\/dev\/tcp\/([^\s/]+)\/(\d+)/.test(line)) {
      const [, host, port] = /\/dev\/tcp\/([^\s/]+)\/(\d+)/.exec(line)!;
      this.contact(pid, `${host}:${port}`, 'Connected its command line to');
      return did('process', 'A shell takes its orders from the network', 'shell');
    }
    if (/downloadstring|downloadfile/i.test(line)) {
      const file = /downloadfile\([^,]+,\s*['"]?([^'")]+)/i.exec(line)?.[1];
      const body = this.fetched(pid, line, file);
      return /\b(iex|invoke-expression)\b/i.test(line) ? this.hiddenScript(pid, 'Invoke-Expression', body) : body;
    }
    if (/\blsass\b|sekurlsa|comsvcs/i.test(line) || name === 'mimikatz') return did('process', `Read the memory of lsass: ${line}`, 'credentials');
    if (/(^|\s)(\/etc\/shadow)\b/.test(line) || (name === 'reg' && /save\s+hklm\\sam/i.test(line))) return did('file', `Read the password store: ${line}`, 'credentials');

    switch (name) {
      case 'echo': case 'printf': case 'write-host': case 'write-output': case 'msgbox': case 'msg': {
        const said = rest.replace(/^-[ne]+\s+/, '').replace(/^(["'])([\s\S]*)\1$/, '$2');
        if (/^(off|on)$/i.test(said)) return '';
        this.step(pid, 'output', `Showed: ${said}`);
        return said;
      }
      case 'vssadmin': case 'wbadmin': case 'wmic': case 'bcdedit':
        return /\bdelete\b|recoveryenabled\s+no|ignoreallfailures/i.test(line) ? did('system', `Removed the restore points: ${line}`, 'backups') : did('system', `Ran ${line}`);
      case 'reg':
        if (!/^add\b/i.test(rest)) return did('registry', `Ran ${line}`);
        return did('registry', `Set ${plain[1] ?? ''}${flag(/^\/v$/i) ? `\\${flag(/^\/v$/i)}` : ''} = ${flag(/^\/d$/i) ?? ''}`, /currentversion\\(run|runonce)|\\services\\|winlogon/i.test(line) ? 'autostart' : /disableantispyware|windows defender/i.test(line) ? 'defences' : undefined);
      case 'set-itemproperty': case 'new-itemproperty': case 'sp':
        return did('registry', `Set ${flag(/^-path$/i) ?? plain[0] ?? ''}\\${flag(/^-name$/i) ?? plain[1] ?? ''} = ${flag(/^-value$/i) ?? plain[2] ?? ''}`, /currentversion\\(run|runonce)/i.test(line) ? 'autostart' : undefined);
      case 'schtasks': case 'register-scheduledtask': case 'crontab': case 'systemctl': case 'sc': case 'new-service': case 'at':
        return did('system', `Changed what starts by itself: ${line}`, name === 'crontab' ? (/-[lr]\b/.test(line) ? undefined : 'autostart') : /\/create|register-|\benable\b|\bcreate\b|new-service/i.test(line) ? 'autostart' : /\b(stop|disable|delete)\b/i.test(line) ? 'defences' : undefined);
      case 'set-mppreference': case 'netsh': case 'ufw': case 'iptables': case 'setenforce': case 'stop-service': case 'taskkill': case 'pkill':
        return did('system', `Changed the protection or stopped programs: ${line}`, /disable|\boff\b|\bstop|-F\b|setenforce 0|defend|antivirus|sql|backup/i.test(line) ? 'defences' : undefined);
      case 'net': case 'net1':
        if (/^stop\b/i.test(rest)) return did('system', `Stopped a service: ${line}`, 'defences');
        return did('system', `Ran ${line}`, /\/add\b/i.test(line) ? 'account' : undefined);
      case 'useradd': case 'adduser': case 'new-localuser': case 'add-localgroupmember': case 'usermod':
        return did('system', `Changed the accounts: ${line}`, 'account');
      case 'curl': case 'wget': case 'invoke-webrequest': case 'iwr': case 'invoke-restmethod': case 'irm': case 'bitsadmin': {
        const out = flag(/^(-o|-O|--output|-outfile|--output-document)$/) ?? flag(/^-outfile$/i) ?? (name === 'bitsadmin' ? args.at(-1) : undefined);
        const url = /(?:https?|ftp):\/\/[^\s'"]+/i.exec(line)?.[0];
        if (url && /\s(-d|--data\S*|-F|-T|--upload-file|-infile|-method\s+post)\b/i.test(line)) {
          this.contact(pid, url, 'Sent data to');
          return '';
        }
        const saves = out ?? (url && (name === 'wget' || /\s-\w*O\b/.test(line)) && !/\s-\w*O\s*-/.test(line) ? (url.split('/').at(-1) || 'index.html') : undefined);
        return this.fetched(pid, url ? line : line.replace(/(\s)([\w-]+(\.[\w-]+)+\S*)/, '$1http://$2'), saves === '-' ? undefined : saves);
      }
      case 'certutil': {
        if (/urlcache/i.test(line)) return this.fetched(pid, line, args.at(-1));
        const [from, out] = plain.slice(-2);
        const body = from && this.files.get(this.path(from).toLowerCase());
        if (/decode/i.test(line) && body && out) this.write(pid, out, fromBase64(body.replace(/-----.*?-----/g, '')) ?? '');
        return '';
      }
      case 'base64': {
        const body = plain[0] ? this.files.get(this.path(plain[0]).toLowerCase()) : input;
        return /\s(-d|-D|--decode)\b/.test(line) ? (fromBase64(body ?? '') ?? '') : (body ?? '');
      }
      case 'nc': case 'ncat': case 'netcat': {
        const [host, port] = plain;
        if (host) this.contact(pid, `${host}:${port ?? ''}`, 'Connected to');
        return /\s-\w*[ec]\b/.test(line) ? did('process', 'A shell takes its orders from the network', 'shell') : '';
      }
      case 'ping': case 'timeout': case 'sleep': case 'start-sleep': {
        const n = Number(/(\d+)/.exec(name === 'ping' ? (/(?:-n|-c)\s+(\d+)/.exec(line)?.[1] ?? '4') : rest)?.[1] ?? 0) / (/-m(illiseconds)?\b/i.test(line) ? 1000 : 1);
        if (name === 'ping' && plain.length) this.contact(pid, plain.find((a) => /[.:]/.test(a)) ?? plain[0]!, 'Pinged');
        this.step(pid, 'wait', `Waited ${n} seconds (the sandbox moved its clock on)`);
        this.clock += n * 1000;
        if (n >= 60) this.find('stall');
        return '';
      }
      case 'nslookup': case 'dig': case 'resolve-dnsname':
        if (plain[0]) this.contact(pid, plain[0], 'Looked up');
        return '';
      case 'del': case 'erase': case 'rm': case 'rd': case 'rmdir': case 'remove-item': case 'shred': {
        const gone = plain.length ? this.matching(plain.map((p) => `"${p}"`).join(' ')) : [];
        for (const f of gone) {
          this.step(pid, 'file', `Deleted ${f}`);
          if (this.isDoc(f)) this.find('wipe');
          this.files.delete(f);
        }
        return '';
      }
      case 'ren': case 'rename': case 'move': case 'mv': case 'rename-item': case 'move-item': case 'copy': case 'cp': case 'copy-item': {
        const [from, target] = plain;
        if (!from || !target) return '';
        for (const f of this.matching(`"${from}"`)) {
          const folder = f.slice(0, Math.max(f.lastIndexOf('\\'), f.lastIndexOf('/')) + 1);
          const base = f.slice(folder.length);
          const star = target.replace(/^\*\.\*/, base).replace(/^\*/, base.replace(/\.[^.]*$/, ''));
          const next = /[\\/]$/.test(star) ? star + base : /[\\/]/.test(star) ? star : folder + star;
          const copy = /^(copy|cp|copy-item)$/.test(name);
          this.step(pid, 'file', `${copy ? 'Copied' : 'Renamed'} ${f} to ${next}`);
          this.files.set(this.path(next).toLowerCase(), this.files.get(f)!);
          if (!copy) {
            this.spoil(f);
            this.files.delete(f);
          }
          if (/\\start menu\\programs\\startup/i.test(next)) this.find('autostart');
        }
        return '';
      }
      case 'openssl': case 'gpg': case 'cipher': case 'encrypt-file': case 'encrypt-files': case 'protect-file': {
        const what = flag(/^-in$/) ?? plain.filter((p) => !/^(enc|aes)/i.test(p)).at(-1) ?? '*';
        const hit = this.matching(name === 'encrypt-files' && !plain.length ? '*' : `"${what}"`);
        for (const f of hit) {
          this.step(pid, 'file', `Encrypted ${f}`);
          this.spoil(f);
        }
        return '';
      }
      case 'type': case 'cat': case 'get-content': case 'gc': case 'more':
        return plain.map((p) => this.files.get(this.path(p).toLowerCase()) ?? '').filter(Boolean).join('\n') || input;
      case 'get-childitem': case 'gci': case 'dir': case 'ls': case 'find':
        return this.matching(name === 'find' ? `"${flag(/^-name$/) ?? '*'}"` : line).join('\n');
      case 'cmd': {
        const inner = /\/[ck]\s+([\s\S]+)$/i.exec(line)?.[1];
        return this.launch(pid, line, inner ? unquote(inner.trim()) : input);
      }
      case 'sh': case 'bash': case 'zsh': case 'dash': {
        const inner = /\s-\w*c\s+([\s\S]+)$/.exec(line)?.[1];
        if (inner) return this.launch(pid, line, unquote(inner.trim()));
        if (plain[0]) return this.launch(pid, line, this.files.get(this.path(plain[0]).toLowerCase()) ?? '');
        return input ? this.hiddenScript(pid, line, input) : '';
      }
      case 'powershell': case 'pwsh': {
        const code = flag(/^[-/]e(n|nc|nco\w*|c)?$/i);
        if (code) return this.hiddenScript(pid, line, fromBase64(code) ?? '');
        const file = flag(/^[-/]f(ile)?$/i);
        if (file) return this.launch(pid, line, this.files.get(this.path(file).toLowerCase()) ?? '');
        const inner = /\s[-/]c(?:ommand)?\s+([\s\S]+)$/i.exec(line)?.[1] ?? rest.replace(/^(?:[-/](?:nop\w*|noni\w*|sta|w\w*\s+\w+|ex\w*\s+\w+|ep\s+\w+)\s*)+/i, '');
        return this.launch(pid, line, unquote(inner.trim()) || input);
      }
      case 'iex': case 'invoke-expression': case 'eval':
        return this.hiddenScript(pid, name, rest ? this.value(rest) : input);
      case 'shell': case 'createobject': case 'wscript.shell': case 'invoke-item': case 'start-process': case 'saps': {
        const inner = name === 'createobject' ? /\.run\s*\(?\s*("[^"]*"|'[^']*')/i.exec(line)?.[1] : name === 'start-process' ? [flag(/^-filepath$/i) ?? plain[0], flag(/^-(argumentlist|args)$/i)].filter(Boolean).join(' ') : rest.replace(/,\s*\w+\s*$/, '');
        return inner ? this.launch(pid, inner, unquote(inner.trim())) : '';
      }
    }

    // A file it wrote, fetched or found: that one runs.
    const own = this.files.get(this.path(args[0]!).toLowerCase());
    if (own !== undefined && !this.isDoc(this.path(args[0]!))) return this.launch(pid, line, own);
    return '';
  }

  private hiddenScript(pid: number, line: string, body: string): string {
    if (!body.trim()) return '';
    this.find('hidden');
    return this.launch(pid, line, body);
  }
}

/** Opens the file on a computer made for it, and tells what happened. */
export function detonate(name: string, body: string): RunReport {
  const text = body.slice(0, MAX_TEXT);
  const windows = !UNIX.test(name) && !/^#!/.test(text);
  const pc = new Computer(windows);
  const ran = !SHOWN.test(name);
  let cut = false;
  try {
    if (ran) pc.process(0, name, text);
    else pc.step(0, 'file', `Opened ${name} in a viewer`);
  } catch (err) {
    if (!(err instanceof Stop)) throw err;
    cut = true;
  }
  return { computer: windows ? 'Windows' : 'Linux', ran, processes: pc.processes, steps: pc.steps, findings: [...pc.found.values()], contacts: [...pc.contacts], cut };
}
