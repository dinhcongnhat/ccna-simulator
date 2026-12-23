import { networkAddress, type Ipv4Address } from '../core/addressing';
import { isValidIpv6 } from '../core/ipv6';
import { digest } from '../core/digest';
import type { IkeMessage, IpPacket, TcpData, UdpPacket, VpnControl } from '../core/frames';
import type { Tcb } from '../core/tcp';
import type { Interface } from '../devices/device';
import type { Pc } from '../devices/pc';
import type { StaticRoute } from '../devices/ip-device';
import { isV6 } from '../ipv6/convert';
import type { Ipv6StaticRoute } from '../ipv6/stack';
import { dhKey, dhShared } from '../security/crypto';
import { certProof, certProves, espKeys, groupOf, ikeKeys, keyProof, openIke, openPacket, sealIke, sealPacket, type EspKeys, type IkeKeys } from '../security/ike';
import { commonName, type Certificate, type Trustpoint } from '../security/pki';
import type { UserMessage } from '../security/remote-access';
import type { TlsSession } from '../security/tls-session';
import { DH_GROUPS, IKE_ENCRYPTION, IKE_INTEGRITY, NATT_PORT } from '../security/vpn';
import { Pppoe } from './pppoe';

/** What a PC can do besides plugging in: dial a provider with PPPoE, and connect to the company VPN. */

const SILENT_ROUNDS = 3;
/** Long enough for a SYN that was lost twice while routers on the way were still asking for MAC addresses. */
const CONNECT_MS = 15_000;
const RETRY_MS = 15_000;
const IKE_PORT = 500;
/** How often an IKE request is sent again while nobody answers. */
const IKE_TRIES = 3;
/** The encryption this client accepts: everything a firewall can be set to, except what is no longer safe. */
const CIPHERS = IKE_ENCRYPTION.filter((e) => e !== '3des').flatMap((e) => IKE_INTEGRITY.map((i) => `${e}/${i}`));
const SUITES = CIPHERS.flatMap((c) => DH_GROUPS.filter((g) => g > 2).map((g) => `${c}/group ${g}`));

export interface VpnProfile {
  name: string;
  /** How to connect: TLS (the default), or IKEv2 with IPsec. */
  type?: 'ssl' | 'ikev2';
  /** IKEv2: the pre-shared key by which the firewall proves who it is, when it has no certificate. */
  key?: string;
  /** The trustpoint on this computer whose certificate the user shows. Without it, the only one there is. */
  certificate?: string;
  /** Connect even when the certificate of the firewall cannot be trusted. */
  trustAll?: boolean;
  /** Address or DNS name of the firewall. */
  server: string;
  group?: string;
  username?: string;
  /** Only when the user ticks "remember". */
  password?: string;
}

export interface DialProfile {
  username: string;
  password: string;
  service?: string;
}

/** What is saved with a lab. */
export interface RemoteSettings {
  vpn?: VpnProfile[];
  /** The profile that was connected, or trying to be. */
  connected?: string;
  dial?: DialProfile & { connected?: boolean };
}

type Accepted = Extract<VpnControl, { op: 'accept' }>;

export interface VpnState {
  status: 'disconnected' | 'connecting' | 'connected' | 'reconnecting';
  profile?: string;
  server?: Ipv4Address;
  user?: string;
  settings?: Accepted;
  /** The IPsec tunnel, when it is not TLS. */
  ike?: { session: number; suite: string; esp: string; spiIn: number; spiOut: number; keys: IkeKeys };
  /** What seals the packets in the tunnel. */
  cipher?: EspKeys;
  /** Connected, but something about the server is not as it should be. */
  warning?: string;
  since?: number;
  /** Why there is no connection. */
  error?: string;
  /** Groups the server offers. */
  groups?: string[];
  sent: { packets: number; bytes: number };
  received: { packets: number; bytes: number };
}

