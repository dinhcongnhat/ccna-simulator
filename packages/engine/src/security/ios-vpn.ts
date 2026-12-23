import { intToIp, ipToInt, type Ipv4Address } from '../core/addressing';
import type { IpPacket } from '../core/frames';
import type { Interface } from '../devices/device';
import { networkAddress } from '../core/addressing';
import { Vpn, type CryptoEntry, type Tunnel, type TunnelGroup, type VpnHost } from './vpn';

/** `crypto isakmp policy <n>`: phase 1 of IKEv1. */
export interface IsakmpPolicy {
  seq: number;
  encryption: string;
  integrity: string;
  auth: 'pre-share' | 'rsa-sig';
  group: number;
  lifetime: number;
}

export interface TransformSet {
  encryption: string;
  integrity: string;
  mode: 'tunnel' | 'transport';
}

/** `crypto ipsec profile <name>`, for tunnel interfaces. */
export interface IpsecProfile {
  transforms: string[];
  ikev2?: string;
  pfs?: number;
}

export interface Ikev2Proposal {
  encryption: string[];
  integrity: string[];
  group: number[];
}

export interface KeyringPeer {
  address?: Ipv4Address;
  prefix?: number;
  local?: string;
  remote?: string;
}

export interface Ikev2Profile {
  /** `match identity remote address`. */
  remotes: { address: Ipv4Address; prefix: number }[];
  local?: 'pre-share' | 'rsa-sig';
  remote?: 'pre-share' | 'rsa-sig';
  keyring?: string;
  trustpoint?: string;
  lifetime: number;
  dpd?: { interval: number; retry: number; mode: string };
}

/** What IOS offers when nobody made a proposal. */
export const DEFAULT_PROPOSAL: Ikev2Proposal = { encryption: ['aes-256', 'aes-192', 'aes'], integrity: ['sha512', 'sha384', 'sha256', 'sha'], group: [19, 14, 21, 5] };

export interface IosVpnHost extends VpnHost {
  interfaces(): Interface[];
  sourceOf(tunnel: Interface): Interface | undefined;
  /** The far ends of a protected tunnel. */
  farEnds(tunnel: Interface): { peer: Ipv4Address; active: boolean }[];
}

const TUNNEL_SEQ = 65_537;

/** IPsec as a router configures it: crypto maps on interfaces, and profiles that protect tunnels, with IKEv1 or IKEv2. */
export class IosVpn extends Vpn {
  readonly isakmp = new Map<number, IsakmpPolicy>();
  /** `no crypto isakmp enable`. */
  isakmpOff = false;
  /** `crypto isakmp key <key> address <peer>`, by address and prefix. */
  readonly keys: { key: string; address: Ipv4Address; prefix: number }[] = [];
  /** `crypto isakmp keepalive`. */
  keepalive?: { period: number; retries?: number };
  readonly transforms = new Map<string, TransformSet>();
  readonly profiles = new Map<string, IpsecProfile>();
  readonly v2proposals = new Map<string, Ikev2Proposal>();
  readonly v2policies = new Map<string, string[]>();
  readonly keyrings = new Map<string, Map<string, KeyringPeer>>();
  readonly v2profiles = new Map<string, Ikev2Profile>();
  /** `crypto ipsec security-association lifetime seconds`. */
  saLifetime = 3600;
  private readonly protectors = new Map<string, CryptoEntry>();
  /** Entries that start when there is traffic, not at once. */
  private readonly waiting = new WeakSet<CryptoEntry>();

  constructor(private readonly ios: IosVpnHost) {
    super(ios);
  }

  get active(): boolean {
    return this.maps.length > 0 || this.profiles.size > 0;
  }

  protected override nameOf(iface: Interface): string {
    return iface.name;
  }

  /** `tunnel protection`: an entry of its own for each tunnel. */
  private get guards(): CryptoEntry[] {
    const out: CryptoEntry[] = [];
    for (const i of this.ios.interfaces()) {
      const t = i.tunnel;
      const profile = t?.protection === undefined ? undefined : this.profiles.get(t.protection);
      if (!t || !profile || !i.adminUp) continue;
      const ends = this.ios.farEnds(i);
      for (const { peer, active } of ends) {
        const id = `${i.name}|${peer}`;
        let e = this.protectors.get(id);
        if (!e) this.protectors.set(id, (e = { map: `${i.name}-head-0`, seq: TUNNEL_SEQ, peers: [peer], proposals: [], turn: 0, failed: 0, tunnel: i.name }));
        Object.assign(e, { proposals: profile.transforms, ikev2: profile.ikev2, pfs: profile.pfs });
        if (active) this.waiting.delete(e);
        else this.waiting.add(e);
        out.push(e);
      }
      for (const id of this.protectors.keys()) if (id.startsWith(`${i.name}|`) && !ends.some((x) => id === `${i.name}|${x.peer}`)) this.protectors.delete(id);
    }
    return out;
  }

