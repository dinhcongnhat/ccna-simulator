import { DARK_DBM, launchPower, opticSpecs, signalOf } from '../core/signal';
import { portSpeedMbps, shortName, type Interface } from '../devices/device';
import type { Switch } from '../devices/switch';
import type { SpanSession } from '../services/system-extras';
import { EXEC, requireIos, requireSwitch, type Command } from './common';
import { knobs } from './kept';
import { formatVlanList } from './show';

/** What a switch tells about itself: SPAN sessions, optics, counters and tables. */

export function showSpan(sessions: Map<number, SpanSession>, id?: number): string {
  const list = [...sessions].filter(([n]) => id === undefined || n === id).sort(([a], [b]) => a - b);
  if (!list.length) return id === undefined ? 'No SPAN configuration is present in the system.' : `% Session ${id} not configured`;
  const label = (t: string) => t.padEnd(23) + ':';
  return list
    .map(([n, s]) => {
      const kind = s.sourceRemote !== undefined ? 'Remote Destination Session' : s.remote !== undefined ? 'Remote Source Session' : 'Local Session';
      const names = (d: string) => s.sources.filter((x) => x.direction === d).map((x) => shortName(x.name)).join(',');
      const vlans = (d: string) => formatVlanList((s.vlans ?? []).filter((x) => x.direction === d).map((x) => x.vlan));
      const block = (title: string, of: (d: string) => string) => {
        const rows = ([['both', 'Both'], ['rx', 'RX Only'], ['tx', 'TX Only']] as const).filter(([d]) => of(d)).map(([d, t]) => `    ${t.padEnd(19)}: ${of(d)}`);
        return rows.length ? [label(title), ...rows] : [];
      };
      return [
        `Session ${n}`,
        '---------',
        `${label('Type')} ${kind}`,
        ...block('Source Ports', names),
        ...block('Source VLANs', vlans),
        ...(s.sourceRemote !== undefined ? [`${label('Source RSPAN VLAN')} ${s.sourceRemote}`] : []),
        ...(s.destination ? [`${label('Destination Ports')} ${shortName(s.destination)}`, `    Encapsulation      : ${s.replicate ? 'Replicate' : 'Native'}`, `          Ingress      : ${s.ingress ? 'Enabled' : 'Disabled'}`] : []),
        ...(s.remote !== undefined ? [`${label('Dest RSPAN VLAN')} ${s.remote}`] : []),
        ...(s.filter ? [`${label('Filter VLANs')} ${formatVlanList(s.filter)}`] : []),
      ].join('\n');
    })
    .join('\n\n');
}

/** Readings of a module, always the same for the same port: a real one drifts by a hundredth or so. */
function optic(p: Interface) {
  const n = [...p.mac].reduce((k, c) => (k * 31 + c.charCodeAt(0)) % 997, 7) / 997;
  const link = p.link;
  const far = link && (link.a === p ? link.b : link.a);
  // Light arrives whether or not it is enough to bring the port up.
  const lit = far && far.adminUp && !far.errDisabled && !far.offline && far.device.powered;
  const rx = lit ? signalOf(link)?.rx?.[link.a === p ? 0 : 1] : undefined;
  return { temperature: 30 + n * 6, voltage: 3.28 + n * 0.04, current: 6 + n * 2, tx: p.adminUp && !p.errDisabled ? (launchPower(p) ?? DARK_DBM) : DARK_DBM, rx: Math.max(DARK_DBM, rx ?? DARK_DBM) };
}

/** Where a module raises an alarm: outside the power its data sheet allows, with a warning a little before. */
function limits(p: Interface) {
  const s = opticSpecs(p.transceiver!.type)!;
  return {
    temperature: [75, 70, 0, -5],
    voltage: [3.63, 3.46, 3.13, 2.97],
    current: [18.5, 15, 4, 3],
    tx: [s.tx[1] + 3, s.tx[1], s.tx[0], s.tx[0] - 4],
    rx: [s.rx[1] + 3, s.rx[1], s.rx[0], s.rx[0] - 4],
  } as const;
}
const flagOf = (v: number, [ha, hw, lw, la]: readonly number[]) => (v >= ha! ? '++' : v > hw! ? '+' : v <= la! ? '--' : v < lw! ? '-' : '');