const none = (): Pick<VpnState, 'sent' | 'received'> => ({ sent: { packets: 0, bytes: 0 }, received: { packets: 0, bytes: 0 } });
const bytesOf = (p: IpPacket): number => 28 + (p.kind === 'icmp' ? (p.bytes ?? 32) : p.kind === 'tcp' ? 12 + (p.data?.text.length ?? 0) + (p.data?.web?.body.length ?? 0) : 48);

export class RemoteClient {
  readonly profiles = new Map<string, VpnProfile>();
  state: VpnState = { status: 'disconnected', ...none() };
  dial?: DialProfile;
  /** The user pressed Connect: keep the line up. */
  dialling = false;
  private inbox?: { conn: Tcb; greeting: TcpData[]; tls: TlsSession; reply?: VpnControl };
  private adapter?: Interface;
  private line?: Interface;
  private ikeBox?: { session: number; reply?: IkeMessage };
  private counter = 0;
  private port = 0;
  private silent = 0;
  private lastTry = 0;
  /** The password of this connection, for reconnecting; never saved. */
  private secret?: string;

  readonly pppoe: Pppoe;

  constructor(private readonly pc: Pc, private readonly hooks: {
    addAdapter(kind: 'vpn' | 'ppp', name: string): Interface;
    removeAdapter(i: Interface): void;
    frame: ConstructorParameters<typeof Pppoe>[0]['frame'];
    deliver(link: Interface, p: IpPacket): void;
    send(to: Ipv4Address, build: (src: Ipv4Address) => IpPacket): boolean;
    newPort(): number;
    now(): number;
  }) {
    this.pppoe = new Pppoe({
      hostname: () => pc.hostname,
      now: () => hooks.now(),
      frame: hooks.frame,
      // The dialler of a PC only negotiates IPv4, so nothing else arrives here.
      deliver: (link, _from, p) => void ('ttl' in p && hooks.deliver(link, p)),
      interfaceId: () => undefined,
      clients: () => {
        const d = this.dial;
        if (!d || !this.dialling || !this.line) return [];
        const login = { user: d.username, password: d.password };
        return [{ ether: pc.nic, link: this.line, chap: login, pap: login, mru: 1492, service: d.service, dns: true }];
      },
      server: () => undefined,
      authenticate: (_l, done) => done(false),
      busy: () => false,
      openLink: () => {
        throw new Error('a PC does not serve PPPoE');
      },
      closeLink: () => {},
      event: () => {},
    });
  }

  // ---------------------------------------------------------------- PPPoE

  /** Dials the provider (`rasdial`). Returns an error text, or undefined once connected. */
  connectDial(profile: DialProfile): string | undefined {
    if (!profile.username) return 'The user name is empty.';
    this.dial = { ...profile };
    this.dialling = true;
    this.line ??= this.hooks.addAdapter('ppp', 'Broadband Connection');
    for (const d of this.pppoe.dials.values()) d.after = 0;
    this.pc.network?.converge();
    if (this.dialSession) return undefined;
    const why = !this.pc.nic.isUp ? 'the network cable is unplugged' : ([...this.pppoe.dials.values()][0]?.error ?? 'no provider answered on this line');
    this.hangUp();
    return why;
  }

  get dialSession() {
    const s = [...this.pppoe.dials.values()][0]?.session;
    return s?.state === 'up' ? s : undefined;
  }

  hangUp(): void {
    this.dialling = false;
    this.pppoe.tick();
    if (this.line) this.hooks.removeAdapter(this.line);
    this.line = undefined;
    this.pc.network?.converge();
  }

  // ---------------------------------------------------------------- VPN

  get connected(): boolean {
    return this.state.status === 'connected';
  }

  /** The DNS server of the tunnel, while it is up, or of the dial-up line. */
  get dns(): Ipv4Address | undefined {
    return (this.connected ? this.state.settings?.dns[0] : undefined) ?? this.dialSession?.dns[0];
  }

  get domain(): string | undefined {
    return this.connected ? this.state.settings?.domain : undefined;
  }

