import { PATCH_M } from '../core/signal';
import { portSpeedMbps, shortName, type Interface } from '../devices/device';
import { ERR_RECOVERY_CAUSES, Switch, type VlanInfo } from '../devices/switch';
import type { SpanDirection } from '../services/system-extras';
import { LOAD_BALANCE } from '../switching/etherchannel';
import { MAC_ACL_TYPES, macEntryText, type AccessMapEntry, type MacAcl, type MacAclEntry, type MacMatch } from '../switching/filters';
import { DEFAULT_PORT_PRIORITY, mstVlans, showInconsistentPorts, showMst, showMstRegion, type StpTimers } from '../switching/stp';
import { EXEC, INVALID, L2_IF_MODES, abbrev, bundleMac, bundling, iface, int, parseVlanList, requireSwitch, vlanId, wrong, type Command, type Mode, type Session } from './common';
import { knobs } from './kept';
import { authPortConfig } from './commands-dot1x';
import { formatVlanList } from './show';

/** What an access and distribution switch of a company needs beside VLANs, trunks and port security. */

const CONFIG: Mode[] = ['config'];
const PORT = L2_IF_MODES;
const PORTS: Mode[] = [...L2_IF_MODES];

function port(s: Session): { sw: Switch; i: Interface } {
  const sw = requireSwitch(s);
  const i = iface(s);
  if (i.kind !== 'physical' && i.kind !== 'port-channel') throw new Error(INVALID);
  return { sw, i };
}

const one = <T extends string>(word: string | undefined, list: readonly T[]): T => {
  const hit = list.find((x) => x === word?.toLowerCase()) ?? list.find((x) => abbrev(word, x));
  if (!hit) throw word === undefined ? new Error('Incomplete command.') : wrong(word);
  return hit;
};
const mac = (word: string | undefined): string => {
  const hex = (word ?? '').replace(/[.:-]/g, '').toLowerCase();
  if (!/^[0-9a-f]{12}$/.test(hex)) throw wrong(word ?? '');
  return hex.replace(/(.{4})(?=.)/g, '$1.');
};
const named = (sw: Switch, name: string | undefined): Interface => sw.iface((name ?? '').replace(/\s+/g, ''));
const row = (cells: [string, number][]) => cells.map(([t, w]) => t.padEnd(w)).join('').trimEnd();

/** A flag that `x` turns on and `no x` off. */
const flag = (syntax: string, modes: Mode[], help: string, set: (s: Session, on: boolean) => void): Command[] => [
  { syntax, modes, help, run: (s) => set(s, true) },
  { syntax: `no ${syntax}`, modes, help: `Not: ${help.toLowerCase()}`, run: (s) => set(s, false) },
];

// ---------------------------------------------------------------- spanning tree

function timer(sw: Switch, vlans: Iterable<number>, key: keyof StpTimers, value: number | undefined): void {
  for (const v of vlans) {
    const t = { ...sw.stp.timers.get(v) };
    if (value === undefined) delete t[key];
    else t[key] = value;
    if (Object.keys(t).length) sw.stp.timers.set(v, t);
    else sw.stp.timers.delete(v);
  }
}

const TIMER: [string, keyof StpTimers, number, number][] = [['hello-time', 'hello', 1, 10], ['forward-time', 'forward', 4, 30], ['max-age', 'maxAge', 6, 40]];

function treeSetting(s: Session, kind: 'vlan' | 'mst', list: string, key: 'cost' | 'priority', value: number | undefined): void {
  const { i } = port(s);
  const st = (i.stp ??= {});
  for (const n of kind === 'vlan' ? parseVlanList(list) : instances(list)) {
    const all = (st.trees ??= {});
    const own = { ...all[`${kind} ${n}`] };
    if (value === undefined) delete own[key];
    else own[key] = value;
    if (Object.keys(own).length) all[`${kind} ${n}`] = own;
    else delete all[`${kind} ${n}`];
  }
}

function instances(list: string): number[] {
  return list.split(',').flatMap((part) => {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) throw wrong(list);
    const [a, b] = [int(m[1], 0, 4094), int(m[2] ?? m[1], 0, 4094)];
    return Array.from({ length: Math.max(0, b - a + 1) }, (_, k) => a + k);
  });
}

function step(word: string | undefined, max: number, by: number): number {
  const n = int(word, 0, max);
  if (n % by) throw new Error(by === 4096 ? 'Bridge Priority must be in increments of 4096.' : 'Port Priority in increments of 16 is required');
  return n;
}

