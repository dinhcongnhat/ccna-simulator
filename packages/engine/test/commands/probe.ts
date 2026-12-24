import standard from './standard.txt?raw';
import { CliSession, createDevice, createShell, Topology, type Device, type Shell } from '../../src/index';

/**
 * The commands people type from courses and Cisco's own guides, per device and prompt. A command
 * here must do its work or show real state. One that this simulator does not have stands in the
 * list too, with the reason after `--`; when it is added, the test asks for the reason to go.
 */
export interface Section {
  title: string;
  kind: 'router' | 'switch' | 'firewall' | 'wlc' | 'ap' | 'pc' | 'server';
  /** Commands that lead to the prompt. */
  enter: string[];
  config: boolean;
  /** Typed once before, in global configuration mode. */
  before: string[];
  commands: { line: string; leftOut?: string }[];
}
function sections(text: string): Section[] {
  const out: Section[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('//')) continue;
    const head = /^== (\w+) (\(config\)#|[#>$])\s*(.*)$/.exec(line);
    if (head) out.push({ title: line.slice(3), kind: head[1] as Section['kind'], config: head[2] === '(config)#', enter: head[3] ? head[3].split(' > ').filter((x) => x !== 'show' && x !== 'exec') : [], before: [], commands: [] });
    else if (line.startsWith('<- ')) out.at(-1)!.before.push(line.slice(3));
    else {
      const [command, leftOut] = line.split(/\s+-- /);
      out.at(-1)!.commands.push({ line: command!, leftOut });
    }
  }
  return out;
}

const REFUSED = /Invalid input|Incomplete command|Ambiguous command|not supported|Unrecognized|Unknown command|% ?Bad |Incorrect usage|Incorrect input|not recognized as|command not found|ERROR: %/i;

/** A small network round the device, so that its commands have something to show. */
function place(kind: Section['kind']): Device {
  const net = new Topology();
  const ports = { router: 4, switch: 24, firewall: 8 } as Record<string, number>;
  const add = (k: string, name: string) => net.add(createDevice(k as 'router', name, ports[k] ? { portCount: ports[k] } : undefined));
  const free = (d: Device) => d.interfaces.find((i) => d.takesCable(i) && !net.links.some((l) => l.a === i || l.b === i));
  const d = add(kind, 'D1');
  const near = [add('switch', 'SW9'), add('router', 'R9'), add('switch', 'SW8')];
  for (const n of near) {
    const [a, b] = [free(d), free(n)];
    if (a && b) net.connect(a, b);
  }
  net.converge();
  return d;
}

export function probe(s: Section): { line: string; refused: boolean; out: string; leftOut?: string }[] {
  const d = place(s.kind);
  const ios = s.kind === 'router' || s.kind === 'switch' || s.kind === 'firewall';
  const shell: Shell = ios ? new CliSession(d, { loggedIn: true }) : createShell(d);
  const type = (line: string) => shell.execute(line);
  const stop = () => {
    // Questions and sessions that a command left open.
    for (let i = 0; i < 8 && ios && !/^\S+(#|\))/.test(shell.prompt); i++) type('');
  };
  if (ios) {
    type('enable');
    stop();
  }
  const go = () => {
    if (!s.config) return shell.prompt;
    type('end');
    type('configure terminal');
    for (const e of s.enter) type(e);
    return shell.prompt;
  };
  if (s.config) type('configure terminal');
  for (const b of s.before) type(b);
  const want = go();
  return s.commands.map(({ line, leftOut }) => {
    if (shell.prompt !== want) {
      stop();
      go();
      // `enable` and its like.
      if (ios && !s.config && !shell.prompt.endsWith('#')) type('enable');
    }
    const out = type(line);
    return { line, leftOut, out, refused: REFUSED.test(out) };
  });
}

export const STANDARD = sections(standard);
