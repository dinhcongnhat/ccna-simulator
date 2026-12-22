import { isValidIp, networkAddress, parsePrefix } from '../core/addressing';
import type { InterfaceOspfConfig } from '../devices/device';
import {
  OspfProcess,
  parseArea,
  showIpOspf,
  showOspfDatabase,
  showOspfInterface,
  showOspfInterfaceBrief,
  showOspfNeighbor,
  type OspfArea,
} from '../routing/ospf';
import { redistributeCommands } from './commands-routing';
import { EXEC, IF_MODES, INVALID, abbrev, iface, int, ip, requireL3, requireRouting, type Command, type Session } from './common';

function proc(s: Session): OspfProcess {
  return s.currentOspf!;
}

function area(text: string | undefined): number {
  if (!text || !(/^\d+$/.test(text) || isValidIp(text))) throw new Error(INVALID);
  return parseArea(text);
}

function setOspf(s: Session, patch: Partial<InterfaceOspfConfig>): void {
  const i = iface(s);
  i.ospf = { ...i.ospf, ...patch };
  for (const k of Object.keys(patch) as (keyof InterfaceOspfConfig)[]) if (patch[k] === undefined) delete i.ospf[k];
}

function processes(s: Session): OspfProcess[] {
  return [...requireL3(s).ospf.values()];
}

/** `area <n> ...` changes on the process. */
const areaCommand = (syntax: string, help: string, run: (a: OspfArea, args: string[], s: Session, id: number) => void, negated?: (a: OspfArea, args: string[]) => void): Command[] => [
  { syntax: `area <area> ${syntax}`, modes: ['config-router'], help, run: (s, [a, ...args]) => run(proc(s).area(area(a)), args, s, area(a)) },
  ...(negated ? [{ syntax: `no area <area> ${syntax}`, modes: ['config-router'], help: `Undo: ${help}`, run: (s: Session, [a, ...args]: string[]) => negated(proc(s).area(area(a)), args) } as Command] : []),
];

function special(a: OspfArea, id: number, type: 'stub' | 'nssa', patch: Partial<OspfArea> = {}): void {
  if (id === 0) throw new Error('OSPF: Backbone can not be configured as stub area or NSSA');
  Object.assign(a, { type, noSummary: false, nssaDefault: false }, patch);
}
const plain = (a: OspfArea) => void Object.assign(a, { type: 'normal', noSummary: false, nssaDefault: false });

function range(a: OspfArea, [net, mask]: string[], advertise: boolean): void {
  const prefix = parsePrefix(mask!);
  const network = networkAddress(ip(net), prefix);
  a.ranges = [...a.ranges.filter((r) => r.network !== network || r.prefix !== prefix), { network, prefix, advertise }];
}

