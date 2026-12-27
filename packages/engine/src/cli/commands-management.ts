import { mayOpen } from './commands-services';
import type { Interface } from '../devices/device';
import { interfaceStatus } from './show';
import { isValidIp } from '../core/addressing';
import { showCdp, showCdpNeighbors, showLldp, showLldpNeighbors, type Discovery } from '../services/discovery';
import { decodeType7, fromMd5Crypt, type Transport } from '../services/management';
import { parseClockSet } from '../services/ntp';
import { L3Device } from '../devices/l3-device';
import { EXEC, INVALID, abbrev, iface, int, ip, requireIos, requireIp, type Command, type Session, wrong } from './common';
import { beginLogin, parseSsh } from './remote';
import { resolveHost } from './commands-dns';

/** CDP and LLDP, device access (users, passwords, lines, SSH) and the clock and NTP. */

const PORT_MODES: Session['mode'][] = ['config-if', 'config-if-range'];

function physical(s: Session) {
  const i = iface(s);
  if (i.kind !== 'physical') throw new Error(INVALID);
  return i;
}

function line(s: Session) {
  return s.currentLine!;
}

function now(s: Session): number {
  return s.device.network?.scheduler.now ?? 0;
}

/** `enable secret 0 cisco` and `enable secret cisco` mean the same. */
/** A password as typed, or as a saved configuration holds it: `0 <clear>`, `7 <type 7>` or `5 <md5 hash>`. */
export function secretFrom(rest: string): string {
  return password(rest);
}

function password(rest: string): string {
  const w = rest.trim().split(/\s+/);
  if (w.length === 2 && w[0] === '0') return w[1]!;
  if (w.length === 2 && w[0] === '7' && /^\d{2}[0-9A-F]+$/i.test(w[1]!)) return decodeType7(w[1]!);
  if (w.length === 2 && w[0] === '5' && w[1]!.startsWith('$1$')) return fromMd5Crypt(w[1]!);
  if (w.length === 2 && (w[0] === '8' || w[0] === '9') && w[1]!.startsWith(`$${w[0]}$`)) return fromMd5Crypt(w[1]!);
  if (w.length !== 1 || !w[0]) throw new Error(INVALID);
  return w[0];
}

function parseUsername(s: Session, name: string, rest: string): void {
  const mgmt = requireIos(s).mgmt;
  const w = rest.split(/\s+/);
  const known = mgmt.users.get(name);
  if (abbrev(w[0], 'autocommand') && w[0]!.length > 3) {
    if (!known) throw new Error(`User ${name} does not exist: give it a password first`);
    known.autocommand = w.slice(1).join(' ');
    return;
  }
  let privilege = known?.privilege ?? 1;
  let algorithm: 5 | 8 | 9 = 5;
  let k = 0;
  if (abbrev(w[k], 'privilege')) {
    privilege = int(w[k + 1], 0, 15);
    k += 2;
  }
  if (known && k === 2 && w.length === 2) return void (known.privilege = privilege);
  if (abbrev(w[k], 'algorithm-type')) {
    algorithm = secretAlgorithm(w[k + 1]);
    k += 2;
  }
  const kind = w[k];
  const secret = abbrev(kind, 'secret');
  if (!secret && !abbrev(kind, 'password')) throw wrong(kind);
  const pw = password(w.slice(k + 1).join(' '));
  const typed = w[k + 1];
  if (secret && (typed === '8' || typed === '9') && w.length > k + 2) algorithm = Number(typed) as 8 | 9;
  mgmt.users.set(name, { name, privilege, password: pw, secret, ...(secret && algorithm !== 5 ? { algorithm } : {}), ...(known?.autocommand ? { autocommand: known.autocommand } : {}) });
}

/** `algorithm-type md5|sha256|scrypt`. */
export function secretAlgorithm(word: string | undefined): 5 | 8 | 9 {
  if (abbrev(word, 'md5')) return 5;
  if (word && word.length > 1 && abbrev(word, 'sha256')) return 8;
  if (word && word.length > 1 && abbrev(word, 'scrypt')) return 9;
  throw wrong(word);
}

