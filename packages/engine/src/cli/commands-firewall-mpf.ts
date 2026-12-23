import { NoSuchCommand } from '../core/input-error';
import { Firewall } from '../devices/firewall';
import { parsePorts, WordReader } from '../security/policy';
import { HTTP_FIELDS, httpMatchText, newActions, type ClassActions, type HttpClass, type HttpMatch, type HttpRule, type Police, type PolicyMap, type TrafficClass } from '../security/service-policy';
import { CONFIG_MODES, EXEC, int, wrong, type Command, type Mode, type Session } from './common';
import { parseDscp } from '../services/dscp';
import { showServicePolicy } from './show-firewall';

/** Class maps, policy maps and service policies of a firewall. */

const PMAP: Mode[] = ['config-fw-pmap', 'config-fw-pmap-c'];
const CLASS: Mode[] = ['config-fw-pmap-c'];
const CMAP: Mode[] = ['config-fw-cmap'];
const HTTP_MATCH: Mode[] = ['config-http-cmap', 'config-http-pmap', 'config-http-pmap-c'];
const HTTP_ACT: Mode[] = ['config-http-pmap-c'];
const INSPECTED = ['dns', 'ftp', 'icmp', 'icmp error', 'tftp', 'snmp', 'http', 'esmtp', 'h323 h225', 'h323 ras', 'ip-options', 'ipsec-pass-thru', 'netbios', 'pptp', 'rsh', 'rtsp', 'sip', 'skinny', 'sqlnet', 'sunrpc', 'xdmcp'];

function fw(s: Session): Firewall {
  if (!(s.device instanceof Firewall)) throw new NoSuchCommand();
  return s.device;
}
const mpf = (s: Session) => fw(s).engine.mpf;
const words = (t: string | undefined) => (t ?? '').split(/\s+/).filter(Boolean);
const parts = (s: Session) => (s.currentName ?? '').split('\n');

/** The actions of the class being edited; undefined for inspection_default of the global policy, which the engine keeps. */
function actions(s: Session): ClassActions | undefined {
  const [map = '', cls = ''] = parts(s);
  return map === 'global_policy' && cls === 'inspection_default' ? undefined : mpf(s).maps.get(map)?.classes.get(cls);
}

function openClass(s: Session, name: string): void {
  const [map = 'global_policy'] = parts(s);
  if (map === 'global_policy' && name === 'inspection_default') {
    s.currentName = 'global_policy\ninspection_default';
    s.mode = 'config-fw-pmap-c';
    return;
  }
  if (name !== 'class-default' && !mpf(s).classes.has(name)) throw new Error(`class-map ${name} not configured`);
  const m = mapOf(s, map);
  if (!m.classes.has(name)) {
    const rest = m.classes.get('class-default');
    m.classes.set(name, newActions());
    // class-default is always the last one looked at.
    if (rest) {
      m.classes.delete('class-default');
      m.classes.set('class-default', rest);
    }
  }
  s.currentName = `${map}\n${name}`;
  s.mode = 'config-fw-pmap-c';
}

function mapOf(s: Session, name: string): PolicyMap {
  const { maps } = mpf(s);
  let m = maps.get(name);
  if (!m) maps.set(name, (m = { name, classes: new Map() }));
  return m;
}

const oneOf = (word: string | undefined, list: readonly string[]): string => {
  const w = words(word).join(' ').toLowerCase();
  const hit = list.find((x) => x === w);
  if (!hit) throw wrong(word);
  return hit;
};