function transceiverDetail(ports: Interface[]): string {
  const list = ports.filter((p) => p.media === 'fiber' && p.transceiver);
  if (!list.length) return 'No transceivers present.';
  const table = (title: string, unit: string, key: 'temperature' | 'voltage' | 'current' | 'tx' | 'rx', d: number) => [
    '                                High Alarm  High Warn  Low Warn   Low Alarm',
    `           ${title.padEnd(21)}Threshold   Threshold  Threshold  Threshold`,
    `Port       ${unit.padEnd(21)}${unit.padEnd(12)}${unit.padEnd(11)}${unit.padEnd(11)}${unit}`,
    '---------  -------------------  ----------  ---------  ---------  ---------',
    ...list.map((p) => {
      const v = optic(p)[key];
      const t = limits(p)[key];
      return `${shortName(p.name).padEnd(11)}${`${v.toFixed(d).padStart(8)} ${flagOf(v, t)}`.padEnd(19)}  ${t[0].toFixed(d).padStart(10)}  ${t[1].toFixed(d).padStart(9)}  ${t[2].toFixed(d).padStart(9)}  ${t[3].toFixed(d).padStart(9)}`;
    }),
    '',
  ];
  return [
    'mA: milliamperes, dBm: decibels (milliwatts), NA or N/A: not applicable.',
    '++ : high alarm, +  : high warning, -  : low warning, -- : low alarm.',
    'A2D readouts (if they differ), are reported in parentheses.',
    'The threshold values are calibrated.',
    '',
    ...table('Temperature', '(Celsius)', 'temperature', 1),
    ...table('Voltage', '(Volts)', 'voltage', 2),
    ...table('Current', '(mA)', 'current', 1),
    ...table('Optical Transmit Power', '(dBm)', 'tx', 1).map((l) => l.replace('Optical Transmit Power', 'Transmit Power       ')),
    ...table('Receive Power', '(dBm)', 'rx', 1),
  ].join('\n').trimEnd();
}

const transceivers = (ports: Interface[]) => {
  const list = ports.filter((p) => p.media === 'fiber' && p.transceiver);
  if (!list.length) return 'No transceivers present.';
  const f = (v: number, w: number, d = 1) => v.toFixed(d).padStart(w);
  return [
    'If device is externally calibrated, only calibrated values are printed.',
    '++ : high alarm, +  : high warning, -  : low warning, -- : low alarm.',
    '',
    '                                 Optical   Optical',
    '           Temperature  Voltage  Tx Power  Rx Power',
    'Port       (Celsius)    (Volts)  (dBm)     (dBm)',
    '---------  -----------  -------  --------  --------',
    ...list.map((p) => {
      const o = optic(p);
      return `${shortName(p.name).padEnd(10)}${f(o.temperature, 12)}${f(o.voltage, 9, 2)}${f(o.tx, 10)}${f(o.rx, 10)}${p.adminUp && flagOf(o.rx, limits(p).rx) ? `  ${flagOf(o.rx, limits(p).rx)}` : ''}`;
    }),
  ].join('\n');
};

function mlsMaps(): string {
  const digits = Array.from({ length: 10 }, (_, k) => String(k).padStart(2)).join(' ');
  const table = (title: string, value: (dscp: number) => string) => [`   ${title}:`, `     d1 :  d2 ${digits}`, '     ---------------------------------------', ...Array.from({ length: 7 }, (_, d1) => `      ${d1} :    ${Array.from({ length: 10 }, (_, d2) => d1 * 10 + d2).filter((x) => x < 64).map((x) => value(x)).join(' ')}`)];
  return [
    ...table('Dscp-cos map', (d) => String(d >> 3).padStart(2, '0')),
    '',
    '   Cos-dscp map:',
    '        cos:   0  1  2  3  4  5  6  7',
    '     --------------------------------',
    '       dscp:   0  8 16 24 32 40 48 56',
    '',
    '   IpPrecedence-dscp map:',
    '     ipprec:   0  1  2  3  4  5  6  7',
    '     --------------------------------',
    '       dscp:   0  8 16 24 32 40 48 56',
  ].join('\n');
}

function tcam(sw: Switch): string {
  const aces = [...sw.acls.values()].reduce((n, a) => n + a.entries.length, 0);
  const row = (t: string, max: string, used: string) => ` ${t.padEnd(50)}${max.padStart(12)}${used.padStart(14)}`;
  const routes = sw.interfaces.filter((i) => i.ip && i.isUp).length * 2;
  return ['CAM Utilization for ASIC# 0'.padEnd(51) + '     Max            Used', ' '.repeat(51) + ' Masks/Values    Masks/values', '', row('Unicast mac addresses:', '8412/8412', `${sw.macTable.length + 20}/${sw.macTable.length + 20}`), row('IPv4 IGMP groups + multicast routes:', '384/384', `${sw.igmpSnooping.list().length}/${sw.igmpSnooping.list().length}`), row('IPv4 unicast directly-connected routes:', '320/320', `${routes}/${routes}`), row('IPv4 policy based routing aces:', '0/0', '0/0'), row('IPv4 qos aces:', '384/384', '21/21'), row('IPv4 security aces:', '384/384', `${aces + 42}/${aces + 42}`)].join('\n');
}

const at = (sw: Switch, name: string | undefined) => sw.iface((name ?? '').replace(/\s+/g, ''));