  protected override get all(): CryptoEntry[] {
    return [...this.maps, ...this.guards];
  }

  /** Every entry, for the `show` commands. */
  get entries(): CryptoEntry[] {
    return this.all;
  }

  protected override entriesOn(name: string): CryptoEntry[] {
    const map = this.ios.interfaceNamed(name)?.cryptoMap;
    return [...(map === undefined ? [] : this.maps.filter((e) => e.map === map)), ...this.guards];
  }

  entryAt(t: Tunnel): CryptoEntry | undefined {
    return this.entryOf(t);
  }

  tunnelOf(e: CryptoEntry): Interface | undefined {
    return e.tunnel === undefined ? undefined : this.ios.interfaceNamed(e.tunnel);
  }

  /** The entry a peer belongs to. */
  entryTo(peer: Ipv4Address): CryptoEntry | undefined {
    const t = this.tunnels.get(peer);
    return t && this.entryOf(t);
  }

  protected override home(e: CryptoEntry, name: string): string {
    const i = this.tunnelOf(e);
    return (i && this.ios.sourceOf(i)?.name) ?? name;
  }

  /** `crypto map <map> local-address <interface>`: the address of the tunnel ends, such as a loopback both lines lead to. */
  readonly localInterfaces = new Map<string, string>();

  /** The interface to start from: the tunnel's source, or the one the crypto map is on. */
  start(e: CryptoEntry, egress: Interface): void {
    this.initiate(e, this.home(e, egress.name));
  }

  protected override localAddress(e: CryptoEntry | undefined, iface: Interface, peer: Ipv4Address): Ipv4Address | undefined {
    const i = e && this.tunnelOf(e);
    return i ? this.ios.sourceOf(i)?.ip?.address : super.localAddress(e, iface, peer);
  }

  protected override listens(): boolean {
    return true;
  }

  override version(e: CryptoEntry): 1 | 2 {
    return e.ikev2 === undefined ? 1 : 2;
  }

  protected override probes(t: Tunnel): boolean {
    const e = this.entryOf(t);
    return e?.ikev2 === undefined ? this.keepalive !== undefined : this.v2profiles.get(e.ikev2)?.dpd !== undefined;
  }

  override match(egress: Interface, p: IpPacket): CryptoEntry | undefined {
    if (p.kind === 'esp') return undefined;
    return this.entriesOn(egress.name).find((e) => e.peers.length > 0 && (e.tunnel === undefined || this.tunnelOf(e)?.tunnel?.mode !== 'ipsec') && this.ios.protects(e, p));
  }

  /** `crypto map`: a packet that should have come sealed, and did not. */
  expected(ingress: Interface, p: IpPacket): CryptoEntry | undefined {
    if (ingress.cryptoMap === undefined) return undefined;
    const back = { ...p, src: p.dst, dst: p.src, ...('srcPort' in p ? { srcPort: p.dstPort, dstPort: p.srcPort } : {}) } as IpPacket;
    return this.maps.find((e) => e.map === ingress.cryptoMap && e.peers.length > 0 && this.ios.protects(e, back));
  }

  // ---- what is offered, and how each side shows who it is

  protected override ikeOffers(e?: CryptoEntry): string[] {
    if (e?.ikev2 === undefined) {
      const auth = e && this.methodFor(this.peerOf(e) ?? '');
      return [...this.isakmp.values()].filter((p) => p.auth === auth).sort((a, b) => a.seq - b.seq).map((p) => `${p.encryption}/${p.integrity}/group ${p.group}`);
    }
    const names = [...this.v2policies.values()].flat();
    const list = names.length ? names.flatMap((n) => this.v2proposals.get(n) ?? []) : [DEFAULT_PROPOSAL];
    return list.flatMap((p) => p.encryption.flatMap((c) => p.integrity.flatMap((h) => p.group.map((g) => `${c}/${h}/group ${g}`))));
  }

  protected override espOffers(e: CryptoEntry): string[] {
    return e.proposals.flatMap((n) => {
      const t = this.transforms.get(n);
      return t ? [`${t.encryption}/${t.integrity}${t.mode === 'transport' && e.tunnel !== undefined && this.tunnelOf(e)?.tunnel?.mode !== 'ipsec' ? '/transport' : ''}`] : [];
    });
  }

  private keyFor(peer: Ipv4Address): string | undefined {
    return this.keys.filter((k) => networkAddress(peer, k.prefix) === networkAddress(k.address, k.prefix)).sort((a, b) => b.prefix - a.prefix)[0]?.key;
  }

