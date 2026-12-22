import { BROADCAST_MAC, type Ipv4Address, type MacAddress } from '../core/addressing';
import { digest } from '../core/digest';
import type { ChapProof, Frame, IpPacket, Ipv6Packet, PppoePacket, PppPayload } from '../core/frames';
import { shortName, type Interface } from '../devices/device';
import { toIp } from '../ipv6/convert';
import { chapValue } from './aaa';
import type { IpPool } from './ip-pool';

/**
 * PPP over Ethernet: how a home or a branch dials in to its provider over fibre or DSL.
 *
 * The client broadcasts a PADI; an access concentrator (BRAS) answers and gives it a session number.
 * Inside the session PPP sets the link up (LCP), checks the user name and password (PAP or CHAP,
 * against local users or RADIUS) and hands out an address and DNS servers (IPCP). From then on IP
 * packets travel in the session. Both ends ask "are you there?" once a round, so a session whose
 * cable was pulled is noticed.
 */

export const PPPOE_MTU = 1492;
/** Rounds without an answer to an LCP echo before a session is given up. */
const SILENT_ROUNDS = 3;
/** How long a refused login is left alone. */
const HOLDOFF_MS = 10_000;

export type PppAuth = 'chap' | 'pap';

/** Where a client dials, and as whom. */
export interface PppoeClientSpec {
  /** The Ethernet (or VLAN) interface the frames leave by. */
  ether: Interface;
  /** The interface that gets the address: a dialer, or the Ethernet interface itself on a firewall. */
  link: Interface;
  chap?: { user: string; password: string };
  pap?: { user: string; password: string };
  mru: number;
  service?: string;
  /** Keep DNS servers from the provider. */
  dns: boolean;
  /** Keep an address set by hand instead of asking for one. */
  fixed?: Ipv4Address;
}

/** `bba-group pppoe <name>` with its virtual template. */
export interface PppoeServerSpec {
  group: string;
  template: Interface;
  /** The address the server uses: the template's own, or the interface it borrows from. */
  address?: Ipv4Address;
  auth: PppAuth[];
  pool?: IpPool;
  dns: Ipv4Address[];
  mru: number;
  /** Sessions one MAC address may open. */
  perMac: number;
  acName: string;
  service?: string;
}

export interface PppSession {
  role: 'client' | 'server';
  id: number;
  ether: Interface;
  mac: MacAddress;
  state: 'discovery' | 'lcp' | 'auth' | 'ipcp' | 'up' | 'down';
  hostUniq: string;
  /** The interface IP uses: absent on a server until the user is let in. */
  link?: Interface;
  group?: string;
  ac?: string;
  cookie?: string;
  user?: string;
  auth?: PppAuth;
  mru: number;
  lcp: { sent: boolean; ours: boolean; theirs: boolean; magic: string };
  ipcp: { ours: boolean; theirs: boolean };
  /** IPV6CP: agreed once both ends run IPv6 on the link. */
  ipv6cp: { sent: boolean; ours: boolean; theirs: boolean; peerId?: string };
  challenge?: string;
  local?: Ipv4Address;
  peer?: Ipv4Address;
  dns: Ipv4Address[];
  since: number;
  upSince?: number;
  silent: number;
  sent: { packets: number; bytes: number };
  received: { packets: number; bytes: number };
}

/** Why a client has no session, for `show` and the GUI. */
export interface DialState {
  spec: PppoeClientSpec;
  session?: PppSession;
  error?: string;
  /** Not before this time: the last login was refused. */
  after: number;
  attempts: number;
  signature: string;
}

/** A session as the other unit of a firewall pair keeps it, with its interfaces by name. */
export type MirroredDial = Omit<PppSession, 'ether' | 'link'> & { ether: string; link: string };

