import type { IosDevice } from '../devices/ios-device';
import { INVALID, ip, requireIos, requireIp, requireL3, requireSwitch, vlanId, wrong, type Command, type Mode, type Session } from './common';
import { FAILED, applyConfigLines, flashImage, parseLocation, saveConfig } from './commands-files';

/** EXEC commands beside `show`: files and folders in flash, and `clear` for single entries. */

const PRIV: Mode[] = ['privileged'];
const EXECS: Mode[] = ['user', 'privileged'];

// ---------------------------------------------------------------- flash

/** A name as typed, from the folder the session is in: `x.cfg`, `/x.cfg`, `flash:/d/x.cfg`. */
export function pathOf(s: Session, word: string): string {
  const m = /^(?:flash\d?|bootflash|disk0):(.*)$/i.exec(word);
  const other = /^[a-z][\w-]*:/i.test(word) && !m;
  if (other) throw wrong(word);
  const rest = m ? m[1]! : word;
  const parts = rest.startsWith('/') ? [] : (s.cwd ?? '').split('/').filter(Boolean);
  for (const p of rest.split('/')) {
    if (p === '..') parts.pop();
    else if (p && p !== '.') parts.push(p);
  }
  return parts.join('/');
}

/** Folders are kept as an empty file whose name ends in a slash. */
const isFolder = (d: IosDevice, path: string): boolean => path === '' || d.flash.has(`${path}/`) || [...d.flash.keys()].some((f) => f.startsWith(`${path}/`));
const parentOf = (path: string): string => path.split('/').slice(0, -1).join('/');

function makeFolder(s: Session, word: string): string {
  const d = requireIos(s);
  const path = pathOf(s, word);
  if (!path || isFolder(d, path) || d.flash.has(path)) return `%Error Creating dir flash:/${path} (Can't create a file that exists)`;
  if (!isFolder(d, parentOf(path))) return `%Error Creating dir flash:/${path} (No such file or directory)`;
  d.flash.set(`${path}/`, '');
  return `Created dir flash:/${path}`;
}

function removeFolder(s: Session, word: string): string {
  const d = requireIos(s);
  const path = pathOf(s, word);
  if (!path || !isFolder(d, path)) return `%Error Removing dir flash:/${path} (${d.flash.has(path) ? 'Not a directory' : 'No such file or directory'})`;
  if ([...d.flash.keys()].some((f) => f.startsWith(`${path}/`) && f !== `${path}/`)) return `%Error Removing dir flash:/${path} (Directory not empty)`;
  d.flash.delete(`${path}/`);
  return `Removed dir flash:/${path}`;
}

function rename(s: Session, from: string, to: string): string {
  const d = requireIos(s);
  const [a, b] = [pathOf(s, from), pathOf(s, to)];
  const data = d.flash.get(a);
  if (a === flashImage(d).name) return `%Error renaming flash:/${a} (Permission denied)`;
  if (data === undefined) return `%Error renaming flash:/${a} (No such file or directory)`;
  if (d.flash.has(b) || isFolder(d, b)) return `%Error renaming flash:/${a} (File exists)`;
  d.flash.delete(a);
  d.flash.set(b, data);
  return '';
}

function removeQuietly(s: Session, word: string, inside: boolean): string {
  const d = requireIos(s);
  const path = pathOf(s, word);
  if (inside && path && isFolder(d, path)) {
    for (const f of [...d.flash.keys()]) if (f.startsWith(`${path}/`)) d.flash.delete(f);
    return '';
  }
  return s.execute(`delete flash:${path}`);
}

/** Where `| redirect`, `| tee` and `| append` put the output of a command. */
export function writeOutput(s: Session, url: string, text: string, append: boolean): string {
  const d = requireIos(s);
  if (/^(tftp|ftp):/i.test(url)) {
    const to = parseLocation(url);
    if (append || to.kind !== 'remote' || !to.host || !to.file) throw wrong(url);
    const r = d.transfer(ip(to.host), { protocol: to.protocol, op: 'put', file: to.file, data: `${text}\n`, username: to.username ?? d.ftpLogin.username ?? 'anonymous', password: to.password ?? d.ftpLogin.password });
    return r.status === 'ok' ? '!' : `%Error opening ${url} (${FAILED[r.status](to.protocol)})`;
  }
  const path = pathOf(s, url);
  if (!path || isFolder(d, path)) throw wrong(url);
  if (path === flashImage(d).name) return `%Error opening flash:/${path} (Permission denied)`;
  d.flash.set(path, `${append ? (d.flash.get(path) ?? '') : ''}${text}\n`);
  return '';
}

// ---------------------------------------------------------------- commands

const save = (s: Session): string => {
  saveConfig(requireIos(s));
  return 'Building configuration...\n[OK]';
};