const STP_COMMANDS: Command[] = [
  { syntax: 'spanning-tree mst configuration', modes: ['config', 'config-mst'], help: 'Region name, revision and which VLANs share an instance', run: (s) => {
    const { region } = requireSwitch(s).stp;
    s.mstDraft = { name: region.name, revision: region.revision, instances: new Map([...region.instances].map(([k, v]) => [k, new Set(v)])) };
    s.mode = 'config-mst';
  } },
  { syntax: 'no spanning-tree mst configuration', modes: CONFIG, help: 'Factory region: no name, everything in instance 0', run: (s) => void (requireSwitch(s).stp.region = { name: '', revision: 0, instances: new Map() }) },
  { syntax: 'name <name>', modes: ['config-mst'], help: 'Name of the region', run: (s, [n]) => void (s.mstDraft!.name = n!.slice(0, 32)) },
  { syntax: 'no name', modes: ['config-mst'], help: 'No region name', run: (s) => void (s.mstDraft!.name = '') },
  { syntax: 'revision <0-65535>', modes: ['config-mst'], help: 'Revision of the region', run: (s, [n]) => void (s.mstDraft!.revision = int(n, 0, 65535)) },
  { syntax: 'no revision', modes: ['config-mst'], help: 'Revision 0', run: (s) => void (s.mstDraft!.revision = 0) },
  { syntax: 'instance <id> vlan <list>', modes: ['config-mst'], help: 'VLANs that follow this instance', run: (s, [id, list]) => {
    const n = int(id, 0, 4094);
    const all = s.mstDraft!.instances;
    for (const v of parseVlanList(list!.replace(/\s+/g, ''))) {
      for (const [k, set] of all) if (set.delete(v) && !set.size && k !== n) all.delete(k);
      if (n !== 0) all.set(n, (all.get(n) ?? new Set()).add(v));
    }
  } },
  { syntax: 'no instance <id>', modes: ['config-mst'], help: 'Give the VLANs back to instance 0', run: (s, [id]) => void s.mstDraft!.instances.delete(int(id, 1, 4094)) },
  { syntax: 'show pending', modes: ['config-mst'], help: 'What will count after exit', run: (s) => showMstRegion(s.mstDraft!, 'Pending MST configuration') },
  { syntax: 'show current', modes: ['config-mst'], help: 'What counts now', run: (s) => showMstRegion(requireSwitch(s).stp.region, 'Current MST configuration') },
  { syntax: 'abort', modes: ['config-mst'], help: 'Leave without changes', run: (s) => {
    s.mstDraft = undefined;
    s.mode = 'config';
  } },
  { syntax: 'spanning-tree mst <list> priority <n>', modes: CONFIG, help: 'Bridge priority in an instance (0-61440, in steps of 4096)', run: (s, [list, n]) => {
    const p = step(n, 61440, 4096);
    for (const k of instances(list!)) requireSwitch(s).stp.mstPriorities.set(k, p);
  } },
  { syntax: 'no spanning-tree mst <list> priority', modes: CONFIG, help: 'Default priority', run: (s, [list]) => {
    for (const k of instances(list!)) requireSwitch(s).stp.mstPriorities.delete(k);
  } },
  { syntax: 'spanning-tree mst <list> root <which>', modes: CONFIG, help: 'primary | secondary', choices: ['primary', 'secondary'], run: (s, [list, which]) => {
    const p = one(which, ['primary', 'secondary']) === 'primary' ? 24576 : 28672;
    for (const k of instances(list!)) requireSwitch(s).stp.mstPriorities.set(k, p);
  } },
  ...(['vlan', 'mst'] as const).flatMap((kind): Command[] => TIMER.flatMap(([word, key, min, max]): Command[] => {
    const syntax = kind === 'vlan' ? `spanning-tree vlan <list> ${word}` : `spanning-tree mst ${word}`;
    const on = (list: string | undefined) => (kind === 'vlan' ? parseVlanList(list!) : [0]);
    return [
      { syntax: `${syntax} <${min}-${max}>`, modes: CONFIG, help: `Seconds; the root bridge decides for everyone`, run: (s, a) => timer(requireSwitch(s), on(a[0]), key, int(a.at(-1), min, max)) },
      { syntax: `no ${syntax}`, modes: CONFIG, help: 'Default timer', run: (s, a) => timer(requireSwitch(s), on(a[0]), key, undefined) },
    ];
  })),
  { syntax: 'spanning-tree vlan <list> root <which> diameter <2-7>', modes: CONFIG, help: 'Root macro that also sets the timers for a network this wide', run: (s, [list, which, dia]) => {
    const n = int(dia, 2, 7);
    s.execute(`spanning-tree vlan ${list} root ${which}`);
    timer(requireSwitch(s), parseVlanList(list!), 'maxAge', 6 + 2 * n);
    timer(requireSwitch(s), parseVlanList(list!), 'forward', Math.ceil((8 + 3 * n) / 2));
  } },
  ...(['vlan', 'mst'] as const).flatMap((kind): Command[] => [
    { syntax: `spanning-tree ${kind} <list> cost <1-200000000>`, modes: PORT, help: `Port cost in one ${kind === 'vlan' ? 'VLAN' : 'instance'}`, run: (s, [l, n]) => treeSetting(s, kind, l!, 'cost', int(n, 1, 200_000_000)) },
    { syntax: `no spanning-tree ${kind} <list> cost`, modes: PORT, help: 'Default cost', run: (s, [l]) => treeSetting(s, kind, l!, 'cost', undefined) },
    { syntax: `spanning-tree ${kind} <list> port-priority <0-240>`, modes: PORT, help: 'Port priority, in steps of 16', run: (s, [l, n]) => treeSetting(s, kind, l!, 'priority', step(n, 240, 16)) },
    { syntax: `no spanning-tree ${kind} <list> port-priority`, modes: PORT, help: `Default priority (${DEFAULT_PORT_PRIORITY})`, run: (s, [l]) => treeSetting(s, kind, l!, 'priority', undefined) },
  ]),
  ...['', 'edge '].flatMap((edge): Command[] => [
    ...flag(`spanning-tree portfast ${edge}bpdufilter default`, CONFIG, 'Edge ports send no BPDUs', (s, on) => void (requireSwitch(s).stp.bpduFilterDefault = on)),
    ...(edge ? [...flag('spanning-tree portfast edge default', CONFIG, 'PortFast on every access port', (s, on) => void (requireSwitch(s).stp.portfastDefault = on)), ...flag('spanning-tree portfast edge bpduguard default', CONFIG, 'BPDU guard on every PortFast port', (s, on) => void (requireSwitch(s).stp.bpduGuardDefault = on))] : []),
  ]),
  ...flag('spanning-tree loopguard default', CONFIG, 'Loop guard on every point-to-point port', (s, on) => void (requireSwitch(s).stp.loopGuardDefault = on)),
  { syntax: 'spanning-tree pathcost method <method>', modes: CONFIG, help: 'short (16 bits) | long (32 bits)', choices: ['short', 'long'], run: (s, [m]) => void (requireSwitch(s).stp.longCost = one(m, ['short', 'long']) === 'long') },
  { syntax: 'no spanning-tree pathcost method', modes: CONFIG, help: 'Short costs', run: (s) => void (requireSwitch(s).stp.longCost = false) },
  ...['spanning-tree portfast trunk', 'spanning-tree portfast edge trunk'].map((syntax): Command => ({ syntax, modes: PORT, help: 'Edge port on a trunk, for a server or a router', run: (s) => void ((port(s).i.stp ??= {}).portfast = true) })),
  { syntax: 'spanning-tree portfast network', modes: PORT, help: 'A port to another switch, watched by bridge assurance', run: (s) => {
    const st = (port(s).i.stp ??= {});
    Object.assign(st, { network: true, portfast: undefined });
    delete st.portfast;
  } },
  { syntax: 'no spanning-tree portfast network', modes: PORT, help: 'An ordinary port', run: (s) => void delete (port(s).i.stp ??= {}).network },
  { syntax: 'spanning-tree bpdufilter <state>', modes: PORT, help: 'enable | disable: neither send nor hear BPDUs (loops become possible)', choices: ['enable', 'disable'], run: (s, [w]) => void ((port(s).i.stp ??= {}).bpduFilter = one(w, ['enable', 'disable']) === 'enable') },
  { syntax: 'no spanning-tree bpdufilter', modes: PORT, help: 'Use the global default', run: (s) => void delete (port(s).i.stp ??= {}).bpduFilter },
  { syntax: 'spanning-tree link-type <type>', modes: PORT, help: 'point-to-point | shared', choices: ['point-to-point', 'shared'], run: (s, [t]) => void ((port(s).i.stp ??= {}).linkType = one(t, ['point-to-point', 'shared'])) },
  { syntax: 'no spanning-tree link-type', modes: PORT, help: 'From the duplex setting', run: (s) => void delete (port(s).i.stp ??= {}).linkType },
  { syntax: 'show spanning-tree mst', modes: EXEC, help: 'Every MST instance', run: (s) => showMst(requireSwitch(s).stp) },
  { syntax: 'show spanning-tree mst <n>', modes: EXEC, help: 'One MST instance', run: (s, [n]) => showMst(requireSwitch(s).stp, int(n, 0, 4094)) },
  { syntax: 'show spanning-tree mst configuration', modes: EXEC, help: 'Region name, revision and instances', run: (s) => showMstRegion(requireSwitch(s).stp.region) },
  { syntax: 'show spanning-tree mst configuration digest', modes: EXEC, help: 'With the digest neighbors compare', run: (s) => {
    const { stp } = requireSwitch(s);
    return showMstRegion(stp.region).replace(/^(Revision.*)$/m, `$1\nDigest          ${stp.digest}`);
  } },
  { syntax: 'show spanning-tree inconsistentports', modes: EXEC, help: 'Ports a guard has blocked', run: (s) => showInconsistentPorts(requireSwitch(s).stp) },
  { syntax: 'show spanning-tree vlan <id> detail', modes: EXEC, help: 'One VLAN in detail', run: (s, [id]) => {
    const label = requireSwitch(s).stp.label(requireSwitch(s).stp.treeOf(vlanId(id)));
    const text = s.execute('show spanning-tree detail').split(/\n(?= \S+ is executing)/);
    return text.find((t) => t.startsWith(` ${label} `)) ?? `Spanning tree instance(s) for vlan ${id} does not exist.`;
  } },
  { syntax: 'show spanning-tree bridge', modes: EXEC, help: 'Our bridge ID in every tree', run: (s) => {
    const { stp } = requireSwitch(s);
    return ['                                                   Hello  Max  Fwd', 'Vlan                         Bridge ID              Time  Age  Dly  Protocol', '---------------- --------------------------------- -----  ---  ---  --------', ...[...stp.vlans.keys()].sort((a, b) => a - b).map((t) => {
      const id = stp.bridgeId(t);
      const x = stp.ownTimers(t);
      return `${stp.label(t).padEnd(17)}${`${id.priority} (${id.priority - t},${String(t).padStart(4)}) ${id.mac}`.padEnd(34)}${String(x.hello).padStart(4)}  ${String(x.maxAge).padStart(4)}  ${String(x.forward).padStart(3)}  ${stp.mst ? 'mstp' : stp.mode === 'rapid-pvst' ? 'rstp' : 'ieee'}`;
    })].join('\n');
  } },
  { syntax: 'clear spanning-tree counters', modes: ['privileged'], help: 'Zero the counters', run: (s) => void requireSwitch(s) },
  { syntax: 'clear spanning-tree detected-protocols', modes: ['privileged'], help: 'Look again at who is behind the ports', run: (s) => requireSwitch(s).stp.forget() },
  ...knobs([
    { syntax: 'spanning-tree extend system-id', modes: CONFIG, help: 'The VLAN is part of the bridge priority', on: true },
    { syntax: 'spanning-tree uplinkfast', modes: CONFIG, help: 'Faster change of the root port' },
    { syntax: 'spanning-tree backbonefast', modes: CONFIG, help: 'Faster reaction to a failure elsewhere' },
    { syntax: 'spanning-tree logging', modes: CONFIG, help: 'Log spanning tree events' },
    { syntax: 'spanning-tree transmit hold-count <1-20>', modes: CONFIG, help: 'BPDUs a second' },
    { syntax: 'spanning-tree mst simulate pvst global', modes: CONFIG, help: 'Work with PVST+ neighbors', on: true },
  ]),
];

// ---------------------------------------------------------------- VLANs

const current = (s: Session): VlanInfo => {
  const { vlanInfo } = requireSwitch(s);
  let v = vlanInfo.get(s.currentVlan!);
  if (!v) vlanInfo.set(s.currentVlan!, (v = {}));
  return v;
};

const vlanCommands: Command[] = [
  { syntax: 'state <state>', modes: ['config-vlan'], help: 'active | suspend', choices: ['active', 'suspend'], run: (s, [w]) => {
    const suspended = one(w, ['active', 'suspend']) === 'suspend';
    if (suspended && s.currentVlan === 1) throw new Error('Default VLAN 1 may not be suspended.');
    current(s).suspended = suspended || undefined;
  } },
  { syntax: 'no state', modes: ['config-vlan'], help: 'Active', run: (s) => void delete current(s).suspended },
  { syntax: 'shutdown', modes: ['config-vlan'], help: 'Stop the VLAN on this switch', run: (s) => void (current(s).shutdown = true) },
  { syntax: 'no shutdown', modes: ['config-vlan'], help: 'Run the VLAN on this switch', run: (s) => void delete current(s).shutdown },
  { syntax: 'mtu <576-18190>', modes: ['config-vlan'], help: 'Largest frame in the VLAN', run: (s, [n]) => void (current(s).mtu = int(n, 576, 18_190)) },
  { syntax: 'no mtu', modes: ['config-vlan'], help: '1500', run: (s) => void delete current(s).mtu },
  { syntax: 'remote-span', modes: ['config-vlan'], help: 'This VLAN carries copies of RSPAN', run: (s) => {
    if (s.currentVlan === 1) throw new Error('Cannot configure default VLAN as RSPAN VLAN');
    current(s).remoteSpan = true;
  } },
  { syntax: 'no remote-span', modes: ['config-vlan'], help: 'An ordinary VLAN', run: (s) => void delete current(s).remoteSpan },
  { syntax: 'private-vlan <type>', modes: ['config-vlan'], help: 'primary | isolated | community', choices: ['primary', 'isolated', 'community'], run: (s, [w]) => {
    const { vtp } = requireSwitch(s).extras;
    if (vtp.version < 3 && vtp.mode !== 'transparent' && vtp.mode !== 'off') throw new Error('Private VLANs can only be configured when VTP is in transparent/off modes in VTP version 1 or 2 and in server/transparent/off modes in VTP version 3 when pruning is turned off');
    current(s).type = one(w, ['primary', 'isolated', 'community']);
  } },
  ...(['primary', 'isolated', 'community'] as const).map((t): Command => ({ syntax: `no private-vlan ${t}`, modes: ['config-vlan'], help: 'An ordinary VLAN', run: (s) => void Object.assign(current(s), { type: undefined, association: undefined }) })),
  ...['', 'add ', 'remove '].map((how): Command => ({ syntax: `private-vlan association ${how}<list>`, modes: ['config-vlan'], help: 'Secondary VLANs of this primary VLAN', run: (s, [l]) => {
    const v = current(s);
    if (v.type !== 'primary') throw new Error('Command rejected: VLAN is not a primary VLAN');
    const list = [...parseVlanList(l!)];
    const was = v.association ?? [];
    v.association = how === 'add ' ? [...new Set([...was, ...list])] : how ? was.filter((x) => !list.includes(x)) : list;
  } })),
  { syntax: 'no private-vlan association', modes: ['config-vlan'], help: 'No secondary VLANs', run: (s) => void delete current(s).association },
  { syntax: 'vtp primary', modes: ['privileged'], help: 'Become the server that may change the VLANs (version 3)', run: (s) => {
    const { vtp } = requireSwitch(s).extras;
    if (vtp.version < 3 || vtp.mode !== 'server' || !vtp.domain) throw new Error('This command needs a VTP version 3 server with a domain name');
    vtp.primary = true;
    return 'This system is becoming primary server for feature  vlan';
  } },
  ...flag('vtp pruning', CONFIG, 'Keep floods off trunks nobody needs them on', (s, on) => void (requireSwitch(s).extras.vtp.pruning = on || undefined)),
  { syntax: 'show vtp counters', modes: EXEC, help: 'VTP statistics', run: (s) => {
    const t = requireSwitch(s).vtp.stats;
    return ['VTP statistics:', `Summary advertisements received    : ${t.summaryIn}`, 'Subset advertisements received     : 0', 'Request advertisements received    : 0', `Summary advertisements transmitted : ${t.summaryOut}`, 'Subset advertisements transmitted  : 0', 'Request advertisements transmitted : 0', `Number of config revision errors   : ${t.badRevision}`, `Number of config digest errors     : ${t.badDigest}`, 'Number of V1 summary errors        : 0'].join('\n');
  } },
  { syntax: 'show vlan private-vlan', modes: EXEC, help: 'Private VLANs and their ports', run: (s) => {
    const sw = requireSwitch(s);
    const rows: string[] = [];
    for (const [id, v] of [...sw.vlanInfo].sort(([a], [b]) => a - b)) {
      if (v.type !== 'primary') continue;
      for (const sec of v.association?.length ? v.association : [undefined]) {
        const ports = sec === undefined ? [] : sw.logicalPorts().filter((p) => p.privateVlan?.mode && sw.carriesVlan(p, sec));
        rows.push(row([[String(id), 8], [sec === undefined ? 'none' : String(sec), 10], [sec === undefined ? 'primary' : sw.vlanInfo.get(sec)?.type ?? 'non-operational', 18], [ports.map((p) => shortName(p.name)).join(', '), 0]]));
      }
    }
    return ['Primary Secondary Type              Ports', '------- --------- ----------------- ------------------------------------------', ...rows].join('\n');
  } },
  { syntax: 'show vlan remote-span', modes: EXEC, help: 'VLANs of RSPAN', run: (s) => ['Remote SPAN VLANs', '------------------------------------------------------------------------------', formatVlanList([...requireSwitch(s).vlanInfo].filter(([, v]) => v.remoteSpan).map(([k]) => k))].join('\n') },
  { syntax: 'show vlan dot1q tag native', modes: EXEC, help: 'Whether the native VLAN is tagged', run: (s) => `dot1q native vlan tagging is ${requireSwitch(s).tagNative ? 'enabled' : 'disabled'} globally` },
  ...flag('vlan dot1q tag native', CONFIG, 'Tag the native VLAN on trunks too', (s, on) => void (requireSwitch(s).tagNative = on)),
];

