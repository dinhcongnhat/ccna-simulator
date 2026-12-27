import { showSpan } from './commands-switch-show';
import { stackInventory } from './commands-stack';
import { LICENSES } from './commands-reload';
import { shortName, type Interface } from '../devices/device';
import { PORT_TYPES, cageOf } from '../devices/ports';
import { hardwareName } from './commands-qos';
import { IosDevice } from '../devices/ios-device';
import { duplexOf, portSpeedMbps } from '../devices/device';
import { showCpuHistory } from '../services/cpu';
import { Router } from '../devices/router';
import { Switch } from '../devices/switch';
import { parseBanner, syslogLevel, type BannerKind, type SpanDirection, type VtpMode } from '../services/system-extras';
import { EXEC, INVALID, abbrev, iface, int, ip, requireIos, requireSwitch, vlanId, type Command, type Session, wrong } from './common';
import { showInterfaceDetail } from './commands-qos';
import { LEGACY_VLANS, formatVlanList, runningConfig, showInterfacesSwitchport, showVlanBrief, vlanRow, vlanStatus } from './show';

/**
 * Everyday IOS commands outside any one protocol: terminal settings, command history, banners,
 * syslog targets, login hardening, the full `show interfaces` / `show vlan` family, VTP identity,
 * voice VLANs, DTP, PoE, static MAC entries and SPAN sessions.
 */

const PORT_MODES: Session['mode'][] = ['config-if', 'config-if-range'];
const IF_ALL: Session['mode'][] = ['config-if', 'config-if-range', 'config-subif'];

/** Per-session terminal state (`terminal length`, `terminal width`, `terminal monitor`, history). */
export interface TerminalSettings {
  length: number;
  width: number;
  monitor: boolean;
  historySize: number;
}

export interface SessionWithTerminal extends Session {
  readonly history: string[];
  readonly terminal: TerminalSettings;
}

function term(s: Session): SessionWithTerminal {
  return s as SessionWithTerminal;
}

function physical(s: Session): Interface {
  const i = iface(s);
  if (i.kind !== 'physical' && i.kind !== 'port-channel') throw new Error(INVALID);
  return i;
}

function switchPort(s: Session): Interface {
  requireSwitch(s);
  return physical(s);
}

/** Cisco dotted MAC (`0000.1111.2222`), also accepting colon or dash separated forms. */
function ciscoMac(arg: string | undefined): string {
  const hex = (arg ?? '').toLowerCase().replace(/[.:-]/g, '');
  if (!/^[0-9a-f]{12}$/.test(hex)) throw new Error(INVALID);
  return `${hex.slice(0, 4)}.${hex.slice(4, 8)}.${hex.slice(8, 12)}`;
}

// ---------------------------------------------------------------------------
// show helpers
// ---------------------------------------------------------------------------

function showAllInterfaces(d: IosDevice): string {
  return d.interfaces.map((i) => showInterfaceDetail(i)).join('\n');
}

function showInterfacesDescription(d: IosDevice): string {
  const rows = d.interfaces.map((i) => {
    const status = !i.adminUp ? 'admin down' : i.isUp ? 'up' : 'down';
    const protocol = i.isUp ? 'up' : 'down';
    return `${shortName(i.name).padEnd(31)}${status.padEnd(15)}${protocol.padEnd(9)}${i.description ?? ''}`;
  });
  return ['Interface                      Status         Protocol Description', ...rows].join('\n');
}

function showRunningInterface(d: IosDevice, i: Interface): string {
  const lines = runningConfig(d).split('\n');
  const start = lines.findIndex((l) => l === `interface ${i.name}`);
  if (start === -1) throw new Error(INVALID);
  const block = [lines[start]!];
  for (let k = start + 1; k < lines.length && lines[k]!.startsWith(' '); k++) block.push(lines[k]!);
  const body = [...block, 'end'];
  const bytes = body.join('\n').length + 1;
  return ['Building configuration...', '', `Current configuration : ${bytes} bytes`, '!', ...body].join('\n');
}

function showHistory(s: Session): string {
  const t = term(s);
  return t.history.slice(-t.terminal.historySize).map((h) => `  ${h}`).join('\n');
}

function showTerminal(s: Session): string {
  const t = term(s).terminal;
  return [
    `Line 0, Location: "", Type: ""`,
    `Length: ${t.length} lines, Width: ${t.width} columns`,
    'Baud rate (TX/RX) is 9600/9600, no parity, 2 stopbits, 8 databits',
    `Status: PSI Enabled, Ready, Active${t.monitor ? ', Automore On, Notify Process' : ''}`,
    'Capabilities: none',
    'Modem state: Ready',
    `History is enabled, history size is ${t.historySize}.`,
    'DNS resolution in show commands is enabled',
    'Full user help is disabled',
    'Allowed input transports are none.',
    'Allowed output transports are telnet ssh.',
    'Preferred transport is telnet.',
    'No output characters are padded',
  ].join('\n');
}

function showProcessesCpu(d: IosDevice): string {
  const [five, one, fiveMin] = d.cpu.averages();
  const share = (v: number) => `${(v - 1).toFixed(2)}%`.padStart(7);
  const procs: [number, string][] = [
    [1, 'Chunk Manager'],
    [2, 'Load Meter'],
    [3, 'Exec'],
    [4, 'Check heaps'],
    [5, 'Pool Manager'],
    [6, d instanceof Switch ? 'Spanning Tree' : 'IP Input'],
    [7, 'CDP Protocol'],
    [8, 'ARP Input'],
    [9, 'Net Background'],
    [10, 'Logger'],
  ];
  return [
    `CPU utilization for five seconds: ${five}%/${Math.max(0, five - 1)}%; one minute: ${one}%; five minutes: ${fiveMin}%`,
    ' PID Runtime(ms)     Invoked      uSecs   5Sec   1Min   5Min TTY Process',
    ...procs.map(([pid, name]) => `${String(pid).padStart(4)}${String(pid * 13).padStart(13)}${String(pid * 211).padStart(12)}${String(61).padStart(11)}${pid === 6 ? share(five) + share(one) + share(fiveMin) : '  0.00%  0.00%  0.00%'}   0 ${name}`),
  ].join('\n');
}

