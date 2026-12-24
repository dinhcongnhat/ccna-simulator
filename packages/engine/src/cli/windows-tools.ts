import { isValidIp, prefixToMask } from '../core/addressing';
import type { Pc } from '../devices/pc';
import { WEB_EPOCH } from '../services/http';
import { formatRecord } from '../services/dns';
import type { DriveCommands } from './pc-files';
import { hostProcesses } from './host-commands';
import type { Interaction } from './remote';

/** What the command prompt and PowerShell have besides the network tools in pc-shell. */
export interface WindowsContext {
  pc: Pc;
  io: Interaction;
  drive: DriveCommands;
  env: Map<string, string>;
  /** An address, or a name the DNS server resolves. */
  host(name: string | undefined): { address: string; name?: string } | undefined;
}

const clock = (pc: Pc) => new Date(WEB_EPOCH + (pc.network?.scheduler.now ?? 0));
const two = (n: number) => String(n).padStart(2, '0');
const list = (rows: [string, string | undefined][]) => ['', ...rows.map(([k, v]) => `${k.padEnd(24)} : ${v ?? ''}`), ''].join('\n');

function reach(pc: Pc, address: string): { ok: boolean; ms: number } {
  const [r] = pc.ping(address, 1);
  pc.network?.run();
  return { ok: r?.success ?? false, ms: Math.round((r as { rttMs?: number } | undefined)?.rttMs ?? 0) };
}

function testConnection(c: WindowsContext, args: string[]): string {
  let port: number | undefined;
  let target: string | undefined;
  for (let k = 0; k < args.length; k++) {
    const a = args[k]!.toLowerCase();
    if (a === '-port' || a === '-p') port = Number(args[++k]);
    else if (a === '-computername') target = args[++k];
    else if (!a.startsWith('-')) target = args[k];
  }
  if (!target || (port !== undefined && !(Number.isInteger(port) && port > 0 && port < 65536))) return 'Usage: Test-NetConnection <host> [-Port <1-65535>]';
  const { pc } = c;
  const host = c.host(target);
  if (!host) return `WARNING: Name resolution of ${target} failed`;
  const rows: [string, string | undefined][] = [['ComputerName', target], ['RemoteAddress', host.address]];
  const warn: string[] = [];
  if (port !== undefined) {
    const r = pc.connect(host.address, port);
    pc.network?.run();
    const open = r.status === 'open';
    if (open) pc.tcpClose(r);
    else warn.push(`WARNING: TCP connect to (${host.address} : ${port}) failed`);
    rows.push(['RemotePort', String(port)], ['InterfaceAlias', pc.nic.name], ['SourceAddress', pc.nic.ip?.address], ...(open ? [] : ([['PingSucceeded', reach(pc, host.address).ok ? 'True' : 'False']] as [string, string][])), ['TcpTestSucceeded', open ? 'True' : 'False']);
  } else {
    const r = reach(pc, host.address);
    if (!r.ok) warn.push(`WARNING: Ping to ${host.address} failed`);
    rows.push(['InterfaceAlias', pc.nic.name], ['SourceAddress', pc.nic.ip?.address], ['PingSucceeded', r.ok ? 'True' : 'False'], ...(r.ok ? ([['PingReplyDetails (RTT)', `${r.ms} ms`]] as [string, string][]) : []));
  }
  return [...warn, list(rows)].join('\n');
}