// ---------------------------------------------------------------- ports

function trunkPeer(i: Interface): string {
  return i.nonegotiate ? 'Off' : i.dtp ? 'On' : i.mode === 'trunk' ? 'On' : 'Off';
}

const portCommands: Command[] = [
  { syntax: 'switchport mode dynamic <how>', modes: PORT, help: 'auto | desirable: let DTP decide', choices: ['auto', 'desirable'], run: (s, [w]) => {
    const { i } = port(s);
    const how = one(w, ['auto', 'desirable']);
    if (i.nonegotiate) throw new Error('Command rejected: Conflict between \'nonegotiate\' and \'dynamic\' status on this interface: ' + shortName(i.name));
    Object.assign(i, { dtp: how, mode: 'access', qinq: undefined });
  } },
  { syntax: 'switchport mode dot1q-tunnel', modes: PORT, help: 'Carry the tags of a customer inside our VLAN (QinQ)', run: (s) => {
    const { sw, i } = port(s);
    Object.assign(i, { dtp: undefined, mode: 'access', qinq: true });
    sw.syncChannel(i);
  } },
  { syntax: 'switchport mode private-vlan <kind>', modes: PORT, help: 'host | promiscuous', choices: ['host', 'promiscuous'], run: (s, [w]) => {
    const { i } = port(s);
    Object.assign(i, { dtp: undefined, mode: 'access', qinq: undefined, privateVlan: { ...i.privateVlan, mode: one(w, ['host', 'promiscuous']) } });
  } },
  { syntax: 'switchport private-vlan host-association <primary> <secondary>', modes: PORT, help: 'The private VLANs of a host port', run: (s, [a, b]) => {
    const { i } = port(s);
    i.privateVlan = { ...i.privateVlan, host: [vlanId(a), vlanId(b)] };
  } },
  { syntax: 'no switchport private-vlan host-association', modes: PORT, help: 'No private VLANs', run: (s) => void delete port(s).i.privateVlan?.host },
  { syntax: 'switchport private-vlan mapping <primary> <list>', modes: PORT, help: 'The private VLANs a promiscuous port talks to', run: (s, [a, l]) => {
    const { i } = port(s);
    i.privateVlan = { ...i.privateVlan, mapping: { primary: vlanId(a), secondaries: [...parseVlanList(l!)] } };
  } },
  { syntax: 'no switchport private-vlan mapping', modes: PORT, help: 'No private VLANs', run: (s) => void delete port(s).i.privateVlan?.mapping },
  { syntax: 'private-vlan mapping <list>', modes: ['config-if'], help: 'Secondary VLANs this SVI routes for', run: (s, [l]) => {
    const i = iface(s);
    if (i.kind !== 'svi') throw new Error(INVALID);
    i.privateMapping = [...parseVlanList(l!)];
  } },
  { syntax: 'no private-vlan mapping', modes: ['config-if'], help: 'Route for no secondary VLAN', run: (s) => void delete iface(s).privateMapping },
  { syntax: 'no autostate', modes: ['config-if'], help: 'Keep the SVI up without a port in its VLAN', run: (s) => {
    if (iface(s).kind !== 'svi') throw new Error(INVALID);
    iface(s).alwaysUp = true;
  } },
  { syntax: 'autostate', modes: ['config-if'], help: 'The SVI follows the ports of its VLAN', run: (s) => void delete iface(s).alwaysUp },
  { syntax: 'switchport trunk allowed vlan except <list>', modes: PORT, help: 'All VLANs but these', run: (s, [l]) => {
    const { sw, i } = port(s);
    const not = parseVlanList(l!);
    i.allowedVlans = new Set(Array.from({ length: 4094 }, (_, k) => k + 1).filter((v) => !not.has(v)));
    sw.syncChannel(i);
  } },
  { syntax: 'switchport host', modes: PORT, help: 'Access port with PortFast and no channel, for a computer', run: (s) => {
    const { sw, i } = port(s);
    if (i.channelGroup) sw.leaveChannel(i);
    Object.assign(i, { dtp: undefined, mode: 'access' });
    (i.stp ??= {}).portfast = true;
    return `switchport mode will be set to access\nspanning-tree portfast will be enabled\nchannel group will be disabled`;
  } },
  ...flag('switchport protected', PORT, 'No traffic to other protected ports', (s, on) => void (port(s).i.isolated = on || undefined)),
  ...(['unicast', 'multicast'] as const).flatMap((k) => flag(`switchport block ${k}`, PORT, `Do not flood unknown ${k} here`, (s, on) => {
    const { i } = port(s);
    i.blockUnknown = { ...i.blockUnknown, [k]: on || undefined };
  })),
  ...['', ' preemption mode forced'].map((tail): Command => ({ syntax: `switchport backup interface <name>${tail}`, modes: PORT, help: tail ? 'Come back as soon as this port is up again' : 'Another port that takes over when this one fails (FlexLinks)', run: (s, [n]) => {
    const { sw, i } = port(s);
    const other = named(sw, n);
    if (other === i) throw new Error('Command rejected: an interface cannot back itself up');
    i.flexBackup = { ...i.flexBackup, name: other.name, ...(tail ? { preempt: true } : {}) };
  } })),
  { syntax: 'switchport backup interface <name> preemption delay <1-300>', modes: PORT, help: 'Seconds to wait before coming back', run: (s, [n, d]) => {
    const { sw, i } = port(s);
    i.flexBackup = { ...i.flexBackup, name: named(sw, n).name, delay: int(d, 1, 300) };
  } },
  ...['no switchport backup interface', 'no switchport backup interface <name>'].map((syntax): Command => ({ syntax, modes: PORT, help: 'No backup port', run: (s) => void delete port(s).i.flexBackup })),
  { syntax: 'show interfaces switchport backup', modes: EXEC, help: 'FlexLink pairs', run: (s) => {
    const sw = requireSwitch(s);
    const pairs = [...sw.ports, ...sw.portChannels].filter((p) => p.flexBackup);
    return ['Switch Backup Interface Pairs:', '', 'Active Interface        Backup Interface        State', '------------------------------------------------------------------------', ...pairs.map((p) => {
      const b = sw.findIface(p.flexBackup!.name)!;
      const first = sw.flexState(p) === 'first';
      const say = (i: Interface, active: boolean) => (!i.isUp ? 'Down' : active ? 'Up' : 'Standby');
      return `${p.name.padEnd(24)}${b.name.padEnd(24)}Active ${say(p, first)}/Backup ${say(b, !first)}`;
    })].join('\n');
  } },

  // link-state tracking
  ...['link state track <1-10>', 'link state track'].map((syntax): Command => ({ syntax, modes: CONFIG, help: 'Turn on a link-state group', run: (s, [n]) => void requireSwitch(s).linkStateGroups.add(n === undefined ? 1 : int(n, 1, 10)) })),
  { syntax: 'no link state track <1-10>', modes: CONFIG, help: 'Turn off a link-state group', run: (s, [n]) => void requireSwitch(s).linkStateGroups.delete(int(n, 1, 10)) },
  { syntax: 'link state group <1-10> <side>', modes: PORT, help: 'upstream | downstream: downstream ports go down with the last upstream one', choices: ['upstream', 'downstream'], run: (s, [n, side]) => void (port(s).i.linkState = { group: int(n, 1, 10), side: one(side, ['upstream', 'downstream']) }) },
  ...['no link state group', 'no link state group <1-10>'].map((syntax): Command => ({ syntax, modes: PORT, help: 'Leave the group', run: (s) => void delete port(s).i.linkState })),
  { syntax: 'show link state group', modes: EXEC, help: 'Link-state groups', run: (s) => {
    const sw = requireSwitch(s);
    const all = [...sw.ports, ...sw.portChannels].filter((p) => p.linkState);
    return [...new Set([...sw.linkStateGroups, ...all.map((p) => p.linkState!.group)])].sort((a, b) => a - b).flatMap((g) => {
      const side = (w: string) => all.filter((p) => p.linkState!.group === g && p.linkState!.side === w).map((p) => `${shortName(p.name)}(${p.isUp ? 'Up' : p.errDisabled ? 'Dis' : 'Dwn'})`).join(' ');
      const up = all.some((p) => p.linkState!.group === g && p.linkState!.side === 'upstream' && p.isUp);
      return [`Link State Group: ${g}      Status: ${sw.linkStateGroups.has(g) ? 'Enabled' : 'Disabled'}, ${up ? 'Up' : 'Down'}`, `Upstream Interfaces   : ${side('upstream')}`, `Downstream Interfaces : ${side('downstream')}`];
    }).join('\n');
  } },

  // DTP, UDLD, PoE
  ...['show dtp', 'show dtp interface <name...>'].map((syntax): Command => ({ syntax, modes: EXEC, help: 'Trunk negotiation', run: (s, [n]) => {
    const sw = requireSwitch(s);
    if (n === undefined) return ['Global DTP information', '        Sending DTP Hello packets every 30 seconds', '        Dynamic Trunk timeout is 300 seconds', `        ${sw.ports.filter((p) => trunkPeer(p) === 'On').length} interfaces using DTP`].join('\n');
    const i = named(sw, n);
    const tos = i.mode === 'trunk' ? 'TRUNK' : 'ACCESS';
    const tas = i.dtp ? i.dtp.toUpperCase() : i.mode === 'trunk' ? 'ON' : 'OFF';
    return [`DTP information for ${i.name}:`, `  TOS/TAS/TNS:                              ${tos}/${tas}/${tos}`, '  TOT/TAT/TNT:                              802.1Q/802.1Q/802.1Q', `  Neighbor address 1:                       ${i.link ? (i.link.a === i ? i.link.b : i.link.a).mac.replace(/\./g, '').toUpperCase() : '000000000000'}`, `  Hello timer expiration (sec/state):       ${trunkPeer(i) === 'On' ? '30/RUNNING' : 'never/STOPPED'}`].join('\n');
  } })),
  { syntax: 'udld aggressive', modes: CONFIG, help: 'UDLD on fiber ports, shutting a port that loses its neighbor', run: (s) => void Object.assign(requireSwitch(s).extras, { udld: true, udldAggressive: true }) },
  { syntax: 'no udld aggressive', modes: CONFIG, help: 'No UDLD', run: (s) => void Object.assign(requireSwitch(s).extras, { udld: false, udldAggressive: false }) },
  { syntax: 'udld port aggressive', modes: PORT, help: 'UDLD on this port, shutting it when the neighbor goes silent', run: (s) => void Object.assign(port(s).i, { udld: true, udldAggressive: true }) },
  { syntax: 'no udld port aggressive', modes: PORT, help: 'No UDLD here', run: (s) => void Object.assign(port(s).i, { udld: undefined, udldAggressive: undefined }) },
  { syntax: 'show udld', modes: EXEC, help: 'UDLD on every port', run: (s) => {
    const sw = requireSwitch(s);
    return sw.ports.map((p) => {
      const on = udldOn(sw, p);
      const far = udldPeer(p);
      return [`Interface ${shortName(p.name)}`, '---', `Port enable administrative configuration setting: ${p.udld ? `Enabled${p.udldAggressive ? ' / in aggressive mode' : ''}` : 'Follows device default'}`, `Port enable operational state: ${on ? `Enabled${p.udldAggressive || sw.extras.udldAggressive ? ' / in aggressive mode' : ''}` : 'Disabled'}`, `Current bidirectional state: ${on && far ? 'Bidirectional' : 'Unknown'}`].join('\n');
    }).join('\n\n');
  } },
  { syntax: 'show udld neighbors', modes: EXEC, help: 'Who answers UDLD', run: (s) => {
    const sw = requireSwitch(s);
    return ['Port             Device Name   Device ID     Port ID    Neighbor State', '----             -----------   ---------     -------    --------------', ...sw.ports.flatMap((p) => {
      const far = udldOn(sw, p) ? udldPeer(p) : undefined;
      return far ? [row([[shortName(p.name), 17], [far.device.hostname, 14], ['1', 14], [shortName(far.name), 11], ['Bidirectional', 0]])] : [];
    })].join('\n');
  } },
  { syntax: 'power inline <mode> max <4000-30000>', modes: PORT, help: 'auto | static: the most power this port gives, in milliwatts', choices: ['auto', 'static'], run: (s, [m, mw]) => void Object.assign(port(s).i, { powerInline: undefined, powerMax: { mode: one(m, ['auto', 'static']), milliwatts: int(mw, 4000, 30_000) } }) },
  { syntax: 'no power inline', modes: PORT, help: 'Automatic power', run: (s) => void Object.assign(port(s).i, { powerInline: undefined, powerMax: undefined }) },
  { syntax: 'show power inline <name> detail', modes: EXEC, help: 'Power of one port', run: (s, [n]) => {
    const i = named(requireSwitch(s), n);
    const line = s.execute('show power inline').split('\n').find((l) => l.startsWith(`${shortName(i.name)} `)) ?? '';
    const [, admin, oper, watts] = line.trim().split(/\s+/);
    return [` Interface: ${shortName(i.name)}`, ` Inline Power Mode: ${i.powerMax?.mode ?? admin}`, ` Operational status: ${oper}`, ' Device Detected: ' + (oper === 'on' ? 'yes' : 'no'), ` Power Allocated`, ` Admin Value: ${(i.powerMax?.milliwatts ?? 15_400) / 1000}`, ` Power drawn from the source: ${watts}`].join('\n');
  } },
];