function transports(list: string): Set<Transport> {
  const out = new Set<Transport>();
  for (const w of list.split(/\s+/)) {
    if (abbrev(w, 'all')) return new Set(['telnet', 'ssh']);
    if (abbrev(w, 'none')) return new Set();
    if (abbrev(w, 'ssh')) out.add('ssh');
    else if (abbrev(w, 'telnet')) out.add('telnet');
    else throw new Error(INVALID);
  }
  return out;
}

const DEFAULT_HOSTNAMES = /^(Router|Switch)$/;

function generateKeys(s: Session, modulus: number): string {
  const d = requireIos(s);
  const mgmt = d.mgmt;
  if (modulus < 360 || modulus > 4096) throw new Error(INVALID);
  const wasEnabled = mgmt.sshEnabled;
  mgmt.rsaModulus = modulus;
  if (!wasEnabled) d.log.push(`%SSH-5-ENABLED: SSH ${mgmt.sshVersionLabel} has been enabled`);
  return [
    `% The key modulus size is ${modulus} bits`,
    `% Generating ${modulus} bit RSA keys, keys will be non-exportable...`,
    '[OK] (elapsed time was 1 seconds)',
  ].join('\n');
}

/** Checks the prerequisites for RSA keys and returns the key name, as IOS prints it. */
function keyName(s: Session): string {
  const d = requireIos(s);
  if (DEFAULT_HOSTNAMES.test(d.hostname)) throw new Error(`Please define a hostname other than ${d.hostname}.`);
  if (!d.mgmt.domainName) throw new Error('Please define a domain-name first.');
  return `The name for the keys will be: ${d.hostname}.${d.mgmt.domainName}`;
}

function showIpSsh(s: Session): string {
  const d = requireIos(s);
  const { mgmt } = d;
  const limits = `Authentication timeout: ${d.setting('', 'ip ssh time-out') ?? 120} secs; Authentication retries: ${d.setting('', 'ip ssh authentication-retries') ?? 3}`;
  if (!mgmt.sshEnabled) {
    return [`SSH Disabled - version ${mgmt.sshVersionLabel}`, '%Please create RSA keys to enable SSH (and of atleast 768 bits for SSH v2).', limits].join('\n');
  }
  return [
    `SSH Enabled - version ${mgmt.sshVersionLabel}`,
    'Authentication methods:publickey,keyboard-interactive,password',
    limits,
    'Minimum expected Diffie Hellman key size : 1024 bits',
    `IOS Keys in SECSH format(ssh-rsa, base64 encoded): ${mgmt.rsaModulus}-bit key`,
  ].join('\n');
}

const wired = (ports: Interface[]) => ports.filter((i) => i.kind === 'physical');

function showCdpInterface(d: Discovery, ports: Interface[]): string {
  if (!d.cdpEnabled) return '% CDP is not enabled';
  const { interval, holdtime } = d.timers('cdp');
  return wired(ports)
    .filter((i) => i.cdp !== false)
    .flatMap((i) => {
      const { status, protocol } = interfaceStatus(i);
      return [`${i.name} is ${status}, line protocol is ${protocol}`, '  Encapsulation ARPA', `  Sending CDP packets every ${interval} seconds`, `  Holdtime is ${holdtime} seconds`];
    })
    .join('\n');
}

function showLldpInterface(d: Discovery, ports: Interface[]): string {
  if (!d.lldpEnabled) return '% LLDP is not enabled';
  return wired(ports)
    .flatMap((i) => {
      const [tx, rx] = [i.lldp?.transmit !== false, i.lldp?.receive !== false];
      return ['', `${i.name}:`, `    Tx: ${tx ? 'enabled' : 'disabled'}`, `    Rx: ${rx ? 'enabled' : 'disabled'}`, `    Tx state: ${tx && i.isUp ? 'IDLE' : 'INIT'}`, `    Rx state: ${rx && i.isUp ? 'WAIT FOR FRAME' : 'WAIT PORT OPER'}`];
    })
    .join('\n');
}