  /** Logs in at the firewall and brings the tunnel up. Runs the network until that has worked or failed. */
  connect(name: string, login: { username?: string; password?: string; group?: string } = {}): VpnState {
    const profile = this.profiles.get(name);
    if (!profile) return { ...this.state, error: `there is no VPN profile "${name}"` };
    if (this.state.status !== 'disconnected') this.disconnect();
    const username = login.username ?? profile.username ?? '';
    const password = login.password ?? profile.password ?? '';
    this.state = { status: 'connecting', profile: name, user: username, ...none() };
    this.secret = password;
    if (!this.open(profile, username, password, login.group ?? profile.group)) this.state.status = 'disconnected';
    return this.state;
  }

  private open(profile: VpnProfile, username: string, password: string, group?: string): boolean {
    const { pc } = this;
    this.lastTry = this.hooks.now();
    const fail = (error: string, more: Partial<VpnState> = {}) => {
      Object.assign(this.state, { error, ...more });
      return false;
    };
    const found = pc.resolveName(profile.server);
    let server = found.address;
    if (!server) return fail(`cannot find the address of ${profile.server}`);
    if (profile.type === 'ikev2') return this.openIke(profile, found.addresses ?? [server], username, password, group, fail);
    let c = pc.connect(server, 443, CONNECT_MS);
    pc.network?.run();
    // The company's other line, when the name has more than one address.
    for (const other of (found.addresses ?? []).slice(1)) {
      if (c.conn) break;
      const next = pc.connect(other, 443, CONNECT_MS);
      pc.network?.run();
      if (next.conn) [server, c] = [other, next];
    }
    if (!c.conn) return fail(c.status === 'refused' ? `${profile.server} refused the connection: no VPN service there` : `${profile.server} does not answer`);
    const tls = pc.web.session('client');
    const box: NonNullable<RemoteClient['inbox']> = (this.inbox = { conn: c.conn, greeting: [], tls });
    pc.tcpSend(c.conn, { app: 'https', tls: 'ClientHello', text: `ClientHello ${profile.server}`, share: tls.share });
    pc.network?.run();
    const refused = (why: string) => {
      this.inbox = undefined;
      pc.tcpClose(c.conn);
      pc.network?.run();
      return fail(why);
    };
    const cert = box.greeting.find((d) => d.certificate);
    if (!tls.finish(box.greeting.find((d) => d.tls === 'ServerHello')?.share)) return refused(`${profile.server} answers, but not as a VPN server`);
    const doubts = cert?.certificate?.chain ? this.unsure(profile, cert.certificate.chain, tls.proves(cert.certificate.chain[0]!, cert.proof)) : undefined;
    // The password goes only to a server that has shown who it is, unless the user said otherwise.
    if (doubts && !profile.trustAll) return refused(`the certificate of ${profile.server} is not trusted: ${doubts}`);
    const own = this.ownCertificate(profile);
    pc.tcpSend(c.conn, tls.seal({ app: 'https', text: '', vpn: { op: 'login', username, password, group, client: `OneNetLab Secure Client (${pc.hostname})`, ...(own ? { cert: own.chain, proof: tls.prove(own.secret) } : {}) } }));
    pc.network?.run();
    this.inbox = undefined;
    pc.tcpClose(c.conn);
    pc.network?.run();
    const r = box.reply;
    if (!r) return fail(`${profile.server} answers, but not as a VPN server`);
    if (r.op !== 'accept') return fail(r.op === 'reject' ? r.reason : 'unexpected answer', r.op === 'reject' && r.groups ? { groups: r.groups } : {});
    this.port = this.hooks.newPort();
    this.start(server, r, tls.tunnelKeys());
    this.state.warning = doubts ?? (cert?.certificate?.chain ? undefined : 'the firewall shows a temporary certificate nobody signed');
    return true;
  }

  /** What is wrong with the certificate of the firewall. */
  private unsure(profile: VpnProfile, chain: Certificate[], proven: boolean): string | undefined {
    if (!proven) return 'the server does not hold the key of its certificate';
    const [cert] = chain;
    const names = [commonName(cert!.subject), ...(cert!.san ?? [])].map((n) => n.toLowerCase());
    return this.pc.web.doubts(chain) ?? (names.includes(profile.server.toLowerCase()) ? undefined : `it is for ${names.join(', ')}`);
  }