function time(word: string): number {
  const m = /^(\d+):(\d{1,2}):(\d{1,2})$/.exec(word);
  const ms = m ? (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000 : NaN;
  if (Number.isNaN(ms)) throw wrong(word);
  return ms;
}

function setConnection(s: Session, text: string, on: boolean): void {
  const e = fw(s).engine;
  const a = actions(s);
  const w = new WordReader(words(text));
  while (!w.done) {
    const k = w.next().toLowerCase();
    if (k === 'decrement-ttl') {
      if (a) a.decrementTtl = on || undefined;
      else e.decrementTtl = on;
      continue;
    }
    if (k === 'advanced-options' || k === 'timeout') {
      if (!a) throw new Error('Put this in a class of its own: class-map, then class <name> under the policy-map');
      if (k === 'advanced-options') {
        const what = w.next().toLowerCase();
        if (what !== 'tcp-state-bypass') throw wrong(what);
        a.stateBypass = on || undefined;
        continue;
      }
      while (!w.done) {
        const what = w.next().toLowerCase();
        const key = what === 'idle' || what === 'tcp' ? 'idle' : what === 'half-closed' ? 'halfClosed' : what === 'embryonic' ? 'halfOpen' : undefined;
        if (!key) throw wrong(what);
        a[key] = on ? time(w.next()) || undefined : (w.done || w.next(), undefined);
        if (w.peek() === 'reset') w.next();
      }
      continue;
    }
    const key = k === 'conn-max' ? 'conns' : k === 'embryonic-conn-max' ? 'embryonic' : k === 'per-client-max' ? 'perClient' : undefined;
    if (!key) throw wrong(k);
    const n = on || !w.done ? int(w.next(), 0, 2_000_000) : 0;
    (a ?? e.limits)[key] = on && n > 0 ? n : undefined;
  }
}

function classMatch(s: Session, text: string): NonNullable<TrafficClass['match']> {
  const w = new WordReader(words(text));
  const k = w.next().toLowerCase();
  const done = <T>(v: T): T => {
    if (!w.done) throw wrong(w.peek());
    return v;
  };
  if (k === 'any') return done({ k: 'any' as const });
  if (k === 'default-inspection-traffic') return done({ k: 'default' as const });
  if (k === 'access-list') {
    const name = w.next();
    if (!fw(s).engine.policy.acls.has(name)) throw new Error(`access-list ${name} does not exist`);
    return done({ k: 'acl' as const, name });
  }
  if (k === 'port') {
    const protocol = w.next().toLowerCase();
    if (protocol !== 'tcp' && protocol !== 'udp') throw wrong(protocol);
    const port = parsePorts(w);
    if (!port) throw new Error('Incomplete command.');
    return done({ k: 'port' as const, protocol, port });
  }
  if (k === 'tunnel-group') return done({ k: 'tunnel-group' as const, name: w.next() });
  if (k === 'dscp') {
    const list: string[] = [];
    while (!w.done) list.push(w.next().toLowerCase());
    if (!list.length) throw new Error('Incomplete command.');
    return { k: 'dscp', words: list, values: list.map((x) => parseDscp(x)) };
  }
  throw wrong(k);
}

/** `match [not] request uri regex X`, `match request method post`, `match request header host regex class Y`. */
function httpMatch(s: Session, text: string): HttpMatch {
  const w = new WordReader(words(text));
  let first = w.next().toLowerCase();
  const not = first === 'not';
  if (not) first = w.next().toLowerCase();
  if (first !== 'request') throw wrong(first);
  let field = w.next().toLowerCase();
  if (field === 'header') field = w.next().toLowerCase();
  if (!HTTP_FIELDS.includes(field as HttpMatch['field'])) throw wrong(field);
  const base = { ...(not ? { not } : {}), field: field as HttpMatch['field'] };
  if (field === 'method' && w.peek() !== 'regex') return { ...base, by: { word: w.next().toLowerCase() } };
  const kind = w.next().toLowerCase();
  if (kind !== 'regex') throw wrong(kind);
  const cls = w.peek() === 'class' && w.peek(1) !== undefined;
  if (cls) w.next();
  const name = w.next();
  if (!w.done) throw wrong(w.peek());
  if (!(cls ? mpf(s).regexClasses : mpf(s).regexes).has(name)) throw new Error(`${cls ? 'class-map type regex' : 'regex'} ${name} does not exist`);
  return { ...base, by: cls ? { regexClass: name } : { regex: name } };
}

const httpRules = (s: Session): HttpRule[] => mpf(s).httpMaps.get(parts(s)[0]!)!.rules;
const httpRule = (s: Session): HttpRule => httpRules(s)[Number(parts(s)[1])]!;
function openRule(s: Session, what: HttpRule['what']): void {
  const rules = httpRules(s);
  const id = (x: HttpRule['what']) => (typeof x === 'string' ? x : httpMatchText(x));
  let k = rules.findIndex((x) => id(x.what) === id(what));
  if (k < 0) k = rules.push({ what, hits: 0 }) - 1;
  s.currentName = `${parts(s)[0]}\n${k}`;
  s.mode = 'config-http-pmap-c';
}

function inUse(s: Session, name: string): string | undefined {
  for (const m of mpf(s).maps.values()) if (m.classes.has(name)) return `policy-map ${m.name}`;
  for (const m of mpf(s).httpMaps.values()) if (m.rules.some((r) => r.what === name)) return `policy-map ${m.name}`;
  return undefined;
}

function removeFrom<T>(map: Map<string, T>, kind: string, name: string, user?: string): void {
  if (user) throw new Error(`${kind} ${name} is in use by ${user}`);
  if (!map.delete(name)) throw new Error(`${kind} ${name} does not exist`);
}

const usesRegex = (s: Session, name: string, cls = false): string | undefined => {
  const hit = (m: HttpMatch) => (cls ? 'regexClass' in m.by && m.by.regexClass === name : 'regex' in m.by && m.by.regex === name);
  for (const [n, list] of mpf(s).regexClasses) if (!cls && list.includes(name)) return `class-map ${n}`;
  for (const c of mpf(s).httpClasses.values()) if (c.matches.some(hit)) return `class-map ${c.name}`;
  for (const m of mpf(s).httpMaps.values()) if (m.rules.some((r) => typeof r.what !== 'string' && hit(r.what))) return `policy-map ${m.name}`;
  return undefined;
};

const police = (s: Session, dir: 'policeIn' | 'policeOut', rate?: string, burst?: string): void => {
  const a = actions(s);
  if (!a) throw new Error('Put this in a class of its own: class-map, then class <name> under the policy-map');
  const n = rate === undefined ? 0 : int(rate, 8000, 2_000_000_000);
  // A quarter of a second of traffic, when no burst is given.
  const size = burst === undefined ? Math.max(1500, Math.round(n / 32)) : int(burst, 1000, 512_000_000);
  a[dir] = n ? ({ rate: n, burst: size, tokens: size, at: 0, conformed: 0, exceeded: 0 } satisfies Police) : undefined;
};

export const FIREWALL_MPF_COMMANDS: Command[] = [
  { syntax: 'class-map <name>', modes: CONFIG_MODES, help: 'Pick traffic for a policy map', run: (s, [n]) => {
    if (n === 'class-default' || n === 'inspection_default') throw new Error(`${n} is there already`);
    if (!mpf(s).classes.has(n!)) mpf(s).classes.set(n!, { name: n! });
    s.currentName = n;
    s.mode = 'config-fw-cmap';
  } },
  { syntax: 'no class-map <name>', modes: ['config'], help: 'Delete a class map', run: (s, [n]) => removeFrom(mpf(s).classes, 'class-map', n!, inUse(s, n!)) },
  { syntax: 'match <what...>', modes: CMAP, help: 'any | access-list <acl> | port tcp|udp eq|range <port> | default-inspection-traffic | dscp <values> | tunnel-group <name>', run: (s, [t]) => {
    const c = mpf(s).classes.get(s.currentName!)!;
    const m = classMatch(s, t!);
    if (c.match && JSON.stringify(c.match) !== JSON.stringify(m)) throw new Error('A class-map of a firewall holds one match; remove the other one first');
    c.match = m;
  } },
  { syntax: 'no match <what...>', modes: CMAP, help: 'Remove the match', run: (s) => void (mpf(s).classes.get(s.currentName!)!.match = undefined) },
  { syntax: 'description <text...>', modes: ['config-fw-cmap', 'config-fw-pmap'], help: 'A note', run: (s, [t]) => {
    if (s.mode === 'config-fw-cmap') mpf(s).classes.get(s.currentName!)!.description = t;
    else mapOf(s, parts(s)[0]!).description = t;
  } },
  { syntax: 'no description', modes: ['config-fw-cmap', 'config-fw-pmap'], help: 'Remove the note', run: (s) => {
    if (s.mode === 'config-fw-cmap') mpf(s).classes.get(s.currentName!)!.description = undefined;
    else mapOf(s, parts(s)[0]!).description = undefined;
  } },

  { syntax: 'policy-map <name>', modes: CONFIG_MODES, help: 'What happens to each class of traffic; global_policy is there from the start', run: (s, [name]) => {
    fw(s);
    if (name !== 'global_policy') mapOf(s, name!);
    s.currentName = name;
    s.mode = 'config-fw-pmap';
  } },
  { syntax: 'no policy-map <name>', modes: ['config'], help: 'Delete a policy map', run: (s, [n]) => {
    if (n === 'global_policy') throw new Error('policy-map global_policy is in use by service-policy global');
    const at = [...mpf(s).on].find(([, m]) => m === n);
    removeFrom(mpf(s).maps, 'policy-map', n!, at && `service-policy interface ${at[0]}`);
  } },
  { syntax: 'class <name>', modes: PMAP, help: 'A class map, inspection_default or class-default', run: (s, [n]) => openClass(s, n!) },
  { syntax: 'no class <name>', modes: PMAP, help: 'Take a class out of the policy map', run: (s, [n]) => {
    if (n === 'inspection_default' && parts(s)[0] === 'global_policy') throw new Error('The class inspection_default stays; remove its inspections instead');
    mpf(s).maps.get(parts(s)[0]!)?.classes.delete(n!);
  } },
  { syntax: 'inspect <protocol...>', modes: CLASS, help: INSPECTED.join(' | ') + '; http <url-filter or HTTP map>', choices: INSPECTED, run: (s, [text]) => {
    const e = fw(s).engine;
    const a = actions(s);
    const [first, second, ...more] = words(text);
    if (first?.toLowerCase() === 'http' && second) {
      if (more.length) throw wrong(more[0]);
      if (e.mpf.httpMaps.has(second)) {
        if (!a) throw new Error(`Put policy-map ${second} in a class of its own (class-map HTTP, match port tcp eq 80)`);
        a.httpMap = second;
      } else if (e.filters.has(second)) e.activeFilter = second;
      else throw new Error(`url-filter ${second} does not exist`);
      return;
    }
    if (first?.toLowerCase() === 'dns' && second) {
      if (!e.mpf.dnsMaps.has(second)) throw new Error(`policy-map type inspect dns ${second} does not exist`);
      return void (a?.inspect ?? e.inspect).add('dns');
    }
    const what = oneOf(text, INSPECTED);
    if (what === 'http' && !a) throw new Error('Incomplete command.');
    (a?.inspect ?? e.inspect).add(what);
  } },
  { syntax: 'no inspect <protocol...>', modes: CLASS, help: 'Stop inspecting a protocol', choices: INSPECTED, run: (s, [text]) => {
    const e = fw(s).engine;
    const a = actions(s);
    const [first] = words(text);
    if (first?.toLowerCase() === 'http') {
      if (a) a.httpMap = undefined;
      else e.activeFilter = undefined;
      a?.inspect.delete('http');
      return;
    }
    (a?.inspect ?? e.inspect).delete(oneOf(first?.toLowerCase() === 'dns' ? 'dns' : text, INSPECTED));
  } },
  { syntax: 'set connection <options...>', modes: CLASS, help: 'conn-max | embryonic-conn-max | per-client-max <n> | decrement-ttl | timeout idle|half-closed|embryonic <hh:mm:ss> | advanced-options tcp-state-bypass', run: (s, [t]) => setConnection(s, t!, true) },
  { syntax: 'no set connection <options...>', modes: CLASS, help: 'Remove a limit', run: (s, [t]) => setConnection(s, t!, false) },
  ...(['input', 'output'] as const).flatMap((dir): Command[] => {
    const key = dir === 'input' ? 'policeIn' : 'policeOut';
    return [
      { syntax: `police ${dir} <8000-2000000000>`, modes: CLASS, help: 'Bits per second; more is dropped', run: (s, [n]) => police(s, key, n) },
      { syntax: `police ${dir} <8000-2000000000> <1000-512000000>`, modes: CLASS, help: 'Bits per second and a burst in bytes', run: (s, [n, b]) => police(s, key, n, b) },
      { syntax: `police ${dir} <8000-2000000000> <1000-512000000> conform-action transmit exceed-action drop`, modes: CLASS, help: 'The same, written in full', run: (s, [n, b]) => police(s, key, n, b) },
      { syntax: `no police ${dir}`, modes: CLASS, help: 'No limit', run: (s) => police(s, key) },
    ];
  }),
  { syntax: 'priority', modes: CLASS, help: 'Send this class first when an interface is busy', run: (s) => {
    const a = actions(s);
    if (!a) throw new Error('Put this in a class of its own');
    a.priority = true;
  } },
  { syntax: 'no priority', modes: CLASS, help: 'No priority', run: (s) => void (actions(s) && (actions(s)!.priority = undefined)) },
  { syntax: 'service-policy global_policy global', modes: ['config'], help: 'Apply the global policy (always on)', run: (s) => void fw(s) },
  { syntax: 'service-policy <map> interface <nameif>', modes: ['config'], help: 'Apply a policy map to one interface', run: (s, [m, n]) => {
    if (m === 'global_policy') throw new Error('global_policy is applied globally');
    if (!mpf(s).maps.has(m!)) throw new Error(`policy-map ${m} does not exist`);
    if (!fw(s).interfaceNamed(n!)) throw new Error(`Interface "${n}" does not exist (set it with nameif)`);
    const other = mpf(s).on.get(n!);
    if (other && other !== m) throw new Error(`Policy map ${other} is already configured as a service policy on interface ${n}`);
    mpf(s).on.set(n!, m!);
  } },
  { syntax: 'no service-policy <map> interface <nameif>', modes: ['config'], help: 'Take it off the interface', run: (s, [, n]) => void mpf(s).on.delete(n!) },
  { syntax: 'show service-policy', modes: EXEC, help: 'Inspection counters, limits and policing', run: (s) => showServicePolicy(fw(s)) },
  { syntax: 'show service-policy interface <nameif>', modes: EXEC, help: 'The policy of one interface', run: (s, [n]) => showServicePolicy(fw(s), n) },
  { syntax: 'show service-policy inspect <protocol>', modes: EXEC, help: 'Counters of one inspection', run: (s, [p]) => showServicePolicy(fw(s)).split('\n').filter((l) => !/Inspect:/.test(l) || l.includes(`Inspect: ${p}`)).join('\n') },
  { syntax: 'show service-policy police', modes: EXEC, help: 'Policed classes', run: (s) => showServicePolicy(fw(s)).split('\n').filter((l) => /^(Global|Interface)|Service-policy|police|formed|exceeded/.test(l)).join('\n') },
  { syntax: 'clear service-policy', modes: ['privileged'], help: 'Reset the counters', run: (s) => {
    fw(s).engine.inspected.clear();
    for (const m of mpf(s).maps.values()) for (const a of m.classes.values()) {
      Object.assign(a, { packets: 0, drops: 0 });
      for (const p of [a.policeIn, a.policeOut]) if (p) Object.assign(p, { conformed: 0, exceeded: 0 });
    }
  } },

  // ---- looking inside HTTP
  { syntax: 'regex <name> <pattern...>', modes: ['config'], help: 'A pattern for HTTP inspection, in quotes', run: (s, [n, p]) => {
    const pattern = p!.replace(/^"(.*)"$/, '$1');
    try {
      new RegExp(pattern);
    } catch {
      throw new Error(`"${pattern}" is not a valid regular expression`);
    }
    if (/\([^)]*[+*][^)]*\)[+*]/.test(pattern) || pattern.length > 100) throw new Error('The pattern is too complex');
    mpf(s).regexes.set(n!, pattern);
  } },
  { syntax: 'no regex <name>', modes: ['config'], help: 'Delete a pattern', run: (s, [n]) => removeFrom(mpf(s).regexes, 'regex', n!, usesRegex(s, n!)) },
  { syntax: 'test regex <text> <pattern>', modes: ['privileged'], help: 'Try a pattern', run: (_s, [t, p]) => (new RegExp(p!.slice(0, 100)).test(t!) ? 'INFO: Regular expression match succeeded.' : 'INFO: Regular expression match failed.') },
  { syntax: 'class-map type regex match-any <name>', modes: CONFIG_MODES, help: 'A group of patterns', run: (s, [n]) => {
    if (!mpf(s).regexClasses.has(n!)) mpf(s).regexClasses.set(n!, []);
    s.currentName = n;
    s.mode = 'config-regex-cmap';
  } },
  { syntax: 'no class-map type regex match-any <name>', modes: ['config'], help: 'Delete the group', run: (s, [n]) => removeFrom(mpf(s).regexClasses, 'class-map', n!, usesRegex(s, n!, true)) },
  { syntax: 'match regex <name>', modes: ['config-regex-cmap'], help: 'A pattern of the group', run: (s, [n]) => {
    if (!mpf(s).regexes.has(n!)) throw new Error(`regex ${n} does not exist`);
    const list = mpf(s).regexClasses.get(s.currentName!)!;
    if (!list.includes(n!)) list.push(n!);
  } },
  { syntax: 'no match regex <name>', modes: ['config-regex-cmap'], help: 'Take a pattern out', run: (s, [n]) => void mpf(s).regexClasses.set(s.currentName!, mpf(s).regexClasses.get(s.currentName!)!.filter((x) => x !== n)) },
  ...(['match-all', 'match-any'] as const).map((how): Command => ({ syntax: `class-map type inspect http ${how} <name>`, modes: CONFIG_MODES, help: `Web requests that fit ${how === 'match-all' ? 'every' : 'one'} condition`, run: (s, [n]) => {
    const old = mpf(s).httpClasses.get(n!);
    if (old && old.any !== (how === 'match-any')) throw new Error(`class-map ${n} exists with another match type`);
    if (!old) mpf(s).httpClasses.set(n!, { name: n!, any: how === 'match-any', matches: [] } satisfies HttpClass);
    s.currentName = n;
    s.mode = 'config-http-cmap';
  } })),
  ...['', 'match-all ', 'match-any '].map((how): Command => ({ syntax: `no class-map type inspect http ${how}<name>`, modes: ['config'], help: 'Delete the class', run: (s, [n]) => removeFrom(mpf(s).httpClasses, 'class-map', n!, inUse(s, n!)) })),
  { syntax: 'match <what...>', modes: HTTP_MATCH, help: '[not] request uri|args|body|method|header host|header user-agent regex [class] <name>, request method <word>', run: (s, [t]) => {
    const m = httpMatch(s, t!);
    if (s.mode !== 'config-http-cmap') return openRule(s, m);
    const c = mpf(s).httpClasses.get(s.currentName!)!;
    if (!c.matches.some((x) => httpMatchText(x) === httpMatchText(m))) c.matches.push(m);
  } },
  { syntax: 'no match <what...>', modes: HTTP_MATCH, help: 'Remove a condition', run: (s, [t]) => {
    const gone = httpMatchText(httpMatch(s, t!));
    if (s.mode === 'config-http-cmap') {
      const c = mpf(s).httpClasses.get(s.currentName!)!;
      c.matches = c.matches.filter((x) => httpMatchText(x) !== gone);
      return;
    }
    const m = mpf(s).httpMaps.get(parts(s)[0]!)!;
    m.rules = m.rules.filter((r) => typeof r.what === 'string' || httpMatchText(r.what) !== gone);
    s.currentName = m.name;
    s.mode = 'config-http-pmap';
  } },
  { syntax: 'policy-map type inspect http <name>', modes: CONFIG_MODES, help: 'What happens to web requests', run: (s, [n]) => {
    if (!mpf(s).httpMaps.has(n!)) mpf(s).httpMaps.set(n!, { name: n!, rules: [] });
    s.currentName = n;
    s.mode = 'config-http-pmap';
  } },
  { syntax: 'no policy-map type inspect http <name>', modes: ['config'], help: 'Delete the map', run: (s, [n]) => removeFrom(mpf(s).httpMaps, 'policy-map', n!, [...mpf(s).maps.values()].some((m) => [...m.classes.values()].some((a) => a.httpMap === n)) ? 'an inspect http command' : undefined) },
  { syntax: 'class <name>', modes: ['config-http-pmap', 'config-http-pmap-c'], help: 'A class-map type inspect http', run: (s, [n]) => {
    if (!mpf(s).httpClasses.has(n!)) throw new Error(`class-map ${n} not configured`);
    openRule(s, n!);
  } },
  { syntax: 'no class <name>', modes: ['config-http-pmap', 'config-http-pmap-c'], help: 'Take the class out', run: (s, [n]) => {
    const m = mpf(s).httpMaps.get(parts(s)[0]!)!;
    m.rules = m.rules.filter((r) => r.what !== n);
    s.currentName = m.name;
    s.mode = 'config-http-pmap';
  } },
  ...(['drop-connection', 'reset'] as const).flatMap((action): Command[] => [
    { syntax: action, modes: HTTP_ACT, help: action === 'reset' ? 'Close the connection and tell both ends' : 'Close the connection without a word', run: (s) => void Object.assign(httpRule(s), { action, log: undefined }) },
    { syntax: `${action} log`, modes: HTTP_ACT, help: 'The same, with a message in the log', run: (s) => void Object.assign(httpRule(s), { action, log: true }) },
    { syntax: `no ${action}`, modes: HTTP_ACT, help: 'Do nothing', run: (s) => void Object.assign(httpRule(s), { action: undefined, log: undefined }) },
  ]),
  { syntax: 'log', modes: HTTP_ACT, help: 'Only write a message', run: (s) => void Object.assign(httpRule(s), { action: 'log', log: true }) },
  { syntax: 'no log', modes: HTTP_ACT, help: 'No message', run: (s) => {
    const r = httpRule(s);
    Object.assign(r, { log: undefined, ...(r.action === 'log' ? { action: undefined } : {}) });
  } },
  { syntax: 'parameters', modes: ['config-http-pmap', 'config-dns-pmap'], help: 'Settings of the inspection itself', run: (s) => void (s.mode = s.mode === 'config-http-pmap' ? 'config-http-pmap-p' : 'config-dns-pmap-p') },
  { syntax: 'policy-map type inspect dns <name>', modes: CONFIG_MODES, help: 'Settings of DNS inspection', run: (s, [n]) => {
    if (!mpf(s).dnsMaps.has(n!)) mpf(s).dnsMaps.set(n!, undefined);
    s.currentName = n;
    s.mode = 'config-dns-pmap';
  } },
  { syntax: 'message-length maximum <512-65535>', modes: ['config-dns-pmap-p'], help: 'The longest DNS message let through (stored in the configuration; no effect in the simulation)', run: (s, [n]) => void mpf(s).dnsMaps.set(s.currentName!, int(n, 512, 65_535)) },
  { syntax: 'no message-length maximum', modes: ['config-dns-pmap-p'], help: 'Any length', run: (s) => void mpf(s).dnsMaps.set(s.currentName!, undefined) },
];