export interface PppoeHost {
  hostname(): string;
  now(): number;
  frame(ether: Interface, to: MacAddress, p: PppoePacket): void;
  deliver(link: Interface, from: MacAddress, p: IpPacket | Ipv6Packet): void;
  /** Our interface identifier on a link, when it runs IPv6. */
  interfaceId(link: Interface): string | undefined;
  /** What this device should be dialling now. */
  clients(): PppoeClientSpec[];
  /** The group served on an Ethernet interface, if any. */
  server(ether: Interface): PppoeServerSpec | undefined;
  authenticate(login: { username: string; password?: string; chap?: ChapProof }, done: (ok: boolean) => void): void;
  /** Whether an address is taken by something other than the pool. */
  busy(ip: Ipv4Address): boolean;
  /** Makes and removes the per-user interface on a server. */
  openLink(spec: PppoeServerSpec, session: PppSession): Interface;
  closeLink(link: Interface): void;
  /** A client session came up or went away. */
  event(kind: 'up' | 'down' | 'failed', session: PppSession, why?: string): void;
}

const ipBytes = (p: IpPacket): number => 20 + (p.kind === 'icmp' ? 8 + (p.bytes ?? 32) : p.kind === 'tcp' ? 20 + (p.data?.text.length ?? 0) + (p.data?.web?.body.length ?? 0) : 56);

export class Pppoe {
  /** Outgoing dials, by the name of the interface that gets the address. */
  readonly dials = new Map<string, DialState>();
  /** Users dialled in to us, by session number. */
  readonly served = new Map<number, PppSession>();
  private counter = 0;
  private nextId = 1;
  private changed = false;

  constructor(private readonly host: PppoeHost) {}

  /** Discovery packets, then sessions, for `show pppoe statistics`. */
  readonly counts: Record<PppoePacket['code'], { sent: number; received: number }> = {
    PADI: { sent: 0, received: 0 },
    PADO: { sent: 0, received: 0 },
    PADR: { sent: 0, received: 0 },
    PADS: { sent: 0, received: 0 },
    PADT: { sent: 0, received: 0 },
    SESSION: { sent: 0, received: 0 },
  };

  get sessions(): PppSession[] {
    return [...[...this.dials.values()].flatMap((d) => (d.session ? [d.session] : [])), ...this.served.values()];
  }

  private nonce(): string {
    return digest(`${this.host.hostname()}|${++this.counter}|${this.host.now()}`).slice(0, 8);
  }

  private transmit(ether: Interface, to: MacAddress, p: PppoePacket): void {
    this.counts[p.code].sent++;
    this.host.frame(ether, to, p);
  }

  private ppp(s: PppSession, ppp: PppPayload): void {
    this.transmit(s.ether, s.mac, { kind: 'pppoe', code: 'SESSION', session: s.id, ppp });
  }

  private blank(role: PppSession['role'], ether: Interface, mac: MacAddress, hostUniq: string, mru: number): PppSession {
    return {
      role, id: 0, ether, mac, state: 'discovery', hostUniq, mru, lcp: { sent: false, ours: false, theirs: false, magic: this.nonce() }, ipcp: { ours: false, theirs: false }, ipv6cp: { sent: false, ours: false, theirs: false }, dns: [], since: this.host.now(), silent: 0,
      sent: { packets: 0, bytes: 0 }, received: { packets: 0, bytes: 0 },
    };
  }

  // ---------------------------------------------------------------- rounds

  /** Dials what should be up and is not, and asks every peer whether it is still there. */
  tick(): void {
    const wanted = this.host.clients();
    for (const [name, d] of [...this.dials]) if (!wanted.some((w) => w.link.name === name)) this.forget(name, d);
    for (const spec of wanted) {
      const signature = signatureOf(spec);
      let d = this.dials.get(spec.link.name);
      if (d && d.signature !== signature) {
        this.forget(spec.link.name, d);
        d = undefined;
      }
      if (!d) this.dials.set(spec.link.name, (d = { spec, after: 0, attempts: 0, signature }));
      if (d.session?.state === 'up') this.echo(d.session);
      else if (spec.ether.isUp && this.host.now() >= d.after) this.dial(d);
    }
    for (const s of this.served.values()) if (s.state === 'up') this.echo(s);
  }

  /** Our sessions, for the unit that would take over. */
  mirror(): MirroredDial[] {
    return [...this.dials.values()].flatMap(({ session: s }) => (s?.state === 'up' && s.link ? [{ ...s, lcp: { ...s.lcp }, ipcp: { ...s.ipcp }, ipv6cp: { ...s.ipv6cp }, sent: { ...s.sent }, received: { ...s.received }, ether: s.ether.name, link: s.link.name }] : []));
  }