/**
 * The chassis as the simulator models it: a 23 C room, warmed by the CPU load and by every port that
 * is up. The fans follow the temperature. A device that answers has power.
 */
function showEnvironment(d: IosDevice): string {
  const ports = d.interfaces.filter((i) => i.kind === 'physical' && i.isUp).length;
  const [load] = d.cpu.averages();
  const inlet = 23;
  const hotspot = Math.round(inlet + 12 + load * 0.25 + ports * 0.4);
  const state = hotspot < 55 ? 'GREEN' : hotspot < 65 ? 'YELLOW' : 'RED';
  return [
    `SYSTEM FAN is OK (${Math.min(100, Math.round(30 + (hotspot - inlet) * 1.2))}% speed)`,
    `SYSTEM TEMPERATURE is ${state === 'GREEN' ? 'OK' : state === 'YELLOW' ? 'WARNING' : 'CRITICAL'}`,
    `Inlet Temperature Value: ${inlet} Degree Celsius`,
    `Hotspot Temperature Value: ${hotspot} Degree Celsius`,
    `Temperature State: ${state}`,
    'Yellow Threshold : 55 Degree Celsius',
    'Red Threshold    : 65 Degree Celsius',
    'POWER SUPPLY is PRESENT',
  ].join('\n');
}

function showMemory(d: IosDevice): string {
  const total = d instanceof Router ? 491520 * 1024 : 65536 * 1024;
  const used = Math.round(total * 0.27);
  return [
    '                Head    Total(b)     Used(b)     Free(b)   Lowest(b)  Largest(b)',
    `Processor   2A6B7C0  ${String(total).padStart(10)}  ${String(used).padStart(10)}  ${String(total - used).padStart(10)}  ${String(total - used - 4096).padStart(10)}  ${String(Math.round((total - used) * 0.9)).padStart(10)}`,
    `      I/O   7C00000    33554432     8429904    25124528    25010000    25120000`,
  ].join('\n');
}

/** What Cisco sells the module as. */
const MODULE_PID: Record<string, string> = {
  '1000BASE-SX': 'GLC-SX-MMD', '1000BASE-LX': 'GLC-LH-SMD', '1000BASE-EX': 'GLC-EX-SMD', '1000BASE-ZX': 'GLC-ZX-SMD', '1000BASE-T': 'GLC-TE',
  '10GBASE-SR': 'SFP-10G-SR', '10GBASE-LR': 'SFP-10G-LR', '10GBASE-ER': 'SFP-10G-ER', '10GBASE-ZR': 'SFP-10G-ZR', '10GBASE-T': 'SFP-10G-T-X',
  '25GBASE-SR': 'SFP-25G-SR-S', '25GBASE-LR': 'SFP-10/25G-LR-S',
  '40GBASE-SR4': 'QSFP-40G-SR4', '40GBASE-LR4': 'QSFP-40G-LR4', '40GBASE-ER4': 'QSFP-40G-ER4',
  '100GBASE-SR4': 'QSFP-100G-SR4-S', '100GBASE-LR4': 'QSFP-100G-LR4-S', '100GBASE-ER4L': 'QSFP-100G-ER4L-S',
};

/** The modules in the cages, as `show inventory` lists them. */
function optics(d: IosDevice): string[] {
  return d.interfaces.filter((p) => p.media === 'fiber').flatMap((p) => {
    const dac = p.link?.cable === 'sfp-dac';
    if (!p.transceiver && !dac) return [];
    const serial = `AVD${[...p.mac.replaceAll('.', '')].reduce((k, c) => (k * 31 + c.charCodeAt(0)) % 90_000_000, 7) + 10_000_000}`;
    const pid = p.transceiver ? MODULE_PID[p.transceiver.type]! : { sfp: 'SFP-H10GB-CU3M', 'sfp+': 'SFP-H10GB-CU3M', sfp28: 'SFP-H25G-CU3M', qsfp28: 'QSFP-100G-CU3M' }[cageOf(p)!];
    return ['', `NAME: "${p.name}", DESCR: "${p.transceiver ? `${p.transceiver.type.replace('BASE', 'Base')} SFP`.replace(/^(\d{2,})(.*) SFP$/, (_, g: string, rest: string) => (Number(g) < 1000 ? `${Number(g) >= 40 ? 'QSFP' : 'SFP'} ${g}${rest}` : `${g}${rest} SFP`)) : `${pid.startsWith('Q') ? 'QSFP' : 'SFP'} direct attach copper cable`}"`, `PID: ${pid.padEnd(19)}, VID: V01  , SN: ${serial}`];
  });
}

