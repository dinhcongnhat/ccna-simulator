import {
  CliSession,
  IosDevice,
  LightweightAp,
  Pc,
  copyNetwork,
  createShell,
  evaluate,
  isShellError,
  networkAddress,
  typed,
  type Check,
  type Device,
  type Shell,
  type Topology,
} from '@ccna-sim/engine';
import { hideSecrets } from './context-compiler';
import { networkFindings } from './findings';
import { addressOf, apJourney, dhcpJourney, journey, type Journey } from './journey';

/** The network of a learner and what it is meant to do. */
export interface NetworkSource {
  topology: Topology;
  objectives?: { text: string; check: Check }[];
  /** A device by the name the task gives it, when the learner may have renamed it. */
  device?: (name: string) => Device;
}

export interface Block {
  device: string;
  commands: string[];
}

interface Pair {
  from: Device;
  to: Device;
}

/** What a set of commands did to the copy. */
export interface Verdict {
  /** The answer had commands that change something. */
  tried: boolean;
  ok: boolean;
  /** Pings between the hosts that went through before and after, of `pairs`. */
  before: number;
  after: number;
  pairs: number;
  refused: string[];
  /** Computers that have to ask for an address again afterwards. */
  renew: string[];
  /** For the model: what the commands did, and what is still wrong. */
  text: string;
}

/** Hosts that are all pinged from each other, and further subnets that are pinged from the first of these. */
const MAX_HOSTS = 8;
const MORE_HOSTS = 8;
const MAX_OUTPUT = 3_500;
const SETTLE_SECONDS = 45;
/** Commands that wait for a person or for minutes of simulated time, and say nothing about a fault. */
const REFUSED = /^\s*(ping -t|ping6 -t|reload|debug|flood|arpspoof|fake_router6)\b/i;