  /** The user's certificate and its key. */
  private ownCertificate(profile: VpnProfile): { chain: Certificate[]; secret: string } | undefined {
    const { pki } = this.pc;
    const usable = (t: Trustpoint | undefined) => (t?.certificate && pki.secretOf(t) ? { chain: pki.chainOf(t), secret: pki.secretOf(t)! } : undefined);
    if (profile.certificate) return usable(pki.trustpoints.get(profile.certificate));
    const all = [...pki.trustpoints.values()].flatMap((t) => usable(t) ?? []);
    return all.length === 1 ? all[0] : undefined;
  }

  /** Puts the adapter up with what the firewall gave us. */
  private start(server: Ipv4Address, r: Accepted, cipher: EspKeys, ike?: VpnState['ike']): void {
    const { pc } = this;
    this.silent = 0;
    this.adapter ??= this.hooks.addAdapter('vpn', 'OneNetLab VPN');
    this.adapter.ip = r.address ? { address: r.address, prefix: 32 } : undefined;
    this.adapter.ipv6 = r.address6 ? { enabled: true, addresses: [{ address: r.address6, prefix: 128 }] } : undefined;
    this.adapter.overlay = { mtu: r.mtu, send: (p) => this.carry(p) };
    Object.assign(this.state, { status: 'connected', server, settings: r, ike, cipher, warning: undefined, since: this.hooks.now(), error: undefined, groups: undefined });
    pc.flushDns();
    // The first datagram tells the firewall where our tunnel comes from.
    this.control('dpd');
    pc.network?.run();
  }

  /** IKEv2: agree on encryption, let the firewall prove itself, log in, get an address. */
  private openIke(profile: VpnProfile, servers: Ipv4Address[], username: string, password: string, group: string | undefined, fail: (error: string) => boolean): boolean {
    const session = parseInt(digest(`${this.pc.nic.mac}|${this.hooks.now()}|${++this.counter}`).slice(0, 7), 16) || 1;
    const nonce = digest(`${session}|${this.pc.nic.mac}`);
    const client = `OneNetLab Secure Client (${this.pc.hostname})`;
    let server = servers[0]!;
    let keys: IkeKeys | undefined;
    const ask = (exchange: IkeMessage['exchange'], port: number, fields: Partial<IkeMessage>): IkeMessage | undefined => {
      const box: { session: number; reply?: IkeMessage } = (this.ikeBox = { session });
      const m: IkeMessage = { exchange, response: false, session, ...fields };
      for (let k = 0; k < IKE_TRIES && !box.reply; k++) {
        this.toServer(server, port, port, { ike: keys ? sealIke(keys, true, m) : m });
        this.pc.network?.run();
      }
      this.ikeBox = undefined;
      return box.reply && keys ? openIke(keys, false, box.reply) : box.reply;
    };
    let hello: IkeMessage | undefined;
    let own = dhKey(groupOf(SUITES[0]!), `${this.pc.nic.mac}|${nonce}`);
    const greet = () => ask('SA_INIT', IKE_PORT, { proposals: SUITES, nonce, client, ke: { group: own.group, share: own.share }, from: this.pc.nic.ip?.address });
    // The company's other line, when the name has more than one address.
    for (const address of servers) {
      server = address;
      hello = greet();
      if (hello) break;
    }
    if (hello?.notify === 'INVALID_KE_PAYLOAD' && SUITES.includes(hello.proposals?.[0] ?? '')) {
      own = dhKey(groupOf(hello.proposals![0]!), `${this.pc.nic.mac}|${nonce}|2`);
      hello = greet();
    }
    if (!hello) return fail(`${profile.server} does not answer IKEv2 (UDP 500)`);
    const suite = hello.proposals?.[0] ?? '';
    if (hello.notify || !SUITES.includes(suite) || hello.ke?.group !== own.group) return fail(`${profile.server} and this computer have no IKEv2 encryption in common`);
    try {
      keys = ikeKeys(suite, [nonce, hello.nonce ?? ''], [own.share, hello.ke.share], dhShared(own, hello.ke.share));
    } catch {
      return fail(`${profile.server} sent an invalid key exchange`);
    }
    const spiIn = parseInt(digest(`${nonce}|esp`).slice(0, 8), 16) || 1;
    const who = ask('AUTH', NATT_PORT, { group, client, child: { spi: spiIn, proposals: CIPHERS, selectors: [] } });
    if (!who) return fail(`${profile.server} stopped answering (is UDP 4500 blocked on the way?)`);
    if (who.notify === 'NO_PROPOSAL_CHOSEN') return fail(`${profile.server} allows no IPsec encryption for computers`);
    if (who.notify) return fail(`${profile.server} refused the group "${group ?? ''}" for IKEv2`);
    // Never give the password to something that cannot show it is the company firewall.
    let doubts: string | undefined;
    if (who.cert?.length) {
      doubts = this.unsure(profile, who.cert, certProves(keys, who.cert[0]!, who.auth ?? '', 'r'));
      if (doubts && !profile.trustAll) return fail(`the certificate of ${profile.server} is not trusted: ${doubts}`);
    } else if (!profile.key) return fail('this firewall proves itself with a pre-shared key, and none is entered here');
    else if (who.auth !== keyProof(keys, profile.key, 'r')) return fail('the pre-shared key is wrong, or this is not the company firewall');
    const mine = who.wants ? this.ownCertificate(profile) : undefined;
    if (who.wants && !mine) return fail('the firewall wants a certificate of the user, and this computer has none');
    const done = ask('AUTH', NATT_PORT, { client, eap: { username, password }, ...(mine ? { cert: mine.chain, auth: certProof(keys, mine.secret, 'i') } : {}) });
    if (done?.config?.op !== 'accept') return fail(done?.reason ?? (done ? 'the login was refused' : 'the authentication server does not answer'));
    this.port = NATT_PORT;
    const esp = done.child?.proposals[0] ?? '';
    if (!CIPHERS.includes(esp)) return fail(`${profile.server} chose an encryption this computer did not offer`);
    this.start(server, done.config, espKeys(keys, esp, true), { session, suite, esp, spiIn, spiOut: done.child?.spi ?? 0, keys });
    this.state.warning = doubts;
    return true;
  }