const udldOn = (sw: Switch, p: Interface) => p.udld === true || (sw.extras.udld && p.media === 'fiber');
function udldPeer(p: Interface): Interface | undefined {
  const far = p.isUp && p.link ? (p.link.a === p ? p.link.b : p.link.a) : undefined;
  return far?.device instanceof Switch && udldOn(far.device, far) ? far : undefined;
}

// ---------------------------------------------------------------- MAC addresses, port security

const macCommands: Command[] = [
  { syntax: 'mac address-table aging-time <0-1000000>', modes: CONFIG, help: 'Seconds an address is kept; 0 keeps it for good', run: (s, [n]) => void (requireSwitch(s).macAging = int(n, 0, 1_000_000)) },
  { syntax: 'mac address-table aging-time <0-1000000> vlan <id>', modes: CONFIG, help: 'The same for one VLAN', run: (s, [n, v]) => void requireSwitch(s).vlanAging.set(vlanId(v), int(n, 0, 1_000_000)) },
  { syntax: 'no mac address-table aging-time', modes: CONFIG, help: '300 seconds', run: (s) => {
    requireSwitch(s).macAging = 300;
    requireSwitch(s).vlanAging.clear();
  } },
  { syntax: 'show mac address-table aging-time', modes: EXEC, help: 'How long addresses are kept', run: (s) => {
    const sw = requireSwitch(s);
    return [`Global Aging Time:  ${sw.macAging}`, 'Vlan    Aging Time', '----    ----------', ...[...sw.vlanAging].map(([v, n]) => `${String(v).padStart(4)}    ${n}`)].join('\n');
  } },
  { syntax: 'mac address-table static <mac> vlan <vlan> drop', modes: CONFIG, help: 'Drop everything from and to this address', run: (s, [m, v]) => {
    const list = requireSwitch(s).extras.staticMacs;
    const entry = { mac: mac(m), vlan: vlanId(v) };
    const at = list.findIndex((x) => x.mac === entry.mac && x.vlan === entry.vlan);
    list.splice(at < 0 ? list.length : at, at < 0 ? 0 : 1, entry);
  } },
  ...['absolute', 'inactivity'].map((t): Command => ({ syntax: `switchport port-security aging type ${t}`, modes: PORT, help: t === 'absolute' ? 'Forget addresses this long after they were learned' : 'Forget addresses that are silent this long', run: (s) => {
    const ps = secure(s);
    ps.aging = { ...ps.aging, inactivity: t === 'inactivity' || undefined };
  } })),
  { syntax: 'switchport port-security aging time <0-1440>', modes: PORT, help: 'Minutes a learned address is kept; 0 for good', run: (s, [n]) => {
    const ps = secure(s);
    ps.aging = { ...ps.aging, minutes: int(n, 0, 1440) || undefined };
  } },
  { syntax: 'no switchport port-security aging time', modes: PORT, help: 'Keep learned addresses', run: (s) => void delete secure(s).aging?.minutes },
  { syntax: 'no switchport port-security aging type', modes: PORT, help: 'Absolute aging', run: (s) => void delete secure(s).aging?.inactivity },
  ...flag('switchport port-security aging static', PORT, 'Static addresses age too', (s, on) => {
    const ps = secure(s);
    ps.aging = { ...ps.aging, statics: on || undefined };
  }),
  { syntax: 'switchport port-security maximum <n> vlan <kind>', modes: PORT, help: 'access | voice: the most addresses in that VLAN', choices: ['access', 'voice'], run: (s, [n, k]) => {
    const ps = secure(s);
    ps.vlanMax = { ...ps.vlanMax, [one(k, ['access', 'voice'])]: int(n, 1, 4096) };
  } },
  { syntax: 'no switchport port-security maximum <n> vlan <kind>', modes: PORT, help: 'No limit for that VLAN', run: (s, [, k]) => void delete secure(s).vlanMax?.[one(k, ['access', 'voice'])] },
  ...['clear port-security <kind>', 'clear port-security <kind> interface <name...>', 'clear port-security <kind> address <mac>'].map((syntax): Command => ({ syntax, modes: ['privileged'], help: 'all | configured | dynamic | sticky: forget secure addresses', choices: ['all', 'configured', 'dynamic', 'sticky'], run: (s, [k, what]) => {
    const sw = requireSwitch(s);
    const kind = one(k, ['all', 'configured', 'dynamic', 'sticky']);
    const only = syntax.includes('interface') ? named(sw, what) : undefined;
    const address = syntax.includes('address') ? mac(what) : undefined;
    for (const p of sw.ports) if (p.portSecurity && (!only || p === only)) p.portSecurity.addresses = p.portSecurity.addresses.filter((a) => (address !== undefined && a.mac !== address) || (kind !== 'all' && a.type !== (kind === 'configured' ? 'static' : kind)));
  } })),
];