function resolveDns(pc: Pc, args: string[]): string {
  const words: string[] = [];
  let type = 'A';
  let server = pc.dnsServer;
  for (let k = 0; k < args.length; k++) {
    if (/^-type$/i.test(args[k]!)) type = args[++k]?.toUpperCase() ?? '';
    else if (/^-server$/i.test(args[k]!)) server = args[++k];
    else if (/^-name$/i.test(args[k]!)) words.unshift(args[++k] ?? '');
    else if (!args[k]!.startsWith('-')) words.push(args[k]!);
  }
  const name = words[0];
  if (words[1]) type = words[1].toUpperCase();
  if (!name || !['A', 'AAAA', 'CNAME', 'MX', 'NS', 'PTR', 'SOA', 'TXT'].includes(type)) return 'Usage: Resolve-DnsName <name> [-Type A|AAAA|CNAME|MX|NS|PTR|SOA|TXT] [-Server <ip>]';
  if (!server || !isValidIp(server)) return `Resolve-DnsName : ${name} : No DNS servers configured for local system`;
  const suffix = pc.searchSuffix;
  const full = !name.includes('.') && suffix ? `${name}.${suffix}` : name;
  const r = pc.dnsQuery(server, full, type as 'A');
  if (r.status !== 'answer') return `Resolve-DnsName : ${full} : This operation returned because the timeout period expired`;
  const answers = r.reply.answers ?? [];
  if (r.reply.rcode && r.reply.rcode !== 'NOERROR') return `Resolve-DnsName : ${full} : DNS name does not exist`;
  if (!answers.length) return `Resolve-DnsName : ${full} : No records found for given DNS query`;
  return ['', `${'Name'.padEnd(34)}${'Type'.padEnd(7)}${'TTL'.padEnd(8)}Data`, `${'----'.padEnd(34)}${'----'.padEnd(7)}${'---'.padEnd(8)}----`, ...answers.map((a) => (typeof a.data === 'string' ? `${a.name.padEnd(34)}${a.type.padEnd(7)}${String(a.ttl ?? '').padEnd(8)}${a.data}` : formatRecord(a)))].join('\n');
}

const TRANSFER_ERRORS = { 'not-found': 'File not found', 'login-failed': '530 Login incorrect.', refused: 'Connection refused', timeout: 'Connection timed out', 'no-route': 'Network is unreachable' } as const;

/** `tftp [-i] host get|put source [destination]`. */
function tftp(c: WindowsContext, args: string[]): string {
  const [host, op, source, dest = source] = args.filter((a) => a.toLowerCase() !== '-i');
  const verb = op?.toLowerCase();
  if (!host || !source || (verb !== 'get' && verb !== 'put')) return 'TFTP [-i] host [GET | PUT] source [destination]';
  const to = c.host(host)?.address;
  if (!to || !isValidIp(to)) return `Invalid host name: ${host}`;
  if (verb === 'put') {
    const data = c.drive.readText(source);
    if (data === undefined) return `Can't open file ${source}`;
    const r = c.pc.transfer(to, { protocol: 'tftp', op: 'put', file: dest!, data });
    return r.status === 'ok' ? `Transfer successful: ${data.length} bytes` : r.status === 'timeout' ? 'Timeout occurred\n\nConnect request failed' : `Error on server : ${TRANSFER_ERRORS[r.status]}`;
  }
  const r = c.pc.transfer(to, { protocol: 'tftp', op: 'get', file: source });
  if (r.status !== 'ok') return r.status === 'timeout' ? 'Timeout occurred\n\nConnect request failed' : `Error on server : ${TRANSFER_ERRORS[r.status]}`;
  const problem = c.drive.saveText(dest!, r.data ?? '');
  return problem ?? `Transfer successful: ${(r.data ?? '').length} bytes`;
}

/** `ftp host`: a login, then get, put and quit until the user leaves. */
function ftp(c: WindowsContext, args: string[]): string {
  const name = args.find((a) => !a.startsWith('-'));
  if (!name) return 'Usage: ftp <host>';
  const to = c.host(name)?.address;
  if (!to || !isValidIp(to)) return `Unknown host ${name}.`;
  const conn = c.pc.connect(to, 21);
  c.pc.network?.run();
  if (conn.status !== 'open') return `> ftp: connect :${conn.status === 'refused' ? 'Connection refused' : conn.status === 'no-route' ? 'Network is unreachable' : 'Connection timed out'}`;
  c.pc.tcpClose(conn);
  let username = '';
  let password = '';
  const command = (line: string): string => {
    const [verb = '', a, b = a] = line.trim().split(/\s+/);
    switch (verb.toLowerCase()) {
      case 'quit':
      case 'bye':
      case 'exit':
        return '221 Goodbye.';
      case '':
        break;
      case 'ascii':
      case 'binary':
      case 'bin': {
        c.io.ask('ftp> ', command);
        return `200 Type set to ${verb.toLowerCase() === 'ascii' ? 'A' : 'I'}.`;
      }
      case 'get':
      case 'recv':
      case 'put':
      case 'send': {
        c.io.ask('ftp> ', command);
        if (!a) return `Usage: ${verb} <file> [name]`;
        const up = verb.toLowerCase() === 'put' || verb.toLowerCase() === 'send';
        const data = up ? c.drive.readText(a) : undefined;
        if (up && data === undefined) return `${a}: File not found`;
        const r = c.pc.transfer(to, { protocol: 'ftp', op: up ? 'put' : 'get', file: up ? b! : a, data, username, password });
        if (r.status !== 'ok') return r.status === 'not-found' ? '550 Failed to open file.' : TRANSFER_ERRORS[r.status];
        const problem = up ? undefined : c.drive.saveText(b!, r.data ?? '');
        const size = (up ? data! : (r.data ?? '')).length;
        return problem ?? `200 PORT command successful.\n150 Ok to ${up ? 'send data' : 'open data connection'}.\n226 Transfer complete.\nftp: ${size} bytes ${up ? 'sent' : 'received'}.`;
      }
      case 'help':
      case '?':
        c.io.ask('ftp> ', command);
        return 'Commands:  get  put  ascii  binary  quit';
      default:
        c.io.ask('ftp> ', command);
        return 'Invalid command.';
    }
    c.io.ask('ftp> ', command);
    return '';
  };
  c.io.ask(`User (${to}:(none)): `, (u) => {
    username = u.trim();
    c.io.ask('Password: ', (p) => {
      password = p;
      const r = c.pc.transfer(to, { protocol: 'ftp', op: 'get', file: '', username, password });
      c.io.ask('ftp> ', command);
      return r.status === 'login-failed' ? '530 Login incorrect.\nLogin failed.' : '230 Login successful.';
    }, true);
    return '331 Please specify the password.';
  });
  return `Connected to ${to}.\n220 (OneNetLab FTP service)`;
}

