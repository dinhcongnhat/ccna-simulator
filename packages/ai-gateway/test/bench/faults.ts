import {
  CliSession,
  IosDevice,
  LABS,
  LabRun,
  Pc,
  Switch,
  createShell,
  evaluate,
  isShellError,
  prefixToMask,
  runningConfig,
  suggestObjectives,
  type Check,
  type Device,
  type LabDefinition,
  type Topology,
} from '@ccna-sim/engine';

/** A network that works, broken on purpose. Which lines were touched is only known to the grader. */
export interface Case {
  id: string;
  title: string;
  run: LabRun;
  faults: string[];
  /** What worked before and does not any more. */
  lost: Check[];
  /** What still works and has to go on working. */
  kept: Check[];
  /** Whose address was whose while the network worked. */
  owner: Map<string, string>;
}

const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const bump = (ip: string, by = 7) => ip.replace(/\d+$/, (n) => String(((Number(n) + by) % 250) + 1));

/** Commands that spoil one line of a running-config, as a slip of the hand would. */
function spoil(line: string, d: Device): string[][] {
  const l = line.trim();
  const m = (re: RegExp) => re.exec(l);
  let x: RegExpExecArray | null;
  if ((x = m(/^ip address (\d\S+) (255\S+)$/))) return [[`ip address ${bump(x[1]!, 3)} ${x[2]}`], [`ip address ${x[1]} ${x[2] === '255.255.255.0' ? '255.255.255.240' : '255.255.255.0'}`], ['shutdown']];
  if ((x = m(/^switchport access vlan (\d+)$/))) {
    const others = d instanceof Switch ? [...d.vlans.keys()].filter((v) => v !== Number(x![1]) && v < 1002) : [];
    return others.length ? [[`switchport access vlan ${others[0]}`]] : [];
  }
  if ((x = m(/^switchport trunk allowed vlan ([\d,]+)$/)) && x[1]!.includes(',')) return [[`switchport trunk allowed vlan ${x[1]!.split(',').slice(0, -1).join(',')}`], [`switchport trunk allowed vlan ${x[1]!.split(',').slice(1).join(',')}`]];
  if (l === 'switchport mode trunk') return [['switchport mode access'], ['shutdown']];
  if ((x = m(/^channel-group (\d+) mode (active|passive|on|desirable|auto)$/))) return [['no channel-group', `channel-group ${x[1]} mode ${x[2] === 'on' ? 'active' : 'on'}`]];
  if ((x = m(/^encapsulation dot1Q (\d+)$/i))) return [[`encapsulation dot1Q ${Number(x[1]) + 1}`]];
  if (/^ip nat (inside|outside)$/.test(l) || /^ip helper-address /.test(l) || /^(default-information originate|ip routing|ipv6 unicast-routing|no auto-summary)/.test(l) || /^redistribute /.test(l)) return [[`no ${l}`.replace(/^no no /, '')]];
  if ((x = m(/^ip access-group (\S+) (in|out)$/))) return [[`no ${l}`, `ip access-group ${x[1]} ${x[2] === 'in' ? 'out' : 'in'}`]];
  if ((x = m(/^(network \S+ \S+ area )(\d+)$/))) return [[`no ${l}`], [`no ${l}`, `${x[1]}${Number(x[2]) + 5}`]];
  if ((x = m(/^(ip ospf \d+ area )(\d+)$/))) return [[`no ${l}`], [`${x[1]}${Number(x[2]) + 5}`]];
  if ((x = m(/^(neighbor \S+ remote-as )(\d+)$/))) return [[`no ${l}`, `${x[1]}${Number(x[2]) + 1}`]];
  if (/^network \d/.test(l)) return [[`no ${l}`]];
  if ((x = m(/^(ip route \S+ \S+ )(\d+\.\d+\.\d+\.\d+)(.*)$/))) return [[`no ${l}`], [`no ${l}`, `${x[1]}${bump(x[2]!)}${x[3]}`]];
  if ((x = m(/^default-router (\d\S+)$/))) return [[`default-router ${bump(x[1]!)}`]];
  if ((x = m(/^(standby \d+ ip )(\d\S+)$/))) return [[`${x[1]}${bump(x[2]!)}`]];
  if ((x = m(/^tunnel destination (\d\S+)$/))) return [[`tunnel destination ${bump(x[1]!)}`]];
  if (/^ip nat inside source /.test(l) || /^(access-list|access-group) /.test(l)) return [[`no ${l}`]];
  if ((x = m(/^(crypto isakmp key )(\S+)( address .*)$/))) return [[`${x[1]}wrong${x[2]}${x[3]}`]];
  return [];
}