function secure(s: Session) {
  const { i } = port(s);
  if (i.mode !== 'access') throw new Error(`Command rejected: ${i.name} is a trunk port.`);
  return (i.portSecurity ??= { enabled: false, maximum: 1, violation: 'shutdown', sticky: false, addresses: [], violations: 0 });
}

// ---------------------------------------------------------------- filters

function side(w: string[]): MacMatch {
  const word = w.shift();
  if (abbrev(word, 'any')) return {};
  if (abbrev(word, 'host')) return { mac: mac(w.shift()) };
  return { mac: mac(word), wildcard: mac(w.shift()) };
}

function macEntry(s: Session, action: 'permit' | 'deny', rest: string): MacAclEntry {
  const w = rest.split(/\s+/);
  const e: MacAclEntry = { seq: 0, action, src: side(w), dst: side(w), matches: 0 };
  const type = w.shift();
  if (type !== undefined) {
    if (/^0x[0-9a-f]+$/i.test(type)) {
      e.type = parseInt(type, 16);
      if (w[0] !== undefined && /^0x0+$/i.test(w[0])) w.shift();
    } else e.type = MAC_ACL_TYPES[one(type, Object.keys(MAC_ACL_TYPES))];
  }
  if (w.length) throw wrong(w[0]!);
  void s;
  return e;
}

const accessMap = (s: Session): AccessMapEntry => s.currentAccessMap!;

const filterCommands: Command[] = [
  { syntax: 'mac access-list extended <name>', modes: ['config', 'config-ext-macl'], help: 'MAC access list', run: (s, [n]) => {
    const { macAcls } = requireSwitch(s).l2;
    let acl = macAcls.get(n!);
    if (!acl) macAcls.set(n!, (acl = { name: n!, entries: [] }));
    s.currentMacAcl = acl;
    s.mode = 'config-ext-macl';
  } },
  { syntax: 'no mac access-list extended <name>', modes: CONFIG, help: 'Delete a MAC access list', run: (s, [n]) => void requireSwitch(s).l2.macAcls.delete(n!) },
  ...(['permit', 'deny'] as const).flatMap((action): Command[] => [
    { syntax: `${action} <entry...>`, modes: ['config-ext-macl'], help: '{any | host <mac> | <mac> <mask>} {any | host <mac> | <mac> <mask>} [type]', run: (s, [rest]) => {
      const e = macEntry(s, action, rest!);
      const { entries } = s.currentMacAcl!;
      if (!entries.some((x) => macEntryText(x) === macEntryText(e))) entries.push({ ...e, seq: (entries.at(-1)?.seq ?? 0) + 10 });
    } },
    { syntax: `no ${action} <entry...>`, modes: ['config-ext-macl'], help: `Remove a ${action} line`, run: (s, [rest]) => {
      const text = macEntryText(macEntry(s, action, rest!));
      const acl: MacAcl = s.currentMacAcl!;
      acl.entries = acl.entries.filter((x) => macEntryText(x) !== text);
    } },
  ]),
  { syntax: 'mac access-group <name> in', modes: PORT, help: 'Filter what is not IPv4 with a MAC access list', run: (s, [n]) => void (port(s).i.macAccessGroup = n) },
  { syntax: 'no mac access-group <name> in', modes: PORT, help: 'No MAC filter', run: (s) => void delete port(s).i.macAccessGroup },
  { syntax: 'show mac access-group', modes: EXEC, help: 'MAC filters on the ports', run: (s) => requireSwitch(s).ports.map((p) => `Interface ${p.name}:\n   Inbound access-list is ${p.macAccessGroup ?? 'not set'}`).join('\n') },
  ...['show mac access-lists', 'show access-lists mac'].map((syntax): Command => ({ syntax, modes: EXEC, help: 'MAC access lists', run: (s) => [...requireSwitch(s).l2.macAcls.values()].map((a) => [`Extended MAC access list ${a.name}`, ...a.entries.map((e) => `    ${macEntryText(e)}${e.matches ? ` (${e.matches} matches)` : ''}`)].join('\n')).join('\n') })),
  ...['vlan access-map <name>', 'vlan access-map <name> <0-65535>'].map((syntax): Command => ({ syntax, modes: ['config', 'config-access-map'], help: 'Filter for whole VLANs: what to match and what to do', run: (s, [n, q]) => {
    const { maps } = requireSwitch(s).l2;
    const list = maps.get(n!) ?? [];
    const seq = q === undefined ? (list.at(-1)?.seq ?? 0) + (list.length ? 10 : 10) : int(q, 0, 65_535);
    let e = list.find((x) => x.seq === seq) ?? (q === undefined && list.length === 1 ? list[0] : undefined);
    if (!e) list.push((e = { seq, action: 'forward', ip: [], mac: [] }));
    list.sort((a, b) => a.seq - b.seq);
    maps.set(n!, list);
    s.currentAccessMap = e;
    s.mode = 'config-access-map';
  } })),
  { syntax: 'no vlan access-map <name>', modes: CONFIG, help: 'Delete an access map', run: (s, [n]) => void requireSwitch(s).l2.maps.delete(n!) },
  { syntax: 'no vlan access-map <name> <0-65535>', modes: CONFIG, help: 'Delete one entry', run: (s, [n, q]) => {
    const { maps } = requireSwitch(s).l2;
    const left = (maps.get(n!) ?? []).filter((e) => e.seq !== int(q, 0, 65_535));
    if (left.length) maps.set(n!, left);
    else maps.delete(n!);
  } },
  ...(['ip', 'mac'] as const).flatMap((k): Command[] => [
    { syntax: `match ${k} address <lists...>`, modes: ['config-access-map'], help: `Traffic an ${k === 'ip' ? 'IP' : 'MAC'} access list permits`, run: (s, [l]) => {
      const e = accessMap(s);
      e[k] = [...new Set([...e[k], ...l!.split(/\s+/)])];
    } },
    { syntax: `no match ${k} address <lists...>`, modes: ['config-access-map'], help: 'Do not look at this list', run: (s, [l]) => {
      const e = accessMap(s);
      e[k] = e[k].filter((x) => !l!.split(/\s+/).includes(x));
    } },
  ]),
  { syntax: 'action <what>', modes: ['config-access-map'], help: 'forward | drop', choices: ['forward', 'drop'], run: (s, [w]) => void Object.assign(accessMap(s), { action: one(w, ['forward', 'drop']), log: undefined }) },
  { syntax: 'action drop log', modes: ['config-access-map'], help: 'Drop and log', run: (s) => void Object.assign(accessMap(s), { action: 'drop', log: true }) },
  { syntax: 'vlan filter <map> vlan-list <list>', modes: CONFIG, help: 'Put an access map on VLANs', run: (s, [n, l]) => {
    for (const v of parseVlanList(l!)) requireSwitch(s).l2.filters.set(v, n!);
  } },
  { syntax: 'no vlan filter <map> vlan-list <list>', modes: CONFIG, help: 'Take an access map off VLANs', run: (s, [, l]) => {
    for (const v of parseVlanList(l!)) requireSwitch(s).l2.filters.delete(v);
  } },
  { syntax: 'show vlan access-map', modes: EXEC, help: 'Access maps', run: (s) => [...requireSwitch(s).l2.maps].flatMap(([n, l]) => l.map((e) => [`Vlan access-map "${n}"  ${e.seq}`, '  Match clauses:', ...e.ip.map((x) => `    ip  address: ${x}`), ...e.mac.map((x) => `    mac address: ${x}`), '  Action:', `    ${e.action}${e.log ? ' log' : ''}`].join('\n'))).join('\n') },
  { syntax: 'show vlan filter', modes: EXEC, help: 'Which VLANs are filtered', run: (s) => {
    const { filters, drops } = requireSwitch(s).l2;
    return [...new Set(filters.values())].map((n) => {
      const vlans = [...filters].filter(([, x]) => x === n).map(([v]) => v);
      return `VLAN Map ${n} is filtering VLANs:\n  ${formatVlanList(vlans)}\n  Packets dropped: ${vlans.reduce((k, v) => k + (drops.get(v) ?? 0), 0)}`;
    }).join('\n');
  } },
];

// ---------------------------------------------------------------- DHCP and IPv6 first hop, device tracking

