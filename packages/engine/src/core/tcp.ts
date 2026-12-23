import type { Ipv4Address } from './addressing';
import type { BgpMessage, TcpData, TcpFlags, TcpPacket } from './frames';

/**
 * TCP connection state (RFC 793), per host. The simulator opens connections with the three-way
 * handshake and closes them with FIN in each direction, so captures, `show tcp brief` and
 * `netstat` show real states. It tracks sequence numbers for the capture, but there is no
 * windowing, retransmission of data or reordering: a data segment either arrives or it does not.
 * The exception is path MTU discovery: segments go out with Don't Fragment set, and one that a router
 * reports as too big is cut smaller and sent again. When that report never comes, neither does the data.
 *
 * The close is the common three-segment form: the side that closes sends FIN, ACK; the other side
 * answers with its own FIN, ACK at once (there is nothing left to send), and the first side ACKs
 * that and waits in TIME_WAIT.
 */
export type TcpState = 'SYN_SENT' | 'SYN_RCVD' | 'ESTABLISHED' | 'FIN_WAIT_1' | 'FIN_WAIT_2' | 'CLOSE_WAIT' | 'LAST_ACK' | 'TIME_WAIT';

/** A connection's transmission control block. */
export interface Tcb {
  local: Ipv4Address;
  localPort: number;
  remote: Ipv4Address;
  remotePort: number;
  state: TcpState;
  /** Next sequence number we send, relative to our ISN (the SYN takes 0). */
  snd: number;
  /** Next sequence number we expect from the peer, relative to its ISN. */
  rcv: number;
  /** Virtual time of the last state change, for timeouts and TIME_WAIT. */
  since: number;
  /** True for the side that sent the SYN. */
  active: boolean;
  /** The most data one segment may carry: what both ends announced, less if the path turned out narrower. */
  mss: number;
  /** A number for `show tcp brief` (IOS prints the TCB's memory address). */
  id: number;
}

/** Segments a TCP stack wants to send in reply; the host routes them. */
export type TcpSegment = Omit<TcpPacket, 'kind' | 'ttl'>;

export interface TcpHost {
  now(): number;
  /** Whether a SYN to `port` from `src` is accepted (something listens, and an access class allows it). */
  accepts(port: number, src: Ipv4Address): boolean;
  /** Routes a segment this stack generated. */
  send(segment: TcpSegment): void;
  /** The largest segment that fits the interface toward `remote`. */
  mss(remote: Ipv4Address): number;
  /** Receive window this host advertises. */
  readonly window: number;
}

/** How long a closed connection lingers in TIME_WAIT (2 x MSL). */
export const TIME_WAIT_MS = 60_000;
/** Half-open and half-closed connections are dropped after this long without progress. */
const STALE_MS = 75_000;
export const DEFAULT_MSS = 1460;
/** Below this no link in the simulator is too narrow, so nothing is said about the segment size. */
const ALWAYS_FITS = 500;
const headers = (address: Ipv4Address) => (address.includes(':') ? 60 : 40);

/** What a received segment meant for the connection it belongs to. */
export type TcpEvent =
  | { type: 'open'; tcb: Tcb }
  | { type: 'refused'; tcb: Tcb }
  | { type: 'accepted'; tcb: Tcb }
  | { type: 'data'; tcb: Tcb }
  | { type: 'closed'; tcb: Tcb }
  | { type: 'reset'; tcb: Tcb }
  | { type: 'none' };

function key(local: Ipv4Address, localPort: number, remote: Ipv4Address, remotePort: number): string {
  return `${local}:${localPort}>${remote}:${remotePort}`;
}

/** Bytes a segment carries, for sequence numbers: data, plus one each for SYN and FIN. */
export function segmentLength(p: Pick<TcpPacket, 'flags' | 'data' | 'transfer' | 'tacacs' | 'bgp' | 'msdp'>): number {
  const control = p.flags === 'syn' || p.flags === 'syn-ack' || p.flags === 'fin' ? 1 : 0;
  return control + payloadLength(p);
}

/** Length of a BGP message: the 19-byte header and its body. */
export function bgpBytes(m: BgpMessage): number {
  if (m.type === 'open') return 29;
  if (m.type === 'notification') return 21;
  if (m.type === 'keepalive') return 19;
  const nlri = (list: { prefix: number }[]) => list.reduce((n, r) => n + 1 + Math.ceil(r.prefix / 8), 0);
  return 23 + nlri(m.withdrawn) + nlri(m.paths) + m.paths.reduce((n, p) => n + 20 + 4 * p.asPath.length, 0);
}