  /** Goes on with sessions another unit opened, from the same MAC address: the provider notices nothing. */
  adopt(sessions: MirroredDial[]): void {
    for (const spec of this.host.clients()) {
      const m = sessions.find((x) => x.link === spec.link.name && x.ether === spec.ether.name);
      if (!m || !spec.ether.isUp || this.dials.get(spec.link.name)?.session) continue;
      const s: PppSession = { ...m, ether: spec.ether, link: spec.link, silent: 0 };
      this.dials.set(spec.link.name, { spec, session: s, after: 0, attempts: 0, signature: signatureOf(spec) });
      this.attach(s, spec.fixed !== undefined);
    }
  }

  /** The other unit goes on with our sessions: forget them without a word to the provider. */
  abandon(): MirroredDial[] {
    const kept = this.mirror();
    for (const d of this.dials.values()) if (d.session) this.end(d.session, 'the other unit is active', false, true);
    this.dials.clear();
    return kept;
  }

  settle(): boolean {
    for (const d of this.dials.values()) {
      const s = d.session;
      if (s?.state !== 'up') continue;
      if (!d.spec.ether.isUp) this.end(s, 'the cable is unplugged or the port is down', false);
      else if (s.silent >= SILENT_ROUNDS) this.end(s, 'the provider does not answer', false);
    }
    for (const s of [...this.served.values()]) {
      const spec = this.host.server(s.ether);
      if (!spec || spec.group !== s.group) this.end(s, 'PPPoE was turned off');
      else if (!s.ether.isUp) this.end(s, 'the port went down', false);
      else if (s.silent >= SILENT_ROUNDS || (s.state !== 'up' && this.host.now() - s.since > HOLDOFF_MS)) this.end(s, 'the client does not answer', false);
    }
    const again = this.changed || this.sessions.some((s) => s.state === 'up' && s.silent > 0);
    this.changed = false;
    return again;
  }

  private echo(s: PppSession): void {
    s.silent++;
    this.openIpv6(s);
    this.ppp(s, { protocol: 'LCP', code: 'Echo-Request', id: ++this.counter & 0xff, magic: s.lcp.magic });
  }

  /** IPv6 is agreed on separately from IPv4, whenever it is turned on. */
  private openIpv6(s: PppSession): void {
    const interfaceId = s.link && this.host.interfaceId(s.link);
    if (!interfaceId || s.ipv6cp.sent) return;
    s.ipv6cp.sent = true;
    this.ppp(s, { protocol: 'IPV6CP', code: 'Configure-Request', id: ++this.counter & 0xff, interfaceId });
  }

  private ipv6cp(s: PppSession, p: Extract<PppPayload, { protocol: 'IPV6CP' }>): void {
    if (s.state !== 'up' || !s.link) return;
    if (p.code === 'Configure-Request') {
      if (!this.host.interfaceId(s.link)) return this.ppp(s, { ...p, code: 'Configure-Reject' });
      Object.assign(s.ipv6cp, { theirs: true, peerId: p.interfaceId });
      this.ppp(s, { ...p, code: 'Configure-Ack' });
      // They may have been refused before we turned IPv6 on: ask again.
      if (!s.ipv6cp.ours) s.ipv6cp.sent = false;
      this.openIpv6(s);
    } else if (p.code === 'Configure-Ack') s.ipv6cp.ours = true;
    if (s.ipv6cp.ours && s.ipv6cp.theirs) this.changed = true;
  }

  private forget(name: string, d: DialState): void {
    if (d.session) this.end(d.session, 'dialling was turned off');
    this.dials.delete(name);
  }

  // ---------------------------------------------------------------- client

  private dial(d: DialState): void {
    const { spec } = d;
    if (d.session) this.end(d.session, 'dialling again', true, true);
    d.attempts++;
    if (!spec.chap && !spec.pap) d.error = 'no user name and password are set';
    const s = (d.session = this.blank('client', spec.ether, BROADCAST_MAC, `${spec.link.name}/${this.nonce()}`, spec.mru));
    s.link = spec.link;
    this.transmit(spec.ether, BROADCAST_MAC, { kind: 'pppoe', code: 'PADI', session: 0, service: spec.service ?? '', hostUniq: s.hostUniq });
  }