export const SWITCH_SHOW_COMMANDS: Command[] = [
  { syntax: 'show interfaces transceiver', modes: EXEC, help: 'Light levels of every module', run: (s) => transceivers(requireIos(s).interfaces) },
  { syntax: 'show interfaces transceiver detail', modes: EXEC, help: 'Temperature, voltage and light levels of the modules', run: (s) => transceiverDetail(requireIos(s).interfaces) },
  { syntax: 'show interfaces <name> transceiver', modes: EXEC, help: 'Light levels of one module', run: (s, [n]) => transceivers([requireIos(s).iface(n!)]) },
  { syntax: 'show interfaces <name> transceiver detail', modes: EXEC, help: 'Light levels of one module', run: (s, [n]) => transceiverDetail([requireIos(s).iface(n!)]) },
  { syntax: 'show ip dhcp snooping statistics', modes: EXEC, help: 'DHCP messages passed and dropped', run: (s) => {
    const x = requireSwitch(s).snoopStats;
    return [` Packets Forwarded                                     = ${x.forwarded}`, ` Packets Dropped                                       = ${x.dropped}`, ` Packets Dropped From untrusted ports                  = ${x.untrusted}`].join('\n');
  } },
  { syntax: 'show ip arp inspection statistics', modes: EXEC, help: 'ARP messages passed and dropped', run: (s) => {
    const { dai } = requireSwitch(s);
    const vlans = [...dai.vlans].sort((a, b) => a - b).map((v) => [v, dai.statsFor(v)] as const);
    const c = (n: number, w: number) => String(n).padStart(w);
    return [
      ' Vlan      Forwarded        Dropped     DHCP Drops      ACL Drops',
      ' ----      ---------        -------     ----------      ---------',
      ...vlans.map(([v, x]) => `${c(v, 5)}${c(x.forwarded, 15)}${c(x.dropped, 15)}${c(x.dhcpDrops, 15)}${c(x.aclDrops, 15)}`),
      '',
      ' Vlan   DHCP Permits    ACL Permits  Probe Permits   Source MAC Failures',
      ' ----   ------------    -----------  -------------   -------------------',
      ...vlans.map(([v, x]) => `${c(v, 5)}${c(x.dhcpPermits, 15)}${c(x.aclPermits, 15)}${c(0, 15)}${c(x.srcMacFailures, 22)}`),
      '',
      ' Vlan   Dest MAC Failures   IP Validation Failures   Invalid Protocol Data',
      ' ----   -----------------   ----------------------   ---------------------',
      ...vlans.map(([v, x]) => `${c(v, 5)}${c(x.dstMacFailures, 20)}${c(x.ipFailures, 25)}${c(0, 24)}`),
    ].join('\n');
  } },
  { syntax: 'show mls qos maps', modes: EXEC, help: 'How CoS, DSCP and precedence translate', run: (s) => (requireSwitch(s), mlsMaps()) },
  { syntax: 'show platform tcam utilization', modes: EXEC, help: 'How full the hardware tables are', run: (s) => tcam(requireSwitch(s)) },
  { syntax: 'show controllers utilization', modes: EXEC, help: 'Load of every port', run: (s) => {
    const sw = requireSwitch(s);
    return ['Port       Receive Utilization  Transmit Utilization', ...sw.ports.map((p) => {
      const l = p.counters.load;
      return `${shortName(p.name).padEnd(11)}${String(Math.round(l ? (l.inBps / (portSpeedMbps(p) * 1e6)) * 100 : 0)).padEnd(21)}${Math.round(l ? (l.outBps / (portSpeedMbps(p) * 1e6)) * 100 : 0)}`;
    })].join('\n');
  } },
  { syntax: 'show interfaces <name> flowcontrol', modes: EXEC, help: 'Pause frames on one port', run: (s, [n]) => flowcontrol([at(requireSwitch(s), n)]) },
  { syntax: 'show flowcontrol', modes: EXEC, help: 'Pause frames on every port', run: (s) => flowcontrol(requireSwitch(s).ports) },
  { syntax: 'show private-vlan', modes: EXEC, help: 'Primary and secondary VLANs', run: (s) => {
    const sw = requireSwitch(s);
    const rows = [...sw.vlanInfo].filter(([, v]) => v.type === 'primary').flatMap(([id, v]) => (v.association?.length ? v.association.map((x) => `${String(id).padEnd(8)}${String(x).padEnd(10)}${sw.vlanInfo.get(x)?.type ?? 'non-operational'}`) : [`${String(id).padEnd(18)}primary`]));
    return ['Primary Secondary Type', '------- --------- -----------------', ...rows].join('\n');
  } },
  ...knobs([
    { syntax: 'ip igmp snooping vlan <id> immediate-leave', modes: ['config'], help: 'A port leaves a group with the first leave message (always done)' },
    { syntax: 'auto qos srnd4', modes: ['config'], help: 'Four-class model for auto qos' },
    { syntax: 'l2protocol-tunnel cos <0-7>', modes: ['config'], help: 'Priority of tunneled control frames' },
    { syntax: 'hw-module beacon switch <1-9> <state>', modes: ['privileged'], help: 'on|off: the blue locator light' },
  ]),
];

function flowcontrol(ports: Interface[]): string {
  return ['Port       Send FlowControl  Receive FlowControl  RxPause TxPause', '           admin    oper     admin    oper', '---------  -------- -------- -------- --------    ------- -------', ...ports.map((p) => `${shortName(p.name).padEnd(11)}off      off      off      off         0       0`)].join('\n');
}