interface Fault {
  text: string;
  apply: () => boolean;
}

const cli = (d: Device) => {
  const s = new CliSession(d, { loggedIn: true });
  s.mode = 'privileged';
  return s;
};

function candidates(t: Topology): Fault[] {
  const out: Fault[] = [];
  for (const d of t.devices.values()) {
    if (d instanceof IosDevice) {
      let parent = '';
      for (const raw of runningConfig(d).split('\n')) {
        if (!raw.trim() || raw.trim() === '!') continue;
        if (!/^\s/.test(raw)) parent = '';
        const inside = /^\s/.test(raw) ? parent : '';
        for (const commands of spoil(raw, d)) {
          out.push({
            text: `${d.hostname}${inside ? ` [${inside}]` : ''}: ${raw.trim()} => ${commands.join('; ')}`,
            apply: () => {
              const s = cli(d);
              return !['configure terminal', ...(inside ? [inside] : []), ...commands, 'end'].some((c) => isShellError(s.execute(c)));
            },
          });
        }
        if (!/^\s/.test(raw)) parent = raw.trim();
      }
    } else if (d instanceof Pc && d.nic.ip && !d.dhcp && d.defaultGateway && d.kind !== 'ap') {
      const { address, prefix } = d.nic.ip;
      const gateway = d.defaultGateway;
      out.push({ text: `${d.hostname}: gateway ${gateway} => ${bump(gateway)}`, apply: () => (d.configure(address, prefix, bump(gateway)), true) });
      out.push({ text: `${d.hostname}: mask /${prefix} => ${prefixToMask(29)}`, apply: () => prefix < 29 && (d.configure(address, 29, gateway), true) });
    }
  }
  return out;
}

const addresses = (d: Device) => d.interfaces.flatMap((i) => (i.ip ? [i.ip.address] : []));

/**
 * `owner` tells whose address a check names: a host that asked for its address again may have another one, and a
 * neighbor is the same neighbor when it is known by another of its addresses.
 */
const holds = (t: Topology, c: Check, owner?: Map<string, string>) => {
  const passes = (x: Check) => {
    try {
      return evaluate(x, (n) => t.get(n)).pass;
    } catch {
      return false;
    }
  };
  if (passes(c)) return true;
  const named = 'to' in c ? c.to : 'neighbor' in c ? c.neighbor : undefined;
  const who = typeof named === 'string' ? t.find(owner?.get(named) ?? '') : undefined;
  if (!who) return false;
  return addresses(who).some((a) => a !== named && passes({ ...c, ['to' in c ? 'to' : 'neighbor']: a } as Check));
};

function facts(t: Topology): Check[] {
  const hosts = [...t.devices.values()].filter((d): d is Pc => d instanceof Pc && d.kind !== 'ap' && !!d.nic.ip && !d.nic.ip.address.startsWith('169.254.'));
  // One host for each subnet is enough on a large network.
  const seen = new Map<string, number>();
  const some = hosts.filter((h) => {
    const k = `${h.nic.ip!.address.split('.').slice(0, 3).join('.')}`;
    seen.set(k, (seen.get(k) ?? 0) + 1);
    return hosts.length <= 7 || seen.get(k)! <= 1;
  }).slice(0, 10);
  const pings = some.flatMap((a) => some.filter((b) => a !== b).map((b): Check => ({ type: 'ping', from: a.hostname, to: b.nic.ip!.address, expect: 'success' })));
  const states = suggestObjectives(t).map((s) => s.check).filter((c) => !['vlan', 'natOverload', 'natStatic', 'accessGroup', 'track'].includes(c.type));
  return [...pings, ...states].filter((c) => holds(t, c));
}

