import type { Ipv4Address } from '../core/addressing';
import type { IpPacket } from '../core/frames';
import type { Interface } from '../devices/device';
import { transformText, type IsakmpPolicy, type TransformSet } from './ios-vpn';
import { Vpn, type CryptoEntry, type Tunnel, type TunnelGroup, type VpnHost } from './vpn';

/** `crypto ipsec profile <name>` on a firewall: what protects a tunnel interface. */
export interface FwIpsecProfile {
  proposals: string[];
  v1: string[];
  pfs?: number;
  saLifetime?: number;
  trustpoint?: string;
  /** `responder-only`: wait for the other side to start. */
  responder?: boolean;
}

export interface FwVpnHost extends VpnHost {
  interfaces(): Interface[];
  sourceOf(tunnel: Interface): Interface | undefined;
  /** What the group policy of a tunnel group says: which protocols, and minutes without traffic. */
  policy(name: string): { protocols?: readonly string[]; idle?: number } | undefined;
}

const VTI_SEQ = 65_280;
const suite = (p: IsakmpPolicy): string => `${p.encryption}/${p.integrity}/group ${p.group}`;

/** What a firewall adds to site-to-site IPsec: IKEv1 beside IKEv2, and tunnel interfaces. */
export class FwVpn extends Vpn {
  readonly v1policies = new Map<number, IsakmpPolicy>();
  /** `crypto ikev1 enable <nameif>`. */
  readonly v1enabled = new Set<string>();
  readonly transforms = new Map<string, TransformSet>();
  readonly profiles = new Map<string, FwIpsecProfile>();
  /** `crypto ipsec security-association lifetime seconds`. */
  saLifetime = 28_800;
  private readonly made = new Map<string, CryptoEntry>();

  constructor(private readonly fw: FwVpnHost) {
    super(fw);
  }

  override get configured(): boolean {
    return super.configured || this.v1enabled.size > 0 || this.profiles.size > 0;
  }

  /** An entry of its own for each tunnel interface with protection. */
  private get guards(): CryptoEntry[] {
    const out: CryptoEntry[] = [];
    for (const i of this.fw.interfaces()) {
      const t = i.tunnel;
      const profile = t?.protection === undefined ? undefined : this.profiles.get(t.protection);
      if (!t?.destination || !profile || !i.adminUp) continue;
      const n = /\d+$/.exec(i.name)![0];
      let e = this.made.get(i.name);
      if (!e) this.made.set(i.name, (e = { map: `__vti-crypto-map-Tunnel${n}-0-${n}`, seq: VTI_SEQ, peers: [], proposals: [], turn: 0, failed: 0, tunnel: i.name }));
      Object.assign(e, { peers: [t.destination], proposals: profile.proposals, v1: profile.v1, pfs: profile.pfs, saLifetime: profile.saLifetime, trustpoint: profile.trustpoint, direction: profile.responder ? 'answer-only' : undefined });
      out.push(e);
    }
    return out;
  }

  /** Every entry, tunnel interfaces included, for the `show` commands. */
  get entries(): CryptoEntry[] {
    return this.all;
  }

  protected override get all(): CryptoEntry[] {
    return [...this.maps, ...this.guards];
  }

  protected override entriesOn(name: string): CryptoEntry[] {
    return [...super.entriesOn(name), ...this.guards.filter((e) => this.fw.sourceOf(this.tunnelOf(e)!)?.nameif === name)];
  }

  tunnelOf(e: CryptoEntry): Interface | undefined {
    return e.tunnel === undefined ? undefined : this.fw.interfaces().find((i) => i.name === e.tunnel);
  }

  /** The entry behind a tunnel interface. */
  guardOf(i: Interface): CryptoEntry | undefined {
    return this.guards.find((e) => e.tunnel === i.name);
  }

  entryAt(t: Tunnel): CryptoEntry | undefined {
    return this.entryOf(t);
  }

  /** Only crypto maps look at what leaves an interface: a tunnel interface has routes. */
  override match(egress: Interface, p: IpPacket): CryptoEntry | undefined {
    if (p.kind === 'esp') return undefined;
    return super.entriesOn(this.nameOf(egress)).find((e) => e.peers.length > 0 && this.fw.protects(e, p));
  }

  /** The entry to start for a peer behind an interface. */
  entryFor(peer: Ipv4Address, nameif: string): CryptoEntry | undefined {
    return this.entriesOn(nameif).find((e) => e.peers.includes(peer));
  }

  protected override listens(name: string, v: 1 | 2 = 2): boolean {
    return (v === 1 ? this.v1enabled : this.enabled).has(name);
  }

  /** With transform sets and proposals both, IKEv2 goes first and IKEv1 when that fails. */
  protected override version(e: CryptoEntry): 1 | 2 {
    const one = !!e.v1?.length;
    if (one && e.proposals.length) return e.second ? 1 : 2;
    return one ? 1 : 2;
  }

  protected override speaks(e: CryptoEntry, v: 1 | 2): boolean {
    return e.direction !== 'originate-only' && (v === 1 ? !!e.v1?.length : e.proposals.length > 0 || !e.v1?.length);
  }

  protected override fallback(e: CryptoEntry, t: Tunnel): boolean {
    if (!e.v1?.length || !e.proposals.length) return false;
    e.second = t.v === 2 || (t.v === undefined && !e.second);
    if (!e.second) return false;
    t.tried = -Infinity;
    return true;
  }

  protected override groupFor(peer: Ipv4Address, v?: 1 | 2): TunnelGroup | undefined {
    const g = super.groupFor(peer);
    if (v !== 1 || !g) return g;
    const trustpoint = g.v1trustpoint ?? (g.v1key === undefined ? this.all.find((e) => e.peers.includes(peer))?.trustpoint : undefined);
    return trustpoint ? { ...g, key: undefined, remoteKey: undefined, trustpoint, certificate: true } : { ...g, key: g.v1key, remoteKey: g.v1key, trustpoint: undefined, certificate: undefined };
  }