  /** Hangs up and dials again at the next round (`clear pppoe all`, "Disconnect"). */
  redial(): number {
    const all = this.sessions.filter((s) => s.state === 'up');
    for (const s of all) this.end(s, 'cleared by the administrator');
    for (const d of this.dials.values()) d.after = 0;
    return all.length;
  }

  private dialOf(s: PppSession): DialState | undefined {
    return s.link && this.dials.get(s.link.name);
  }

  /** The client cannot go on: say why, and leave the provider alone for a while when the login was refused. */
  private failed(s: PppSession, why: string, wait = true): void {
    const d = this.dialOf(s);
    if (d) {
      if (d.error !== why) this.host.event('failed', s, why);
      d.error = why;
      if (wait) d.after = this.host.now() + HOLDOFF_MS;
    }
    this.end(s, why, true, true);
  }

  // ---------------------------------------------------------------- ending

  /** Ends a session; `tell` sends a PADT so the other end knows at once. */
  end(s: PppSession, why: string, tell = true, quiet = false): void {
    if (s.state === 'down') return;
    const was = s.state;
    s.state = 'down';
    if (tell && s.id && s.ether.isUp) this.transmit(s.ether, s.mac, { kind: 'pppoe', code: 'PADT', session: s.id });
    if (s.role === 'server') {
      this.served.delete(s.id);
      const pool = this.host.server(s.ether)?.pool;
      if (s.peer) pool?.release(s.peer);
      if (s.link) {
        s.link.overlay = undefined;
        this.host.closeLink(s.link);
      }
    } else {
      const d = this.dialOf(s);
      if (d?.session === s) d.session = undefined;
      if (s.link && was === 'up') {
        s.link.overlay = undefined;
        if (!d?.spec.fixed) s.link.ip = undefined;
      }
    }
    if (was !== 'up') return;
    this.changed = true;
    if (!quiet) this.host.event('down', s, why);
  }

  // ---------------------------------------------------------------- receive

  receive(ether: Interface, frame: Frame, p: PppoePacket): void {
    this.counts[p.code].received++;
    switch (p.code) {
      case 'PADI':
      case 'PADR':
        return this.answer(ether, frame.src, p);
      case 'PADO': {
        // The first concentrator to answer wins.
        const s = this.waiting(p);
        if (!s || s.ac !== undefined || s.ether !== ether) return;
        Object.assign(s, { mac: frame.src, ac: p.ac ?? '', cookie: p.cookie });
        return this.transmit(ether, s.mac, { kind: 'pppoe', code: 'PADR', session: 0, service: p.service, hostUniq: s.hostUniq, cookie: p.cookie });
      }
      case 'PADS': {
        const s = this.waiting(p);
        if (!s || s.id) return;
        if (!p.session) return this.failed(s, p.error ?? 'the provider refused the session');
        s.id = p.session;
        s.state = 'lcp';
        return;
      }
      case 'PADT': {
        const s = this.find(ether, frame.src, p.session);
        if (s?.state === 'up') this.end(s, 'the other end hung up', false);
        else if (s?.role === 'client') this.failed(s, this.dialOf(s)?.error ?? 'the provider ended the session', false);
        else if (s) this.end(s, 'the other end hung up', false);
        return;
      }
      case 'SESSION': {
        const s = this.find(ether, frame.src, p.session);
        // A session we know nothing about (we restarted): tell the other end to drop it.
        if (!s) return this.transmit(ether, frame.src, { kind: 'pppoe', code: 'PADT', session: p.session });
        return p.ppp && this.pppIn(s, p.ppp);
      }
    }
  }

  private waiting(p: PppoePacket): PppSession | undefined {
    return [...this.dials.values()].find((d) => d.session?.state === 'discovery' && d.session.hostUniq === p.hostUniq)?.session;
  }

  private find(ether: Interface, mac: MacAddress, id: number): PppSession | undefined {
    return this.sessions.find((s) => s.id === id && s.mac === mac && s.ether === ether);
  }