/** `show interfaces stats`: what a device writes or reads itself goes through its processor, the rest is switched. */
function showSwitchingPaths(ports: Interface[]): string {
  const row = (name: string, v: number[]) => `${name.padStart(24)}${v.map((n) => String(n).padStart(11)).join('')}`;
  return ports.flatMap((p) => {
    const { in: pi, inBytes: bi, out: po, outBytes: bo, inGroup, outGroup } = p.counters;
    if (!pi && !po) return [`${p.name}\nInterface ${p.name} is ${p.isUp ? 'idle' : 'disabled'}`, ''];
    // Broadcasts and multicasts of the control plane are punted.
    const share = (n: number, bytes: number, part: number) => (n ? Math.round((bytes * part) / n) : 0);
    const cpu = [inGroup, share(pi, bi, inGroup), outGroup, share(po, bo, outGroup)];
    const all = [pi, bi, po, bo];
    return [p.name, '          Switching path    Pkts In   Chars In   Pkts Out  Chars Out', row('Processor', cpu), row('Route cache', all.map((v, k) => v - cpu[k]!)), row('Total', all), ''];
  }).join('\n').trimEnd();
}

function showInventory(d: IosDevice): string {
  const pid = d.partNumber;
  const sn = d.serialNumber;
  if (d instanceof Switch && d.stack) return [...stackInventory(d, sn), ...optics(d)].join('\n');
  return [
    `NAME: "${d instanceof Switch ? '1' : 'Chassis'}", DESCR: "${d instanceof Switch ? pid : `${pid} chassis`}"`,
    `PID: ${pid.padEnd(19)}, VID: V01  , SN: ${sn}`,
    ...optics(d),
  ].join('\n');
}

function showLicense(d: IosDevice): string {
  if (!(d instanceof Router)) throw new Error(INVALID);
  return LICENSES.flatMap(([, pkg], k) => [
    `Index ${k + 1} Feature: ${pkg}`,
    '        Period left: Life time',
    '        License Type: Permanent',
    '        License State: Active, In Use',
    '        License Count: Non-Counted',
    '        License Priority: Medium',
  ]).join('\n');
}

function showProtocols(d: IosDevice): string {
  const out = ['Global values:', `  Internet Protocol routing is ${d instanceof Router || (d instanceof Switch && d.ipRouting) ? 'enabled' : 'disabled'}`];
  for (const i of d.interfaces) {
    const state = !i.adminUp ? 'administratively down' : i.isUp ? 'up' : 'down';
    out.push(`${i.name} is ${state}, line protocol is ${i.isUp ? 'up' : 'down'}`);
    if (i.ip) out.push(`  Internet address is ${i.ip.address}/${i.ip.prefix}`);
  }
  return out.join('\n');
}

function showCryptoKey(d: IosDevice): string {
  const bits = d.mgmt.rsaModulus;
  if (bits === undefined) return '% Key name: ' + `${d.hostname}.${d.mgmt.domainName ?? 'local'}` + '\n% No keys found.';
  const name = `${d.hostname}.${d.mgmt.domainName ?? 'local'}`;
  return [
    `% Key pair was generated at: 00:00:00 UTC Jan 1 2026`,
    `Key name: ${name}`,
    `Key type: RSA KEYS`,
    ` Storage Device: not specified`,
    ` Usage: General Purpose Key`,
    ` Key is not exportable.`,
    ` Key Data (${bits} bit modulus):`,
    '  30820122 300D0609 2A864886 F70D0101 01050003 82010F00 3082010A 02820101',
  ].join('\n');
}

function showVlanFull(sw: Switch): string {
  const brief = showVlanBrief(sw).split('\n');
  const ids = [...new Set([...sw.vlans.keys(), ...LEGACY_VLANS.map((v) => v.id)])].sort((a, b) => a - b);
  const typeRows = ids.map((id) => vlanTypeRow(sw, id));
  return [
    ...brief,
    '',
    'VLAN Type  SAID       MTU   Parent RingNo BridgeNo Stp  BrdgMode Trans1 Trans2',
    '---- ----- ---------- ----- ------ ------ -------- ---- -------- ------ ------',
    ...typeRows,
    '',
    'Remote SPAN VLANs',
    '------------------------------------------------------------------------------',
    [...sw.vlanInfo].some(([, v]) => v.remoteSpan) ? formatVlanList([...sw.vlanInfo].filter(([, v]) => v.remoteSpan).map(([id]) => id)) : '',
    '',
    'Primary Secondary Type              Ports',
    '------- --------- ----------------- ------------------------------------------',
  ].join('\n');
}

/** Type, SAID and MTU of a VLAN, as the second table of `show vlan` has them. */
function vlanTypeRow(sw: Switch, id: number): string {
  const old = sw.vlans.has(id) ? undefined : LEGACY_VLANS.find((v) => v.id === id);
  const mtu = sw.vlanInfo.get(id)?.mtu ?? 1500;
  return `${String(id).padEnd(5)}${(old?.type ?? 'enet').padEnd(6)}${String(100000 + id).padEnd(11)}${String(mtu).padEnd(6)}-      -      -        ${(old?.stp ?? '-').padEnd(5)}-        0      0`;
}

function showVlanOne(sw: Switch, id: number): string {
  const name = sw.vlans.get(id) ?? LEGACY_VLANS.find((v) => v.id === id)?.name;
  if (name === undefined) return `VLAN id ${id} not found in current VLAN database`;
  const ports = [...sw.ports.filter((i) => !i.channelGroup), ...sw.portChannels]
    .filter((i) => !i.routed)
    .filter((i) => (i.mode === 'access' && i.accessVlan === id) || (sw.vlans.has(id) && i.mode === 'trunk' && (i.allowedVlans === 'all' || i.allowedVlans.has(id))))
    .map((i) => shortName(i.name));
  return [
    'VLAN Name                             Status    Ports',
    '---- -------------------------------- --------- -------------------------------',
    vlanRow(id, name, sw.vlans.has(id) ? vlanStatus(sw, id) : 'act/unsup', ports),
    '',
    'VLAN Type  SAID       MTU   Parent RingNo BridgeNo Stp  BrdgMode Trans1 Trans2',
    '---- ----- ---------- ----- ------ ------ -------- ---- -------- ------ ------',
    vlanTypeRow(sw, id),
  ].join('\n');
}