  disconnect(): void {
    if (this.connected) this.control('bye');
    this.pc.network?.run();
    this.down();
    this.state = { status: 'disconnected', profile: this.state.profile, ...none() };
    this.secret = undefined;
  }

  private down(): void {
    if (this.adapter) {
      this.adapter.overlay = undefined;
      this.hooks.removeAdapter(this.adapter);
    }
    this.adapter = undefined;
    this.pc.flushDns();
  }

  private toServer(server: Ipv4Address, srcPort: number, dstPort: number, m: UserMessage): void {
    this.hooks.send(server, (src) => ({ kind: 'udp', src, dst: server, ttl: 128, srcPort, dstPort, ...m }));
  }

  /** "Are you there?", its answer, or goodbye. */
  private control(type: 'dpd' | 'dpd-ack' | 'bye'): void {
    const { server, ike, settings } = this.state;
    if (ike) this.toServer(server!, this.port, NATT_PORT, { ike: sealIke(ike.keys, true, { exchange: 'INFORMATIONAL', response: type === 'dpd-ack', session: ike.session, notify: type === 'bye' ? 'DELETE' : 'ALIVE' }) });
    else this.toServer(server!, this.port, 443, { dtls: { type, session: settings!.session } });
  }

  private carry(p: IpPacket): void {
    if (!this.connected) return;
    this.state.sent.packets++;
    this.state.sent.bytes += bytesOf(p);
    const { server, ike, settings, sent, cipher } = this.state;
    const esp = sealPacket(cipher!, ike?.spiOut ?? 0, sent.packets, p, bytesOf(p));
    if (ike) this.toServer(server!, this.port, NATT_PORT, { esp });
    else this.toServer(server!, this.port, 443, { dtls: { type: 'data', session: settings!.session, esp } });
  }