  /** The concentrator's side of discovery. */
  private answer(ether: Interface, from: MacAddress, p: PppoePacket): void {
    const spec = this.host.server(ether);
    if (!spec || (p.service && p.service !== spec.service)) return;
    const reply = (fields: Partial<PppoePacket>) => this.transmit(ether, from, { kind: 'pppoe', code: 'PADO', session: 0, service: p.service, hostUniq: p.hostUniq, ...fields });
    const cookie = digest(`${this.host.hostname()}|${from}`);
    if (p.code === 'PADI') return reply({ ac: spec.acName, cookie });
    if (p.cookie !== cookie) return;
    // The same dialler starting over: its old session is gone, whether or not it told us.
    const dialler = p.hostUniq?.split('/').slice(0, -1).join('/');
    for (const s of [...this.served.values()]) if (s.mac === from && s.ether === ether && s.hostUniq.split('/').slice(0, -1).join('/') === dialler) this.end(s, 'the client dialled again', false, s.state !== 'up');
    if ([...this.served.values()].filter((s) => s.mac === from).length >= spec.perMac) return reply({ code: 'PADS', error: 'too many sessions from this MAC address' });
    while (this.served.has(this.nextId)) this.nextId = (this.nextId % 65_534) + 1;
    const s = this.blank('server', ether, from, p.hostUniq ?? '', spec.mru);
    Object.assign(s, { id: this.nextId, state: 'lcp', group: spec.group, ac: spec.acName, auth: spec.auth[0] });
    this.nextId = (this.nextId % 65_534) + 1;
    this.served.set(s.id, s);
    reply({ code: 'PADS', session: s.id });
    this.openLcp(s);
  }

  // ---------------------------------------------------------------- PPP

  private openLcp(s: PppSession): void {
    s.lcp.sent = true;
    this.ppp(s, { protocol: 'LCP', code: 'Configure-Request', id: ++this.counter & 0xff, mru: s.mru, magic: s.lcp.magic, ...(s.role === 'server' && s.auth ? { auth: s.auth } : {}) });
  }

  private pppIn(s: PppSession, p: PppPayload): void {
    switch (p.protocol) {
      case 'IP':
        if (s.state !== 'up' || !s.link) return;
        s.received.packets++;
        s.received.bytes += ipBytes(p.packet);
        if (s.link !== s.ether) {
          s.link.counters.in++;
          s.link.counters.inBytes += ipBytes(p.packet);
        }
        return this.host.deliver(s.link, s.mac, p.packet);
      case 'IPv6':
        if (s.state !== 'up' || !s.link || !s.ipv6cp.ours) return;
        s.received.packets++;
        s.received.bytes += 40 + ipBytes(toIp(p.packet)) - 20;
        return this.host.deliver(s.link, s.mac, p.packet);
      case 'IPV6CP':
        return this.ipv6cp(s, p);
      case 'LCP':
        return this.lcp(s, p);
      case 'PAP':
        return this.pap(s, p);
      case 'CHAP':
        return this.chap(s, p);
      case 'IPCP':
        return this.ipcp(s, p);
    }
  }

  private lcp(s: PppSession, p: Extract<PppPayload, { protocol: 'LCP' }>): void {
    switch (p.code) {
      case 'Echo-Request':
        return this.ppp(s, { protocol: 'LCP', code: 'Echo-Reply', id: p.id, magic: s.lcp.magic });
      case 'Echo-Reply':
        s.silent = 0;
        return;
      case 'Terminate-Request':
        this.ppp(s, { protocol: 'LCP', code: 'Terminate-Ack', id: p.id });
        return;
      case 'Configure-Request': {
        if (s.role === 'client' && p.auth) {
          const spec = this.dialOf(s)?.spec;
          if (p.auth === 'chap' ? !spec?.chap : !spec?.pap) {
            const other = p.auth === 'chap' ? 'pap' : 'chap';
            if (spec?.[other]) return this.ppp(s, { protocol: 'LCP', code: 'Configure-Nak', id: p.id, auth: other });
            this.ppp(s, { protocol: 'LCP', code: 'Configure-Reject', id: p.id, auth: p.auth });
            return this.failed(s, spec?.chap || spec?.pap ? `the provider wants ${p.auth.toUpperCase()}, which is not set up here` : 'no user name and password are set');
          }
          s.auth = p.auth;
        }
        s.mru = Math.min(s.mru, p.mru ?? s.mru);
        s.lcp.theirs = true;
        this.ppp(s, { ...p, code: 'Configure-Ack' });
        if (!s.lcp.sent) this.openLcp(s);
        return this.lcpOpen(s);
      }
      case 'Configure-Ack':
        s.lcp.ours = true;
        return this.lcpOpen(s);
      case 'Configure-Nak':
      case 'Configure-Reject': {
        const spec = s.role === 'server' ? this.host.server(s.ether) : undefined;
        if (p.code === 'Configure-Nak' && p.auth && spec?.auth.includes(p.auth)) {
          s.auth = p.auth;
          return this.openLcp(s);
        }
        return this.end(s, 'the two ends have no way to check the password in common');
      }
    }
  }