function taskkill(pc: Pc, args: string[]): string {
  const at = (flag: string) => args.findIndex((a) => a.toLowerCase().replace('-', '/') === flag);
  const im = at('/im') >= 0 ? args[at('/im') + 1]?.toLowerCase() : undefined;
  const pid = at('/pid') >= 0 ? Number(args[at('/pid') + 1]) : undefined;
  if (im === undefined && pid === undefined) return 'ERROR: Invalid syntax. Type "TASKKILL /IM <image> | /PID <number> [/F]".';
  const hits = hostProcesses(pc).filter((p) => (pid !== undefined ? p.pid === pid : p.image.toLowerCase() === im || p.image.toLowerCase().startsWith(`${im} `)));
  if (!hits.length) return `ERROR: The process "${im ?? pid}" not found.`;
  return hits.map((p) => {
    if (!p.stop) return `ERROR: The process with PID ${p.pid} could not be terminated.\nReason: This is critical system process. Taskkill cannot end this process.`;
    p.stop();
    return `SUCCESS: The process "${p.image}" with PID ${p.pid} has been terminated.`;
  }).join('\n');
}

/** Restart: the cable goes down and up, caches empty, and DHCP asks again. */
function shutdown(pc: Pc, args: string[]): string {
  const flag = args[0]?.toLowerCase().replace('-', '/');
  if (flag !== '/r') return flag === '/s' ? 'This computer cannot switch itself back on, so it is not shut down. Use the power switch in the Physical tab, or shutdown /r to restart.' : 'Usage: shutdown /r [/t <seconds>]    Restart this computer';
  pc.powered = false;
  pc.network?.converge();
  pc.powered = true;
  pc.arpTable.clear();
  pc.flushDns();
  if (pc.dhcp) pc.renew();
  pc.network?.converge();
  return 'The computer restarted.';
}

function nbtstat(c: WindowsContext, args: string[]): string {
  const { pc } = c;
  const names = (who: Pc) => {
    const n = who.hostname.toUpperCase().slice(0, 15);
    return ['', '           NetBIOS Remote Machine Name Table', '', '       Name               Type         Status', '    ---------------------------------------------', `    ${n.padEnd(15)}<00>  UNIQUE      Registered`, ...(who.tcpListening.includes(445) ? [`    ${n.padEnd(15)}<20>  UNIQUE      Registered`] : []), `    ${'WORKGROUP'.padEnd(15)}<00>  GROUP       Registered`, '', `    MAC Address = ${who.nic.mac.replaceAll('.', '').toUpperCase().match(/../g)!.join('-')}`].join('\n');
  };
  const head = `\n${pc.nic.name}:\nNode IpAddress: [${pc.nic.ip?.address ?? '0.0.0.0'}] Scope Id: []\n`;
  if (args[0]?.toLowerCase() === '-n') return head + names(pc).replace('Remote Machine', 'Local');
  if (args[0]?.toLowerCase() !== '-a' || !args[1]) return 'NBTSTAT [-a RemoteName] [-A IP address] [-n]';
  const address = c.host(args[1])?.address;
  const far = address && reach(pc, address).ok ? [...(pc.network?.devices.values() ?? [])].find((d): d is Pc => 'shares' in d && d.interfaces.some((i) => i.ip?.address === address)) : undefined;
  return head + (far ? names(far) : '\n    Host not found.');
}