const firstHopCommands: Command[] = [
  { syntax: 'ip dhcp snooping verify mac-address', modes: CONFIG, help: 'The client address must be the source of the frame (default)', run: (s) => void (requireSwitch(s).verifySnoopMac = true) },
  { syntax: 'no ip dhcp snooping verify mac-address', modes: CONFIG, help: 'Do not compare them', run: (s) => void (requireSwitch(s).verifySnoopMac = false) },
  { syntax: 'ip dhcp snooping database <file>', modes: CONFIG, help: 'flash:<file>: keep the bindings over a reload', run: (s, [f]) => {
    if (!/^flash:\S+$/i.test(f!)) throw new Error('Only flash: can hold the database here');
    const sw = requireSwitch(s);
    sw.snoopDatabase = f!.replace(/^flash:/i, '');
    sw.loadSnooping();
  } },
  { syntax: 'no ip dhcp snooping database', modes: CONFIG, help: 'Bindings are lost with a reload', run: (s) => void delete requireSwitch(s).snoopDatabase },
  { syntax: 'show ip dhcp snooping database', modes: EXEC, help: 'Where the bindings are kept', run: (s) => {
    const sw = requireSwitch(s);
    return [`Agent URL : ${sw.snoopDatabase ? `flash:${sw.snoopDatabase}` : ''}`, 'Write delay Timer : 300 seconds', 'Abort Timer : 300 seconds', '', `Agent Running : ${sw.snoopDatabase ? 'Yes' : 'No'}`, `Bindings written : ${sw.snoopDatabase ? sw.snooping.bindings.length : 0}`].join('\n');
  } },
  { syntax: 'clear ip dhcp snooping binding', modes: ['privileged'], help: 'Forget the leases seen', run: (s) => void requireSwitch(s).snooping.bindings.splice(0) },
  { syntax: 'ipv6 dhcp guard policy <name>', modes: ['config', 'config-dhcp-guard'], help: 'Which ports may offer IPv6 addresses', run: (s, [n]) => {
    const { dhcp6Guards } = requireSwitch(s);
    if (!dhcp6Guards.has(n!)) dhcp6Guards.set(n!, { name: n!, role: 'client', dropped: 0 });
    s.currentName = n;
    s.mode = 'config-dhcp-guard';
  } },
  { syntax: 'no ipv6 dhcp guard policy <name>', modes: CONFIG, help: 'Delete a policy', run: (s, [n]) => void requireSwitch(s).dhcp6Guards.delete(n!) },
  { syntax: 'device-role <role>', modes: ['config-dhcp-guard'], help: 'client (default) | server', choices: ['client', 'server'], run: (s, [r]) => void (requireSwitch(s).dhcp6Guards.get(s.currentName!)!.role = one(r, ['client', 'server'])) },
  { syntax: 'ipv6 dhcp guard attach-policy <name>', modes: PORT, help: 'DHCPv6 guard on this port', run: (s, [n]) => {
    const { sw, i } = port(s);
    if (!sw.dhcp6Guards.has(n!)) throw new Error(`Policy ${n} not found`);
    i.dhcp6Guard = n;
  } },
  { syntax: 'no ipv6 dhcp guard attach-policy', modes: PORT, help: 'No DHCPv6 guard', run: (s) => void delete port(s).i.dhcp6Guard },
  { syntax: 'show ipv6 dhcp guard policy', modes: EXEC, help: 'DHCPv6 guard policies', run: (s) => {
    const sw = requireSwitch(s);
    return [...sw.dhcp6Guards.values()].map((p) => [`Dhcp guard policy: ${p.name}`, `        Device Role: dhcp ${p.role}`, `        Target: ${sw.ports.filter((i) => i.dhcp6Guard === p.name).map((i) => shortName(i.name)).join(' ')}`, `        Dropped: ${p.dropped}`].join('\n')).join('\n');
  } },
  ...['ip device tracking', 'device-tracking tracking'].flatMap((x) => flag(x, CONFIG, 'Remember who is behind every port', (s, on) => void (requireSwitch(s).deviceTracking = on))),
  ...['show device-tracking database', 'show ip device tracking all'].map((syntax): Command => ({ syntax, modes: EXEC, help: 'Addresses seen behind the ports', run: (s) => {
    const sw = requireSwitch(s);
    const now = sw.network?.scheduler.now ?? 0;
    const rows = [...sw.tracked.values()].filter((h) => h.port.isUp);
    return [`Binding Table has ${rows.length} entries, ${rows.length} dynamic`, 'Codes: L - Local, S - Static, ND - Neighbor Discovery, ARP - Address Resolution Protocol, DH4 - IPv4 DHCP', '', '    Network Layer Address                    Link Layer Address Interface  vlan  prlvl  age    state', ...rows.map((h) => `${h.how.padEnd(4)}${h.ip.padEnd(41)}${h.mac.padEnd(19)}${shortName(h.port.name).padEnd(11)}${String(h.vlan).padEnd(6)}0005   ${`${Math.floor((now - h.at) / 60_000)}mn`.padEnd(7)}${now - h.at < 300_000 ? 'REACHABLE' : 'STALE'}`)].join('\n');
  } })),
];

// ---------------------------------------------------------------- SPAN

function session(s: Session, id: string | undefined) {
  const { span } = requireSwitch(s).extras;
  const n = int(id, 1, 66);
  let x = span.get(n);
  if (!x) span.set(n, (x = { sources: [] }));
  return x;
}

const direction = (w: string | undefined): SpanDirection => (w === undefined ? 'both' : one(w, ['both', 'rx', 'tx']));

const spanCommands: Command[] = [
  ...['monitor session <id> source vlan <list>', 'monitor session <id> source vlan <list> <direction>'].map((syntax): Command => ({ syntax, modes: CONFIG, help: 'Copy what passes these VLANs', run: (s, [id, l, dir]) => {
    const x = session(s, id);
    if (x.sources.length) throw new Error('Cannot mix interface and VLAN sources in one session');
    const list = parseVlanList(l!);
    x.vlans = [...(x.vlans ?? []).filter((v) => !list.has(v.vlan)), ...[...list].map((vlan) => ({ vlan, direction: direction(dir) }))];
  } })),
  { syntax: 'no monitor session <id> source vlan <list>', modes: CONFIG, help: 'Do not copy these VLANs', run: (s, [id, l]) => {
    const x = session(s, id);
    const list = parseVlanList(l!);
    x.vlans = x.vlans?.filter((v) => !list.has(v.vlan));
  } },
  { syntax: 'monitor session <id> source remote vlan <vlan>', modes: CONFIG, help: 'Take copies another switch sent (RSPAN)', run: (s, [id, v]) => void (session(s, id).sourceRemote = rspan(s, v)) },
  { syntax: 'monitor session <id> destination remote vlan <vlan>', modes: CONFIG, help: 'Send the copies into a remote SPAN VLAN', run: (s, [id, v]) => void (session(s, id).remote = rspan(s, v)) },
  ...['no monitor session <id> destination remote', 'no monitor session <id> destination remote vlan <vlan>'].map((syntax): Command => ({ syntax, modes: CONFIG, help: 'Do not send copies there', run: (s, [id]) => void delete session(s, id).remote })),
  ...['no monitor session <id> source remote', 'no monitor session <id> source remote vlan <vlan>'].map((syntax): Command => ({ syntax, modes: CONFIG, help: 'Take no copies from there', run: (s, [id]) => void delete session(s, id).sourceRemote })),
  { syntax: 'monitor session <id> filter vlan <list>', modes: CONFIG, help: 'Only these VLANs of a trunk', run: (s, [id, l]) => void (session(s, id).filter = [...parseVlanList(l!)]) },
  { syntax: 'no monitor session <id> filter vlan', modes: CONFIG, help: 'Every VLAN', run: (s, [id]) => void delete session(s, id).filter },
  ...[' encapsulation replicate', ' ingress', ' encapsulation replicate ingress'].map((tail): Command => ({ syntax: `monitor session <id> destination interface <name>${tail}`, modes: CONFIG, help: tail.includes('replicate') ? 'Keep the VLAN tags in the copies' : 'The analyzer may send too', run: (s, [id, n]) => {
    const sw = requireSwitch(s);
    s.execute(`monitor session ${id} destination interface ${named(sw, n).name}`);
    Object.assign(session(s, id), { replicate: tail.includes('replicate') || undefined, ingress: tail.includes('ingress') || undefined });
  } })),
  { syntax: 'show monitor session all', modes: EXEC, help: 'Every SPAN session', run: (s) => s.execute('show monitor') },
];

function rspan(s: Session, v: string | undefined): number {
  const vlan = vlanId(v);
  if (!requireSwitch(s).vlanInfo.get(vlan)?.remoteSpan) throw new Error(`VLAN ${vlan} is not configured as a remote-span VLAN`);
  return vlan;
}

// ---------------------------------------------------------------- EtherChannel

/** A port of a switch or a router that is, or can be, in a port-channel. */
function bundled(s: Session): Interface {
  bundling(s);
  const i = iface(s);
  if (i.kind !== 'physical' && i.kind !== 'port-channel') throw new Error(INVALID);
  return i;
}