  private lcpOpen(s: PppSession): void {
    if (!s.lcp.ours || !s.lcp.theirs || s.state !== 'lcp') return;
    s.state = 'auth';
    if (s.role === 'server') {
      if (!s.auth) return this.openIpcp(s);
      if (s.auth === 'chap') {
        s.challenge = this.nonce() + this.nonce();
        this.ppp(s, { protocol: 'CHAP', code: 'Challenge', id: ++this.counter & 0xff, name: this.host.hostname(), value: s.challenge });
      }
      return;
    }
    const spec = this.dialOf(s)?.spec;
    if (!s.auth) s.state = 'ipcp';
    else if (s.auth === 'pap' && spec?.pap) {
      s.user = spec.pap.user;
      this.ppp(s, { protocol: 'PAP', code: 'Authenticate-Request', id: ++this.counter & 0xff, username: spec.pap.user, password: spec.pap.password });
    }
  }

  private pap(s: PppSession, p: Extract<PppPayload, { protocol: 'PAP' }>): void {
    if (p.code === 'Authenticate-Request') {
      if (s.role !== 'server' || s.auth !== 'pap' || s.state !== 'auth') return;
      s.user = p.username ?? '';
      return this.host.authenticate({ username: s.user, password: p.password }, (ok) => {
        if (s.state !== 'auth') return;
        this.ppp(s, { protocol: 'PAP', code: ok ? 'Authenticate-Ack' : 'Authenticate-Nak', id: p.id, message: ok ? '' : 'Authentication failed' });
        this.admit(s, ok);
      });
    }
    this.verdict(s, p.code === 'Authenticate-Ack');
  }

  private chap(s: PppSession, p: Extract<PppPayload, { protocol: 'CHAP' }>): void {
    if (p.code === 'Challenge') {
      const login = this.dialOf(s)?.spec.chap;
      if (!login) return;
      s.user = login.user;
      return this.ppp(s, { protocol: 'CHAP', code: 'Response', id: p.id, name: login.user, value: chapValue(p.id, login.password, p.value ?? '') });
    }
    if (p.code === 'Response') {
      if (s.role !== 'server' || s.auth !== 'chap' || s.state !== 'auth' || !s.challenge) return;
      s.user = p.name ?? '';
      return this.host.authenticate({ username: s.user, chap: { id: p.id, challenge: s.challenge, value: p.value ?? '' } }, (ok) => {
        if (s.state !== 'auth') return;
        this.ppp(s, { protocol: 'CHAP', code: ok ? 'Success' : 'Failure', id: p.id, message: ok ? '' : 'Authentication failed' });
        this.admit(s, ok);
      });
    }
    this.verdict(s, p.code === 'Success');
  }

  /** Server: the login was checked. */
  private admit(s: PppSession, ok: boolean): void {
    if (!ok) {
      this.host.event('failed', s, 'wrong user name or password');
      return this.end(s, 'authentication failed');
    }
    this.openIpcp(s);
  }

  /** Client: the provider's verdict on our login. */
  private verdict(s: PppSession, ok: boolean): void {
    if (s.role !== 'client' || s.state !== 'auth') return;
    if (!ok) return this.failed(s, 'the provider refused the user name or password');
    s.state = 'ipcp';
  }