  /** An answer from the VPN server on our login connection. True when it was for us. */
  tcpData(conn: Tcb, data: TcpData): boolean {
    if (this.inbox?.conn !== conn) return false;
    if (data.tls) this.inbox.greeting.push(data);
    const inside = data.record ? this.inbox.tls.open(data) : undefined;
    if (inside?.vpn) this.inbox.reply = inside.vpn;
    return true;
  }

  receive(p: UdpPacket): void {
    const m = p.dtls!;
    if (!this.connected || this.state.ike || m.session !== this.state.settings!.session || p.src !== this.state.server) return;
    this.silent = 0;
    if (m.type === 'dpd') this.control('dpd-ack');
    if (m.type === 'data' && m.esp) this.unwrap(m.esp);
    if (m.type === 'bye') this.ended(m.reason);
  }

  /** IKE and ESP from the firewall. */
  receiveIke(p: UdpPacket): void {
    const { ike } = this.state;
    if (p.ike && this.ikeBox?.session === p.ike.session && p.ike.response) {
      this.ikeBox.reply = p.ike;
      return;
    }
    if (!this.connected || !ike || p.src !== this.state.server) return;
    if (p.esp) {
      if (p.esp.spi !== ike.spiIn) return;
      this.silent = 0;
      this.unwrap(p.esp);
    } else if (p.ike?.notify === 'INVALID_SPI') this.ended('The session is no longer known to the server');
    else if (p.ike?.session === ike.session) {
      const m = openIke(ike.keys, false, p.ike);
      if (!m) return;
      this.silent = 0;
      if (m.notify === 'DELETE') this.ended(m.reason);
      else if (!m.response) this.control('dpd-ack');
    }
  }

  private unwrap(esp: NonNullable<UdpPacket['esp']>): void {
    const inner = this.state.cipher && openPacket(this.state.cipher, esp);
    if (!this.adapter || !inner) return;
    this.state.received.packets++;
    this.state.received.bytes += bytesOf(inner);
    this.hooks.deliver(this.adapter, inner);
  }

  /** The administrator ended it, or somebody else logged in: do not come back by ourselves. */
  private ended(reason?: string): void {
    this.down();
    this.state = { status: 'disconnected', profile: this.state.profile, error: reason ?? 'the server ended the session', ...none() };
  }

  // ---------------------------------------------------------------- rounds

  tick(): void {
    this.pppoe.tick();
    if (!this.connected) return;
    this.silent++;
    this.control('dpd');
  }

  settle(): boolean {
    const dialled = this.pppoe.settle();
    if (!this.connected || !this.silent) return dialled;
    if (this.silent >= SILENT_ROUNDS) {
      this.down();
      Object.assign(this.state, { status: 'reconnecting', error: 'the VPN server does not answer; trying again' });
    }
    return true;
  }

  /** Called as the clock moves: a connection that was lost is tried again. */
  runTimers(): boolean {
    if (this.state.status !== 'reconnecting' || this.hooks.now() - this.lastTry < RETRY_MS) return false;
    const profile = this.profiles.get(this.state.profile ?? '');
    if (!profile) return false;
    return this.open(profile, this.state.user ?? '', this.secret ?? '', this.state.settings?.group);
  }

  /** Routes the tunnel and the dial-up line add. */
  routes(): StaticRoute[] {
    const out: StaticRoute[] = [];
    const s = this.dialSession;
    if (s?.peer && this.line) out.push({ network: '0.0.0.0', prefix: 0, exitInterface: this.line.name, nextHop: s.peer, ad: 0 });
    const v = this.connected ? this.state : undefined;
    if (!v?.settings || !this.adapter) return out;
    const { nic, defaultGateway } = this.pc;
    if (isV6(v.server!) || !v.settings.address) return this.tunnelled(out);
    const near = nic.ip !== undefined && networkAddress(v.server!, nic.ip.prefix) === networkAddress(nic.ip.address, nic.ip.prefix);
    // The way to the firewall itself stays outside the tunnel.
    if (!near) out.push({ network: v.server!, prefix: 32, ...(s?.peer && this.line ? { exitInterface: this.line.name, nextHop: s.peer } : { nextHop: defaultGateway }), ad: 0 });
    return this.tunnelled(out);
  }

