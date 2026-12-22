import { intToIp, type Ipv4Address } from '../core/addressing';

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