/** Application bytes in a segment. */
export function payloadLength(p: Pick<TcpPacket, 'data' | 'transfer' | 'tacacs' | 'bgp' | 'msdp'>): number {
  if (p.data) return p.data.record ? 5 + p.data.record.sealed.length / 2 : p.data.text.length;
  if (p.transfer) return 32 + p.transfer.file.length + (p.transfer.data?.length ?? 0);
  if (p.tacacs) return 40;
  if (p.bgp) return bgpBytes(p.bgp);
  if (p.msdp) return p.msdp.type === 'sa' ? 8 + 12 * p.msdp.sources.length : 3;
  return 0;
}

/** Everything a data segment has to carry, a web page included. */
export const tcpBytes = (p: Pick<TcpPacket, 'data' | 'transfer' | 'tacacs' | 'bgp' | 'msdp'>): number => payloadLength(p) + (p.data && !p.data.record ? (p.data.web?.body.length ?? 0) : 0);

/** The size of the IP packet with the largest segment of this data. */
export function tcpPacketSize(p: TcpPacket): number {
  return (p.segment ?? 0) + headers(p.dst);
}

export class TcpStack {
  private readonly tcbs = new Map<string, Tcb>();
  private nextId = 0x6523a4f0;

  constructor(private readonly host: TcpHost) {}

  /** Connections still around, oldest first (stale ones are dropped first). */
  list(): Tcb[] {
    this.prune();
    return [...this.tcbs.values()];
  }

  find(local: Ipv4Address, localPort: number, remote: Ipv4Address, remotePort: number): Tcb | undefined {
    return this.tcbs.get(key(local, localPort, remote, remotePort));
  }

  private prune(): void {
    const now = this.host.now();
    for (const [k, t] of this.tcbs) {
      const age = now - t.since;
      if ((t.state === 'TIME_WAIT' && age >= TIME_WAIT_MS) || (t.state !== 'ESTABLISHED' && t.state !== 'CLOSE_WAIT' && t.state !== 'TIME_WAIT' && age >= STALE_MS)) this.tcbs.delete(k);
    }
  }

  private set(t: Tcb, state: TcpState): void {
    t.state = state;
    t.since = this.host.now();
  }

  private segment(t: Tcb, flags: TcpFlags, extra: Partial<TcpSegment> = {}): TcpSegment {
    const seg: TcpSegment = { src: t.local, dst: t.remote, srcPort: t.localPort, dstPort: t.remotePort, flags, seq: t.snd, window: this.host.window, ...extra };
    if (flags !== 'syn' && flags !== 'rst') seg.ack = t.rcv;
    return seg;
  }

  /** Starts an active open: records SYN_SENT and returns the SYN (resent as is on retransmission). */
  open(local: Ipv4Address, localPort: number, remote: Ipv4Address, remotePort: number): TcpSegment {
    const k = key(local, localPort, remote, remotePort);
    const t: Tcb = this.tcbs.get(k) ?? { local, localPort, remote, remotePort, state: 'SYN_SENT', snd: 0, rcv: 0, since: this.host.now(), active: true, mss: this.host.mss(remote), id: this.nextId++ * 4 };
    this.tcbs.set(k, t);
    t.snd = 1;
    return this.segment(t, 'syn', { mss: t.mss, seq: 0 });
  }

  /** Gives up on a connection without telling the peer (a SYN that timed out, an ICMP error). */
  forget(t: Tcb): void {
    this.tcbs.delete(key(t.local, t.localPort, t.remote, t.remotePort));
  }

  /** Sends application data on an open connection. */
  send(t: Tcb, data: TcpData): void {
    if (t.state !== 'ESTABLISHED' && t.state !== 'CLOSE_WAIT') return;
    const seg = this.segment(t, 'psh', { data, ...this.sized(t, { data }) });
    t.snd += data.text.length;
    this.host.send(seg);
  }