  private openIpcp(s: PppSession): void {
    const spec = this.host.server(s.ether);
    s.state = 'ipcp';
    s.local = spec?.address;
    s.dns = spec?.dns ?? [];
    this.ppp(s, { protocol: 'IPCP', code: 'Configure-Request', id: ++this.counter & 0xff, address: s.local ?? '0.0.0.0' });
  }

  private ipcp(s: PppSession, p: Extract<PppPayload, { protocol: 'IPCP' }>): void {
    if (s.state !== 'ipcp') return;
    if (s.role === 'server') {
      if (p.code === 'Configure-Ack') s.ipcp.ours = true;
      else if (p.code === 'Configure-Request') {
        const spec = this.host.server(s.ether);
        // What the client asks for, else the next free address. A client may keep a fixed one the pool does not own.
        const asked = p.address && p.address !== '0.0.0.0' ? p.address : undefined;
        s.peer ??= spec?.pool ? spec.pool.take(s.user || s.mac, (ip) => this.host.busy(ip)) : asked;
        if (!s.peer) {
          this.ppp(s, { protocol: 'IPCP', code: 'Configure-Reject', id: p.id });
          this.host.event('failed', s, spec?.pool ? `the pool ${spec.pool.name} has no address left` : 'no address pool is set on the template');
          return this.end(s, 'no address for the client');
        }
        if (asked !== s.peer) return this.ppp(s, { protocol: 'IPCP', code: 'Configure-Nak', id: p.id, address: s.peer, ...(p.dns ? { dns: s.dns } : {}) });
        s.ipcp.theirs = true;
        this.ppp(s, { ...p, code: 'Configure-Ack' });
      }
    } else {
      const spec = this.dialOf(s)?.spec;
      const ask = (address: Ipv4Address, dns: Ipv4Address[]) => this.ppp(s, { protocol: 'IPCP', code: 'Configure-Request', id: ++this.counter & 0xff, address, ...(spec?.dns ? { dns } : {}) });
      if (p.code === 'Configure-Request') {
        if (p.address && p.address !== '0.0.0.0') s.peer = p.address;
        s.ipcp.theirs = true;
        this.ppp(s, { ...p, code: 'Configure-Ack' });
        ask(spec?.fixed ?? '0.0.0.0', []);
      } else if (p.code === 'Configure-Nak') {
        if (spec?.fixed) return this.failed(s, `the provider wants ${p.address} here, not ${spec.fixed}`);
        s.dns = p.dns ?? [];
        ask(p.address!, s.dns);
      } else if (p.code === 'Configure-Ack') {
        s.local = p.address;
        s.ipcp.ours = true;
      } else return this.failed(s, 'the provider has no address for us');
    }
    if (s.ipcp.ours && s.ipcp.theirs) this.up(s);
  }

  private up(s: PppSession): void {
    s.state = 'up';
    s.upSince = this.host.now();
    s.silent = 0;
    this.changed = true;
    if (s.role === 'server') s.link = this.host.openLink(this.host.server(s.ether)!, s);
    else {
      const d = this.dialOf(s)!;
      d.error = undefined;
      d.after = 0;
      this.attach(s, d.spec.fixed !== undefined);
      return this.host.event('up', s);
    }
    this.attach(s, true);
    this.host.event('up', s);
  }

  /** Puts the session's address on its interface, and IP packets into the session. */
  private attach(s: PppSession, ownAddress: boolean): void {
    if (!ownAddress) s.link!.ip = { address: s.local!, prefix: 32 };
    s.link!.overlay = {
      peer: s.peer,
      mtu: s.mru,
      send: (p) => {
        if (s.state !== 'up') return;
        s.sent.packets++;
        s.sent.bytes += ipBytes(p);
        if (s.link !== s.ether) {
          s.link!.counters.out++;
          s.link!.counters.outBytes += ipBytes(p);
        }
        this.ppp(s, { protocol: 'IP', packet: p });
      },
      send6: (p) => {
        if (s.state !== 'up' || !s.ipv6cp.ours || !s.ipv6cp.theirs) return;
        s.sent.packets++;
        s.sent.bytes += 40 + ipBytes(toIp(p)) - 20;
        this.ppp(s, { protocol: 'IPv6', packet: p });
      },
    };
    this.openIpv6(s);
  }
}