  /** The IPv4 networks behind the tunnel. */
  private tunnelled(out: StaticRoute[]): StaticRoute[] {
    const { settings } = this.state;
    if (!settings?.address || !this.adapter) return out;
    const exitInterface = this.adapter.name;
    // Two halves are longer than any default route, so the old one can stay where it is.
    const networks = settings.routes?.filter((r) => !isV6(r.network)) ?? ['0.0.0.0', '128.0.0.0'].map((network) => ({ network, prefix: 1 }));
    return [...out, ...networks.map((r) => ({ ...r, exitInterface, ad: 0 }))];
  }

  routes6(): Ipv6StaticRoute[] {
    const { settings, server } = this.state;
    if (!this.connected || !settings || !this.adapter) return [];
    const { gateway } = this.pc.ipv6;
    const outside = isV6(server!) && gateway ? [{ network: server!, prefix: 128, nextHop: gateway, exitInterface: this.pc.nic.name, ad: 0 }] : [];
    if (!settings.address6) return outside;
    const networks = settings.routes?.filter((r) => isV6(r.network)) ?? ['::', '8000::'].map((network) => ({ network, prefix: 1 }));
    return [...outside, ...networks.map((r) => ({ ...r, exitInterface: this.adapter!.name, ad: 0 }))];
  }

  snapshot(): RemoteSettings | undefined {
    if (!this.profiles.size && !this.dial) return undefined;
    return {
      ...(this.profiles.size ? { vpn: [...this.profiles.values()].map((p) => ({ ...p })) } : {}),
      ...(this.state.status !== 'disconnected' && this.profiles.get(this.state.profile!)?.password ? { connected: this.state.profile } : {}),
      ...(this.dial ? { dial: { ...this.dial, ...(this.dialling ? { connected: true } : {}) } } : {}),
    };
  }

  /** Puts saved settings back; what was connected connects once the network runs. */
  restore(s: RemoteSettings): void {
    for (const p of s.vpn ?? []) this.saveProfile(p);
    if (s.dial) {
      const { connected, ...dial } = s.dial;
      this.dial = dial;
      if (connected) {
        this.dialling = true;
        this.line ??= this.hooks.addAdapter('ppp', 'Broadband Connection');
      }
    }
    const again = s.connected ? this.profiles.get(s.connected) : undefined;
    if (again) {
      this.secret = again.password;
      this.lastTry = -RETRY_MS;
      this.state = { status: 'reconnecting', profile: again.name, user: again.username, ...none() };
    }
  }

  saveProfile(p: VpnProfile): void {
    const name = String(p.name ?? '').trim();
    const server = String(p.server ?? '').trim().replace(/^\[|\]$/g, '');
    if (!name || name.length > 60) throw new Error('Give the VPN connection a name');
    if (!/^[\w.-]{1,253}$/.test(server) && !isValidIpv6(server)) throw new Error('Enter the address or name of the VPN server');
    if (p.type !== undefined && p.type !== 'ssl' && p.type !== 'ikev2') throw new Error('A VPN connection is of type ssl or ikev2');
    if (!this.profiles.has(name) && this.profiles.size >= 20) throw new Error('A PC keeps at most 20 VPN connections');
    this.profiles.set(name, { name, ...(p.type === 'ikev2' ? { type: p.type, ...(p.key ? { key: String(p.key) } : {}) } : {}), server, ...(p.certificate ? { certificate: String(p.certificate) } : {}), ...(p.trustAll ? { trustAll: true } : {}), ...(p.group ? { group: String(p.group) } : {}), ...(p.username ? { username: String(p.username) } : {}), ...(p.password ? { password: String(p.password) } : {}) });
  }

  removeProfile(name: string): void {
    if (this.state.profile === name && this.state.status !== 'disconnected') this.disconnect();
    this.profiles.delete(name);
  }
}
