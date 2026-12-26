import { readFileSync } from 'node:fs';
import { engine } from './engine.mjs';
const { LabRun, createShell, IosDevice, isShellError, isComplete, runToEnd } = engine;

export const definition = (id, title, net, more = {}) => ({
  id, title, domain: '1.0', blueprint: [], kind: 'guided', difficulty: 1, summary: '', briefing: '',
  topology: { devices: net.devices, links: net.links.map((l) => [`${l.a} ${l.ap}`, `${l.b} ${l.bp}`]) },
  objectives: [], solution: {}, ...more,
});

/** One network with a console on every device. */
export class Bench {
  constructor(lab) {
    this.lab = lab;
    this.run = new LabRun(lab);
    this.shells = new Map();
    this.cut = [];
  }
  shell(name) {
    if (!this.shells.has(name)) this.shells.set(name, createShell(this.run.device(name)));
    return this.shells.get(name);
  }
  privileged(name) {
    const sh = this.shell(name);
    if (!(this.run.device(name) instanceof IosDevice)) return;
    if (/\([^)]*\)#\s*$/.test(sh.prompt)) sh.execute('end');
    if (/^[^\s(]+>\s*$/.test(sh.prompt)) sh.execute('enable');
  }
  /** Runs one block of lines. Returns what a console would show, and fails when the text and the device disagree. */
  type(name, lines) {
    const out = [], sh = this.shell(name), commands = [];
    for (const raw of lines) {
      let line = raw.replace(/\s+$/, '');
      if (!line.trim()) continue;
      if (/^\s*\/\/ ?/.test(line)) { out.push({ kind: 'note', text: line.replace(/^\s*\/\/ ?/, '') }); continue; }
      let m;
      if ((m = /^%(\w+)\s*(.*)$/.exec(line.trim()))) { this.special(m[1], m[2]); continue; }
      let wantError = false, expect = [], cut, quiet = false;
      if (/^~ /.test(line)) (wantError = true), (line = line.slice(2));
      if (/^\. /.test(line)) (quiet = true), (line = line.slice(2));
      if ((m = /^(.*?)\s+=>\s+(.*)$/.exec(line))) (line = m[1]), (expect = m[2].split(' && '));
      if ((m = /^(.*?)\s+@@\s*(.*)$/.exec(line))) (line = m[1]), (cut = m[2]);
      const io = sh.io?.pending;
      const typed = io?.raw ? line : line.trim(), prompt = sh.prompt, masked = sh.masked;
      // The consoles of a book start in privileged mode: `enable` there would only be noise.
      if (typed === 'enable' && !io && /^[^\s(]+#\s*$/.test(prompt)) continue;
      let text;
      if (typed.endsWith('?') && sh.instantHelp) text = sh.execute(typed);
      else text = sh.execute(typed === '<enter>' ? '' : typed);
      text = String(text ?? '').replace(/\r/g, '');
      const bad = isShellError(text) || /^% ?(Invalid|Incomplete|Ambiguous|Bad|Unrecognized|Unknown)|is not recognized|command not found|^Usage:/m.test(text);
      const at = `${this.lab.id} ${prompt}${typed}`;
      if (bad && !wantError) throw Error(`${at}\n${text}`);
      if (!bad && wantError) throw Error(`${at}: an error was expected\n${text}`);
      for (const e of expect) {
        const no = e.startsWith('!'), re = new RegExp(no ? e.slice(1) : e, 'm');
        if (re.test(text) === no) throw Error(`${at}: ${no ? 'did not expect' : 'expected'} /${re.source}/\n${text}`);
      }
      commands.push(typed);
      if (quiet) continue;
      out.push({ kind: 'cmd', prompt, text: masked ? '' : typed === '<enter>' ? '' : typed });
      let rows = text.replace(/\s+$/, '').split('\n');
      if (rows.length === 1 && !rows[0]) rows = [];
      if (cut) rows = excerpt(rows, cut, at);
      for (const r of rows) out.push({ kind: r === '\u2026' ? 'gap' : 'out', text: r });
    }
    return { out, commands };
  }
  special(cmd, arg) {
    const t = this.run.topology;
    if (cmd === 'wait') return this.run.settle(+arg || 5);
    if (cmd === 'cut' || cmd === 'plug') {
      const [host, port, host2, port2] = arg.split(' ');
      const i = this.run.device(host).iface(port);
      // `%plug A Gi0/3 B Gi0/1` lays a new cable; with one end it puts back the cable that was cut.
      if (cmd === 'plug' && host2) return t.connect(i, this.run.device(host2).iface(port2));
      if (cmd === 'cut') {
        const link = t.links.find ? t.links.find((l) => l.a === i || l.b === i) : [...t.links].find((l) => l.a === i || l.b === i);
        this.cut.push([link.a, link.b]);
        t.disconnect(link);
      } else {
        const [a, b] = this.cut.splice(this.cut.findIndex((p) => p.includes(i)), 1)[0];
        t.connect(a, b);
      }
      t.converge();
      return;
    }
    throw Error('Unknown %' + cmd);
  }
}
/** "1-12", "/regex/", "/regex/+4": the lines worth showing, with … for what is left out. */
function excerpt(rows, spec, at) {
  const keep = new Set();
  for (const part of spec.split(/\s*;\s*/)) {
    let m;
    if ((m = /^(\d+)-(\d+)$/.exec(part))) for (let i = +m[1]; i <= +m[2]; i++) keep.add(i - 1);
    else if ((m = /^\/(.*)\/(?:\+(\d+))?$/.exec(part))) {
      const re = new RegExp(m[1]);
      let hit = false;
      rows.forEach((r, i) => { if (re.test(r)) { hit = true; for (let k = 0; k <= +(m[2] ?? 0); k++) keep.add(i + k); } });
      if (!hit) throw Error(`${at}: nothing matches ${part}\n${rows.join('\n')}`);
    } else throw Error('Bad excerpt ' + spec);
  }
  const out = [];
  let gap = false;
  rows.forEach((r, i) => { if (keep.has(i)) out.push(r), (gap = false); else if (!gap) out.push('\u2026'), (gap = true); });
  return out;
}

const value = (v) => (/^[[{]/.test(v) ? JSON.parse(v) : v === 'true' ? true : v === 'false' ? false : /^\d+$/.test(v) ? +v : v.replace(/^"|"$/g, ''));
/** "ping from=PC1 to=10.0.0.1" */
/** The fields of every check type, read from the engine, so a mistyped field cannot pass unchecked. */
const CHECK_FIELDS = new Map([['quiz', new Map([['question', true], ['options', true], ['answer', true], ['explain', false]])]]);
for (const line of readFileSync(new URL('../../packages/engine/src/labs/types.ts', import.meta.url), 'utf8').split('\n')) {
  const m = /^\s*\| \{ type: ((?:'\w+'(?: \| )?)+)(.*)\}\s*$/.exec(line);
  if (!m) continue;
  const fields = [...m[2].matchAll(/(?:;|^|\{)\s*(\w+)(\??):/g)].map((f) => [f[1], !f[2]]);
  for (const [, type] of m[1].matchAll(/'(\w+)'/g)) CHECK_FIELDS.set(type, new Map(fields));
}
export function readCheck(text) {
  const [type, ...rest] = text.trim().match(/\w+=(?:"[^"]*"|\[[^\]]*\]|\S+)|\S+/g);
  const check = { type };
  for (const p of rest) { const i = p.indexOf('='); check[p.slice(0, i)] = value(p.slice(i + 1)); }
  if (['ping', 'remoteLogin', 'aaaLogin'].includes(type)) check.expect ??= 'success';
  if (type === 'connect') check.expect ??= 'open';
  for (const k of ['address', 'to', 'network', 'community', 'password', 'contains', 'lacks', 'name', 'neighbor', 'dns']) if (typeof check[k] === 'number') check[k] = String(check[k]);
  const fields = CHECK_FIELDS.get(type);
  if (!fields) throw Error(`Unknown check: ${text}`);
  for (const k of Object.keys(check)) if (k !== 'type' && !fields.has(k)) throw Error(`Check ${type} has no field ${k}: ${text}`);
  for (const [k, needed] of fields) if (needed && check[k] === undefined) throw Error(`Check ${type} needs ${k}: ${text}`);
  return check;
}
export function grade(bench) {
  const results = bench.run.grade({ probes: true });
  return { results, complete: isComplete(results) };
}
export { runToEnd };