const signatureOf = (spec: PppoeClientSpec): string => JSON.stringify([spec.ether.name, spec.chap, spec.pap, spec.service, spec.mru, spec.fixed]);

// ---------------------------------------------------------------- show

const macOf = (s: PppSession): string => s.mac;

export function showPppoeSession(p: Pppoe): string {
  const served = [...p.served.values()];
  const dials = [...p.dials.values()];
  if (!served.length && !dials.length) return '';
  const out: string[] = [];
  if (served.length) {
    const up = served.filter((s) => s.state === 'up').length;
    out.push(`     ${up} session${up === 1 ? '' : 's'}  in LOCALLY_TERMINATED (PTA) State`, `     ${served.length} session${served.length === 1 ? '' : 's'}  total`, '');
    out.push('Uniq ID  PPPoE  RemMAC          Port                    VT  VA         State', '           SID  LocMAC                                      VA-st      Type');
    for (const s of served) {
      const vt = s.link?.ppp?.cloned?.replace(/\D/g, '') ?? '?';
      out.push(`${String(s.id).padStart(7)}${String(s.id).padStart(7)}  ${macOf(s)}  ${shortName(s.ether.name).padEnd(22)}  ${vt.padEnd(2)}  ${(s.link ? shortName(s.link.name) : 'N/A').padEnd(9)}  ${s.state === 'up' ? 'PTA' : s.state.toUpperCase()}`);
      out.push(`${' '.repeat(16)}${s.ether.mac}${' '.repeat(26)}  ${s.state === 'up' ? 'UP' : 'DOWN'}`);
    }
  }
  if (dials.length) {
    if (out.length) out.push('');
    out.push(`     ${dials.length} client session${dials.length === 1 ? '' : 's'} `, '', 'Uniq ID  PPPoE  RemMAC          Port                    VT  VA         State', '           SID  LocMAC                                      VA-st      Type');
    for (const d of dials) {
      const s = d.session;
      const state = s?.state === 'up' ? 'UP' : !d.spec.ether.isUp ? 'DOWN' : s?.state === 'discovery' && s.ac === undefined ? 'PADISNT' : d.error ? 'SHUTDOWN' : (s?.state ?? 'idle').toUpperCase();
      out.push(`    N/A${String(s?.id ?? 0).padStart(7)}  ${(s?.id ? s.mac : '0000.0000.0000').padEnd(14)}  ${shortName(d.spec.ether.name).padEnd(22)}  ${shortName(d.spec.link.name).padEnd(13)}  ${state}`);
      out.push(`${' '.repeat(16)}${d.spec.ether.mac}${' '.repeat(26)}  ${s?.state === 'up' ? 'UP' : 'DOWN'}`);
      if (d.error && s?.state !== 'up') out.push(`                Last failure: ${d.error}`);
    }
  }
  return out.join('\n');
}

export function showPppAll(p: Pppoe): string {
  const rows = p.sessions.filter((s) => s.link).map((s) => {
    const stage = s.state === 'up' ? 'LCP+ ' + (s.auth ? `${s.auth.toUpperCase()}+ ` : '') + 'IPCP+' : `${s.state.toUpperCase()}-`;
    return `${shortName(s.link!.name).padEnd(12)}${String(s.id).padStart(5)}  ${stage.padEnd(24)}${(s.state === 'up' ? 'LocalT' : 'Down').padEnd(9)}${(s.peer ?? '0.0.0.0').padEnd(16)}${(s.role === 'server' ? s.user : s.ac) ?? ''}`;
  });
  return ['Interface/ID OPEN+ Nego* Fail-     Stage    Peer Address    Peer Name', '------------ --------------------- -------- --------------- --------------------', ...rows].join('\n');
}

export function showPppoeStatistics(p: Pppoe): string {
  const row = (code: PppoePacket['code'], text: string) => `${text.padEnd(22)}${String(p.counts[code].sent).padStart(10)}${String(p.counts[code].received).padStart(10)}`;
  return ['PPPoE packets              Sent  Received', row('PADI', 'PADI'), row('PADO', 'PADO'), row('PADR', 'PADR'), row('PADS', 'PADS'), row('PADT', 'PADT'), row('SESSION', 'Session')].join('\n');
}