  /** Active close: FIN, ACK. */
  close(t: Tcb): void {
    if (t.state === 'ESTABLISHED') this.set(t, 'FIN_WAIT_1');
    else if (t.state === 'CLOSE_WAIT') this.set(t, 'LAST_ACK');
    else if (t.state === 'SYN_SENT' || t.state === 'SYN_RCVD') return this.forget(t);
    else return;
    const fin = this.segment(t, 'fin');
    t.snd += 1;
    this.host.send(fin);
  }

  /** Aborts a connection with a reset. */
  abort(t: Tcb): void {
    this.host.send(this.segment(t, 'rst'));
    this.forget(t);
  }

  /**
   * Numbers a segment some other part of the host built (a file transfer, TACACS+), when it
   * belongs to a connection we track. Returns the segment unchanged otherwise.
   */
  stamp<T extends TcpPacket>(p: T): T {
    if (p.seq !== undefined) return p;
    const t = this.tcbs.get(key(p.src, p.srcPort, p.dst, p.dstPort));
    if (!t) return p;
    const out = { ...p, seq: t.snd, ack: t.rcv, window: this.host.window, ...this.sized(t, p) };
    t.snd += segmentLength(p);
    return out;
  }

  private sized(t: Tcb, p: Parameters<typeof tcpBytes>[0]): { segment?: number } {
    const segment = Math.min(tcpBytes(p), t.mss);
    return segment > ALWAYS_FITS ? { segment } : {};
  }

  /** A router on the way says our data did not fit a link that takes `mtu`: send it again in smaller segments. */
  tooBig(sent: TcpPacket, mtu: number): void {
    const t = this.find(sent.src, sent.srcPort, sent.dst, sent.dstPort) ?? this.list().find((x) => x.localPort === sent.srcPort && x.remotePort === sent.dstPort);
    const mss = mtu - headers(sent.dst);
    if (!t || mss >= t.mss || mss < 28) return;
    t.mss = mss;
    const { kind: _k, ttl: _t, segment: _s, ...rest } = sent;
    this.host.send({ ...rest, src: t.local, dst: t.remote, ack: t.rcv, ...this.sized(t, sent) });
  }

  /** Handles a segment addressed to us and answers it as the state machine says. */
  receive(p: TcpPacket): TcpEvent {
    this.prune();
    const t = this.tcbs.get(key(p.dst, p.dstPort, p.src, p.srcPort));
    if (!t) return this.unknown(p);
    if (p.flags === 'rst' || p.flags === 'rst-ack') {
      this.forget(t);
      return { type: t.state === 'SYN_SENT' ? 'refused' : 'reset', tcb: t };
    }
    switch (t.state) {
      case 'SYN_SENT':
        if (p.flags !== 'syn-ack') return { type: 'none' };
        t.rcv = (p.seq ?? 0) + 1;
        t.mss = Math.min(t.mss, p.mss ?? DEFAULT_MSS);
        this.set(t, 'ESTABLISHED');
        this.host.send(this.segment(t, 'ack'));
        return { type: 'open', tcb: t };
      case 'SYN_RCVD':
        if (p.flags === 'syn') {
          // The SYN was retransmitted: our SYN-ACK was lost.
          this.host.send({ ...this.segment(t, 'syn-ack', { mss: this.host.mss(t.remote) }), seq: 0 });
          return { type: 'none' };
        }
        this.set(t, 'ESTABLISHED');
        this.absorb(t, p);
        return p.flags === 'psh' ? { type: 'data', tcb: t } : { type: 'accepted', tcb: t };
      case 'ESTABLISHED':
        if (p.flags === 'syn-ack' && t.active) {
          // Our final ACK was lost and the server resent its SYN-ACK.
          this.host.send(this.segment(t, 'ack'));
          return { type: 'none' };
        }
        if (p.flags === 'fin') {
          t.rcv = (p.seq ?? t.rcv) + 1;
          // Nothing left to send: acknowledge and close our side in one segment.
          this.set(t, 'LAST_ACK');
          const fin = this.segment(t, 'fin');
          t.snd += 1;
          this.host.send(fin);
          return { type: 'closed', tcb: t };
        }
        this.absorb(t, p);
        return p.flags === 'psh' ? { type: 'data', tcb: t } : { type: 'none' };
      case 'FIN_WAIT_1':
      case 'FIN_WAIT_2':
        if (p.flags === 'fin') {
          t.rcv = (p.seq ?? t.rcv) + 1;
          this.set(t, 'TIME_WAIT');
          this.host.send(this.segment(t, 'ack'));
          return { type: 'closed', tcb: t };
        }
        if (t.state === 'FIN_WAIT_1' && (p.ack ?? 0) >= t.snd) this.set(t, 'FIN_WAIT_2');
        this.absorb(t, p);
        return p.flags === 'psh' ? { type: 'data', tcb: t } : { type: 'none' };
      case 'LAST_ACK':
        if (p.flags === 'ack') this.forget(t);
        return { type: 'none' };
      case 'TIME_WAIT':
        // A retransmitted FIN: the peer missed our last ACK.
        if (p.flags === 'fin') this.host.send(this.segment(t, 'ack'));
        return { type: 'none' };
      case 'CLOSE_WAIT':
        return { type: 'none' };
    }
  }