  /** IKEv1: the key for this peer when there is one and a policy wants it, else our certificate. */
  private methodFor(peer: Ipv4Address): IsakmpPolicy['auth'] {
    const list = [...this.isakmp.values()];
    return list.some((p) => p.auth === 'pre-share') && (this.keyFor(peer) !== undefined || !list.some((p) => p.auth === 'rsa-sig')) ? 'pre-share' : 'rsa-sig';
  }

  private trustpoint(): string | undefined {
    return [...this.ios.pki.trustpoints.values()].find((p) => this.ios.pki.chainOf(p).length)?.name;
  }

  protected override groupFor(peer: Ipv4Address): TunnelGroup | undefined {
    const e = this.all.find((x) => x.peers.includes(peer));
    if (!e) return undefined;
    if (e.ikev2 === undefined) {
      if (this.methodFor(peer) === 'rsa-sig') return { peer, trustpoint: this.trustpoint(), certificate: true };
      const key = this.keyFor(peer);
      return { peer, key, remoteKey: key };
    }
    const profile = this.v2profiles.get(e.ikev2);
    if (!profile?.remotes.some((r) => networkAddress(peer, r.prefix) === networkAddress(r.address, r.prefix))) return undefined;
    const ring = [...(this.keyrings.get(profile.keyring ?? '')?.values() ?? [])].filter((k) => k.address !== undefined && networkAddress(peer, k.prefix ?? 32) === networkAddress(k.address, k.prefix ?? 32)).sort((a, b) => (b.prefix ?? 32) - (a.prefix ?? 32))[0];
    return {
      peer,
      ...(profile.local === 'rsa-sig' ? { trustpoint: profile.trustpoint ?? this.trustpoint() } : profile.local ? { key: ring?.local } : {}),
      ...(profile.remote === 'rsa-sig' ? { certificate: true } : profile.remote ? { remoteKey: ring?.remote } : {}),
    };
  }

  protected override unready(peer: Ipv4Address): string | undefined {
    const e = this.all.find((x) => x.peers.includes(peer));
    const g = this.groupFor(peer);
    if (e?.ikev2 !== undefined) {
      const p = this.v2profiles.get(e.ikev2);
      if (!p) return `crypto ikev2 profile ${e.ikev2} does not exist`;
      if (!g) return `crypto ikev2 profile ${e.ikev2} does not match ${peer}`;
      if (!p.local || !p.remote) return `crypto ikev2 profile ${e.ikev2} has no authentication method`;
      if (!g.key && !g.trustpoint) return p.local === 'rsa-sig' ? 'no certificate to show' : `no pre-shared key for ${peer} in keyring ${p.keyring ?? '(none)'}`;
      if (!g.certificate && !g.remoteKey) return `no pre-shared key for ${peer} in keyring ${p.keyring ?? '(none)'}`;
      return undefined;
    }
    if (g?.certificate) return g.trustpoint ? undefined : 'no certificate to show';
    return g?.key ? undefined : `no pre-shared key for ${peer}`;
  }

  protected override lacking(e: CryptoEntry, peer: Ipv4Address): string | undefined {
    if (e.ikev2 === undefined && this.isakmpOff) return 'ISAKMP is disabled';
    if (e.ikev2 === undefined && !this.isakmp.size) return 'no crypto isakmp policy';
    return this.unready(peer) ?? (!this.ikeOffers(e).length ? 'no policy with that authentication method' : !this.espOffers(e).length ? 'no transform set' : undefined);
  }

  override lifetime(t: Tunnel): number {
    const e = this.entryOf(t);
    if (e?.ikev2 !== undefined) return this.v2profiles.get(e.ikev2)?.lifetime ?? 86_400;
    return [...this.isakmp.values()].find((p) => `${p.encryption}/${p.integrity}/group ${p.group}` === t.ike)?.lifetime ?? 86_400;
  }

  /** Protected tunnels are kept up; a crypto map waits for traffic. */
  override tick(): void {
    super.tick();
    for (const e of this.guards) {
      const source = this.tunnelOf(e) && this.ios.sourceOf(this.tunnelOf(e)!);
      if (!this.waiting.has(e) && source?.isUp && this.tunnels.get(e.peers[0]!)?.state !== 'up') this.initiate(e, source.name);
    }
  }

  // ---------------------------------------------------------------- running-config