  protected override ikeOffers(e?: CryptoEntry, v?: 1 | 2): string[] {
    if (v !== 1) return super.ikeOffers(e, v);
    const auth = this.groupFor((e && this.peerOf(e)) ?? '', 1)?.trustpoint ? 'rsa-sig' : 'pre-share';
    return [...this.v1policies.values()].filter((p) => p.auth === auth).sort((a, b) => a.seq - b.seq).map(suite);
  }

  protected override espOffers(e: CryptoEntry, v?: 1 | 2): string[] {
    if (v !== 1) return super.espOffers(e, v);
    return (e.v1 ?? []).flatMap((n) => {
      const t = this.transforms.get(n);
      return t ? [`${t.encryption}/${t.integrity}`] : [];
    });
  }

  protected override unready(peer: Ipv4Address, v?: 1 | 2): string | undefined {
    const policy = this.groups.get(peer)?.policy;
    const allowed = policy === undefined ? undefined : this.fw.policy(policy)?.protocols;
    if (v !== undefined && allowed && !allowed.includes(v === 1 ? 'ikev1' : 'ikev2')) return `group policy ${policy} does not allow ${v === 1 ? 'ikev1' : 'ikev2'}`;
    return super.unready(peer, v);
  }

  protected override lacking(e: CryptoEntry, peer: Ipv4Address, iface: string): string | undefined {
    if (e.direction === 'answer-only') return 'this side only answers (connection-type answer-only)';
    if (this.version(e) === 2) return super.lacking(e, peer, iface);
    if (!this.v1enabled.has(iface)) return `crypto ikev1 is not enabled on ${iface}`;
    if (!this.v1policies.size) return 'no crypto ikev1 policy';
    return this.unready(peer, 1) ?? (!this.ikeOffers(e, 1).length ? 'no crypto ikev1 policy with that authentication method' : !this.espOffers(e, 1).length ? 'no transform set' : undefined);
  }

  protected override probes(t: Tunnel): boolean {
    return this.groups.get(t.peer)?.keepalive !== 'disable';
  }

  override lifetime(t: Tunnel): number {
    return t.v === 1 ? ([...this.v1policies.values()].find((p) => suite(p) === t.ike)?.lifetime ?? 86_400) : super.lifetime(t);
  }

  /** Seconds the keys of the traffic last before they are made anew. */
  childLifetime(t: Tunnel): number {
    return this.entryOf(t)?.saLifetime ?? this.saLifetime;
  }

  /** Tunnel interfaces are kept up; a crypto map waits for traffic. */
  override tick(): void {
    super.tick();
    for (const e of this.guards) {
      const source = this.fw.sourceOf(this.tunnelOf(e)!);
      if (source?.isUp && source.nameif && e.direction !== 'answer-only' && this.tunnels.get(e.peers[0]!)?.state !== 'up') this.initiate(e, source.nameif);
    }
    for (const t of this.tunnels.values()) {
      const name = this.groups.get(t.peer)?.policy;
      const idle = name === undefined || this.entryOf(t)?.tunnel ? undefined : this.fw.policy(name)?.idle;
      if (t.state === 'up' && idle !== undefined && this.host.now() - (t.last ?? 0) >= idle * 60_000) this.drop(t.peer, 'Idle Timeout');
    }
  }

  /** What tunnel groups say about group policies, written after those. */
  policyConfig(): string[] {
    return [...this.groups.values()].flatMap((g) => {
      const lines = [...(g.policy ? [` default-group-policy ${g.policy}`] : []), ...[...(g.extras ?? [])].filter(([k]) => k.startsWith('general ')).map(([, l]) => ` ${l}`)];
      return lines.length ? [`tunnel-group ${g.peer} general-attributes`, ...lines] : [];
    });
  }

  override config(): string[] {
    const out = [...this.transforms].map(([n, t]) => `crypto ipsec ikev1 transform-set ${n} ${transformText(t).replace(/esp-aes (\d)/, 'esp-aes-$1')}`);
    const base = super.config();
    // Proposals first, then the profiles that name them.
    const k = base.findIndex((l) => !/^crypto ipsec ikev2|^ protocol/.test(l));
    const profiles = [...this.profiles].flatMap(([n, p]) => [
      `crypto ipsec profile ${n}`,
      ...(p.v1.length ? [` set ikev1 transform-set ${p.v1.join(' ')}`] : []),
      ...(p.proposals.length ? [` set ikev2 ipsec-proposal ${p.proposals.join(' ')}`] : []),
      ...(p.pfs !== undefined ? [` set pfs group${p.pfs}`] : []),
      ...(p.saLifetime !== undefined ? [` set security-association lifetime seconds ${p.saLifetime}`] : []),
      ...(p.trustpoint ? [` set trustpoint ${p.trustpoint}`] : []),
      ...(p.responder ? [' responder-only'] : []),
    ]);
    const at = k < 0 ? base.length : k;
    out.push(...base.slice(0, at), ...profiles);
    if (this.saLifetime !== 28_800) out.push(`crypto ipsec security-association lifetime seconds ${this.saLifetime}`);
    out.push(...base.slice(at));
    for (const p of [...this.v1policies.values()].sort((a, b) => a.seq - b.seq)) out.push(`crypto ikev1 policy ${p.seq}`, ` authentication ${p.auth}`, ` encryption ${p.encryption}`, ` hash ${p.integrity}`, ` group ${p.group}`, ` lifetime ${p.lifetime}`);
    for (const i of this.v1enabled) out.push(`crypto ikev1 enable ${i}`);
    return out;
  }
}
