import type { Interface } from '../devices/device';
import type { Ipv6Stack } from './stack';

/**
 * An interface as a routing protocol for IPv6 sees it: it speaks from the link-local address, routes the
 * global prefixes, and has its own `ipv6 ospf` and `ipv6 eigrp` settings. Everything else is the interface itself.
 */
const views = new WeakMap<Interface, Interface>();

export function ipv6View(stack: Ipv6Stack, i: Interface): Interface {
  let v = views.get(i);
  if (!v) {
    v = Object.create(i, {
      real: { value: i },
      isUp: { get: () => i.isUp },
      ip: { get: () => (stack.enabled(i) ? { address: stack.linkLocal(i), prefix: 64 } : undefined) },
      nets: { get: () => stack.globals(i) },
      ospf: { get: () => i.ospf6 },
      eigrp: { get: () => i.eigrp6 },
      rip: { value: undefined },
      igmp: { get: () => i.mld, set: (x: Interface['mld']) => void (i.mld = x) },
      // `ipv6 multicast-routing` starts PIM everywhere IPv6 runs, except where `no ipv6 pim` says otherwise.
      pim: { get: () => (stack.multicastRouting && !i.pim6?.off && stack.enabled(i) ? { mode: 'sparse', ...i.pim6 } : undefined) },
    }) as Interface;
    views.set(i, v);
  }
  return v;
}

/** The interface behind a view. */
export const realOf = (i: Interface): Interface => i.real ?? i;

/** The networks on an interface: its IPv4 network and the secondary ones, or every global IPv6 prefix. */
export function netsOf(i: Interface): { address: string; prefix: number }[] {
  return i.nets ?? (i.ip ? [i.ip, ...(i.secondary ?? [])] : []);
}
