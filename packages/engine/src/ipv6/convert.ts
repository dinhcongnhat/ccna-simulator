import type { IcmpPacket, IpPacket, Ipv6Packet } from '../core/frames';

/**
 * TCP, UDP and ping work the same over both versions of IP. The transport layer and the firewall see one
 * kind of packet, with IPv6 addresses in it when it came over IPv6; on the wire it is an IPv6 packet.
 */

export const isV6 = (address: string): boolean => address.includes(':');

/** A packet of the wire as the transport layer sees it. Neighbor Discovery has no such form. */
export function toIp(p: Ipv6Packet): IpPacket {
  if (p.kind === 'ipv6') return { ...p.inner, src: p.src, dst: p.dst, ttl: p.hopLimit };
  return { kind: 'icmp', type: p.type as IcmpPacket['type'], src: p.src, dst: p.dst, ttl: p.hopLimit, id: p.id, seq: p.seq, ...(p.code ? { code: p.code } : {}), ...(p.mtu ? { mtu: p.mtu } : {}), ...(p.original ? { original: toIp(p.original) } : {}) };
}

/** The other way round. Undefined for protocols that do not run over IPv6 here. */
export function toIpv6(p: IpPacket): Ipv6Packet | undefined {
  if (p.kind === 'tcp' || p.kind === 'udp' || p.kind === 'esp' || p.kind === 'ospf' || p.kind === 'eigrp' || p.kind === 'igmp' || p.kind === 'pim') return { kind: 'ipv6', src: p.src, dst: p.dst, hopLimit: p.ttl, inner: p };
  if (p.kind !== 'icmp') return undefined;
  const original = p.original && toIpv6(p.original);
  return { kind: 'icmpv6', type: p.type, src: p.src, dst: p.dst, hopLimit: p.ttl, id: p.id, seq: p.seq, ...(p.code ? { code: p.code } : {}), ...(p.mtu ? { mtu: p.mtu } : {}), ...(original ? { original } : {}) };
}