/** OSPFv2: `router ospf`, interface settings, and the show and clear commands. */
export const OSPF_COMMANDS: Command[] = [
  { syntax: 'router ospf <pid>', modes: ['config', 'config-router', 'config-router-rip', 'config-router-eigrp', 'config-router-bgp', 'config-route-map'], help: 'Start an OSPF routing process', run: (s, [pid]) => {
    s.currentOspf = requireRouting(s).ospfProcess(int(pid, 1, 65535));
    s.mode = 'config-router';
  } },
  { syntax: 'no router ospf <pid>', modes: ['config'], help: 'Remove an OSPF process', run: (s, [pid]) => {
    const r = requireL3(s);
    const p = r.ospf.get(int(pid, 1, 65535));
    p?.reset();
    r.ospf.delete(int(pid, 1, 65535));
  } },
  { syntax: 'router-id <ip>', modes: ['config-router'], help: 'Set the OSPF router ID', run: (s, [rid]) => proc(s).setRouterId(ip(rid)) },
  { syntax: 'no router-id', modes: ['config-router'], help: 'Choose the router ID automatically', run: (s) => proc(s).setRouterId(undefined) },
  { syntax: 'network <ip> <wildcard> area <area>', modes: ['config-router'], help: 'Enable OSPF on interfaces matching the address and wildcard', run: (s, [addr, wc, a]) => {
    const p = proc(s);
    const st = { address: ip(addr), wildcard: ip(wc), area: area(a) };
    if (!p.networks.some((n) => n.address === st.address && n.wildcard === st.wildcard)) p.networks.push(st);
  } },
  { syntax: 'no network <ip> <wildcard> area <area>', modes: ['config-router'], help: 'Remove a network statement', run: (s, [addr, wc]) => {
    const p = proc(s);
    const k = p.networks.findIndex((n) => n.address === addr && n.wildcard === wc);
    if (k >= 0) p.networks.splice(k, 1);
  } },
  { syntax: 'passive-interface <name...>', modes: ['config-router'], help: 'Advertise the network but send no hellos (or "default")', run: (s, [name]) => {
    const p = proc(s);
    if (abbrev(name, 'default')) {
      p.passiveDefault = true;
      p.active.clear();
      return;
    }
    const n = s.device.iface(name!).name.toLowerCase();
    if (p.passiveDefault) p.active.delete(n);
    else p.passive.add(n);
  } },
  { syntax: 'no passive-interface <name...>', modes: ['config-router'], help: 'Send hellos on the interface again', run: (s, [name]) => {
    const p = proc(s);
    if (abbrev(name, 'default')) {
      p.passiveDefault = false;
      p.passive.clear();
      return;
    }
    const n = s.device.iface(name!).name.toLowerCase();
    if (p.passiveDefault) p.active.add(n);
    else p.passive.delete(n);
  } },
  { syntax: 'default-information originate', modes: ['config-router'], help: 'Advertise our default route into OSPF', run: (s) => void Object.assign(proc(s), { defaultOriginate: true, defaultAlways: false }) },
  { syntax: 'default-information originate always', modes: ['config-router'], help: 'Advertise a default route even without having one', run: (s) => void Object.assign(proc(s), { defaultOriginate: true, defaultAlways: true }) },
  { syntax: 'default-metric <value>', modes: ['config-router'], help: 'Metric of redistributed routes', run: (s, [m]) => void (proc(s).defaultMetric = int(m, 1, 16777214)) },
  { syntax: 'no default-metric', modes: ['config-router'], help: 'Metric 20, or 1 for BGP routes', run: (s) => void (proc(s).defaultMetric = undefined) },
  ...redistributeCommands(['config-router'], 'ospf', proc),
  { syntax: 'no default-information originate', modes: ['config-router'], help: 'Stop advertising the default route', run: (s) => void Object.assign(proc(s), { defaultOriginate: false, defaultAlways: false }) },
  { syntax: 'auto-cost reference-bandwidth <mbps>', modes: ['config-router'], help: 'Bandwidth that gets cost 1, in Mbps', run: (s, [mbps]) => {
    proc(s).referenceBandwidth = int(mbps, 1, 4294967);
    return '% OSPF: Reference bandwidth is changed.\n        Please ensure reference bandwidth is consistent across all routers.';
  } },
  { syntax: 'no auto-cost reference-bandwidth', modes: ['config-router'], help: 'Back to 100 Mbps', run: (s) => void (proc(s).referenceBandwidth = 100) },

  { syntax: 'maximum-paths <1-32>', modes: ['config-router'], help: 'Forward packets over multiple paths', run: (s, [n]) => void (proc(s).maximumPaths = int(n, 1, 32)) },
  { syntax: 'no maximum-paths', modes: ['config-router'], help: 'Four paths', run: (s) => void (proc(s).maximumPaths = 4) },

  // Areas
  ...areaCommand('stub', 'Stub area: no external routes, a default route instead', (a, _, _s, id) => special(a, id, 'stub'), plain),
  ...areaCommand('stub no-summary', 'Totally stubby area: only a default route comes in', (a, _, _s, id) => special(a, id, 'stub', { noSummary: true }), (a) => void (a.noSummary = false)),
  ...areaCommand('nssa', 'Not-so-stubby area: external routes may start here', (a, _, _s, id) => special(a, id, 'nssa'), plain),
  ...areaCommand('nssa no-summary', 'Totally NSSA: only a default route comes in', (a, _, _s, id) => special(a, id, 'nssa', { noSummary: true }), (a) => void (a.noSummary = false)),
  ...areaCommand('nssa default-information-originate', 'NSSA with a default route from the border router', (a, _, _s, id) => special(a, id, 'nssa', { nssaDefault: true }), (a) => void (a.nssaDefault = false)),
  ...areaCommand('default-cost <0-16777215>', 'Metric of the default route sent into a stub area', (a, [c]) => void (a.defaultCost = int(c, 0, 16777215)), (a) => void (a.defaultCost = undefined)),
  { syntax: 'no area <area> default-cost', modes: ['config-router'], help: 'Metric 1', run: (s, [a]) => void (proc(s).area(area(a)).defaultCost = undefined) },
  ...areaCommand('range <ip> <mask>', 'Summarize routes between areas', (a, args) => range(a, args, true), (a, [net, mask]) => void (a.ranges = a.ranges.filter((r) => r.network !== net || r.prefix !== parsePrefix(mask!)))),
  ...areaCommand('range <ip> <mask> not-advertise', 'Hide these networks from other areas', (a, args) => range(a, args, false), (a, args) => range(a, args, true)),
  ...areaCommand('authentication', 'Simple password authentication in the area', (a) => void (a.auth = 'simple'), (a) => void (a.auth = undefined)),
  ...areaCommand('authentication message-digest', 'Message digest authentication in the area', (a) => void (a.auth = 'message-digest'), (a) => void (a.auth = undefined)),

  // Interface settings
  { syntax: 'ip ospf authentication', modes: IF_MODES, help: 'Simple password authentication', run: (s) => setOspf(s, { auth: 'simple' }) },
  { syntax: 'ip ospf authentication <type>', modes: IF_MODES, help: 'message-digest | null', choices: ['message-digest', 'null'], run: (s, [t]) => {
    if (abbrev(t, 'message-digest')) setOspf(s, { auth: 'message-digest' });
    else if (abbrev(t, 'null')) setOspf(s, { auth: 'null' });
    else throw new Error(INVALID);
  } },
  { syntax: 'no ip ospf authentication', modes: IF_MODES, help: 'As the area says', run: (s) => setOspf(s, { auth: undefined }) },
  { syntax: 'ip ospf authentication-key <key>', modes: IF_MODES, help: 'Authentication password (key), up to 8 characters', run: (s, [k]) => {
    setOspf(s, { authKey: k!.slice(0, 8) });
    if (k!.length > 8) return '% OSPF: Warning: The password/key will be truncated to 8 characters';
  } },
  { syntax: 'no ip ospf authentication-key', modes: IF_MODES, help: 'Remove the password', run: (s) => setOspf(s, { authKey: undefined }) },
  { syntax: 'ip ospf message-digest-key <1-255> md5 <key>', modes: IF_MODES, help: 'Message digest authentication key', run: (s, [n, key]) => {
    const id = int(n, 1, 255);
    setOspf(s, { mdKeys: [...(iface(s).ospf?.mdKeys ?? []).filter((k) => k.id !== id), { id, key: key!.slice(0, 16) }] });
  } },
  { syntax: 'no ip ospf message-digest-key <1-255>', modes: IF_MODES, help: 'Remove a key', run: (s, [n]) => {
    const left = (iface(s).ospf?.mdKeys ?? []).filter((k) => k.id !== int(n, 1, 255));
    setOspf(s, { mdKeys: left.length ? left : undefined });
  } },
  { syntax: 'ip ospf <pid> area <area>', modes: IF_MODES, help: 'Enable OSPF on this interface', run: (s, [pid, a]) => {
    const n = int(pid, 1, 65535);
    requireL3(s).ospfProcess(n);
    setOspf(s, { process: { pid: n, area: area(a) } });
  } },
  { syntax: 'no ip ospf <pid> area <area>', modes: IF_MODES, help: 'Disable OSPF on this interface', run: (s) => setOspf(s, { process: undefined }) },
  { syntax: 'ip ospf cost <cost>', modes: IF_MODES, help: 'Interface cost', run: (s, [c]) => setOspf(s, { cost: int(c, 1, 65535) }) },
  { syntax: 'no ip ospf cost', modes: IF_MODES, help: 'Cost from bandwidth', run: (s) => setOspf(s, { cost: undefined }) },
  { syntax: 'ip ospf priority <0-255>', modes: IF_MODES, help: 'DR election priority (0 = never DR)', run: (s, [p]) => setOspf(s, { priority: int(p, 0, 255) }) },
  { syntax: 'no ip ospf priority', modes: IF_MODES, help: 'Priority 1', run: (s) => setOspf(s, { priority: undefined }) },
  { syntax: 'ip ospf hello-interval <seconds>', modes: IF_MODES, help: 'Seconds between hellos', run: (s, [n]) => setOspf(s, { helloInterval: int(n, 1, 65535) }) },
  { syntax: 'no ip ospf hello-interval', modes: IF_MODES, help: 'Hello every 10 seconds', run: (s) => setOspf(s, { helloInterval: undefined }) },
  { syntax: 'ip ospf dead-interval <seconds>', modes: IF_MODES, help: 'Seconds before a silent neighbor is declared down', run: (s, [n]) => setOspf(s, { deadInterval: int(n, 1, 65535) }) },
  { syntax: 'no ip ospf dead-interval', modes: IF_MODES, help: 'Four hello intervals', run: (s) => setOspf(s, { deadInterval: undefined }) },
  { syntax: 'ip ospf network <type>', modes: IF_MODES, help: 'broadcast | point-to-point', choices: ['broadcast', 'point-to-point'], run: (s, [t]) => {
    if (abbrev(t, 'point-to-point')) setOspf(s, { network: 'point-to-point' });
    else if (abbrev(t, 'broadcast')) setOspf(s, { network: 'broadcast' });
    else throw new Error(INVALID);
  } },
  { syntax: 'no ip ospf network', modes: IF_MODES, help: 'Network type from the interface', run: (s) => setOspf(s, { network: undefined }) },
  { syntax: 'bandwidth <kbps>', modes: IF_MODES, help: 'Bandwidth in kbps (used for the OSPF cost)', run: (s, [k]) => void (iface(s).bandwidth = int(k, 1, 10_000_000)) },
  { syntax: 'no bandwidth', modes: IF_MODES, help: 'Bandwidth from the port speed', run: (s) => void (iface(s).bandwidth = undefined) },

  // Show and clear
  { syntax: 'show ip ospf', modes: EXEC, help: 'OSPF process summary', run: (s) => processes(s).map(showIpOspf).join('\n\n') },
  { syntax: 'show ip ospf neighbor', modes: EXEC, help: 'OSPF neighbors and adjacency state', run: (s) => showOspfNeighbor(processes(s)) },
  { syntax: 'show ip ospf interface', modes: EXEC, help: 'OSPF settings per interface', run: (s) =>
    processes(s).flatMap((p) => [...p.ifaces.keys()].map((i) => showOspfInterface(p, i))).join('\n') },
  { syntax: 'show ip ospf interface <name...>', modes: EXEC, help: 'brief | <interface>', choices: ['brief'], run: (s, [name]) => {
    if (abbrev(name, 'brief')) return showOspfInterfaceBrief(processes(s));
    const i = s.device.iface(name!);
    const p = processes(s).find((x) => x.ifaces.has(i)) ?? processes(s)[0];
    if (!p) return '';
    return showOspfInterface(p, i);
  } },
  { syntax: 'show ip ospf database', modes: EXEC, help: 'Link-state database', run: (s) => {
    const now = s.device.network?.scheduler.now ?? 0;
    return processes(s).map((p) => showOspfDatabase(p, now)).join('\n');
  } },
  { syntax: 'clear ip ospf process', modes: ['privileged'], help: 'Restart OSPF (new router ID, new DR election)', run: (s) => {
    for (const p of processes(s)) p.reset();
    return 'Reset ALL OSPF processes? [no]: yes';
  } },
];