/** Runs a Windows command that is not a network tool of pc-shell; undefined when there is none by that name. */
export function windowsTool(c: WindowsContext, cmd: string, args: string[]): string | undefined {
  const { pc } = c;
  const t = clock(pc);
  switch (cmd) {
    case 'whoami':
      return `${pc.hostname.toLowerCase()}\\${c.env.get('USERNAME')!.toLowerCase()}`;
    case 'set': {
      const line = args.join(' ');
      const m = /^([A-Za-z_]\w*)=(.*)$/.exec(line);
      if (m) {
        if (m[2]) c.env.set(m[1]!.toUpperCase(), m[2]);
        else c.env.delete(m[1]!.toUpperCase());
        return '';
      }
      const all = [...c.env, ['COMPUTERNAME', pc.hostname.toUpperCase()] as [string, string]].filter(([k]) => k.startsWith(line.toUpperCase())).sort(([a], [b]) => a.localeCompare(b));
      return all.length ? all.map(([k, v]) => `${k}=${v}`).join('\n') : `Environment variable ${line} not defined`;
    }
    case 'date':
      return `${args[0]?.toLowerCase() === '/t' ? '' : 'The current date is: '}${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][t.getUTCDay()]} ${two(t.getUTCMonth() + 1)}/${two(t.getUTCDate())}/${t.getUTCFullYear()}`;
    case 'time':
      return args[0]?.toLowerCase() === '/t' ? `${two(t.getUTCHours() % 12 || 12)}:${two(t.getUTCMinutes())} ${t.getUTCHours() < 12 ? 'AM' : 'PM'}` : `The current time is: ${two(t.getUTCHours())}:${two(t.getUTCMinutes())}:${two(t.getUTCSeconds())}.${two(Math.floor(t.getUTCMilliseconds() / 10))}`;
    case 'taskkill':
      return taskkill(pc, args);
    case 'shutdown':
      return shutdown(pc, args);
    case 'nbtstat':
      return nbtstat(c, args);
    case 'tftp':
      return tftp(c, args);
    case 'ftp':
      return ftp(c, args);
    case 'test-netconnection':
    case 'tnc':
      return testConnection(c, args);
    case 'resolve-dnsname':
      return resolveDns(pc, args);
    case 'get-netipaddress': {
      const v4 = pc.nic.ip;
      const block = (address: string, family: string, prefix: number, origin: string) => list([['IPAddress', address], ['InterfaceAlias', pc.nic.name], ['AddressFamily', family], ['Type', 'Unicast'], ['PrefixLength', String(prefix)], ['PrefixOrigin', origin], ['AddressState', pc.nic.isUp ? 'Preferred' : 'Tentative']]);
      return [block(pc.ipv6.linkLocal(pc.nic).toLowerCase(), 'IPv6', 64, 'WellKnown'), ...pc.ipv6.globals(pc.nic).map((a) => block(a.address.toLowerCase(), 'IPv6', a.prefix, 'Manual or RouterAdvertisement')), ...(v4 ? [block(v4.address, 'IPv4', v4.prefix, pc.apipa ? 'WellKnown' : pc.dhcp ? 'Dhcp' : 'Manual')] : [])].join('');
    }
    case 'get-netipconfiguration':
    case 'gip':
      return list([['InterfaceAlias', pc.nic.name], ['NetAdapter.Status', pc.nic.isUp ? 'Up' : 'Disconnected'], ['IPv4Address', pc.nic.ip && `${pc.nic.ip.address} (${prefixToMask(pc.nic.ip.prefix)})`], ...pc.ipv6.globals(pc.nic).map((a): [string, string] => ['IPv6Address', a.address.toLowerCase()]), ['IPv6DefaultGateway', pc.gateway6?.toLowerCase()], ['IPv4DefaultGateway', pc.defaultGateway], ['DNSServer', pc.dnsServer]]);
    default:
      return undefined;
  }
}