/** The commands of an answer: fenced blocks named after a device. */
export function commandBlocks(answer: string, names: readonly string[]): Block[] {
  const known = new Map(names.map((n) => [n.toLowerCase(), n]));
  const out: Block[] = [];
  for (const m of answer.matchAll(/```([^\n`]*)\n([\s\S]*?)(?:```|$)/g)) {
    const said = m[1]!.trim().toLowerCase();
    const device = known.get(said) ?? known.get(said.split(/[\s:]/)[0]!) ?? [...answer.slice(0, m.index).matchAll(/[\w.-]+/g)].map((w) => known.get(w[0].toLowerCase())).filter(Boolean).at(-1);
    const commands = m[2]!.split('\n').filter((l) => l.trim());
    if (device && commands.length) out.push({ device, commands });
  }
  return out;
}

/** A configuration without the ports that nobody uses: they fill the page and explain nothing. */
function condense(config: string): string {
  const sections = config.split(/\n(?=\S)/);
  const idle = /^\s*(no ip address|shutdown|duplex auto|speed auto|no switchport)?\s*$/;
  return sections
    .filter((s) => s.trim() !== '!' && !/^(Building configuration|Current configuration|version )/.test(s))
    .filter((s) => !(s.startsWith('interface ') && s.split('\n').slice(1).every((l) => idle.test(l))))
    .map((s) => s.split('\n').filter((l) => !/^\s*(duplex auto|speed auto|!)\s*$/.test(l)).join('\n'))
    .join('\n');
}

/** Commands that only look. An answer made of these has nothing to test. */
const looks = (line: string) => /^\s*(show|sh|do show|ping|tracert|traceroute|ipconfig(\s+\/all)?\s*$|arp -a|nslookup|curl|wget|netstat|en|enable|end|exit|terminal length|route print)\b/i.test(line) || /^\s*ipconfig(\s+\/all)?\s*$/i.test(line);

/**
 * A copy of the learner's network for Nori to measure and to try commands on. It answers with what the simulator
 * did, never with a guess, and nothing done here reaches the network on the screen.
 */
export class Workbench {
  private topology!: Topology;
  private twin!: Map<Device, Device>;
  /** The names the devices had at first: commands may change them. */
  private called = new Map<Device, string>();
  private shells = new Map<Device, Shell>();
  /** The first measurement, to compare later ones with. */
  private first?: Map<string, Journey>;
  private touched = false;
  /** The Wi-Fi each laptop is meant to be on: it forgets it when it is refused. */
  private profiles = new Map<Device, NonNullable<NonNullable<Pc['wifi']>['profile']>>();
  /** What was typed on the copy since it was last like the original, for each device. */
  private typed: { device: string; lines: string[] }[] = [];
  /** The trial that made the most pings work: what an answer has to be as good as. */
  private best?: { after: number; blocks: string };

  constructor(private readonly source: NetworkSource) {
    this.reset();
  }

  reset(): void {
    const { topology, twin } = copyNetwork(this.source.topology);
    this.topology = topology;
    this.twin = twin;
    this.called = new Map([...topology.devices.values()].map((d) => [d, d.hostname]));
    this.shells.clear();
    this.touched = false;
    this.typed = [];
    this.profiles.clear();
    for (const [from, to] of twin) if (from instanceof Pc && from.wifi) {
      const wanted = from.wifi.profile ?? from.wifi.saved ?? from.wifi.refused;
      if (wanted) this.profiles.set(to, wanted);
    }
    this.settle();
  }

  get names(): string[] {
    return [...new Set([...this.called.values(), ...[...this.topology.devices.values()].map((d) => d.hostname)])];
  }

  /** A device by the name it has or had. */
  private find(name: string): Device | undefined {
    const devices = [...this.topology.devices.values()];
    const same = (n: string | undefined) => n?.toLowerCase() === name.toLowerCase();
    return devices.find((d) => d.hostname === name) ?? devices.find((d) => same(d.hostname)) ?? devices.find((d) => same(this.called.get(d)));
  }

  /** The same before and after a device got another name. */
  private name = (d: Device) => this.called.get(d) ?? d.hostname;
  private key = (p: Pair) => `${this.name(p.from)} > ${this.name(p.to)}`;

  private settle(seconds = SETTLE_SECONDS): void {
    for (let k = 0; k < seconds; k++) this.topology.advance(1000);
  }

  // ------------------------------------------------------------------ measuring

  /** One host of each subnet, those the question names first. */
  private hosts(question = ''): Pc[] {
    const all = [...this.topology.devices.values()].filter((d): d is Pc => d instanceof Pc && d.kind !== 'ap' && d.powered && addressOf(d) !== undefined && !d.nic.ip?.address.startsWith('169.254.'));
    const named = all.filter((d) => named_(question, this.name(d)));
    const seen = new Set<string>();
    const others = all.filter((d) => {
      const net = d.nic.ip ? networkAddress(d.nic.ip.address, d.nic.ip.prefix) : d.hostname;
      const isNew = !seen.has(net);
      seen.add(net);
      return isNew && !named.includes(d);
    });
    const rest = all.filter((d) => !named.includes(d) && !others.includes(d));
    const first = [...named.slice(0, 4), ...others];
    // More hosts of a subnet that is there already are only worth it on a small network.
    return first.length >= MAX_HOSTS ? first.slice(0, MAX_HOSTS + MORE_HOSTS) : [...first, ...rest].slice(0, MAX_HOSTS);
  }

  /** Two devices the learner names in one breath are a pair to try, routers and switches too. */
  private asked(question: string): Pair[] {
    const place = (d: Device) => question.toLowerCase().indexOf(this.name(d).toLowerCase());
    const named = [...this.topology.devices.values()].filter((d) => named_(question, this.name(d)) && addressOf(d)).sort((a, b) => place(a) - place(b));
    return named.length === 2 ? [{ from: named[0]!, to: named[1]! }, { from: named[1]!, to: named[0]! }] : [];
  }

  private pairs(question = ''): Pair[] {
    const all = this.hosts(question);
    const [hosts, more] = [all.slice(0, MAX_HOSTS), all.slice(MAX_HOSTS)];
    const out = [
      ...this.asked(question),
      ...hosts.flatMap((from) => hosts.filter((to) => to !== from).map((to) => ({ from, to }))),
      ...more.flatMap((h) => hosts.slice(0, 3).flatMap((other) => [{ from: h, to: other }, { from: other, to: h }])),
    ];
    const seen = new Set<string>();
    return out.filter((p) => !seen.has(this.key(p)) && seen.add(this.key(p)));
  }

  private measure(question: string): Map<string, Journey> {
    return new Map(this.pairs(question).map((p) => [this.key(p), journey(this.topology, p.from, p.to)]));
  }

  /** Computers that asked again for an address and got one: on the network of the learner they have to be told to. */
  private renewed: string[] = [];
  /** Hosts and access points that still have no network. */
  private stuck = 0;

  /** Access points without a controller, and hosts without an address. */
  private lost(): string[] {
    const devices = [...this.topology.devices.values()].filter((d) => d.powered);
    const aps = devices.filter((d): d is LightweightAp => d instanceof LightweightAp && !d.controller).slice(0, 3).flatMap((d) => apJourney(this.topology, d).lines);
    const hosts = devices.filter((d): d is Pc => d instanceof Pc && d.kind !== 'ap' && d.dhcp && (!d.nic.ip || d.nic.ip.address.startsWith('169.254.'))).slice(0, 6);
    this.renewed = [];
    // A laptop that was refused once does not try again by itself.
    const offline = devices.filter((d): d is Pc => d instanceof Pc && Boolean(d.wifi && !d.wifi.connected && this.profiles.get(d)));
    for (const d of offline) d.wifi!.connect(this.profiles.get(d)!);
    if (offline.length) this.settle(3);
    const joined = offline.filter((d) => d.wifi!.connected).map((d) => d.hostname);
    const failed = hosts.filter((d) => !joined.includes(d.hostname) || !d.nic.ip || d.nic.ip.address.startsWith('169.254.')).flatMap((d) => {
      const j = dhcpJourney(this.topology, d);
      if (j.ok) this.renewed.push(d.hostname);
      return j.ok ? [] : j.lines;
    });
    this.stuck = aps.length + failed.length;
    return [...aps, ...failed.slice(0, 4), ...(joined.length && this.touched ? [`${joined.join(', ')} is on Wi-Fi again, but only after connecting anew: the learner has to do that in its Wi-Fi window`] : []), ...(this.renewed.length ? [`${this.renewed.join(', ')} got an address only after asking again: the learner has to run "ipconfig /renew" there`] : [])];
  }

  private objectives(): { text: string; pass: boolean; detail: string }[] {
    const { objectives = [], device } = this.source;
    const lookup = (name: string): Device => {
      const original = device?.(name);
      return (original && this.twin.get(original)) ?? this.topology.get(name);
    };
    return objectives
      .filter((o) => o.check.type !== 'quiz')
      .map((o) => {
        try {
          const r = evaluate(o.check, lookup);
          return { text: o.text, pass: r.pass, detail: r.detail ?? '' };
        } catch (err) {
          return { text: o.text, pass: false, detail: (err as Error).message };
        }
      });
  }

  /** Who reaches whom, and for every pair that fails the place and the reason. */
  survey(question = ''): string {
    // Whoever lost the address first, so that the pings below use one.
    const lost = this.lost();
    const now = this.measure(question);
    this.first ??= now;
    const stopped = [...this.source.topology.devices.values()].filter((d) => d instanceof IosDevice && d.inRommon).map((d) => `${d.hostname} is stopped at the ROM monitor (prompt "rommon 1 >"): there it takes no IOS command, only "confreg 0x2142" and "reset" (or "boot"). On this copy it runs IOS already, so what works here has to be preceded by those on the real one.`);
    return [...stopped, report(now, this.asked(question).map(this.key)), ...lost].join('\n');
  }

  // ------------------------------------------------------------------ trying

  private type(device: Device, commands: readonly string[], refused: string[]): string {
    let shell = this.shells.get(device);
    if (!shell) {
      if (device instanceof IosDevice) {
        // At the prompt with #, whatever password the learner has set for it.
        const cli = new CliSession(device, { loggedIn: true, privilege: 15 });
        cli.mode = 'privileged';
        shell = cli;
      } else shell = createShell(device);
      this.shells.set(device, shell);
    }
    const out: string[] = [];
    const entered: string[] = [];
    for (const raw of commands) {
      const line = typed(shell, raw);
      const prompt = shell.prompt;
      const said = REFUSED.test(line) ? '% Not available on the workbench' : shell.execute(line);
      if (!looks(line)) this.touched = true;
      if (!isShellError(said)) entered.push(raw.trim());
      if (isShellError(said)) refused.push(`${device.hostname}: "${line}" -> ${said.trim().split('\n').at(-1)!.slice(0, 160)}`);
      // Of configuration only what went wrong is worth reading.
      const news = said.split('\n').filter((l) => !/^Enter configuration commands|%SYS-5-CONFIG_I|%(LINK|LINEPROTO)-\d-/.test(l)).join('\n').trim();
      if (looks(line) ? !/^(en|enable|end|exit)$/i.test(line.trim()) : news) out.push(`${prompt}${line}`, ...(news ? [!looks(line) ? news : /^\s*(do )?sh\w* ru[\w-]*\s*$/i.test(line) ? condense(said) : said.replace(/\s+$/, '')] : []));
    }
    if (entered.some((l) => !looks(l))) this.typed.push({ device: device.hostname, lines: entered });
    // A command that still asks something gets Enter: what it offers.
    for (let k = 0; k < 3 && !/[#>$] ?$/.test(shell.prompt); k++) shell.execute('');
    if (device instanceof IosDevice && /\(config/.test(shell.prompt)) shell.execute('end');
    return out.join('\n');
  }

  /** Runs what Nori asks for: `path A B`, `survey`, `reset`, `DEVICE: command`, and blocks named after a device. */
  run(script: string, question = ''): string {
    const out: string[] = [];
    const find = (name: string) => this.find(name);
    let changed = false;
    const refused: string[] = [];
    const parts = script.split(/(```[^\n`]*\n[\s\S]*?(?:```|$))/);
    for (const part of parts) {
      if (part.startsWith('```')) {
        const [block] = commandBlocks(part, this.names);
        const device = block && find(block.device);
        if (!device) {
          out.push(`(a block without the name of a device was not run: ${part.split('\n')[0]})`);
          continue;
        }
        const said = this.type(device, block.commands, refused);
        if (block.commands.some((l) => !looks(l))) changed = true;
        out.push(clip(`== ${block.device}\n${said || '(accepted)'}`));
        continue;
      }
      for (const raw of part.split('\n')) {
        const line = raw.trim().replace(/^[-*]\s+/, '');
        if (!line) continue;
        const path = /^(?:path|ping)\s+(\S+)\s+(?:to\s+|->\s*)?(\S+)$/i.exec(line);
        const command = /^([\w.-]+)\s*[:#>]\s*(.+)$/.exec(line);
        if (/^reset$/i.test(line)) {
          this.reset();
          changed = false;
          out.push('== reset: the copy is as the learner has it');
        } else if (/^survey$/i.test(line)) out.push(clip(`== survey\n${this.survey(question)}`));
        else if (path && find(path[1]!)) {
          if (changed) this.settle();
          out.push(clip(`== path\n${journey(this.topology, find(path[1]!)!, path[2]!).lines.join('\n')}`));
        } else if (command && find(command[1]!)) {
          const said = this.type(find(command[1]!)!, [command[2]!], refused);
          if (!looks(command[2]!)) changed = true;
          out.push(clip(`== ${said || `${line}\n(accepted)`}`));
        } else out.push(`(not understood: ${line.slice(0, 80)})`);
      }
    }
    if (changed) {
      this.settle();
      const c = this.compare(question);
      out.push(`== after these commands\n${c.text}`);
      if (c.after > (this.best?.after ?? c.before)) this.best = { after: c.after, blocks: this.typed.map((b) => `\`\`\`${b.device}\n${b.lines.join('\n')}\n\`\`\``).join('\n') };
    }
    if (refused.length) out.push(`REFUSED by the devices:\n${refused.slice(0, 8).join('\n')}`);
    return hideSecrets(out.join('\n')).slice(0, 11_500);
  }

  private compare(question: string): { text: string; before: number; after: number; pairs: number; broken: string[]; failed: { text: string; detail: string }[]; asked: boolean; renew: string[]; faults: boolean } {
    const lost = this.lost();
    const now = this.measure(question);
    const was = this.first ?? now;
    const broken = [...now].filter(([k, j]) => !j.ok && was.get(k)?.ok).map(([k]) => k);
    const failed = this.objectives().filter((o) => !o.pass);
    const total = (this.source.objectives ?? []).filter((o) => o.check.type !== 'quiz').length;
    const count = (m: Map<string, Journey>) => [...now.keys()].filter((k) => m.get(k)?.ok).length;
    const lines = [report(now, this.asked(question).map(this.key)), ...lost];
    const odd = networkFindings(this.topology).filter((f) => f.severity !== 'info').slice(0, 8);
    if (odd.length) lines.push(`Still odd in the configuration (a fault or a choice):\n${odd.map((f) => `- ${f.message}`).join('\n')}`);
    if (broken.length) lines.push(`WORKED BEFORE AND FAILS NOW: ${broken.slice(0, 8).join('; ')}`);
    if (total) lines.push(`Objectives: ${total - failed.length}/${total} pass${failed.length ? `. Still failing:\n${failed.slice(0, 8).map((o) => `- ${o.text} | ${o.detail}`).join('\n')}` : ''}`);
    return { text: lines.join('\n'), before: count(was), after: count(now), pairs: now.size, broken, failed, asked: this.asked(question).every((p) => now.get(this.key(p))?.ok), renew: [...this.renewed], faults: this.stuck > 0 || [...now.values()].some((j) => !j.ok && !j.choice) };
  }

  /** Types the commands of an answer on a fresh copy, as the learner will, and says what comes of it. */
  verify(answer: string, question = ''): Verdict {
    const blocks = commandBlocks(answer, this.names);
    const change = blocks.filter((b) => b.commands.some((l) => !looks(l)));
    const { best } = this;
    if (!change.length) {
      const none = { tried: false, before: 0, after: 0, pairs: 0, refused: [], renew: [] };
      if (!best) return { ...none, ok: true, text: '' };
      return { ...none, ok: false, text: hideSecrets(`Your answer has no commands. The learner's network has none of what you typed on the workbench, and there it was a repair (${best.after} pings work):\n${best.blocks}`).slice(0, 11_500) };
    }
    if (this.touched || !this.first) {
      this.reset();
      this.first ??= this.measure(question);
    }
    const refused: string[] = [];
    for (const b of blocks) this.type(this.find(b.device)!, b.commands.filter((l) => !/^\s*(ping|tracert|traceroute)\b/i.test(l)), refused);
    this.settle();
    const c = this.compare(question);
    const { before, after, pairs } = c;
    const worse = best && after < best.after;
    // Whoever asks about two devices gets these two; whoever asks what is wrong gets everything.
    const enough = this.asked(question).length > 0 || Boolean(this.source.objectives?.length) || !c.faults;
    const ok = !refused.length && !c.broken.length && !c.failed.length && c.asked && !worse && enough;
    const text = [refused.length ? `REFUSED by the devices:\n${refused.slice(0, 8).join('\n')}` : 'Every command was accepted.', c.text, ...(c.asked ? [] : ['The ping the learner asks about STILL FAILS.']), ...(worse ? [`On the workbench ${best.after} pings worked after these commands, so the answer lacks some of them:\n${best.blocks}`] : [])].join('\n');
    return { tried: true, ok, before, after, pairs, refused, renew: c.renew, text: hideSecrets(text).slice(0, 11_500) };
  }
}