export const MANAGEMENT_COMMANDS: Command[] = [
  // CDP and LLDP
  { syntax: 'cdp run', modes: ['config'], help: 'Enable CDP (on by default)', run: (s) => void (requireIos(s).discovery.cdpEnabled = true) },
  { syntax: 'no cdp run', modes: ['config'], help: 'Disable CDP on the whole device', run: (s) => void (requireIos(s).discovery.cdpEnabled = false) },
  { syntax: 'lldp run', modes: ['config'], help: 'Enable LLDP (off by default)', run: (s) => void (requireIos(s).discovery.lldpEnabled = true) },
  { syntax: 'no lldp run', modes: ['config'], help: 'Disable LLDP', run: (s) => void (requireIos(s).discovery.lldpEnabled = false) },
  { syntax: 'cdp enable', modes: PORT_MODES, help: 'Run CDP on this port', run: (s) => void delete physical(s).cdp },
  { syntax: 'no cdp enable', modes: PORT_MODES, help: 'Stop CDP on this port', run: (s) => void (physical(s).cdp = false) },
  // Auto-MDIX: the port swaps its transmit and receive pairs to suit either cable type.
  { syntax: 'mdix auto', modes: PORT_MODES, help: 'Detect the cable type and swap pairs automatically (default)', run: (s) => void delete physical(s).mdix },
  { syntax: 'no mdix auto', modes: PORT_MODES, help: 'Fixed pin-out: the port needs the textbook cable type', run: (s) => void (physical(s).mdix = false) },
  { syntax: 'lldp transmit', modes: PORT_MODES, help: 'Send LLDP on this port', run: (s) => {
    const i = physical(s);
    if (i.lldp) delete i.lldp.transmit;
  } },
  { syntax: 'no lldp transmit', modes: PORT_MODES, help: 'Stop sending LLDP on this port', run: (s) => void ((physical(s).lldp ??= {}).transmit = false) },
  { syntax: 'lldp receive', modes: PORT_MODES, help: 'Accept LLDP on this port', run: (s) => {
    const i = physical(s);
    if (i.lldp) delete i.lldp.receive;
  } },
  { syntax: 'no lldp receive', modes: PORT_MODES, help: 'Ignore LLDP on this port', run: (s) => void ((physical(s).lldp ??= {}).receive = false) },
  { syntax: 'show cdp', modes: EXEC, help: 'CDP timers and state', run: (s) => showCdp(requireIos(s).discovery) },
  { syntax: 'show cdp neighbors', modes: EXEC, help: 'Directly connected Cisco devices', run: (s) => showCdpNeighbors(requireIos(s).discovery, now(s)) },
  { syntax: 'show cdp neighbors <name>', modes: EXEC, help: 'detail | <interface>: neighbors on one port', run: (s, [n]) => showCdpNeighbors(requireIos(s).discovery, now(s), false, '*', requireIos(s).iface(n!).name) },
  { syntax: 'show cdp neighbors <name> detail', modes: EXEC, help: 'Neighbors on one port, with addresses and version', run: (s, [n]) => showCdpNeighbors(requireIos(s).discovery, now(s), true, '*', requireIos(s).iface(n!).name) },
  { syntax: 'show cdp neighbors detail', modes: EXEC, help: 'Neighbors with addresses, platform and version', run: (s) => showCdpNeighbors(requireIos(s).discovery, now(s), true) },
  { syntax: 'show cdp entry <name>', modes: EXEC, help: '* | <device>: one neighbor in detail', choices: ['*'], run: (s, [name]) => showCdpNeighbors(requireIos(s).discovery, now(s), true, name) },
  { syntax: 'show cdp interface', modes: EXEC, help: 'Interfaces that send CDP', run: (s) => showCdpInterface(requireIos(s).discovery, requireIos(s).interfaces) },
  { syntax: 'show cdp interface <name...>', modes: EXEC, help: 'CDP on one interface', run: (s, [name]) => showCdpInterface(requireIos(s).discovery, [s.device.iface(name!)]) },
  { syntax: 'show lldp interface', modes: EXEC, help: 'What each interface sends and receives', run: (s) => showLldpInterface(requireIos(s).discovery, requireIos(s).interfaces) },
  { syntax: 'show lldp interface <name...>', modes: EXEC, help: 'LLDP on one interface', run: (s, [name]) => showLldpInterface(requireIos(s).discovery, [s.device.iface(name!)]) },
  { syntax: 'show lldp', modes: EXEC, help: 'LLDP timers and state', run: (s) => showLldp(requireIos(s).discovery) },
  { syntax: 'show lldp neighbors', modes: EXEC, help: 'Directly connected LLDP devices', run: (s) => showLldpNeighbors(requireIos(s).discovery, now(s)) },
  { syntax: 'show lldp neighbors detail', modes: EXEC, help: 'LLDP neighbors with addresses and capabilities', run: (s) => showLldpNeighbors(requireIos(s).discovery, now(s), true) },

  // Passwords and local users
  { syntax: 'enable secret <password...>', modes: ['config'], help: 'Hashed password for privileged EXEC', run: (s, [pw]) => {
    const { mgmt } = requireIos(s);
    mgmt.enableSecret = password(pw!);
    mgmt.enableAlgorithm = /^9 \$9\$/.test(pw!) ? 9 : /^8 \$8\$/.test(pw!) ? 8 : 5;
  } },
  { syntax: 'no enable secret', modes: ['config'], help: 'Remove the enable secret', run: (s) => void (requireIos(s).mgmt.enableSecret = undefined) },
  { syntax: 'enable password <password...>', modes: ['config'], help: 'Clear-text password for privileged EXEC', run: (s, [pw]) => {
    const mgmt = requireIos(s).mgmt;
    mgmt.enablePassword = password(pw!);
    if (mgmt.enableSecret !== undefined && mgmt.enableSecret === mgmt.enablePassword) {
      return 'The enable password you have chosen is the same as your enable secret.\nThis is not recommended.  Re-enter the enable password.';
    }
  } },
  { syntax: 'no enable password', modes: ['config'], help: 'Remove the enable password', run: (s) => void (requireIos(s).mgmt.enablePassword = undefined) },
  { syntax: 'service password-encryption', modes: ['config'], help: 'Hide clear-text passwords (type 7)', run: (s) => void (requireIos(s).mgmt.passwordEncryption = true) },
  { syntax: 'no service password-encryption', modes: ['config'], help: 'Stop encrypting new passwords', run: (s) => void (requireIos(s).mgmt.passwordEncryption = false) },
  { syntax: 'username <name> <rest...>', modes: ['config'], help: '<name> [privilege <0-15>] secret|password <password>', run: (s, [name, rest]) => parseUsername(s, name!, rest!) },
  { syntax: 'no username <name>', modes: ['config'], help: 'Delete a local user', run: (s, [name]) => void requireIos(s).mgmt.users.delete(name!) },

  // Lines
  { syntax: 'line vty <first> <last>', modes: ['config', 'config-line'], help: 'Virtual terminal lines (telnet and SSH)', run: (s, [first, last]) => {
    const mgmt = requireIos(s).mgmt;
    int(first, 0, 15);
    mgmt.vtyLast = Math.max(mgmt.vtyLast, int(last, 0, 15));
    s.currentLine = mgmt.vty;
    s.mode = 'config-line';
  } },
  { syntax: 'line console <n>', modes: ['config', 'config-line'], help: 'The console port', run: (s, [n]) => {
    int(n, 0, 0);
    s.currentLine = requireIos(s).mgmt.console;
    s.mode = 'config-line';
  } },
  { syntax: 'password <password...>', modes: ['config-line'], help: 'Line password (used by `login`)', run: (s, [pw]) => void (line(s).password = password(pw!)) },
  { syntax: 'no password', modes: ['config-line'], help: 'Remove the line password', run: (s) => void (line(s).password = undefined) },
  { syntax: 'login', modes: ['config-line'], help: 'Ask for the line password', run: (s) => {
    const l = line(s);
    l.login = 'line';
    if (l.password === undefined) return '% Login disabled on line, until \'password\' is set';
  } },
  { syntax: 'login local', modes: ['config-line'], help: 'Ask for a username and password from the local user database', run: (s) => void (line(s).login = 'local') },
  { syntax: 'no login', modes: ['config-line'], help: 'No login at all (anyone gets in)', run: (s) => void (line(s).login = 'none') },
  {
    syntax: 'access-class <acl> in',
    modes: ['config-line'],
    help: 'Filter incoming VTY connections with an IP access list',
    run: (s, [acl]) => {
      if (!(s.device instanceof L3Device) || s.device.kind === 'firewall' || line(s) !== requireIos(s).mgmt.vty) throw new Error(INVALID);
      line(s).accessClass = acl!;
    },
  },
  { syntax: 'ipv6 access-class <acl> in', modes: ['config-line'], help: 'Filter IPv6 logins with an IPv6 access list', run: (s, [acl]) => void (line(s).accessClass6 = acl!) },
  { syntax: 'no ipv6 access-class <acl> in', modes: ['config-line'], help: 'Remove the IPv6 access class', run: (s) => void (line(s).accessClass6 = undefined) },
  { syntax: 'no access-class <acl> in', modes: ['config-line'], help: 'Remove the VTY access class', run: (s) => void (line(s).accessClass = undefined) },
  { syntax: 'transport input <list...>', modes: ['config-line'], help: 'ssh | telnet | all | none', choices: ['ssh', 'telnet', 'all', 'none'], run: (s, [list]) => void (line(s).transport = transports(list!)) },
  { syntax: 'exec-timeout <minutes>', modes: ['config-line'], help: 'Log idle sessions out', run: (s, [m]) => void (line(s).execTimeout = [int(m, 0, 35791), 0]) },
  { syntax: 'exec-timeout <minutes> <seconds>', modes: ['config-line'], help: 'Log idle sessions out', run: (s, [m, sec]) => void (line(s).execTimeout = [int(m, 0, 35791), int(sec, 0, 2147483)]) },
  { syntax: 'logging synchronous', modes: ['config-line'], help: 'Do not let log messages break up typing', run: (s) => void (line(s).loggingSynchronous = true) },
  { syntax: 'no logging synchronous', modes: ['config-line'], help: 'Print log messages at once', run: (s) => void (line(s).loggingSynchronous = false) },

  // SSH server and client
  { syntax: 'ip domain-name <name>', modes: ['config'], help: 'Default domain name (needed for RSA keys)', run: (s, [name]) => void (requireIos(s).mgmt.domainName = name) },
  { syntax: 'ip domain name <name>', modes: ['config'], help: 'Default domain name (needed for RSA keys)', run: (s, [name]) => void (requireIos(s).mgmt.domainName = name) },
  { syntax: 'no ip domain-name', modes: ['config'], help: 'Remove the domain name', run: (s) => void (requireIos(s).mgmt.domainName = undefined) },
  { syntax: 'no ip domain name', modes: ['config'], help: 'Remove the domain name', run: (s) => void (requireIos(s).mgmt.domainName = undefined) },
  { syntax: 'crypto key generate rsa', modes: ['config'], help: 'Generate RSA keys (turns on SSH)', run: (s) => {
    const name = keyName(s);
    s.io.ask('How many bits in the modulus [512]: ', (answer) => {
      const bits = answer === '' ? 512 : Number(answer);
      if (!Number.isInteger(bits) || bits < 360 || bits > 4096) return '% Invalid modulus';
      return generateKeys(s, bits);
    });
    return `${name}\nChoose the size of the key modulus in the range of 360 to 4096 for your\n  General Purpose Keys. Choosing a key modulus greater than 512 may take\n  a few minutes.\n`;
  } },
  { syntax: 'crypto key generate rsa modulus <bits>', modes: ['config'], help: 'Generate RSA keys of this size', run: (s, [bits]) => `${keyName(s)}\n\n${generateKeys(s, Number(bits))}` },
  { syntax: 'crypto key generate rsa general-keys modulus <bits>', modes: ['config'], help: 'Generate RSA keys of this size', run: (s, [bits]) => `${keyName(s)}\n\n${generateKeys(s, Number(bits))}` },
  { syntax: 'crypto key zeroize rsa', modes: ['config'], help: 'Delete the RSA keys (turns off SSH)', run: (s) => {
    const d = requireIos(s);
    if (!d.mgmt.sshEnabled) return '% No Signature RSA Keys found in configuration.';
    d.mgmt.rsaModulus = undefined;
    d.log.push(`%SSH-5-DISABLED: SSH ${d.mgmt.sshVersionLabel} has been disabled`);
  } },
  { syntax: 'ip ssh version <n>', modes: ['config'], help: '1 | 2', run: (s, [n]) => {
    const mgmt = requireIos(s).mgmt;
    const v = int(n, 1, 2) as 1 | 2;
    if (v === 2 && (mgmt.rsaModulus ?? 0) < 768) throw new Error('Please create RSA keys to enable SSH (and of atleast 768 bits for SSH v2).');
    mgmt.sshVersion = v;
  } },
  { syntax: 'no ip ssh version', modes: ['config'], help: 'Accept both SSH versions (1.99)', run: (s) => void (requireIos(s).mgmt.sshVersion = undefined) },
  { syntax: 'show ip ssh', modes: EXEC, help: 'SSH server state and version', run: (s) => showIpSsh(s) },
  { syntax: 'ssh <args...>', modes: EXEC, help: '-l <user> <ip>: open an SSH session', run: (s, [rest]) => {
    const { user, host: target } = parseSsh(rest!.split(/\s+/));
    if (!target || (/^[\d.]+$/.test(target) && !isValidIp(target))) throw new Error(INVALID);
    if (!user) throw new Error('No user specified');
    const resolved = resolveHost(s, target);
    if ('error' in resolved) return resolved.error;
    const host = resolved.address;
    const d = requireIp(s);
    mayOpen(s, 'ssh');
    const r = d.connect(host, 22);
    d.network?.run();
    if (r.status === 'open') return resolved.banner + beginLogin(s.io, d, host, 'ssh', user, (dev, prio, u, place) => s.spawn(dev, prio, u, place), r);
    if (r.status === 'refused') return '% Connection refused by remote host';
    if (r.status === 'timeout') return '% Connection timed out; remote host not responding';
    return '% Destination unreachable; gateway or host down';
  } },

  // Clock and NTP
  { syntax: 'clock set <time> <day> <month> <year>', modes: ['privileged'], help: 'hh:mm:ss day month year (local time)', run: (s, [t, a, b, y]) => {
    const ntp = requireIos(s).ntp;
    ntp.set(parseClockSet(t!, a!, b!, y!, ntp.timezone));
  } },
  { syntax: 'clock timezone <name> <hours>', modes: ['config'], help: 'Time zone name and offset from UTC', run: (s, [name, h]) => void (requireIos(s).ntp.timezone = { name: name!, hours: int(h, -23, 23), minutes: 0 }) },
  { syntax: 'clock timezone <name> <hours> <minutes>', modes: ['config'], help: 'Time zone name and offset from UTC', run: (s, [name, h, m]) => void (requireIos(s).ntp.timezone = { name: name!, hours: int(h, -23, 23), minutes: int(m, 0, 59) }) },
  { syntax: 'no clock timezone', modes: ['config'], help: 'Back to UTC', run: (s) => void (requireIos(s).ntp.timezone = { name: 'UTC', hours: 0, minutes: 0 }) },
  { syntax: 'ntp server <ip>', modes: ['config'], help: 'Synchronize the clock from this server', run: (s, [server]) => {
    const ntp = requireIos(s).ntp;
    if (!ntp.servers.includes(ip(server))) ntp.servers.push(server!);
  } },
  { syntax: 'no ntp server <ip>', modes: ['config'], help: 'Stop using this server', run: (s, [server]) => {
    const ntp = requireIos(s).ntp;
    const k = ntp.servers.indexOf(server!);
    if (k >= 0) ntp.servers.splice(k, 1);
    if (ntp.sync?.server === server) ntp.sync = undefined;
  } },
  { syntax: 'ntp master', modes: ['config'], help: 'Serve this clock as the reference (stratum 8)', run: (s) => void (requireIos(s).ntp.master = 8) },
  { syntax: 'ntp master <stratum>', modes: ['config'], help: 'Serve this clock as the reference at this stratum', run: (s, [n]) => void (requireIos(s).ntp.master = int(n, 1, 15)) },
  { syntax: 'no ntp master', modes: ['config'], help: 'Stop being an NTP master', run: (s) => void (requireIos(s).ntp.master = undefined) },
  { syntax: 'show clock', modes: EXEC, help: 'The time on this device', run: (s) => requireIos(s).ntp.showClock() },
  { syntax: 'show clock detail', modes: EXEC, help: 'The time and where it came from', run: (s) => requireIos(s).ntp.showClock(true) },
  { syntax: 'show ntp status', modes: EXEC, help: 'NTP synchronization and stratum', run: (s) => requireIos(s).ntp.showStatus() },
  { syntax: 'show ntp associations detail', modes: EXEC, help: 'Each NTP server in full', run: (s) => requireIos(s).ntp.showAssociationsDetail() },
  { syntax: 'show ntp associations', modes: EXEC, help: 'NTP servers and their state', run: (s) => requireIos(s).ntp.showAssociations() },
];