function showVtpStatus(sw: Switch): string {
  const v = sw.extras.vtp;
  const mode = v.mode === 'server' ? 'Server' : v.mode === 'client' ? 'Client' : v.mode === 'transparent' ? 'Transparent' : 'Off';
  return [
    `VTP Version capable             : 1 to 3`,
    `VTP version running             : ${v.version}`,
    `VTP Domain Name                 : ${v.domain}`,
    `VTP Pruning Mode                : Disabled`,
    `VTP Traps Generation            : Disabled`,
    `Device ID                       : ${sw.bridgeMac}`,
    `Configuration last modified by 0.0.0.0 at 0-0-00 00:00:00`,
    '',
    `Feature VLAN:`,
    `--------------`,
    `VTP Operating Mode                : ${mode}`,
    `Maximum VLANs supported locally   : 255`,
    `Number of existing VLANs          : ${sw.vlans.size + 4}`,
    `Configuration Revision            : ${v.mode === 'transparent' || v.mode === 'off' ? 0 : v.revision}`,
  ].join('\n');
}

function macRows(sw: Switch, filter: (e: { vlan: number; mac: string; port: string; type: 'STATIC' | 'DYNAMIC' }) => boolean): string {
  const live = sw.macTable
    .filter((e) => sw.macLookup(e.vlan, e.mac) === e)
    .map((e) => ({ vlan: e.vlan, mac: e.mac, port: shortName(e.port.name), type: 'DYNAMIC' as const }));
  const statics = sw.extras.staticMacs.map((m) => ({ vlan: m.vlan, mac: m.mac, port: m.port === undefined ? 'Drop' : shortName(m.port), type: 'STATIC' as const }));
  const rows = [...statics, ...live].filter(filter).sort((a, b) => a.vlan - b.vlan);
  return [
    '          Mac Address Table',
    '-------------------------------------------',
    '',
    'Vlan    Mac Address       Type        Ports',
    '----    -----------       --------    -----',
    ...rows.map((e) => `${String(e.vlan).padStart(4)}    ${e.mac}    ${e.type.padEnd(12)}${e.port}`),
    `Total Mac Addresses for this criterion: ${rows.length}`,
  ].join('\n');
}

function showPowerInline(sw: Switch): string {
  const rows = sw.ports.map((p) => {
    const admin = p.powerInline ?? 'auto';
    const peer = p.link ? (p.link.a === p ? p.link.b : p.link.a).device : undefined;
    const poweredDevice = admin === 'auto' && p.isUp && peer && peer.kind === 'pc' && ((peer as { isVoip?: boolean }).isVoip || (peer as { isCamera?: boolean }).isCamera);
    const watts = poweredDevice ? '6.3' : '0.0';
    const oper = admin === 'never' ? 'off' : poweredDevice ? 'on' : 'off';
    const label = poweredDevice ? ((peer as { isVoip?: boolean }).isVoip ? 'IP Phone' : 'IP Camera') : 'n/a';
    return `${shortName(p.name).padEnd(10)}${admin.padEnd(6)}${oper.padEnd(11)}${watts.padStart(5)}     ${label.padEnd(19)}${poweredDevice ? '1' : 'n/a'}     15.4`;
  });
  const used = rows.filter((r) => r.includes(' on ')).length * 6.3;
  return [
    'Available:370.0(w)  Used:' + used.toFixed(1) + '(w)  Remaining:' + (370 - used).toFixed(1) + '(w)',
    '',
    'Interface Admin  Oper       Power   Device              Class Max',
    '                            (Watts)',
    '--------- ------ ---------- ------- ------------------- ----- ----',
    ...rows,
  ].join('\n');
}

// ---------------------------------------------------------------------------
// config helpers
// ---------------------------------------------------------------------------

function setBanner(s: Session, kind: BannerKind, text: string): string {
  const d = requireIos(s);
  const parsed = parseBanner(text);
  if (parsed.body !== undefined) {
    d.extras.banners[kind] = parsed.body;
    return '';
  }
  // The delimiter has not closed: IOS keeps reading lines until it does.
  const collected: string[] = [parsed.rest];
  const more = (line: string): string => {
    const end = line.indexOf(parsed.delimiter);
    if (end === -1) {
      collected.push(line);
      s.io.ask('', more, false, true);
      return '';
    }
    collected.push(line.slice(0, end));
    d.extras.banners[kind] = collected.join('\n').replace(/^\n/, '');
    return '';
  };
  s.io.ask('', more, false, true);
  return `Enter TEXT message.  End with the character '${parsed.delimiter}'.`;
}

function spanSession(d: IosDevice, id: number) {
  let session = d.extras.span.get(id);
  if (!session) d.extras.span.set(id, (session = { sources: [] }));
  return session;
}

function spanDirection(word: string | undefined): SpanDirection {
  if (word === undefined || abbrev(word, 'both')) return 'both';
  if (abbrev(word, 'rx')) return 'rx';
  if (abbrev(word, 'tx')) return 'tx';
  throw new Error(INVALID);
}

function vtpMode(word: string | undefined): VtpMode {
  for (const m of ['server', 'client', 'transparent', 'off'] as const) if (abbrev(word, m)) return m;
  throw wrong(word);
}