const channelCommands: Command[] = [
  { syntax: 'port-channel load-balance <method>', modes: CONFIG, help: LOAD_BALANCE.join(' | '), choices: [...LOAD_BALANCE], run: (s, [m]) => void (bundling(s).bundles.method = one(m, LOAD_BALANCE)) },
  { syntax: 'no port-channel load-balance', modes: CONFIG, help: 'By source MAC address', run: (s) => void (bundling(s).bundles.method = 'src-mac') },
  { syntax: 'lacp system-priority <0-65535>', modes: CONFIG, help: 'Which switch decides', run: (s, [n]) => void (bundling(s).bundles.systemPriority = int(n, 0, 65_535)) },
  { syntax: 'no lacp system-priority', modes: CONFIG, help: '32768', run: (s) => void (bundling(s).bundles.systemPriority = 32_768) },
  { syntax: 'lacp port-priority <0-65535>', modes: PORT, help: 'Lower ports carry traffic first', run: (s, [n]) => void ((bundled(s).lacp ??= {}).priority = int(n, 0, 65_535)) },
  { syntax: 'no lacp port-priority', modes: PORT, help: '32768', run: (s) => void delete bundled(s).lacp?.priority },
  { syntax: 'lacp rate <rate>', modes: PORT, help: 'normal (30 seconds) | fast (1 second)', choices: ['normal', 'fast'], run: (s, [r]) => void ((bundled(s).lacp ??= {}).fast = one(r, ['normal', 'fast']) === 'fast' || undefined) },
  { syntax: 'no lacp rate', modes: PORT, help: 'Every 30 seconds', run: (s) => void delete bundled(s).lacp?.fast },
  ...([['port-channel min-links <1-8>', 'minLinks', 'Fewer working links than this take the channel down'], ['lacp max-bundle <1-8>', 'maxBundle', 'Links that carry traffic; the others stand by']] as const).flatMap(([syntax, key, help]): Command[] => [
    { syntax, modes: PORT, help, run: (s, [n]) => {
      const i = bundled(s);
      if (i.kind !== 'port-channel') throw new Error(INVALID);
      (i.lacp ??= {})[key] = int(n, 1, 8);
    } },
    { syntax: `no ${syntax.replace(/ <.*/, '')}`, modes: PORT, help: 'Default', run: (s) => void delete bundled(s).lacp?.[key] },
  ]),
  { syntax: 'channel-protocol <protocol>', modes: PORT, help: 'lacp | pagp', choices: ['lacp', 'pagp'], run: (s, [p]) => {
    const i = bundled(s);
    const want = one(p, ['lacp', 'pagp']);
    const mode = i.channelGroup?.mode;
    if (mode && (want === 'lacp') !== (mode === 'active' || mode === 'passive')) throw new Error(`Command rejected: the channel mode ${mode} is not one of ${want.toUpperCase()}`);
  } },
  { syntax: 'show etherchannel load-balance', modes: EXEC, help: 'How frames are spread', run: (s) => {
    const m = bundling(s).bundles.method;
    const name = m.replace(/-/g, ' ').replace(/\b(mac|ip)\b/, (x) => x.toUpperCase()).replace(/^src dst/, 'src XOR dst');
    return ['EtherChannel Load-Balancing Configuration:', `        ${m}`, '', 'EtherChannel Load-Balancing Addresses Used Per-Protocol:', `Non-IP: ${m.endsWith('ip') ? name.replace('IP', 'MAC') : name} address`, `  IPv4: ${name} address`, `  IPv6: ${name} address`].join('\n');
  } },
  ...['show etherchannel <n> detail', 'show etherchannel <n> summary'].map((syntax): Command => ({ syntax, modes: EXEC, help: 'One channel', run: (s, [n]) => {
    const id = int(n, 1, 48);
    const text = s.execute(syntax.endsWith('detail') ? 'show etherchannel detail' : 'show etherchannel summary');
    if (!syntax.endsWith('detail')) return text.split('\n').filter((l) => !/^\d+ /.test(l) || l.startsWith(`${id} `)).join('\n');
    return text.split(/\n(?=Group: )/).find((g) => g.startsWith(`Group: ${id}\n`)) ?? `Channel group ${id} is not configured`;
  } })),
  { syntax: 'show lacp sys-id', modes: EXEC, help: 'Our LACP system identifier', run: (s) => `${bundling(s).bundles.systemPriority}, ${bundleMac(s.device)}` },
  { syntax: 'show lacp internal', modes: EXEC, help: 'Our side of every LACP port', run: (s) => {
    const sw = bundling(s);
    return ['Flags:  S - Device is requesting Slow LACPDUs', '        F - Device is requesting Fast LACPDUs', '        A - Device is in Active mode       P - Device is in Passive mode', ...sw.channels().filter((c) => c.protocol === 'lacp').flatMap((c) => ['', `Channel group ${c.id}`, '                            LACP port     Admin     Oper    Port        Port', 'Port      Flags   State     Priority      Key       Key     Number      State', ...c.members.map(({ port: p, flag: f }) => `${shortName(p.name).padEnd(10)}${`${p.lacp?.fast ? 'F' : 'S'}${p.channelGroup!.mode === 'passive' ? 'P' : 'A'}`.padEnd(8)}${(f === 'P' ? 'bndl' : f === 'H' ? 'hot-sby' : f === 's' ? 'susp' : f === 'I' ? 'indep' : 'down').padEnd(10)}${String(p.lacp?.priority ?? 32_768).padEnd(14)}0x${c.id.toString(16).padEnd(8)}0x${c.id.toString(16).padEnd(6)}0x${(256 + Number(/(\d+)$/.exec(p.name)![1])).toString(16).toUpperCase().padEnd(10)}0x${f === 'P' ? '3D' : '5'}`)])].join('\n');
  } },
];

// ---------------------------------------------------------------- errdisable, cables, platform

const CAUSES = [...ERR_RECOVERY_CAUSES, 'link-state', 'gbic-invalid', 'loopback'];

const operationCommands: Command[] = [
  { syntax: 'errdisable detect cause <cause>', modes: CONFIG, help: `Shut a port for this: ${ERR_RECOVERY_CAUSES.join(' | ')} | all`, run: (s, [c]) => {
    const { errUndetected } = requireSwitch(s);
    if (abbrev(c, 'all')) errUndetected.clear();
    else errUndetected.delete(one(c, CAUSES));
  } },
  { syntax: 'no errdisable detect cause <cause>', modes: CONFIG, help: 'Leave the port up for this', run: (s, [c]) => {
    for (const x of abbrev(c, 'all') ? ERR_RECOVERY_CAUSES : [one(c, CAUSES)]) requireSwitch(s).errUndetected.add(x);
  } },
  { syntax: 'show errdisable detect', modes: EXEC, help: 'What shuts a port', run: (s) => ['ErrDisable Reason            Detection    Mode', '-----------------            ---------    ----', ...ERR_RECOVERY_CAUSES.map((c) => `${c.padEnd(29)}${requireSwitch(s).errUndetected.has(c) ? 'Disabled' : 'Enabled '}     port`)].join('\n') },
  { syntax: 'clear errdisable interface <name> vlan', modes: ['privileged'], help: 'Bring an err-disabled port back', run: (s, [n]) => {
    const i = named(requireSwitch(s), n);
    i.errDisabled = undefined;
    requireSwitch(s).network?.converge();
  } },
  { syntax: 'test cable-diagnostics tdr interface <name...>', modes: ['privileged'], help: 'Measure the cable on a port', run: (s, [n]) => {
    const i = named(requireSwitch(s), n);
    if (i.media === 'fiber') throw new Error('TDR is not supported on this interface');
    return 'TDR test started on interface ' + shortName(i.name) + "\nA TDR test can take a few seconds to run on an interface\nUse 'show cable-diagnostics tdr' to read the TDR results.";
  } },
  { syntax: 'show cable-diagnostics tdr interface <name...>', modes: EXEC, help: 'Length and state of the cable on a port', run: (s, [n]) => {
    const i = named(requireSwitch(s), n);
    const metres = Math.round(i.link?.conditions?.cableM ?? (i.link?.conditions?.distanceKm ?? PATCH_M / 1000) * 1000);
    const state = !i.link ? 'Open' : 'Normal';
    return ['Interface Speed Local pair Pair length        Remote pair Pair status', '--------- ----- ---------- ------------------ ----------- --------------------', ...['A', 'B', 'C', 'D'].map((p, k) => `${(k ? '' : shortName(i.name)).padEnd(10)}${(k ? '' : `${portSpeedMbps(i)}M`).padEnd(6)}Pair ${p}     ${`${i.link ? metres : 0}    +/- 1  meters`.padEnd(19)}${(i.link ? `Pair ${p}` : 'N/A').padEnd(12)}${state}`)].join('\n');
  } },
  ...(['temperature', 'fan', 'power'] as const).flatMap((k) => [`show env ${k}`, `show environment ${k}`].map((syntax): Command => ({ syntax, modes: EXEC, help: `The ${k} part of the environment`, run: (s) => s.execute('show environment').split('\n').filter((l) => new RegExp(k === 'power' ? 'power|supply' : k, 'i').test(l)).join('\n') }))),
  { syntax: 'sdm prefer <template>', modes: CONFIG, help: 'How the hardware tables are divided; counts after a reload', choices: ['default', 'lanbase-routing', 'dual-ipv4-and-ipv6', 'qos', 'access', 'routing', 'vlan', 'advanced'], run: (s, [t]) => {
    requireSwitch(s).sdm.next = one(t, ['default', 'lanbase-routing', 'dual-ipv4-and-ipv6', 'qos', 'access', 'routing', 'vlan', 'advanced']);
    return "Changes to the running SDM preferences have been stored, but cannot take effect until the next reload.\nUse 'show sdm prefer' to see what SDM preference is currently active.";
  } },
  { syntax: 'sdm prefer dual-ipv4-and-ipv6 <kind>', modes: CONFIG, help: 'default | routing | vlan', choices: ['default', 'routing', 'vlan'], run: (s, [k]) => {
    s.execute('sdm prefer dual-ipv4-and-ipv6');
    requireSwitch(s).sdm.next = `dual-ipv4-and-ipv6 ${one(k, ['default', 'routing', 'vlan'])}`;
    return "Changes to the running SDM preferences have been stored, but cannot take effect until the next reload.\nUse 'show sdm prefer' to see what SDM preference is currently active.";
  } },
  { syntax: 'no sdm prefer', modes: CONFIG, help: 'Default template', run: (s) => void (requireSwitch(s).sdm.next = 'default') },
  { syntax: 'show sdm prefer', modes: EXEC, help: 'The template in use', run: (s) => {
    const { now, next } = requireSwitch(s).sdm;
    return [` The current template is "${now}" template.`, ...(next !== now ? [` On next reload, template will be "${next}" template.`] : [])].join('\n');
  } },
  { syntax: 'define interface-range <name> <list...>', modes: CONFIG, help: 'Name a group of ports', run: (s, [n, l]) => {
    requireSwitch(s).rangeNames.set(n!, l!);
  } },
  { syntax: 'no define interface-range <name>', modes: CONFIG, help: 'Forget the group', run: (s, [n]) => void requireSwitch(s).rangeNames.delete(n!) },
  { syntax: 'interface range macro <name>', modes: ['config', ...PORTS], help: 'Configure a named group of ports', run: (s, [n]) => {
    const list = requireSwitch(s).rangeNames.get(n!);
    if (list === undefined) throw new Error(`Macro ${n} not found`);
    return s.execute(`interface range ${list}`);
  } },
  { syntax: 'auto qos voip <what>', modes: PORT, help: 'cisco-phone | cisco-softphone | trust: marking and queues for voice', choices: ['cisco-phone', 'cisco-softphone', 'trust'], run: (s, [w]) => {
    const { sw, i } = port(s);
    sw.mlsQos = true;
    i.qosTrust = i.mode === 'trunk' ? 'dscp' : 'cos';
    sw.kept.set(`interface ${i.name}`, 'auto qos', `auto qos voip ${one(w, ['cisco-phone', 'cisco-softphone', 'trust'])}`);
  } },
  { syntax: 'auto qos trust dscp', modes: PORT, help: 'Keep the marking that arrives', run: (s) => {
    const { sw, i } = port(s);
    sw.mlsQos = true;
    i.qosTrust = 'dscp';
    sw.kept.set(`interface ${i.name}`, 'auto qos', 'auto qos trust dscp');
  } },
  { syntax: 'no auto qos', modes: PORT, help: 'Take automatic QoS off', run: (s) => {
    const { sw, i } = port(s);
    i.qosTrust = undefined;
    sw.kept.unset(`interface ${i.name}`, 'auto qos');
  } },
  { syntax: 'show auto qos', modes: EXEC, help: 'Ports with automatic QoS', run: (s) => {
    const sw = requireSwitch(s);
    return sw.ports.flatMap((p) => {
      const line = sw.kept.lines(`interface ${p.name}`).find((l) => l.trim().startsWith('auto qos'));
      return line ? [p.name, `${line.trim()}`] : [];
    }).join('\n');
  } },
  ...knobs([
    { syntax: 'mls qos map <map> <values...>', modes: CONFIG, help: 'Tables between CoS, DSCP and queues', key: 4 },
    { syntax: 'mls qos srr-queue <dir> <settings...>', modes: CONFIG, help: 'Queues of the ports', key: 5 },
    { syntax: 'mls qos trust device cisco-phone', modes: PORT, help: 'Trust the marking only from a phone' },
    { syntax: 'priority-queue out', modes: PORT, help: 'Queue 1 is served first' },
    { syntax: 'srr-queue bandwidth <kind> <weights...>', modes: PORT, help: 'Weights of the four queues', key: 3 },
    { syntax: 'power inline consumption default <4000-30000>', modes: CONFIG, help: 'Power planned for a device' },
    { syntax: 'power inline police', modes: PORT, help: 'Watch how much power a device draws' },
    { syntax: 'mac address-table notification change', modes: CONFIG, help: 'Report new addresses over SNMP' },
    { syntax: 'mac address-table notification mac-move', modes: CONFIG, help: 'Report addresses that move', on: true },
    { syntax: 'system mtu <1500-9198>', modes: CONFIG, help: 'Largest frame on 10/100 ports' },
    { syntax: 'system mtu jumbo <1500-9198>', modes: CONFIG, help: 'Largest frame on gigabit ports' },
    { syntax: 'system mtu routing <1500-9198>', modes: CONFIG, help: 'Largest routed packet' },
    { syntax: 'vlan internal allocation policy <ascending|descending>', modes: CONFIG, help: 'Where VLANs for routed ports come from' },
    { syntax: 'switchport trunk pruning vlan <list>', modes: PORT, help: 'VLANs that may be pruned' },
    { syntax: 'flowcontrol receive <on|off|desired>', modes: PORT, help: 'Obey pause frames' },
    { syntax: 'l2protocol-tunnel <protocol>', modes: PORT, help: 'Carry cdp, stp or vtp of a customer', key: 2 },
    { syntax: 'ip igmp snooping tcn flood', modes: PORT, help: 'Flood multicast after a topology change', on: true },
    { syntax: 'lldp med-tlv-select <tlv>', modes: PORT, help: 'What LLDP-MED says', key: 3 },
    { syntax: 'macro description <text...>', modes: PORT, help: 'Name of the macro used here' },
    { syntax: 'ip device tracking maximum <0-65535>', modes: PORT, help: 'Hosts tracked on this port' },
    { syntax: 'ip device tracking probe delay <1-120>', modes: CONFIG, help: 'Seconds before the first probe' },
  ]),
];