const clip = (text: string) => (text.length > MAX_OUTPUT ? `${text.slice(0, MAX_OUTPUT)}\n(cut: ask for less, such as "show running-config interface ..." or "| include ...")` : text);
const named_ = (text: string, name: string) => new RegExp(`(?<![\\w-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'i').test(text);

/**
 * The failures by cause: one fault usually breaks many pairs. What a rule or NAT stops is told in a line of its own,
 * unless the learner asks about that very pair.
 */
function report(results: Map<string, Journey>, asked: string[] = []): string {
  if (!results.size) return 'There are no two hosts with an address to ping between.';
  const good = [...results].filter(([, j]) => j.ok).map(([k]) => k);
  const groups = new Map<string, { pairs: string[]; missing: Set<string>; lines: string[]; choice: boolean; cause: string }>();
  for (const [pair, j] of results) {
    if (j.ok) continue;
    // One router without routes to five networks is one line.
    const [, start, address] = /^(.* no (?:IPv6 )?route to )(\S+)/.exec(j.root ?? '') ?? [];
    const by = `${start ?? j.root}`.replace(/drops the (request|reply)/, 'drops it');
    const g = groups.get(by) ?? { pairs: [], missing: new Set<string>(), lines: j.lines, choice: Boolean(j.choice), cause: j.cause ?? '' };
    g.pairs.push(pair);
    if (asked.includes(pair)) g.choice = false;
    if (address) g.missing.add(address);
    groups.set(by, g);
  }
  const some = (pairs: string[], n = 8) => `${pairs.slice(0, n).join('; ')}${pairs.length > n ? `; and ${pairs.length - n} more` : ''}`;
  const sorted = [...groups.values()].sort((a, b) => b.pairs.length - a.pairs.length);
  const [faults, choices] = [sorted.filter((g) => !g.choice), sorted.filter((g) => g.choice)];
  const out = [`Pings between hosts: ${good.length} of ${results.size} work.${faults.length ? '' : choices.length ? ' None of the others looks like a fault.' : ''}`];
  if (good.length) out.push(`Work: ${some(good, 16)}`);
  for (const g of faults.slice(0, 9)) {
    out.push(`FAIL (${g.pairs.length}): ${some(g.pairs)}`, ...g.lines.slice(1));
    if (g.missing.size > 1) out.push(`  the same for ${[...g.missing].slice(1, 8).join(', ')}`);
  }
  if (faults.length > 9) out.push(`and ${faults.length - 9} more causes`);
  if (choices.length) {
    out.push('STOPPED ON PURPOSE, as far as one can tell: by a rule of a firewall or an ACL, or because the Internet has no way to private addresses. Leave these alone unless the learner or the task wants this traffic:');
    for (const g of choices.slice(0, 6)) out.push(`- ${some(g.pairs, 6)} | ${g.cause}`);
  }
  return out.join('\n');
}
