import { intToIp, type Ipv4Address } from '../core/addressing';
import { formatIpv6 } from '../core/ipv6';
import type { AddressBlock } from './policy';

/** The fewest networks that together cover a range of addresses. */
export function intToPrefixes(from: number, to: number): { network: Ipv4Address; prefix: number }[] {
  const out: { network: Ipv4Address; prefix: number }[] = [];
  let at = from;
  while (at <= to) {
    let size = 1;
    while (size < 2 ** 32 && at % (size * 2) === 0 && at + size * 2 - 1 <= to) size *= 2;
    out.push({ network: intToIp(at), prefix: 32 - Math.log2(size) });
    at += size;
  }
  return out;
}

/** The same for either version of IP. */
export function blockPrefixes(b: AddressBlock): { network: string; prefix: number }[] {
  if (!b.six) return intToPrefixes(Number(b.from), Number(b.to));
  const out: { network: string; prefix: number }[] = [];
  for (let at = b.from; at <= b.to; ) {
    let bits = 0n;
    while (bits < 128n && at % (1n << (bits + 1n)) === 0n && at + (1n << (bits + 1n)) - 1n <= b.to) bits++;
    out.push({ network: formatIpv6(at), prefix: 128 - Number(bits) });
    at += 1n << bits;
  }
  return out;
}
