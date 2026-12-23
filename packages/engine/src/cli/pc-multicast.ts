import { isValidIp } from '../core/addressing';
import type { Pc } from '../devices/pc';
import { isValidIpv6, normaliseIpv6 } from '../core/ipv6';
import { checkGroup, checkGroup6 } from '../services/igmp';

/** The group, and which side of the computer it is for: IGMP for IPv4, MLD for IPv6. */
function target(pc: Pc, text: string | undefined) {
  const six = text?.includes(':') ?? false;
  return { six, g: six ? checkGroup6(text) : checkGroup(text), of: six ? pc.mld : pc.igmp, nic: six ? pc.side6(pc.nic) : pc.nic };
}

/** `mcast`: a receiver and a sender for multicast test streams, on a PC or a server. */
const USAGE = `Usage:
  mcast join <group> [source]            Listen to a group; with a source, only to that sender (IGMPv3)
  mcast leave <group>                    Stop listening
  mcast send <group> [-n count] [-i ttl] Send a test stream (10 packets, TTL 32)
  mcast show                             Groups joined, and what arrived`;

export function mcastCommand(pc: Pc, args: string[]): string {
  const [verb = '', group, ...rest] = args;
  const run = (work: () => string): string => {
    try {
      return work();
    } catch (e) {
      return `${(e as Error).message}.`;
    }
  };
  switch (verb.toLowerCase()) {
    case 'join':
      return run(() => {
        const { g, of, nic, six } = target(pc, group);
        if (rest.length > 1 || (rest[0] !== undefined && !(six ? isValidIpv6 : isValidIp)(rest[0]))) return USAGE;
        of.join(nic, g, rest[0] === undefined ? undefined : six ? normaliseIpv6(rest[0]) : rest[0]);
        return `Listening to ${g}${rest[0] ? ` from ${rest[0]}` : ''}.`;
      });
    case 'leave':
      return run(() => (target(pc, group).of.leave(target(pc, group).nic, target(pc, group).g) ? `Stopped listening to ${group}.` : `Not listening to ${group}.`));
    case 'send':
      return run(() => {
        const { g } = target(pc, group);
        const [count, ttl] = [option(rest, '-n', 10, 1000), option(rest, '-i', 32, 255)];
        if (!pc.nic.isUp) return 'Ethernet0 is not connected.';
        if (!pc.stream(g, { count, ttl })) return 'This computer has no IP address.';
        pc.network?.run();
        return `Sent ${count} packets to ${g} (TTL ${ttl}).`;
      });
    case 'show':
      return show(pc);
    default:
      return USAGE;
  }
}

function option(args: string[], name: string, fallback: number, max: number): number {
  const at = args.indexOf(name);
  if (at < 0) return fallback;
  const n = Number(args[at + 1]);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`Bad value for option ${name} (1-${max})`);
  return n;
}

function show(pc: Pc): string {
  const joins = [...pc.igmp.joins(pc.nic), ...pc.mld.joins(pc.side6(pc.nic))];
  const got = [...pc.igmp.received.values(), ...pc.mld.received.values()];
  const wide = Math.max(18, ...got.map((x) => Math.max(x.group.length, x.source.length) + 2));
  return [
    'Groups joined:',
    ...(joins.length ? joins.map((j) => `  ${j.group.padEnd(18)}${j.source ? `from ${j.source}` : 'from anybody'}`) : ['  none']),
    '',
    'Streams received:',
    ...(got.length ? [`  ${'Group'.padEnd(wide)}${'Source'.padEnd(wide)}Packets   Lost      Duplicates`, ...got.map((r) => `  ${r.group.padEnd(wide)}${r.source.padEnd(wide)}${String(r.packets).padEnd(10)}${String(r.expected - r.packets).padEnd(10)}${r.duplicates}`)] : ['  none']),
  ].join('\n');
}