  /** Counts a data segment's bytes as received. */
  private absorb(t: Tcb, p: TcpPacket): void {
    if (p.flags === 'psh') t.rcv = (p.seq ?? t.rcv) + payloadLength(p);
  }

  /** A segment for no connection: a SYN opens one if something listens, anything else gets a reset. */
  private unknown(p: TcpPacket): TcpEvent {
    if (p.flags === 'syn') {
      const accepted = this.host.accepts(p.dstPort, p.src);
      const t: Tcb = { local: p.dst, localPort: p.dstPort, remote: p.src, remotePort: p.srcPort, state: 'SYN_RCVD', snd: 0, rcv: (p.seq ?? 0) + 1, since: this.host.now(), active: false, mss: Math.min(this.host.mss(p.src), p.mss ?? DEFAULT_MSS), id: this.nextId++ * 4 };
      if (!accepted) {
        // RFC 793: a SYN to a closed port is answered RST, ACK.
        this.host.send({ src: p.dst, dst: p.src, srcPort: p.dstPort, dstPort: p.srcPort, flags: 'rst-ack', seq: 0, ack: t.rcv, window: 0 });
        return { type: 'none' };
      }
      this.tcbs.set(key(t.local, t.localPort, t.remote, t.remotePort), t);
      this.host.send(this.segment(t, 'syn-ack', { mss: this.host.mss(t.remote) }));
      t.snd = 1;
      return { type: 'none' };
    }
    // Segments without state that carry application data are handled by the host as before
    // (TACACS+ and traffic probes skip the handshake). Others get a reset, except resets.
    if (p.flags === 'psh' || p.flags === 'rst' || p.flags === 'rst-ack') return { type: 'none' };
    this.host.send({ src: p.dst, dst: p.src, srcPort: p.dstPort, dstPort: p.srcPort, flags: 'rst', seq: p.ack ?? 0, window: 0 });
    return { type: 'none' };
  }
}

/** State names as IOS `show tcp brief` prints them. */
export const IOS_STATE: Record<TcpState, string> = {
  SYN_SENT: 'SYNSENT',
  SYN_RCVD: 'SYNRCVD',
  ESTABLISHED: 'ESTAB',
  FIN_WAIT_1: 'FINWAIT1',
  FIN_WAIT_2: 'FINWAIT2',
  CLOSE_WAIT: 'CLOSEWAIT',
  LAST_ACK: 'LASTACK',
  TIME_WAIT: 'TIMEWAIT',
};

/** State names as Windows `netstat -an` prints them. */
export const WINDOWS_STATE: Record<TcpState, string> = {
  SYN_SENT: 'SYN_SENT',
  SYN_RCVD: 'SYN_RECEIVED',
  ESTABLISHED: 'ESTABLISHED',
  FIN_WAIT_1: 'FIN_WAIT_1',
  FIN_WAIT_2: 'FIN_WAIT_2',
  CLOSE_WAIT: 'CLOSE_WAIT',
  LAST_ACK: 'LAST_ACK',
  TIME_WAIT: 'TIME_WAIT',
};

/** State names as Linux `ss` prints them. */
export const LINUX_STATE: Record<TcpState, string> = {
  SYN_SENT: 'SYN-SENT',
  SYN_RCVD: 'SYN-RECV',
  ESTABLISHED: 'ESTAB',
  FIN_WAIT_1: 'FIN-WAIT-1',
  FIN_WAIT_2: 'FIN-WAIT-2',
  CLOSE_WAIT: 'CLOSE-WAIT',
  LAST_ACK: 'LAST-ACK',
  TIME_WAIT: 'TIME-WAIT',
};
