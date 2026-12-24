import { IosDevice } from '../devices/ios-device';
import { INVALID, abbrev, int, requireIos, type Command, type Mode, type Session } from './common';

/** How the command reference marks a setting that is only stored (see `services/kept.ts`). */
export const KEPT_MARK = '(stored in the configuration; no effect in the simulation)';

/** The section of the running-config a session is in. */
export function sectionOf(s: Session): string | undefined {
  const m = s.mode;
  if (m === 'config') return '';
  if (m === 'config-if' || m === 'config-if-range' || m === 'config-subif') return `interface ${s.currentInterface!.name}`;
  if (m === 'config-vlan') return `vlan ${s.currentVlan}`;
  if (m === 'config-line') {
    const mgmt = s.device instanceof IosDevice ? s.device.mgmt : undefined;
    return s.currentLine === mgmt?.console ? 'line con' : s.currentLine === mgmt?.aux ? 'line aux' : 'line vty';
  }
  if (m === 'config-router') return `router ospf ${s.currentOspf!.pid}`;
  if (m === 'config-rtr') return `ipv6 router ospf ${s.currentOspf!.pid}`;
  if (m === 'config-router-rip') return 'router rip';
  if (m === 'config-router-eigrp') return `router eigrp ${s.currentEigrp!.as}`;
  if (m === 'config-router-bgp') return `router bgp ${s.currentBgp!.as}`;
  if (m === 'config-router-isis') return `router isis`;
  if (m === 'config-ip-sla') return `${s.device.kind === 'firewall' ? 'sla monitor' : 'ip sla'} ${s.currentName}`;
  if (m === 'dhcp-config') return `ip dhcp pool ${s.currentPool!.name}`;
  if (m === 'config-pmap') return `policy-map ${s.currentPolicyMap!.name}`;
  if (m === 'config-radius-server') return `radius server ${s.currentAaaServer!.name}`;
  if (m === 'config-server-tacacs') return `tacacs server ${s.currentAaaServer!.name}`;
  if (m === 'config-sg-radius' || m === 'config-sg-tacacs+') return `aaa group server ${s.currentAaaGroup!.protocol} ${s.currentAaaGroup!.name}`;
  return undefined;
}

/** Checks one argument against its name: `<1-600>` is a range, `<a|b>` a choice; anything else is free text. */
export function checked(name: string, value: string): string {
  const range = /^<(\d+)-(\d+)>$/.exec(name);
  if (range) return String(int(value, Number(range[1]), Number(range[2])));
  if (!name.includes('|')) return value;
  const words = name.slice(1, -1).split('|');
  const hit = words.find((w) => w.toLowerCase() === value.toLowerCase()) ?? words.find((w) => abbrev(value, w));
  if (!hit) throw new Error(INVALID);
  return hit;
}

export interface Knob {
  syntax: string;
  modes: Mode[];
  help: string;
  /** On from the factory: the `no` form is what the configuration shows. */
  on?: boolean;
  /** How many leading words name the setting; by default all keywords before the first argument. */
  key?: number;
  /** The simulation reads the kept line (`IosDevice.setting`), so it has its effect. */
  real?: boolean;
}

/** Commands that check a setting and keep it. */
export function knobs(list: Knob[]): Command[] {
  // Two forms of one setting share their `no` form.
  const seen = new Set<string>();
  const once = (c: Command) => !seen.has(`${c.modes} ${c.syntax}`) && !!seen.add(`${c.modes} ${c.syntax}`);
  return list.flatMap(({ syntax, modes, help, on, key, real }): Command[] => {
    const tokens = syntax.split(' ');
    const firstArg = tokens.findIndex((t) => t.startsWith('<'));
    const words = key ?? (firstArg < 0 ? tokens.length : firstArg);
    const mark = real ? '' : ` ${KEPT_MARK}`;
    const text = `${help}${mark}`;
    const last = tokens.at(-1)!;
    const choices = last.includes('|') ? { choices: last.slice(1, -1).split('|') } : {};
    const full = (args: string[]) => {
      let k = 0;
      return tokens.map((t) => (t.startsWith('<') ? (t.endsWith('...>') ? args[k++]! : checked(t, args[k++]!)) : t));
    };
    const at = (s: Session, args: string[]) => {
      const section = sectionOf(s);
      if (section === undefined) throw new Error(INVALID);
      const line = full(args);
      return { section, line: line.join(' '), key: line.slice(0, words).join(' ') };
    };
    const store: Command = { syntax, modes, help: text, ...choices, run: (s, args) => {
      const { kept } = requireIos(s);
      const p = at(s, args);
      if (on) kept.unset(p.section, p.key);
      else kept.set(p.section, p.key, p.line);
    } };
    const undo = (form: string): Command => ({ syntax: `no ${form}`, modes, help: on ? `Turn it off: ${help.toLowerCase()}${mark}` : `Remove: ${help.toLowerCase()}`, run: (s, args) => {
      const { kept } = requireIos(s);
      const section = sectionOf(s);
      if (section === undefined) throw new Error(INVALID);
      let k = 0;
      const name = form.split(' ').slice(0, words).map((t) => (t.startsWith('<') ? args[k++]! : t)).join(' ');
      if (on) kept.set(section, name, `no ${name}`);
      else kept.unset(section, name);
    } });
    const bare = tokens.slice(0, words).join(' ');
    return [store, undo(bare), ...(bare !== syntax ? [undo(syntax)] : [])];
  }).filter(once);
}

/** A command that is another command by a second name: `show bgp ipv4 unicast` is `show ip bgp`. */
export function also(syntax: string, modes: Mode[], help: string, line: string): Command[] {
  return [
    { syntax, modes, help, run: (s) => s.execute(line) },
    { syntax: `${syntax} <rest...>`, modes, help, run: (s, [rest]) => s.execute(`${line} ${rest}`) },
  ];
}