export const EXEC_MORE_COMMANDS: Command[] = [
  { syntax: 'write', modes: PRIV, help: 'Save the configuration', run: save },
  { syntax: 'write terminal', modes: PRIV, help: 'Show the running configuration', run: (s) => s.execute('show running-config') },
  { syntax: 'configure memory', modes: PRIV, help: 'Add the saved configuration to the running one', run: (s) => {
    const d = requireIos(s);
    if (d.startupConfig === undefined) return 'startup-config is not present';
    return applyConfigLines(s.spawn(d, 15), d.startupConfig).join('\n');
  } },

  { syntax: 'dir all', modes: EXECS, help: 'Files of every file system', run: (s) => ['nvram:', 'flash:'].map((f) => s.execute(`dir ${f}`)).join('\n\n') },
  { syntax: 'pwd', modes: EXECS, help: 'The folder you are in', run: (s) => {
    requireIos(s);
    return `flash:${s.cwd ? `/${s.cwd}` : ''}`;
  } },
  ...['cd', 'cd <folder>'].map((syntax): Command => ({ syntax, modes: EXECS, help: 'flash:<folder>: change folder', run: (s, [to]) => {
    const path = to === undefined || /^flash\d?:$/i.test(to) ? '' : pathOf(s, to);
    if (!isFolder(requireIos(s), path)) return `%Error changing directory flash:/${path} (No such file or directory)`;
    s.cwd = path;
  } })),
  { syntax: 'mkdir <folder>', modes: PRIV, help: 'Make a folder in flash', run: (s, [f]) => makeFolder(s, f!) },
  { syntax: 'rmdir <folder>', modes: PRIV, help: 'Remove an empty folder', run: (s, [f]) => removeFolder(s, f!) },
  { syntax: 'rename <from> <to>', modes: PRIV, help: 'Rename a file in flash', run: (s, [a, b]) => rename(s, a!, b!) },
  { syntax: 'delete /force <file>', modes: PRIV, help: 'Delete without asking', run: (s, [f]) => removeQuietly(s, f!, false) },
  ...['delete /recursive <file>', 'delete /force /recursive <file>', 'delete /recursive /force <file>'].map((syntax): Command => ({ syntax, modes: PRIV, help: 'Delete a folder and all in it', run: (s, [f]) => removeQuietly(s, f!, true) })),

  { syntax: 'clear ip dhcp conflict <which>', modes: PRIV, help: '* | <address>: forget address conflicts', choices: ['*'], run: (s, [w]) => {
    requireL3(s);
    if (w !== '*') ip(w);
  } },
  { syntax: 'clear ip arp <ip>', modes: PRIV, help: 'Forget one ARP entry', run: (s, [a]) => {
    const d = requireIp(s);
    if (!d.arpTable.get(ip(a))?.static) d.arpTable.delete(a!);
  } },
  ...(['cdp', 'lldp'] as const).flatMap((k): Command[] => [
    { syntax: `clear ${k} table`, modes: PRIV, help: 'Forget the neighbors until they speak again', run: (s) => requireIos(s).discovery.clearTable(k) },
    { syntax: `clear ${k} counters`, modes: PRIV, help: 'Zero the counters', run: (s) => requireIos(s).discovery.clearCounters(k) },
  ]),
  { syntax: 'clear interface <name...>', modes: PRIV, help: 'Reset the interface: it goes down and comes back', run: (s, [n]) => {
    const d = requireIos(s);
    const i = d.iface(n!.replace(/\s+/g, ''));
    if (!i.adminUp) return;
    i.adminUp = false;
    d.network?.converge();
    i.adminUp = true;
    d.network?.converge();
  } },
  { syntax: 'clear ipv6 neighbors', modes: PRIV, help: 'Forget the neighbors that were learned', run: (s) => void requireIp(s).ipv6.neighbors.splice(0) },

  { syntax: 'clear mac address-table dynamic interface <name...>', modes: PRIV, help: 'Forget what was learned on one port', run: (s, [n]) => {
    const sw = requireSwitch(s);
    sw.flushMacs((e) => e.port === sw.iface(n!.replace(/\s+/g, '')));
  } },
  { syntax: 'clear mac address-table dynamic vlan <vlan>', modes: PRIV, help: 'Forget what was learned in one VLAN', run: (s, [v]) => {
    const id = vlanId(v);
    requireSwitch(s).flushMacs((e) => e.vlan === id);
  } },
  { syntax: 'clear mac address-table dynamic address <mac>', modes: PRIV, help: 'Forget one address', run: (s, [m]) => {
    const sw = requireSwitch(s);
    if (!/^[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}$/i.test(m!)) throw new Error(INVALID);
    sw.flushMacs((e) => e.mac === m!.toLowerCase());
  } },
  { syntax: 'clear ip dhcp snooping binding <which...>', modes: PRIV, help: '* | <address>: forget leases seen', choices: ['*'], run: (s, [w]) => {
    const { bindings } = requireSwitch(s).snooping;
    const address = w === '*' ? undefined : ip(w!.split(/\s+/).at(-1));
    for (let k = bindings.length - 1; k >= 0; k--) if (!address || bindings[k]!.ip === address) bindings.splice(k, 1);
  } },
  { syntax: 'clear vtp counters', modes: PRIV, help: 'Zero the VTP counters', run: (s) => void Object.assign(requireSwitch(s).vtp.stats, { summaryIn: 0, summaryOut: 0, badDigest: 0, badRevision: 0 }) },
  ...(['lacp', 'pagp'] as const).map((k): Command => ({ syntax: `clear ${k} counters`, modes: PRIV, help: `Zero the ${k.toUpperCase()} counters`, run: (s) => requireSwitch(s).bundles.clearCounters(k) })),
  { syntax: 'udld reset', modes: PRIV, help: 'Bring back the ports UDLD shut', run: (s) => {
    const sw = requireSwitch(s);
    const shut = sw.ports.filter((p) => (p.errDisabled as string | undefined) === 'udld');
    for (const p of shut) p.errDisabled = undefined;
    sw.network?.converge();
    return `${shut.length} ports shutdown by UDLD were reset.`;
  } },
];