/** `count` faults that each take something away, on a fresh copy of a working network. */
export function breakNetwork(id: string, title: string, make: () => LabRun, seed: number, count: number): Case | undefined {
  const random = rng(seed);
  const good = make();
  good.settle(40);
  const all = facts(good.topology);
  const owner = new Map([...good.topology.devices.values()].flatMap((d) => addresses(d).map((a) => [a, d.hostname] as const)));
  if (all.length < 3) return undefined;
  for (let attempt = 0; attempt < 8; attempt++) {
    let run = make();
    run.settle(40);
    const faults: string[] = [];
    let working = all.filter((c) => holds(run.topology, c, owner));
    const pool = candidates(run.topology).map((f) => f.text);
    const apply = (text: string) => candidates(run.topology).find((f) => f.text === text)?.apply() ?? false;
    for (let k = 0; k < 14 && faults.length < count && pool.length; k++) {
      const text = pool.splice(Math.floor(random() * pool.length), 1)[0]!;
      if (faults.some((x) => x.split(':')[0] === text.split(':')[0])) continue;
      const applied = apply(text);
      if (applied) run.settle(60);
      const now = working.filter((c) => holds(run.topology, c, owner));
      if (applied && now.length < working.length) {
        faults.push(text);
        working = now;
        continue;
      }
      // A change that takes nothing away is not a fault: it is undone, so that the list of faults is complete.
      run = make();
      run.settle(40);
      for (const f of faults) {
        apply(f);
        run.settle(60);
      }
    }
    if (faults.length !== count) continue;
    const lost = all.filter((c) => !working.includes(c));
    // Something a person would notice: a host that lost another host.
    if (!lost.some((c) => c.type === 'ping')) continue;
    return { id, title, run, faults, lost, kept: working, owner };
  }
  return undefined;
}

export const solvedLab = (lab: LabDefinition) => () => {
  const run = new LabRun(lab);
  run.applySolution();
  return run;
};

export const labsWithHosts = () => LABS.filter((l) => l.topology.devices.filter((d) => d.kind === 'pc' || d.kind === 'server').length >= 2 && l.topology.devices.some((d) => d.kind === 'router' || d.kind === 'switch') && Object.keys(l.solution).length);

/** Types every block, as the learner would with the Copy button. */
export function follow(t: Topology, answer: string): string[] {
  const refused: string[] = [];
  const names = new Map([...t.devices.values()].map((d) => [d.hostname.toLowerCase(), d]));
  for (const m of answer.matchAll(/```([^\n`]*)\n([\s\S]*?)```/g)) {
    let device = names.get(m[1]!.trim().toLowerCase());
    if (!device) {
      device = [...answer.slice(0, m.index).matchAll(/[\w-]+/g)].map((w) => names.get(w[0].toLowerCase())).filter(Boolean).at(-1);
      refused.push(`(block without a device: "${m[1]}")`);
    }
    if (!device) continue;
    const shell = device instanceof IosDevice ? cli(device) : createShell(device);
    for (const line of m[2]!.split('\n').map((l) => l.trim()).filter(Boolean)) {
      const out = shell.execute(line);
      if (isShellError(out)) refused.push(`${device.hostname}: ${line} -> ${out.trim().slice(0, 80)}`);
    }
    for (let k = 0; k < 3 && !/[#>$] ?$/.test(shell.prompt); k++) shell.execute('');
  }
  return refused;
}

export interface Score {
  /** Every ping that worked before the faults works again, and nothing else broke. */
  works: boolean;
  /** Everything else as well: neighbors, routes, bundles. */
  whole: boolean;
  back: number;
  lost: number;
  still: string[];
}

export function judge(c: Case): Score {
  c.run.settle(90);
  const t = c.run.topology;
  // Whoever was refused on Wi-Fi connects again, and a computer that got no address asks again: Nori tells the learner to.
  for (const d of t.devices.values()) if (d instanceof Pc && d.wifi && !d.wifi.connected && d.wifi.refused) d.wifi.connect(d.wifi.refused);
  c.run.settle(5);
  for (const d of t.devices.values()) if (d instanceof Pc && d.dhcp && (!d.nic.ip || d.nic.ip.address.startsWith('169.254.'))) d.renew();
  c.run.settle(5);
  const still = c.lost.filter((x) => !holds(t, x, c.owner));
  const broke = c.kept.filter((x) => !holds(t, x, c.owner));
  const pings = [...still, ...broke].filter((x) => x.type === 'ping');
  return { works: !pings.length, whole: !still.length && !broke.length, back: c.lost.length - still.length, lost: c.lost.length, still: [...still, ...broke].slice(0, 6).map((x) => JSON.stringify(x)) };
}