function mtu(arg: string | undefined, min: number, max: number): number {
  return int(arg, min, max);
}

export const SYSTEM_COMMANDS: Command[] = [
  // --- terminal & session -------------------------------------------------
  { syntax: 'terminal length <lines>', modes: EXEC, help: 'Set number of lines on a screen (0 = no paging)', run: (s, [n]) => void (term(s).terminal.length = int(n, 0, 512)) },
  { syntax: 'terminal width <columns>', modes: EXEC, help: 'Set width of the display terminal', run: (s, [n]) => void (term(s).terminal.width = int(n, 0, 512)) },
  { syntax: 'terminal monitor', modes: ['privileged'], help: 'Copy debug output to the current terminal line', run: (s) => void (term(s).terminal.monitor = true) },
  { syntax: 'terminal no monitor', modes: ['privileged'], help: 'Stop copying debug output to this line', run: (s) => void (term(s).terminal.monitor = false) },
  { syntax: 'terminal history size <lines>', modes: EXEC, help: 'Set history buffer size', run: (s, [n]) => void (term(s).terminal.historySize = int(n, 0, 256)) },
  { syntax: 'show history', modes: EXEC, help: 'Display the session command history', run: (s) => showHistory(s) },
  { syntax: 'show terminal', modes: EXEC, help: 'Display terminal configuration parameters', run: (s) => showTerminal(s) },
  { syntax: 'show privilege', modes: EXEC, help: 'Show current privilege level', run: (s) => (s.view !== undefined ? `Currently in View Context with view '${s.view}'` : `Current privilege level is ${s.level ?? (s.mode === 'user' ? 1 : 15)}`) },

  // --- platform -----------------------------------------------------------
  { syntax: 'show processes cpu', modes: EXEC, help: 'Show CPU use per process', run: (s) => showProcessesCpu(requireIos(s)) },
  { syntax: 'show processes cpu sorted', modes: EXEC, help: 'Show CPU use per process, busiest first', run: (s) => showProcessesCpu(requireIos(s)) },
  { syntax: 'show processes cpu history', modes: EXEC, help: 'CPU use over the last minute, hour and three days', run: (s) => showCpuHistory(requireIos(s).cpu, s.device.hostname) },
  { syntax: 'show environment', modes: EXEC, help: 'Temperature, fans and power supply', run: (s) => showEnvironment(requireIos(s)) },
  { syntax: 'show environment all', modes: EXEC, help: 'Temperature, fans and power supply', run: (s) => showEnvironment(requireIos(s)) },
  { syntax: 'show processes', modes: EXEC, help: 'Active process statistics', run: (s) => showProcessesCpu(requireIos(s)) },
  { syntax: 'show memory', modes: ['privileged'], help: 'Memory statistics', run: (s) => showMemory(requireIos(s)) },
  { syntax: 'show memory statistics', modes: ['privileged'], help: 'Memory pool statistics', run: (s) => showMemory(requireIos(s)) },
  ...['show interfaces stats', 'show interfaces <name> stats'].map((syntax): Command => ({ syntax, modes: EXEC, help: 'Packets by switching path', run: (s, [n]) => showSwitchingPaths(n ? [requireIos(s).iface(n)] : requireIos(s).interfaces) })),
  { syntax: 'show inventory', modes: EXEC, help: 'Show the physical inventory', run: (s) => showInventory(requireIos(s)) },
  { syntax: 'show license', modes: EXEC, help: 'Show license information', run: (s) => showLicense(requireIos(s)) },
  { syntax: 'show protocols', modes: EXEC, help: 'Active network routing protocols', run: (s) => showProtocols(requireIos(s)) },
  { syntax: 'show controllers <name...>', modes: EXEC, help: 'Interface controller status', run: (s, [name]) => {
    const i = requireIos(s).iface(name!.replace(/\s+/g, ''));
    return [`Interface ${i.name}`, `Hardware is ${hardwareName(i)}`, `HWIDB: ${i.mac}, INSTANCE: ${i.mac}`, `  Link is ${i.isUp ? 'UP' : 'DOWN'}, ${i.isUp ? `${portSpeedMbps(i)}Mbps ${duplexOf(i) === 'full' ? 'Full' : 'Half'} Duplex` : 'no carrier'}`, `  Auto-MDIX ${i.mdix === false ? 'off' : 'on'}`].join('\n');
  } },
  { syntax: 'show crypto key mypubkey rsa', modes: ['privileged'], help: 'Show RSA public keys', run: (s) => showCryptoKey(requireIos(s)) },

  // --- interfaces ---------------------------------------------------------
  { syntax: 'show interfaces', modes: EXEC, help: 'Interface status and configuration', run: (s) => showAllInterfaces(requireIos(s)) },
  { syntax: 'show interfaces description', modes: EXEC, help: 'Show interface description', run: (s) => showInterfacesDescription(requireIos(s)) },
  { syntax: 'show interfaces switchport', modes: EXEC, help: 'Switchport settings for every port', run: (s) => {
    const sw = requireSwitch(s);
    return [...sw.ports, ...sw.portChannels].map((p) => showInterfacesSwitchport(sw, p)).join('\n\n');
  } },
  { syntax: 'show running-config interface <name...>', modes: ['privileged'], help: 'Show running-config for one interface', run: (s, [name]) => {
    const d = requireIos(s);
    return showRunningInterface(d, d.iface(name!.replace(/\s+/g, '')));
  } },

  // --- banners ------------------------------------------------------------
  { syntax: 'banner motd <text...>', modes: ['config'], help: 'Set Message of the Day banner', run: (s, [t]) => setBanner(s, 'motd', t!) },
  { syntax: 'banner login <text...>', modes: ['config'], help: 'Set login banner', run: (s, [t]) => setBanner(s, 'login', t!) },
  { syntax: 'banner exec <text...>', modes: ['config'], help: 'Set EXEC process creation banner', run: (s, [t]) => setBanner(s, 'exec', t!) },
  { syntax: 'no banner motd', modes: ['config'], help: 'Remove the MOTD banner', run: (s) => void delete requireIos(s).extras.banners.motd },
  { syntax: 'no banner login', modes: ['config'], help: 'Remove the login banner', run: (s) => void delete requireIos(s).extras.banners.login },
  { syntax: 'no banner exec', modes: ['config'], help: 'Remove the EXEC banner', run: (s) => void delete requireIos(s).extras.banners.exec },
  { syntax: 'show banner motd', modes: EXEC, help: 'Display the MOTD banner', run: (s) => requireIos(s).extras.banners.motd ?? '' },
  { syntax: 'show banner login', modes: EXEC, help: 'Display the login banner', run: (s) => requireIos(s).extras.banners.login ?? '' },

  // --- syslog -------------------------------------------------------------
  { syntax: 'logging host <ip>', modes: ['config'], help: 'Set syslog server IP address', run: (s, [h]) => {
    const l = requireIos(s).extras.logging;
    const addr = ip(h);
    if (!l.hosts.includes(addr)) l.hosts.push(addr);
  } },
  { syntax: 'logging <ip>', modes: ['config'], help: 'Syslog server IP address (same as logging host)', run: (s, [h]) => {
    const l = requireIos(s).extras.logging;
    const addr = ip(h);
    if (!l.hosts.includes(addr)) l.hosts.push(addr);
  } },
  { syntax: 'no logging host <ip>', modes: ['config'], help: 'Remove a syslog server', run: (s, [h]) => {
    const l = requireIos(s).extras.logging;
    l.hosts = l.hosts.filter((x) => x !== h);
  } },
  { syntax: 'logging trap <level>', modes: ['config'], help: 'Set syslog server logging level', choices: ['emergencies', 'alerts', 'critical', 'errors', 'warnings', 'notifications', 'informational', 'debugging'], run: (s, [lvl]) => void (requireIos(s).extras.logging.trap = syslogLevel(lvl)) },
  { syntax: 'no logging trap', modes: ['config'], help: 'Reset the syslog server level', run: (s) => void (requireIos(s).extras.logging.trap = undefined) },
  { syntax: 'logging buffered', modes: ['config'], help: 'Copy logging messages to an internal buffer', run: (s) => void (requireIos(s).extras.logging.buffered = true) },
  { syntax: 'logging buffered <size|level>', modes: ['config'], help: 'Buffer size (4096-2147483647) or severity level', run: (s, [v]) => {
    const l = requireIos(s).extras.logging;
    l.buffered = true;
    if (/^\d{4,}$/.test(v!)) l.bufferedSize = int(v, 4096, 2147483647);
    else l.bufferedLevel = syslogLevel(v);
  } },
  { syntax: 'logging buffered <size> <level>', modes: ['config'], help: 'Buffer size and severity level', run: (s, [size, lvl]) => {
    const l = requireIos(s).extras.logging;
    l.buffered = true;
    l.bufferedSize = int(size, 4096, 2147483647);
    l.bufferedLevel = syslogLevel(lvl);
  } },
  { syntax: 'logging console', modes: ['config'], help: 'Send log messages to the console', run: (s) => void (requireIos(s).extras.logging.console = true) },
  { syntax: 'logging console <level>', modes: ['config'], help: 'Console logging severity level', run: (s, [lvl]) => {
    const l = requireIos(s).extras.logging;
    l.console = true;
    l.consoleLevel = syslogLevel(lvl);
  } },
  { syntax: 'no logging console', modes: ['config'], help: 'Stop log messages on the console', run: (s) => void (requireIos(s).extras.logging.console = false) },

  // --- login hardening ----------------------------------------------------
  { syntax: 'login block-for <seconds> attempts <tries> within <seconds>', modes: ['config'], help: 'Block logins after repeated failures', run: (s, [sec, tries, within]) => {
    requireIos(s).extras.loginBlock = { seconds: int(sec, 1, 65535), attempts: int(tries, 1, 65535), within: int(within, 1, 65535) };
  } },
  { syntax: 'no login block-for', modes: ['config'], help: 'Remove login blocking', run: (s) => void (requireIos(s).extras.loginBlock = undefined) },
  { syntax: 'security passwords min-length <length>', modes: ['config'], help: 'Minimum length of passwords', run: (s, [n]) => void (requireIos(s).extras.passwordMinLength = int(n, 0, 16)) },
  { syntax: 'no security passwords min-length', modes: ['config'], help: 'Remove minimum password length', run: (s) => void (requireIos(s).extras.passwordMinLength = undefined) },

  // --- MTU ------------------------------------------------------------------
  { syntax: 'mtu <bytes>', modes: IF_ALL, help: 'Set the interface Maximum Transmission Unit', run: (s, [n]) => void (iface(s).mtu = mtu(n, 64, 9216)) },
  { syntax: 'no mtu', modes: IF_ALL, help: 'Default MTU (1500)', run: (s) => void (iface(s).mtu = undefined) },
  { syntax: 'ip mtu <bytes>', modes: IF_ALL, help: 'Set IP Maximum Transmission Unit', run: (s, [n]) => void (iface(s).ipMtu = mtu(n, 68, 9216)) },
  { syntax: 'no ip mtu', modes: IF_ALL, help: 'Default IP MTU', run: (s) => void (iface(s).ipMtu = undefined) },

  // --- VLAN / VTP -----------------------------------------------------------
  { syntax: 'show vlan', modes: EXEC, help: 'VTP VLAN status', run: (s) => showVlanFull(requireSwitch(s)) },
  { syntax: 'show vlan id <vlan>', modes: EXEC, help: 'VTP VLAN status by VLAN id', run: (s, [v]) => showVlanOne(requireSwitch(s), vlanId(v)) },
  { syntax: 'show vlan name <name>', modes: EXEC, help: 'VTP VLAN status by VLAN name', run: (s, [n]) => {
    const sw = requireSwitch(s);
    const hit = [...sw.vlans].find(([, name]) => name.toLowerCase() === n!.toLowerCase());
    return hit ? showVlanOne(sw, hit[0]) : `VLAN ${n} not found in current VLAN database`;
  } },
  { syntax: 'show vlan summary', modes: EXEC, help: 'VLAN summary information', run: (s) => {
    const sw = requireSwitch(s);
    return [`Number of existing VLANs          : ${sw.vlans.size + 4}`, ` Number of existing VTP VLANs     : ${sw.vlans.size + 4}`, ` Number of existing extended VLANS : ${[...sw.vlans.keys()].filter((v) => v > 1005).length}`].join('\n');
  } },
  { syntax: 'show vtp status', modes: EXEC, help: 'VTP domain status', run: (s) => showVtpStatus(requireSwitch(s)) },
  { syntax: 'show vtp password', modes: EXEC, help: 'VTP password', run: (s) => {
    const v = requireSwitch(s).extras.vtp;
    return v.password ? `VTP Password: ${v.password}` : 'The VTP password is not configured.';
  } },
  { syntax: 'vtp mode <mode>', modes: ['config'], help: 'Configure VTP device mode', choices: ['server', 'client', 'transparent', 'off'], run: (s, [m]) => {
    const v = requireSwitch(s).extras.vtp;
    v.mode = vtpMode(m);
    const label = v.mode === 'server' ? 'SERVER' : v.mode === 'client' ? 'CLIENT' : v.mode === 'transparent' ? 'TRANSPARENT' : 'OFF';
    return `Setting device to VTP ${label} mode for VLANS.`;
  } },
  { syntax: 'vtp domain <name>', modes: ['config'], help: 'Set the name of the VTP administrative domain', run: (s, [n]) => {
    const sw = requireSwitch(s);
    const old = sw.extras.vtp.domain;
    sw.extras.vtp.domain = n!.slice(0, 32);
    return `Changing VTP domain name from ${old || 'NULL'} to ${sw.extras.vtp.domain}`;
  } },
  { syntax: 'vtp password <password>', modes: ['config'], help: 'Set the password for the VTP administrative domain', run: (s, [p]) => {
    requireSwitch(s).extras.vtp.password = p!;
    return `Setting device VTP password to ${p}`;
  } },
  { syntax: 'vtp version <version>', modes: ['config'], help: 'Set the administrative domain VTP version', run: (s, [v]) => void (requireSwitch(s).extras.vtp.version = int(v, 1, 3)) },

  // --- switchport extras ----------------------------------------------------
  { syntax: 'switchport voice vlan <vlan>', modes: PORT_MODES, help: 'Voice VLAN for an attached IP phone', run: (s, [v]) => {
    const p = switchPort(s);
    p.voiceVlan = vlanId(v);
    requireSwitch(s).kept.unset(`interface ${p.name}`, 'switchport voice vlan');
    const sw = requireSwitch(s);
    if (!sw.vlans.has(p.voiceVlan)) {
      sw.vlans.set(p.voiceVlan, `VLAN${String(p.voiceVlan).padStart(4, '0')}`);
      return `% Voice VLAN does not exist. Creating vlan ${p.voiceVlan}`;
    }
  } },
  { syntax: 'no switchport voice vlan', modes: PORT_MODES, help: 'Remove the voice VLAN', run: (s) => {
    const p = switchPort(s);
    p.voiceVlan = undefined;
    requireSwitch(s).kept.unset(`interface ${p.name}`, 'switchport voice vlan');
  } },
  { syntax: 'switchport trunk encapsulation <type>', modes: PORT_MODES, help: 'Trunking encapsulation when interface is in trunking mode', choices: ['dot1q', 'negotiate'], run: (s, [t]) => {
    const p = switchPort(s);
    if (abbrev(t, 'dot1q')) p.trunkEncapsulation = 'dot1q';
    else if (abbrev(t, 'negotiate')) p.trunkEncapsulation = 'negotiate';
    else if (abbrev(t, 'isl')) throw new Error('ISL is not supported on this platform');
    else throw new Error(INVALID);
  } },
  { syntax: 'switchport nonegotiate', modes: PORT_MODES, help: 'Device will not engage in negotiation protocol (DTP) on this interface', run: (s) => {
    switchPort(s).nonegotiate = true;
  } },
  { syntax: 'no switchport nonegotiate', modes: PORT_MODES, help: 'Send DTP frames again', run: (s) => void (switchPort(s).nonegotiate = undefined) },
  { syntax: 'power inline <mode>', modes: PORT_MODES, help: 'Inline power (PoE) configuration', choices: ['auto', 'never'], run: (s, [m]) => {
    const p = switchPort(s);
    if (abbrev(m, 'auto')) p.powerInline = undefined;
    else if (abbrev(m, 'never')) p.powerInline = 'never';
    else throw new Error(INVALID);
  } },
  { syntax: 'show power inline', modes: EXEC, help: 'Inline power (PoE) status', run: (s) => showPowerInline(requireSwitch(s)) },
  { syntax: 'udld enable', modes: ['config'], help: 'Enable UDLD on fiber-optic ports', run: (s) => void (requireIos(s).extras.udld = true) },
  { syntax: 'no udld enable', modes: ['config'], help: 'Disable UDLD globally', run: (s) => void (requireIos(s).extras.udld = false) },
  { syntax: 'udld port', modes: PORT_MODES, help: 'Enable UDLD on this port', run: (s) => void (physical(s).udld = true) },
  { syntax: 'no udld port', modes: PORT_MODES, help: 'Disable UDLD on this port', run: (s) => void (physical(s).udld = undefined) },

  // --- MAC table ------------------------------------------------------------
  { syntax: 'mac address-table static <mac> vlan <vlan> interface <name...>', modes: ['config'], help: 'Static MAC address entry', run: (s, [mac, v, name]) => {
    const sw = requireSwitch(s);
    const port = sw.iface(name!.replace(/\s+/g, ''));
    const entry = { mac: ciscoMac(mac), vlan: vlanId(v), port: port.name };
    const list = sw.extras.staticMacs;
    const at = list.findIndex((m) => m.mac === entry.mac && m.vlan === entry.vlan);
    if (at >= 0) list.splice(at, 1, entry);
    else list.push(entry);
  } },
  ...['no mac address-table static <mac> vlan <vlan>', 'no mac address-table static <mac> vlan <vlan> interface <name...>'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'Remove a static MAC address entry', run: (s, [mac, v]) => {
    const list = requireSwitch(s).extras.staticMacs;
    const m = ciscoMac(mac);
    const at = list.findIndex((e) => e.mac === m && e.vlan === vlanId(v));
    if (at >= 0) list.splice(at, 1);
  } })),
  { syntax: 'show mac address-table dynamic', modes: EXEC, help: 'Dynamic MAC address entries', run: (s) => macRows(requireSwitch(s), (e) => e.type === 'DYNAMIC') },
  { syntax: 'show mac address-table static', modes: EXEC, help: 'Static MAC address entries', run: (s) => macRows(requireSwitch(s), (e) => e.type === 'STATIC') },
  { syntax: 'show mac address-table vlan <vlan>', modes: EXEC, help: 'MAC entries in one VLAN', run: (s, [v]) => {
    const id = vlanId(v);
    return macRows(requireSwitch(s), (e) => e.vlan === id);
  } },
  { syntax: 'show mac address-table interface <name...>', modes: EXEC, help: 'MAC entries learned on one interface', run: (s, [name]) => {
    const sw = requireSwitch(s);
    const port = shortName(sw.iface(name!.replace(/\s+/g, '')).name);
    return macRows(sw, (e) => e.port === port);
  } },
  { syntax: 'show mac address-table address <mac>', modes: EXEC, help: 'Look up one MAC address', run: (s, [mac]) => {
    const m = ciscoMac(mac);
    return macRows(requireSwitch(s), (e) => e.mac === m);
  } },
  { syntax: 'show mac address-table count', modes: EXEC, help: 'Number of MAC addresses per VLAN', run: (s) => {
    const sw = requireSwitch(s);
    const dyn = sw.macTable.filter((e) => sw.macLookup(e.vlan, e.mac) === e).length;
    const st = sw.extras.staticMacs.length;
    return ['Mac Entries for all vlans :', '---------------------------', `Dynamic Address Count  : ${dyn}`, `Static  Address Count  : ${st}`, `Total Mac Addresses    : ${dyn + st}`, '', 'Total Mac Address Space Available: 8064'].join('\n');
  } },

  // --- SPAN -----------------------------------------------------------------
  { syntax: 'monitor session <id> source interface <name> <direction>', modes: ['config'], help: 'SPAN source interface and direction', choices: ['both', 'rx', 'tx'], run: (s, [id, name, dir]) => {
    const sw = requireSwitch(s);
    const port = sw.iface(name!);
    const session = spanSession(sw, int(id, 1, 66));
    session.sources = session.sources.filter((x) => x.name !== port.name);
    session.sources.push({ name: port.name, direction: spanDirection(dir) });
  } },
  { syntax: 'monitor session <id> source interface <name>', modes: ['config'], help: 'SPAN source interface', run: (s, [id, name]) => {
    const sw = requireSwitch(s);
    const port = sw.iface(name!);
    const session = spanSession(sw, int(id, 1, 66));
    session.sources = session.sources.filter((x) => x.name !== port.name);
    session.sources.push({ name: port.name, direction: 'both' });
  } },
  { syntax: 'monitor session <id> destination interface <name>', modes: ['config'], help: 'SPAN destination interface', run: (s, [id, name]) => {
    const sw = requireSwitch(s);
    const port = sw.iface(name!);
    const session = spanSession(sw, int(id, 1, 66));
    if (session.sources.some((x) => x.name === port.name)) throw new Error(`${shortName(port.name)} is already a source port`);
    session.destination = port.name;
  } },
  { syntax: 'no monitor session <id>', modes: ['config'], help: 'Remove a SPAN session', run: (s, [id]) => void requireSwitch(s).extras.span.delete(int(id, 1, 66)) },
  { syntax: 'show monitor', modes: EXEC, help: 'SPAN session information', run: (s) => showSpan(requireSwitch(s).extras.span) },
  { syntax: 'show monitor session <id>', modes: EXEC, help: 'One SPAN session', run: (s, [id]) => showSpan(requireSwitch(s).extras.span, int(id, 1, 66)) },
];

export { formatVlanList };