  override config(): string[] {
    const out: string[] = [];
    const block = (lines: string[]) => out.push(...lines, '!');
    for (const [n, p] of this.v2proposals) block([`crypto ikev2 proposal ${n}`, ...(p.encryption.length ? [` encryption ${p.encryption.map(cbc).join(' ')}`] : []), ...(p.integrity.length ? [` integrity ${p.integrity.map((h) => (h === 'sha' ? 'sha1' : h)).join(' ')}`] : []), ...(p.group.length ? [` group ${p.group.join(' ')}`] : [])]);
    for (const [n, list] of this.v2policies) block([`crypto ikev2 policy ${n}`, ...list.map((p) => ` proposal ${p}`)]);
    for (const [n, peers] of this.keyrings) block([`crypto ikev2 keyring ${n}`, ...[...peers].flatMap(([name, k]) => [` peer ${name}`, ...(k.address ? [`  address ${k.address}${k.prefix !== undefined && k.prefix !== 32 ? ` ${maskText(k.prefix)}` : ''}`] : []), ...(k.local !== undefined && k.local === k.remote ? [`  pre-shared-key ${k.local}`] : [...(k.local !== undefined ? [`  pre-shared-key local ${k.local}`] : []), ...(k.remote !== undefined ? [`  pre-shared-key remote ${k.remote}`] : [])]), ' !'])]);
    for (const [n, p] of this.v2profiles) block([`crypto ikev2 profile ${n}`, ...p.remotes.map((r) => ` match identity remote address ${r.address} ${maskText(r.prefix)}`), ...(p.remote ? [` authentication remote ${p.remote}`] : []), ...(p.local ? [` authentication local ${p.local}`] : []), ...(p.keyring ? [` keyring local ${p.keyring}`] : []), ...(p.trustpoint ? [` pki trustpoint ${p.trustpoint}`] : []), ...(p.lifetime !== 86_400 ? [` lifetime ${p.lifetime}`] : []), ...(p.dpd ? [` dpd ${p.dpd.interval} ${p.dpd.retry} ${p.dpd.mode}`] : [])]);
    if (this.isakmpOff) out.push('no crypto isakmp enable');
    for (const p of [...this.isakmp.values()].sort((a, b) => a.seq - b.seq)) block([`crypto isakmp policy ${p.seq}`, ` encryption ${encText(p.encryption)}`, ` hash ${p.integrity}`, ` authentication ${p.auth}`, ` group ${p.group}`, ...(p.lifetime !== 86_400 ? [` lifetime ${p.lifetime}`] : [])]);
    for (const k of this.keys) out.push(`crypto isakmp key ${k.key} address ${k.address}${k.prefix !== 32 ? ` ${maskText(k.prefix)}` : ''}`);
    if (this.keepalive) out.push(`crypto isakmp keepalive ${this.keepalive.period}${this.keepalive.retries !== undefined ? ` ${this.keepalive.retries}` : ''}`);
    if (this.saLifetime !== 3600) out.push(`crypto ipsec security-association lifetime seconds ${this.saLifetime}`);
    for (const [n, t] of this.transforms) block([`crypto ipsec transform-set ${n} ${transformText(t)}`, ` mode ${t.mode}`]);
    for (const [n, p] of this.profiles) block([`crypto ipsec profile ${n}`, ...(p.transforms.length ? [` set transform-set ${p.transforms.join(' ')}`] : []), ...(p.pfs !== undefined ? [` set pfs group${p.pfs}`] : []), ...(p.ikev2 !== undefined ? [` set ikev2-profile ${p.ikev2}`] : [])]);
    for (const [m, i] of this.localInterfaces) out.push(`crypto map ${m} local-address ${i}`);
    for (const e of this.maps) block([`crypto map ${e.map} ${e.seq} ipsec-isakmp`, ...e.peers.map((p) => ` set peer ${p}`), ...(e.proposals.length ? [` set transform-set ${e.proposals.join(' ')}`] : []), ...(e.pfs !== undefined ? [` set pfs group${e.pfs}`] : []), ...(e.ikev2 !== undefined ? [` set ikev2-profile ${e.ikev2}`] : []), ...(e.acl !== undefined ? [` match address ${e.acl}`] : [])]);
    return out;
  }
}

const maskText = (prefix: number): string => intToIp(prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0);
const cbc = (c: string): string => (c === 'aes' ? 'aes-cbc-128' : c.startsWith('aes-') ? c.replace('aes-', 'aes-cbc-') : c);
/** `aes-256` as IKEv1 writes it: `aes 256`. */
export const encText = (c: string): string => c.replace('aes-', 'aes ');
export const transformText = (t: Pick<TransformSet, 'encryption' | 'integrity'>): string => `esp-${encText(t.encryption)} esp-${t.integrity}-hmac`;
export const rangeOf = (address: Ipv4Address, wildcard: Ipv4Address): [bigint, bigint] => {
  const w = ipToInt(wildcard);
  return [BigInt((ipToInt(address) & ~w) >>> 0), BigInt((ipToInt(address) | w) >>> 0)];
};