export const CAMPUS_COMMANDS: Command[] = [...STP_COMMANDS, ...vlanCommands, ...portCommands, ...macCommands, ...filterCommands, ...firstHopCommands, ...spanCommands, ...channelCommands, ...operationCommands];

// ---------------------------------------------------------------- running configuration

/** The global lines before the VLANs. */
export function campusConfig(sw: Switch): string[] {
  const { stp } = sw;
  const out: string[] = [];
  if (sw.extras.vtp.pruning) out.push('vtp pruning');
  if (sw.dot1x.enabled) out.push('dot1x system-auth-control');
  if (sw.sdm.next !== 'default') out.push(`sdm prefer ${sw.sdm.next}`);
  if (!sw.verifySnoopMac) out.push('no ip dhcp snooping verify mac-address');
  if (sw.snoopDatabase) out.push(`ip dhcp snooping database flash:${sw.snoopDatabase}`);
  if (sw.deviceTracking) out.push('ip device tracking');
  for (const c of sw.errUndetected) out.push(`no errdisable detect cause ${c}`);
  if (sw.extras.udld) out.push(sw.extras.udldAggressive ? 'udld aggressive' : 'udld enable');
  if (sw.tagNative) out.push('vlan dot1q tag native');
  for (const g of [...sw.linkStateGroups].sort((a, b) => a - b)) out.push(`link state track ${g}`);
  if (sw.bundles.method !== 'src-mac') out.push(`port-channel load-balance ${sw.bundles.method}`);
  for (const v of [...sw.noLearning].sort((x, y) => x - y)) out.push(`no mac address-table learning vlan ${v}`);
  if (sw.bundles.systemPriority !== 32_768) out.push(`lacp system-priority ${sw.bundles.systemPriority}`);
  if (sw.macAging !== 300) out.push(`mac address-table aging-time ${sw.macAging}`);
  for (const [v, n] of sw.vlanAging) out.push(`mac address-table aging-time ${n} vlan ${v}`);
  if (stp.bpduFilterDefault) out.push('spanning-tree portfast bpdufilter default');
  if (stp.loopGuardDefault) out.push('spanning-tree loopguard default');
  if (stp.longCost) out.push('spanning-tree pathcost method long');
  for (const [v, t] of [...stp.timers].sort(([a], [b]) => a - b)) for (const [word, key] of TIMER) if (t[key] !== undefined) out.push(`spanning-tree ${v === 0 ? 'mst' : `vlan ${v}`} ${word} ${t[key]}`);
  const r = stp.region;
  if (r.name || r.revision || r.instances.size) out.push('spanning-tree mst configuration', ...(r.name ? [` name ${r.name}`] : []), ...(r.revision ? [` revision ${r.revision}`] : []), ...[...r.instances].sort(([a], [b]) => a - b).map(([k]) => ` instance ${k} vlan ${mstVlans(r, k)}`), '!');
  for (const [k, p] of [...stp.mstPriorities].sort(([a], [b]) => a - b)) out.push(`spanning-tree mst ${k} priority ${p}`);
  for (const [n, l] of sw.rangeNames) out.push(`define interface-range ${n} ${l}`);
  for (const g of sw.dhcp6Guards.values()) out.push(`ipv6 dhcp guard policy ${g.name}`, ` device-role ${g.role}`, '!');
  return out;
}

/** The lines under `vlan <id>`. */
export function vlanDetailConfig(sw: Switch, id: number): string[] {
  const v = sw.vlanInfo.get(id);
  if (!v) return [];
  return [
    ...(v.suspended ? [' state suspend'] : []),
    ...(v.shutdown ? [' shutdown'] : []),
    ...(v.mtu ? [` mtu ${v.mtu}`] : []),
    ...(v.remoteSpan ? [' remote-span'] : []),
    ...(v.type ? [` private-vlan ${v.type}`] : []),
    ...(v.association?.length ? [` private-vlan association ${formatVlanList(v.association)}`] : []),
  ];
}

export function campusPortConfig(i: Interface): string[] {
  const out: string[] = [];
  const pv = i.privateVlan;
  if (pv?.host) out.push(` switchport private-vlan host-association ${pv.host.join(' ')}`);
  if (pv?.mapping) out.push(` switchport private-vlan mapping ${pv.mapping.primary} ${formatVlanList(pv.mapping.secondaries)}`);
  if (i.isolated) out.push(' switchport protected');
  for (const k of ['unicast', 'multicast'] as const) if (i.blockUnknown?.[k]) out.push(` switchport block ${k}`);
  const ps = i.portSecurity;
  for (const k of ['access', 'voice'] as const) if (ps?.vlanMax?.[k]) out.push(` switchport port-security maximum ${ps.vlanMax[k]} vlan ${k}`);
  if (ps?.aging?.minutes) out.push(` switchport port-security aging time ${ps.aging.minutes}`);
  if (ps?.aging?.inactivity) out.push(' switchport port-security aging type inactivity');
  if (ps?.aging?.statics) out.push(' switchport port-security aging static');
  const st = i.stp;
  if (st?.network) out.push(' spanning-tree portfast network');
  if (st?.bpduFilter !== undefined) out.push(` spanning-tree bpdufilter ${st.bpduFilter ? 'enable' : 'disable'}`);
  if (st?.guardLoop !== undefined) out.push(` spanning-tree guard ${st.guardLoop ? 'loop' : 'none'}`);
  if (st?.linkType) out.push(` spanning-tree link-type ${st.linkType}`);
  for (const [k, t] of Object.entries(st?.trees ?? {})) {
    if (t.cost !== undefined) out.push(` spanning-tree ${k} cost ${t.cost}`);
    if (t.priority !== undefined) out.push(` spanning-tree ${k} port-priority ${t.priority}`);
  }
  out.push(...lacpLines(i));
  if (i.linkState) out.push(` link state group ${i.linkState.group} ${i.linkState.side}`);
  if (i.macAccessGroup) out.push(` mac access-group ${i.macAccessGroup} in`);
  if (i.dhcp6Guard) out.push(` ipv6 dhcp guard attach-policy ${i.dhcp6Guard}`);
  out.push(...authPortConfig(i));
  if (i.powerMax) out.push(` power inline ${i.powerMax.mode} max ${i.powerMax.milliwatts}`);
  if (i.device instanceof Switch && physicalBackup(i.device, i)) out.push(...backupLines(i));
  return out;
}

/** Lines that name other ports, printed once all of them exist. */
export function flexConfig(sw: Switch): string[] {
  return [...sw.ports, ...sw.portChannels].flatMap((p) => {
    const lines = physicalBackup(sw, p) ? [] : backupLines(p);
    return lines.length ? [`interface ${p.name}`, ...lines, '!'] : [];
  });
}

const backupLines = ({ flexBackup: b }: Interface): string[] => (b ? [` switchport backup interface ${b.name}${b.preempt ? ' preemption mode forced' : ''}`, ...(b.delay ? [` switchport backup interface ${b.name} preemption delay ${b.delay}`] : [])] : []);
/** A physical port is always there, so its line can stand with the others of the interface. */
const physicalBackup = (sw: Switch, p: Interface): boolean => sw.ports.some((x) => x.name === p.flexBackup?.name);


/** Running-config lines of a port's own LACP settings. */
export function lacpLines(i: Interface): string[] {
  const { priority, fast, minLinks, maxBundle } = i.lacp ?? {};
  return [...(priority !== undefined ? [` lacp port-priority ${priority}`] : []), ...(fast ? [' lacp rate fast'] : []), ...(minLinks ? [` port-channel min-links ${minLinks}`] : []), ...(maxBundle ? [` lacp max-bundle ${maxBundle}`] : [])];
}
