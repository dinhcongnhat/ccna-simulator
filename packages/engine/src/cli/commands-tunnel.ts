import { displayIfName, shortName, type Interface } from '../devices/device';
import { isValidIp, maskToPrefix, prefixToMask } from '../core/addressing';
import { Firewall } from '../devices/firewall';
import { Router } from '../devices/router';
import { formatAclEntry } from '../services/acl';
import { DEFAULT_PROPOSAL, transformText, type IosVpn, type Ikev2Profile, type IsakmpPolicy, type KeyringPeer } from '../security/ios-vpn';
import { DH_GROUPS, type CryptoEntry, type Tunnel } from '../security/vpn';
import { nhrpConfig } from './commands-dmvpn';
import type { TunnelConfig } from '../services/tunnels';
import { CONFIG_MODES, EXEC, IF_MODES, INVALID, NoSuchCommand, iface, int, ip, requireRouter, wrong, type Command, type Mode, type Session, requireIos } from './common';

/** Tunnel interfaces, and IPsec as routers configure it: crypto maps and tunnel protection, with IKEv1 or IKEv2. */

const POLICY: Mode[] = ['config-isakmp'];
const MAP: Mode[] = ['config-crypto-map'];
const PROFILE: Mode[] = ['ipsec-profile'];
const TRANSFORM: Mode[] = ['cfg-crypto-trans'];
const PROPOSAL: Mode[] = ['config-ikev2-proposal'];
const V2POLICY: Mode[] = ['config-ikev2-policy'];
const RING: Mode[] = ['config-ikev2-keyring', 'config-ikev2-keyring-peer'];
const PEER: Mode[] = ['config-ikev2-keyring-peer'];
const V2PROFILE: Mode[] = ['config-ikev2-profile'];

function box(s: Session): Router {
  const d = requireRouter(s);
  if (d instanceof Firewall) throw new NoSuchCommand();
  return d;
}
const vpn = (s: Session): IosVpn => box(s).ipsec;
const words = (t: string | undefined): string[] => (t ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
const must = <T>(x: T | undefined): T => {
  if (x === undefined) throw new Error(INVALID);
  return x;
};

function tunnel(s: Session): TunnelConfig {
  box(s);
  const t = iface(s).tunnel;
  if (!t) throw new Error(INVALID);
  return t;
}

/** `aes`, `aes 256`, `3des`; and `aes-cbc-256` for IKEv2. */
function cipher(text: string | undefined): string {
  const w = words(text).join(' ').replace(/^aes-cbc-/, 'aes ');
  const found = ({ aes: 'aes', 'aes 128': 'aes', 'aes 192': 'aes-192', 'aes 256': 'aes-256', '3des': '3des' } as Record<string, string>)[w];
  if (!found) throw wrong(text?.trim().split(/\s+/)[0]);
  return found;
}
function hash(text: string | undefined): string {
  const w = (text ?? '').toLowerCase().replace(/^sha1$/, 'sha');
  if (!['sha', 'sha256', 'sha384', 'sha512'].includes(w)) throw wrong(text);
  return w;
}
function group(text: string | undefined): number {
  const n = Number(text);
  if (!(DH_GROUPS as readonly number[]).includes(n)) throw wrong(text);
  return n;
}

function transform(text: string): { encryption: string; integrity: string } {
  const w = words(text);
  let encryption: string | undefined;
  let integrity: string | undefined;
  for (let k = 0; k < w.length; k++) {
    if (w[k] === 'esp-aes') encryption = cipher(/^(128|192|256)$/.test(w[k + 1] ?? '') ? `aes ${w[++k]}` : 'aes');
    else if (w[k] === 'esp-3des') encryption = '3des';
    else if (/^esp-sha(256|384|512)?-hmac$/.test(w[k]!)) integrity = w[k]!.slice(4, -5);
    else throw wrong(w[k]);
  }
  if (!encryption || !integrity) throw new Error('Give an encryption and an integrity transform, as in: esp-aes 256 esp-sha256-hmac');
  return { encryption, integrity };
}

const entry = (s: Session): CryptoEntry => {
  const [map, seq] = (s.currentName ?? '').split(' ');
  return must(vpn(s).maps.find((e) => e.map === map && e.seq === Number(seq)));
};
/** What a crypto map entry and an IPsec profile have in common. */
const settings = (s: Session): { transforms(list: string[]): void; target: { ikev2?: string; pfs?: number } } => {
  if (s.mode === 'ipsec-profile') {
    const p = must(vpn(s).profiles.get(s.currentName ?? ''));
    return { transforms: (l) => void (p.transforms = l), target: p };
  }
  const e = entry(s);
  return { transforms: (l) => void (e.proposals = l), target: e };
};
const policy = (s: Session): IsakmpPolicy => must(vpn(s).isakmp.get(Number(s.currentName)));
const proposal = (s: Session) => must(vpn(s).v2proposals.get(s.currentName ?? ''));
const profile = (s: Session): Ikev2Profile => must(vpn(s).v2profiles.get(s.currentName ?? ''));
const ringPeer = (s: Session): KeyringPeer => {
  const [ring, peer] = (s.currentName ?? '').split('\n');
  return must(vpn(s).keyrings.get(ring!)?.get(peer ?? ''));
};
const prefixOf = (mask: string | undefined): number => {
  try {
    return maskToPrefix(ip(mask));
  } catch {
    throw wrong(mask);
  }
};
const enter = (s: Session, mode: Mode, name: string): void => {
  s.mode = mode;
  s.currentName = name;
};
const secret = (w: string): string => w.trim().replace(/^0\s+/, '');

export const TUNNEL_COMMANDS: Command[] = [
  // ---- the interface
  { syntax: 'tunnel source <source...>', modes: IF_MODES, help: 'Interface or address the tunnel starts at', run: (s, [x]) => {
    const t = tunnel(s);
    const i = box(s).findIface(x!);
    if (i && i === iface(s)) throw new Error('A tunnel cannot be its own source');
    if (!i && !isValidIp(x!) && !/^[a-z-]+\s*\d[\d/.]*$/i.test(x!)) throw wrong(x);
    t.source = i?.name ?? (isValidIp(x!) ? x : displayIfName(x!));
  } },
  { syntax: 'no tunnel source', modes: IF_MODES, help: 'No source', run: (s) => void delete tunnel(s).source },
  { syntax: 'tunnel destination <ip>', modes: IF_MODES, help: 'Address of the far end', run: (s, [a]) => {
    if (tunnel(s).multipoint) throw new Error('Tunnel destination cannot be configured with multipoint GRE');
    tunnel(s).destination = ip(a);
  } },
  { syntax: 'no tunnel destination', modes: IF_MODES, help: 'No destination', run: (s) => void delete tunnel(s).destination },
  { syntax: 'tunnel mode gre ip', modes: IF_MODES, help: 'GRE over IPv4 (default): carries IPv4, IPv6 and routing protocols', run: (s) => void Object.assign(tunnel(s), { mode: 'gre', six: undefined, multipoint: undefined }) },
  { syntax: 'tunnel mode ipip', modes: IF_MODES, help: 'IPv4 right inside IPv4', run: (s) => void Object.assign(tunnel(s), { mode: 'ipip', six: undefined, multipoint: undefined }) },
  { syntax: 'tunnel mode ipsec ipv4', modes: IF_MODES, help: 'IPsec without GRE (a virtual tunnel interface)', run: (s) => void Object.assign(tunnel(s), { mode: 'ipsec', multipoint: undefined }) },
  { syntax: 'no tunnel mode', modes: IF_MODES, help: 'Back to GRE', run: (s) => void Object.assign(tunnel(s), { mode: 'gre', six: undefined, multipoint: undefined }) },
  { syntax: 'tunnel key <0-4294967295>', modes: IF_MODES, help: 'Tells tunnels between the same two addresses apart; the same at both ends', run: (s, [n]) => void (tunnel(s).key = int(n, 0, 4_294_967_295)) },
  { syntax: 'no tunnel key', modes: IF_MODES, help: 'No key', run: (s) => void delete tunnel(s).key },
  { syntax: 'tunnel vrf <vrf>', modes: IF_MODES, help: 'VRF the packets outside the tunnel travel in', run: (s, [v]) => {
    if (!box(s).vrfs.has(v!)) throw new Error(`VRF ${v} does not exist or is not configured`);
    tunnel(s).vrf = v;
  } },
  { syntax: 'no tunnel vrf', modes: IF_MODES, help: 'The global routing table', run: (s) => void delete tunnel(s).vrf },
  { syntax: 'tunnel protection ipsec profile <profile>', modes: IF_MODES, help: 'Encrypt the tunnel', run: (s, [n]) => {
    if (!vpn(s).profiles.has(n!)) throw new Error(`ipsec profile ${n} does not exist`);
    tunnel(s).protection = n;
  } },
  ...['no tunnel protection', 'no tunnel protection ipsec profile <profile>'].map((syntax): Command => ({ syntax, modes: IF_MODES, help: 'No encryption', run: (s) => void delete tunnel(s).protection })),
  ...['keepalive', 'keepalive <1-32767>', 'keepalive <1-32767> <1-255>'].map((syntax): Command => ({ syntax, modes: IF_MODES, help: 'Take a GRE tunnel down when the far end does not answer', run: (s, [p, n]) => {
    const i = iface(s);
    if (!i.tunnel) return void requireIos(s).kept.set(`interface ${i.name}`, 'keepalive', `keepalive${p === undefined ? '' : ` ${int(p, 1, 32_767)}`}`);
    tunnel(s).keepalive = { period: p === undefined ? 10 : int(p, 1, 32_767), retries: n === undefined ? 3 : int(n, 1, 255) };
  } })),
  { syntax: 'no keepalive', modes: IF_MODES, help: 'No keepalives', run: (s) => {
    const i = iface(s);
    if (i.tunnel) delete i.tunnel.keepalive;
    else requireIos(s).kept.set(`interface ${i.name}`, 'keepalive', 'no keepalive');
  } },

  // ---- IKEv1
  { syntax: 'crypto isakmp enable', modes: ['config'], help: 'Turn on ISAKMP (default)', run: (s) => void (vpn(s).isakmpOff = false) },
  { syntax: 'no crypto isakmp enable', modes: ['config'], help: 'Turn off ISAKMP', run: (s) => void (vpn(s).isakmpOff = true) },
  { syntax: 'crypto isakmp policy <1-10000>', modes: CONFIG_MODES, help: 'Phase 1 policy; the lowest number is tried first', run: (s, [n]) => {
    const seq = int(n, 1, 10_000);
    const { isakmp } = vpn(s);
    if (!isakmp.has(seq)) isakmp.set(seq, { seq, encryption: 'aes', integrity: 'sha', auth: 'rsa-sig', group: 14, lifetime: 86_400 });
    enter(s, 'config-isakmp', String(seq));
  } },
  { syntax: 'no crypto isakmp policy <1-10000>', modes: ['config'], help: 'Remove the policy', run: (s, [n]) => void vpn(s).isakmp.delete(int(n, 1, 10_000)) },
  { syntax: 'encryption <algorithm...>', modes: POLICY, help: 'aes [128 | 192 | 256] or 3des', choices: ['aes', '3des'], run: (s, [w]) => void (policy(s).encryption = cipher(w)) },
  { syntax: 'hash <algorithm>', modes: POLICY, help: 'sha | sha256 | sha384 | sha512', choices: ['sha', 'sha256', 'sha384', 'sha512'], run: (s, [w]) => void (policy(s).integrity = hash(w)) },
  { syntax: 'authentication pre-share', modes: POLICY, help: 'A key both sides know', run: (s) => void (policy(s).auth = 'pre-share') },
  { syntax: 'authentication rsa-sig', modes: POLICY, help: 'Certificates (default)', run: (s) => void (policy(s).auth = 'rsa-sig') },
  { syntax: 'group <number>', modes: POLICY, help: `Diffie-Hellman group: ${DH_GROUPS.join(', ')}`, choices: DH_GROUPS.map(String), run: (s, [n]) => void (policy(s).group = group(n)) },
  { syntax: 'lifetime <60-86400>', modes: POLICY, help: 'Seconds', run: (s, [n]) => void (policy(s).lifetime = int(n, 60, 86_400)) },
  { syntax: 'no lifetime', modes: POLICY, help: 'One day', run: (s) => void (policy(s).lifetime = 86_400) },
  ...['crypto isakmp key <key> address <ip>', 'crypto isakmp key <key> address <ip> <mask>', 'crypto isakmp key 0 <key> address <ip>', 'crypto isakmp key 0 <key> address <ip> <mask>'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'Pre-shared key for a peer (0.0.0.0 0.0.0.0 for any)', run: (s, [key, a, m]) => {
    const address = ip(a);
    const prefix = m === undefined ? (address === '0.0.0.0' ? 0 : 32) : prefixOf(m);
    const { keys } = vpn(s);
    const old = keys.findIndex((k) => k.address === address && k.prefix === prefix);
    keys.splice(old < 0 ? keys.length : old, old < 0 ? 0 : 1, { key: key!, address, prefix });
  } })),
  ...['no crypto isakmp key <key> address <ip>', 'no crypto isakmp key <key> address <ip> <mask>'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'Forget the key', run: (s, [, a]) => {
    const { keys } = vpn(s);
    const k = keys.findIndex((x) => x.address === a);
    if (k >= 0) keys.splice(k, 1);
  } })),
  ...['crypto isakmp keepalive <10-3600>', 'crypto isakmp keepalive <10-3600> <2-60>', 'crypto isakmp keepalive <10-3600> <2-60> periodic'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'Notice a peer that is gone (dead peer detection)', run: (s, [p, n]) => void (vpn(s).keepalive = { period: int(p, 10, 3600), ...(n === undefined ? {} : { retries: int(n, 2, 60) }) }) })),
  ...['no crypto isakmp keepalive', 'no crypto isakmp keepalive <10-3600>', 'no crypto isakmp keepalive <10-3600> <2-60>'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'No dead peer detection', run: (s) => void (vpn(s).keepalive = undefined) })),

  // ---- phase 2
  { syntax: 'crypto ipsec transform-set <name> <transforms...>', modes: CONFIG_MODES, help: 'esp-aes [128 | 192 | 256] or esp-3des, with esp-sha[256 | 384 | 512]-hmac', choices: ['esp-aes', 'esp-3des', 'esp-sha-hmac', 'esp-sha256-hmac', 'esp-sha384-hmac', 'esp-sha512-hmac'], run: (s, [n, t]) => {
    vpn(s).transforms.set(n!, { ...transform(t!), mode: vpn(s).transforms.get(n!)?.mode ?? 'tunnel' });
    enter(s, 'cfg-crypto-trans', n!);
  } },
  ...['no crypto ipsec transform-set <name>', 'no crypto ipsec transform-set <name> <transforms...>'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'Remove the transform set', run: (s, [n]) => {
    const v = vpn(s);
    if ([...v.maps.map((e) => e.proposals), ...[...v.profiles.values()].map((p) => p.transforms)].some((l) => l.includes(n!))) throw new Error(`Transform set ${n} is in use`);
    v.transforms.delete(n!);
  } })),
  { syntax: 'mode <mode>', modes: TRANSFORM, help: 'tunnel (default), or transport for GRE between the two routers', choices: ['tunnel', 'transport'], run: (s, [m]) => {
    if (m !== 'tunnel' && m !== 'transport') throw wrong(m);
    must(vpn(s).transforms.get(s.currentName ?? '')).mode = m;
  } },
  { syntax: 'crypto ipsec security-association lifetime seconds <120-86400>', modes: ['config'], help: 'How long the keys of a tunnel last', run: (s, [n]) => void (vpn(s).saLifetime = int(n, 120, 86_400)) },
  { syntax: 'no crypto ipsec security-association lifetime seconds', modes: ['config'], help: 'One hour', run: (s) => void (vpn(s).saLifetime = 3600) },
  { syntax: 'crypto ipsec profile <name>', modes: CONFIG_MODES, help: 'Protection for tunnel interfaces', run: (s, [n]) => {
    const { profiles } = vpn(s);
    if (!profiles.has(n!)) profiles.set(n!, { transforms: [] });
    enter(s, 'ipsec-profile', n!);
  } },
  { syntax: 'no crypto ipsec profile <name>', modes: ['config'], help: 'Remove the profile', run: (s, [n]) => {
    if (box(s).interfaces.some((i) => i.tunnel?.protection === n)) throw new Error(`Profile ${n} is still used by a tunnel`);
    vpn(s).profiles.delete(n!);
  } },
  ...['crypto map <map> <1-65535> ipsec-isakmp', 'crypto map <map> <1-65535>'].map((syntax): Command => ({ syntax, modes: CONFIG_MODES, help: 'An entry of a crypto map: which traffic goes to which peer', run: (s, [m, n]) => {
    const seq = int(n, 1, 65_535);
    const fresh = !vpn(s).maps.some((e) => e.map === m && e.seq === seq);
    if (fresh && !syntax.endsWith('isakmp')) throw new Error(INVALID);
    vpn(s).entry(m!, seq);
    enter(s, 'config-crypto-map', `${m} ${seq}`);
    return fresh ? '% NOTE: This new crypto map will remain disabled until a peer\n        and a valid access list have been configured.' : undefined;
  } })),
  ...['no crypto map <map> <1-65535>', 'no crypto map <map> <1-65535> ipsec-isakmp', 'no crypto map <map>'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'Remove an entry, or the whole map', run: (s, [m, n]) => {
    const { maps } = vpn(s);
    for (let k = maps.length - 1; k >= 0; k--) if (maps[k]!.map === m && (n === undefined || maps[k]!.seq === Number(n))) maps.splice(k, 1);
    if (n === undefined) vpn(s).localInterfaces.delete(m!);
  } })),
  { syntax: 'set peer <ip>', modes: MAP, help: 'The far end; another one is a backup', run: (s, [a]) => {
    const e = entry(s);
    if (!e.peers.includes(ip(a))) e.peers.push(a!);
  } },
  { syntax: 'no set peer <ip>', modes: MAP, help: 'Remove a peer', run: (s, [a]) => {
    const e = entry(s);
    Object.assign(e, { peers: e.peers.filter((x) => x !== a), turn: 0, failed: 0 });
  } },
  { syntax: 'match address <acl>', modes: MAP, help: 'Extended access list: the traffic to protect', run: (s, [n]) => void (entry(s).acl = n) },
  { syntax: 'no match address', modes: MAP, help: 'Protect nothing', run: (s) => void delete entry(s).acl },
  { syntax: 'no match address <acl>', modes: MAP, help: 'Protect nothing', run: (s) => void delete entry(s).acl },
  { syntax: 'set transform-set <names...>', modes: [...MAP, ...PROFILE], help: 'Transform sets to offer, best first', run: (s, [list]) => {
    const names = list!.trim().split(/\s+/);
    for (const n of names) if (!vpn(s).transforms.has(n)) throw new Error(`transform set with tag "${n}" does not exist.`);
    settings(s).transforms(names);
  } },
  { syntax: 'no set transform-set', modes: [...MAP, ...PROFILE], help: 'Offer nothing', run: (s) => settings(s).transforms([]) },
  { syntax: 'set pfs <group>', modes: [...MAP, ...PROFILE], help: 'A second key exchange for the tunnel itself (IKEv1)', choices: DH_GROUPS.map((g) => `group${g}`), run: (s, [g]) => {
    if (!/^group\d+$/.test(g!)) throw wrong(g);
    settings(s).target.pfs = group(g!.slice(5));
  } },
  { syntax: 'no set pfs', modes: [...MAP, ...PROFILE], help: 'No second key exchange', run: (s) => void delete settings(s).target.pfs },
  { syntax: 'set ikev2-profile <name>', modes: [...MAP, ...PROFILE], help: 'Use IKEv2 with this profile', run: (s, [n]) => {
    if (!vpn(s).v2profiles.has(n!)) throw new Error(`IKEv2 profile ${n} does not exist`);
    settings(s).target.ikev2 = n;
  } },
  { syntax: 'no set ikev2-profile', modes: [...MAP, ...PROFILE], help: 'Use IKEv1', run: (s) => void delete settings(s).target.ikev2 },
  { syntax: 'crypto map <map> local-address <interface>', modes: ['config'], help: 'The address the tunnels of this map start from', run: (s, [m, n]) => void vpn(s).localInterfaces.set(m!, s.device.iface(n!).name) },
  ...['no crypto map <map> local-address', 'no crypto map <map> local-address <interface>'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'The address of the interface', run: (s, [m]) => void vpn(s).localInterfaces.delete(m!) })),
  { syntax: 'crypto map <map>', modes: IF_MODES, help: 'Encrypt what leaves by this interface as the map says', run: (s, [m]) => {
    const d = box(s);
    const i = iface(s);
    if (i.kind === 'loopback' || i.kind === 'tunnel') throw new Error(INVALID);
    if (!d.ipsec.maps.some((e) => e.map === m)) throw new Error(`Crypto Map with tag "${m}" does not exist.`);
    if (!d.interfaces.some((x) => x.cryptoMap)) d.log.push('%CRYPTO-6-ISAKMP_ON_OFF: ISAKMP is ON');
    i.cryptoMap = m;
  } },
  ...['no crypto map', 'no crypto map <map>'].map((syntax): Command => ({ syntax, modes: IF_MODES, help: 'No encryption on this interface', run: (s) => {
    box(s);
    iface(s).cryptoMap = undefined;
  } })),

  // ---- IKEv2
  { syntax: 'crypto ikev2 proposal <name>', modes: CONFIG_MODES, help: 'Algorithms to offer', run: (s, [n]) => {
    const { v2proposals } = vpn(s);
    if (!v2proposals.has(n!)) v2proposals.set(n!, { encryption: [], integrity: [], group: [] });
    enter(s, 'config-ikev2-proposal', n!);
  } },
  { syntax: 'no crypto ikev2 proposal <name>', modes: ['config'], help: 'Remove the proposal', run: (s, [n]) => {
    if ([...vpn(s).v2policies.values()].some((l) => l.includes(n!))) throw new Error(`Proposal ${n} is used by a policy`);
    vpn(s).v2proposals.delete(n!);
  } },
  { syntax: 'encryption <algorithms...>', modes: PROPOSAL, help: 'aes-cbc-128 | aes-cbc-192 | aes-cbc-256 | 3des', choices: ['aes-cbc-128', 'aes-cbc-192', 'aes-cbc-256', '3des'], run: (s, [w]) => void (proposal(s).encryption = words(w).map(cipher)) },
  { syntax: 'integrity <algorithms...>', modes: PROPOSAL, help: 'sha1 | sha256 | sha384 | sha512', choices: ['sha1', 'sha256', 'sha384', 'sha512'], run: (s, [w]) => void (proposal(s).integrity = words(w).map(hash)) },
  { syntax: 'group <numbers...>', modes: PROPOSAL, help: `Diffie-Hellman groups: ${DH_GROUPS.join(', ')}`, choices: DH_GROUPS.map(String), run: (s, [w]) => void (proposal(s).group = words(w).map(group)) },
  { syntax: 'crypto ikev2 policy <name>', modes: CONFIG_MODES, help: 'Which proposals to use', run: (s, [n]) => {
    const { v2policies } = vpn(s);
    if (!v2policies.has(n!)) v2policies.set(n!, []);
    enter(s, 'config-ikev2-policy', n!);
  } },
  { syntax: 'no crypto ikev2 policy <name>', modes: ['config'], help: 'Remove the policy', run: (s, [n]) => void vpn(s).v2policies.delete(n!) },
  { syntax: 'proposal <name>', modes: V2POLICY, help: 'Offer this proposal', run: (s, [n]) => {
    if (!vpn(s).v2proposals.has(n!)) throw new Error(`Proposal ${n} does not exist`);
    const list = must(vpn(s).v2policies.get(s.currentName ?? ''));
    if (!list.includes(n!)) list.push(n!);
  } },
  { syntax: 'no proposal <name>', modes: V2POLICY, help: 'Do not offer it', run: (s, [n]) => {
    const list = must(vpn(s).v2policies.get(s.currentName ?? ''));
    if (list.includes(n!)) list.splice(list.indexOf(n!), 1);
  } },
  { syntax: 'crypto ikev2 keyring <name>', modes: CONFIG_MODES, help: 'Pre-shared keys by peer', run: (s, [n]) => {
    const { keyrings } = vpn(s);
    if (!keyrings.has(n!)) keyrings.set(n!, new Map());
    enter(s, 'config-ikev2-keyring', n!);
  } },
  { syntax: 'no crypto ikev2 keyring <name>', modes: ['config'], help: 'Remove the keyring', run: (s, [n]) => void vpn(s).keyrings.delete(n!) },
  { syntax: 'peer <name>', modes: RING, help: 'A peer, by any name', run: (s, [n]) => {
    const ring = (s.currentName ?? '').split('\n')[0]!;
    const peers = must(vpn(s).keyrings.get(ring));
    if (!peers.has(n!)) peers.set(n!, {});
    enter(s, 'config-ikev2-keyring-peer', `${ring}\n${n}`);
  } },
  { syntax: 'no peer <name>', modes: RING, help: 'Remove the peer', run: (s, [n]) => {
    const ring = (s.currentName ?? '').split('\n')[0]!;
    must(vpn(s).keyrings.get(ring)).delete(n!);
    enter(s, 'config-ikev2-keyring', ring);
  } },
  { syntax: 'address <ip>', modes: PEER, help: 'Address of the peer', run: (s, [a]) => void Object.assign(ringPeer(s), { address: ip(a), prefix: a === '0.0.0.0' ? 0 : 32 }) },
  { syntax: 'address <ip> <mask>', modes: PEER, help: 'Peers in this network', run: (s, [a, m]) => void Object.assign(ringPeer(s), { address: ip(a), prefix: prefixOf(m) }) },
  { syntax: 'no address', modes: PEER, help: 'No address', run: (s) => void Object.assign(ringPeer(s), { address: undefined, prefix: undefined }) },
  { syntax: 'pre-shared-key <key...>', modes: PEER, help: '[local | remote] key; without either it is used both ways', run: (s, [text]) => {
    const m = /^(local|remote)\s+(\S.*)$/i.exec(text!);
    const key = secret(m ? m[2]! : text!);
    const side = m?.[1]!.toLowerCase();
    Object.assign(ringPeer(s), side === 'local' ? { local: key } : side === 'remote' ? { remote: key } : { local: key, remote: key });
  } },
  { syntax: 'no pre-shared-key', modes: PEER, help: 'Forget the keys', run: (s) => void Object.assign(ringPeer(s), { local: undefined, remote: undefined }) },
  { syntax: 'no pre-shared-key <which>', modes: PEER, help: 'Forget the local or the remote key', choices: ['local', 'remote'], run: (s, [w]) => void Object.assign(ringPeer(s), w === 'local' ? { local: undefined } : w === 'remote' ? { remote: undefined } : { local: undefined, remote: undefined }) },
  { syntax: 'crypto ikev2 profile <name>', modes: CONFIG_MODES, help: 'Who the peers are, and how each side proves itself', run: (s, [n]) => {
    const { v2profiles } = vpn(s);
    if (!v2profiles.has(n!)) v2profiles.set(n!, { remotes: [], lifetime: 86_400 });
    enter(s, 'config-ikev2-profile', n!);
  } },
  { syntax: 'no crypto ikev2 profile <name>', modes: ['config'], help: 'Remove the profile', run: (s, [n]) => {
    const v = vpn(s);
    if ([...v.maps, ...v.profiles.values()].some((e) => e.ikev2 === n)) throw new Error(`Profile ${n} is in use`);
    v.v2profiles.delete(n!);
  } },
  ...['match identity remote address <ip>', 'match identity remote address <ip> <mask>'].map((syntax): Command => ({ syntax, modes: V2PROFILE, help: 'Peers this profile is for', run: (s, [a, m]) => {
    const r = { address: ip(a), prefix: m === undefined ? (a === '0.0.0.0' ? 0 : 32) : prefixOf(m) };
    const { remotes } = profile(s);
    if (!remotes.some((x) => x.address === r.address && x.prefix === r.prefix)) remotes.push(r);
  } })),
  ...['no match identity remote address <ip>', 'no match identity remote address <ip> <mask>'].map((syntax): Command => ({ syntax, modes: V2PROFILE, help: 'Not for these peers', run: (s, [a]) => {
    const p = profile(s);
    p.remotes = p.remotes.filter((x) => x.address !== a);
  } })),
  ...(['local', 'remote'] as const).flatMap((side): Command[] => [
    { syntax: `authentication ${side} <method>`, modes: V2PROFILE, help: side === 'local' ? 'How we prove who we are' : 'How the peer proves who it is', choices: ['pre-share', 'rsa-sig'], run: (s, [m]) => {
      if (m !== 'pre-share' && m !== 'rsa-sig') throw wrong(m);
      profile(s)[side] = m;
    } },
    ...[`no authentication ${side}`, `no authentication ${side} <method>`].map((syntax): Command => ({ syntax, modes: V2PROFILE, help: 'No method', run: (s) => void delete profile(s)[side] })),
  ]),
  { syntax: 'keyring local <name>', modes: V2PROFILE, help: 'Where the pre-shared keys are', run: (s, [n]) => void (profile(s).keyring = n) },
  ...['no keyring local', 'no keyring local <name>'].map((syntax): Command => ({ syntax, modes: V2PROFILE, help: 'No keyring', run: (s) => void delete profile(s).keyring })),
  { syntax: 'pki trustpoint <name>', modes: V2PROFILE, help: 'The certificate to show', run: (s, [n]) => void (profile(s).trustpoint = n) },
  ...['no pki trustpoint', 'no pki trustpoint <name>'].map((syntax): Command => ({ syntax, modes: V2PROFILE, help: 'Any certificate we have', run: (s) => void delete profile(s).trustpoint })),
  { syntax: 'lifetime <120-86400>', modes: V2PROFILE, help: 'Seconds', run: (s, [n]) => void (profile(s).lifetime = int(n, 120, 86_400)) },
  { syntax: 'no lifetime', modes: V2PROFILE, help: 'One day', run: (s) => void (profile(s).lifetime = 86_400) },
  { syntax: 'dpd <10-3600> <2-60> <mode>', modes: V2PROFILE, help: 'Notice a peer that is gone', choices: ['on-demand', 'periodic'], run: (s, [i, r, m]) => {
    if (m !== 'on-demand' && m !== 'periodic') throw wrong(m);
    profile(s).dpd = { interval: int(i, 10, 3600), retry: int(r, 2, 60), mode: m };
  } },
  { syntax: 'no dpd', modes: V2PROFILE, help: 'No dead peer detection', run: (s) => void delete profile(s).dpd },

  // ---- looking
  { syntax: 'show crypto isakmp policy', modes: EXEC, help: 'Phase 1 policies', run: (s) => ['Global IKE policy', ...[...vpn(s).isakmp.values()].sort((a, b) => a.seq - b.seq).flatMap((p) => [`Protection suite of priority ${p.seq}`, `        encryption algorithm:   ${cipherText(p.encryption)}`, `        hash algorithm:         ${hashText(p.integrity)}`, `        authentication method:  ${p.auth === 'pre-share' ? 'Pre-Shared Key' : 'Rivest-Shamir-Adleman Signature'}`, `        Diffie-Hellman group:   #${p.group}`, `        lifetime:               ${p.lifetime} seconds, no volume limit`])].join('\n') },
  { syntax: 'show crypto isakmp key', modes: ['privileged'], help: 'Pre-shared keys', run: (s) => ['Keyring      Hostname/Address                            Preshared Key', '', ...vpn(s).keys.map((k) => `default      ${`${k.address}${k.prefix === 32 ? '' : `        [${prefixToMask(k.prefix)}]`}`.padEnd(44)}${k.key}`)].join('\n') },
  { syntax: 'show crypto isakmp sa', modes: EXEC, help: 'Phase 1 sessions', run: (s) => showIsakmp(vpn(s)) },
  { syntax: 'show crypto ikev2 sa', modes: EXEC, help: 'IKEv2 sessions', run: (s) => showIkev2(box(s), false) },
  { syntax: 'show crypto ikev2 sa detailed', modes: EXEC, help: 'IKEv2 sessions, with their tunnels', run: (s) => showIkev2(box(s), true) },
  { syntax: 'show crypto ikev2 proposal', modes: EXEC, help: 'IKEv2 proposals', run: (s) => {
    const list = [...vpn(s).v2proposals, ['default', DEFAULT_PROPOSAL] as const];
    return list.flatMap(([n, p]) => [` IKEv2 proposal: ${n}`, `     Encryption : ${p.encryption.map((c) => `AES-CBC-${c === 'aes' ? 128 : c.slice(4)}`.replace('AES-CBC-s', '3DES')).join(' ')}`, `     Integrity  : ${p.integrity.map((h) => (h === 'sha' ? 'SHA96' : h.toUpperCase())).join(' ')}`, `     PRF        : ${p.integrity.map((h) => (h === 'sha' ? 'SHA1' : h.toUpperCase())).join(' ')}`, `     DH Group   : ${p.group.map((g) => `Group ${g}`).join(' ')}`]).join('\n');
  } },
  { syntax: 'show crypto ipsec transform-set', modes: EXEC, help: 'Transform sets', run: (s) => [...vpn(s).transforms].map(([n, t]) => `Transform set ${n}: { ${transformText(t)}  }\n   will negotiate = { ${t.mode === 'tunnel' ? 'Tunnel' : 'Transport'},  },\n`).join('\n') },
  { syntax: 'show crypto ipsec profile', modes: EXEC, help: 'IPsec profiles', run: (s) => [...vpn(s).profiles].map(([n, p]) => [`IPSEC profile ${n}`, ...(p.ikev2 ? [`        IKEv2 Profile: ${p.ikev2}`] : []), `        Security association lifetime: 4608000 kilobytes/${vpn(s).saLifetime} seconds`, `        PFS (Y/N): ${p.pfs === undefined ? 'N' : `Y\n        DH group:  group${p.pfs}`}`, '        Transform sets={', ...p.transforms.map((t) => `                ${t}:  { ${transformText(vpn(s).transforms.get(t)!)}  } ,`), '        }'].join('\n')).join('\n\n') },
  { syntax: 'show crypto ipsec sa', modes: EXEC, help: 'Tunnels, their keys and counters', run: (s) => showIpsec(box(s)) },
  { syntax: 'show crypto ipsec sa peer <ip>', modes: EXEC, help: 'The tunnel to one peer', run: (s, [a]) => showIpsec(box(s), ip(a)) },
  { syntax: 'show crypto map', modes: EXEC, help: 'Crypto maps, and where they are', run: (s) => showMaps(box(s)) },
  { syntax: 'show crypto session', modes: EXEC, help: 'Every peer in short', run: (s) => showSessions(box(s)) },
  ...['clear crypto sa', 'clear crypto isakmp', 'clear crypto session', 'clear crypto ikev2 sa'].map((syntax): Command => ({ syntax, modes: ['privileged'], help: 'Take the tunnels down; they are built again', run: (s) => {
    const v = vpn(s);
    for (const peer of [...v.tunnels.keys()]) v.drop(peer, 'Administrator Reset');
  } })),
  { syntax: 'clear crypto sa peer <ip>', modes: ['privileged'], help: 'Take the tunnel to one peer down', run: (s, [a]) => vpn(s).drop(ip(a), 'Administrator Reset') },
];

// ---------------------------------------------------------------- show

const cipherText = (c: string): string => (c === '3des' ? 'Three key triple DES' : `AES - Advanced Encryption Standard (${c === 'aes' ? 128 : c.slice(4)} bit keys).`);
const hashText = (h: string): string => (h === 'sha' ? 'Secure Hash Standard' : `Secure Hash Standard 2 (${h.slice(3)} bit)`);
const spi = (n: number): string => `0x${n.toString(16).toUpperCase()}(${n})`;

const entryAt = (v: IosVpn, t: Tunnel): CryptoEntry | undefined => v.entryAt(t);
const isV2 = (v: IosVpn, t: Tunnel): boolean => entryAt(v, t)?.ikev2 !== undefined;

function showIsakmp(v: IosVpn): string {
  const state = (t: Tunnel) => (t.state === 'up' ? 'QM_IDLE' : t.state === 'down' ? 'MM_NO_STATE' : t.phase1 ? 'QM_IDLE' : t.keys ? 'MM_KEY_EXCH' : t.ike ? 'MM_SA_SETUP' : 'MM_NO_STATE');
  const rows = [...v.tunnels.values()].filter((t) => !isV2(v, t)).map((t) => {
    const [dst, src] = t.initiator ? [t.peer, v.localOf(t)] : [v.localOf(t), t.peer];
    return `${dst.padEnd(16)}${src.padEnd(16)}${state(t).padEnd(18)}${String(t.state === 'up' ? 1000 + (t.session % 1000) : 0).padStart(5)} ${t.state === 'down' ? 'ACTIVE (deleted)' : 'ACTIVE'}`;
  });
  return ['IPv4 Crypto ISAKMP SA', 'dst             src             state          conn-id status', ...rows, '', 'IPv6 Crypto ISAKMP SA'].join('\n');
}

function showIkev2(d: Router, detailed: boolean): string {
  const v = d.ipsec;
  const now = d.network?.scheduler.now ?? 0;
  const rows = [...v.tunnels.values()].filter((t) => isV2(v, t) && t.state !== 'down').flatMap((t, k) => {
    const [enc, int_, grp] = (t.ike ?? '//').split('/');
    const g = v.v2profiles.get(entryAt(v, t)!.ikev2!);
    const port = t.natt === undefined ? 500 : 4500;
    return [
      `${String(k + 1).padEnd(10)}${`${v.localOf(t)}/${port}`.padEnd(22)}${`${t.peer}/${t.natt ?? 500}`.padEnd(22)}${'none/none'.padEnd(21)}${t.state === 'up' ? 'READY' : 'IN-NEG'}`,
      ...(t.ike ? [`      Encr: ${enc === '3des' ? '3DES' : `AES-CBC, keysize: ${enc === 'aes' ? 128 : enc!.slice(4)}`}, PRF: ${int_ === 'sha' ? 'SHA1' : int_!.toUpperCase()}, Hash: ${int_ === 'sha' ? 'SHA96' : int_!.toUpperCase()}, DH Grp:${grp!.slice(6)}, Auth sign: ${g?.local === 'rsa-sig' ? 'RSA' : 'PSK'}, Auth verify: ${g?.remote === 'rsa-sig' ? 'RSA' : 'PSK'}`] : []),
      `      Life/Active Time: ${v.lifetime(t)}/${t.upSince === undefined ? 0 : Math.floor((now - t.upSince) / 1000)} sec`,
      ...(detailed && t.state === 'up' ? [`      Local id: ${v.localOf(t)}`, `      Remote id: ${t.identity ?? t.peer}`, `      Child sa: ESP spi in/out: 0x${t.spiIn.toString(16).toUpperCase()}/0x${t.spiOut.toString(16).toUpperCase()}`] : []),
    ];
  });
  return [' IPv4 Crypto IKEv2  SA', '', 'Tunnel-id Local                 Remote                fvrf/ivrf            Status', ...rows, '', ' IPv6 Crypto IKEv2  SA'].join('\n');
}

/** The interfaces an entry works on, with the traffic it is for as address/mask pairs. */
function places(d: Router): { i: Interface; e: CryptoEntry; flows: [string, string][] }[] {
  const v = d.ipsec;
  return v.entries.flatMap((e) => {
    const own = v.tunnelOf(e);
    const text = (a: string, w: string) => `${a}/${w.split('.').map((o) => 255 - Number(o)).join('.')}`;
    const flows: [string, string][] = own ? [own.tunnel!.mode === 'ipsec' ? ['0.0.0.0/0.0.0.0', '0.0.0.0/0.0.0.0'] : [`${d.tunnels.addressOf(own)}/255.255.255.255`, `${own.tunnel!.destination}/255.255.255.255`]] : (d.acls.get(e.acl ?? '')?.entries ?? []).flatMap((x): [string, string][] => (x.action === 'permit' && x.dst ? [[text(x.src.address, x.src.wildcard), text(x.dst.address, x.dst.wildcard)]] : []));
    return (own ? [own] : d.interfaces.filter((i) => i.cryptoMap === e.map)).map((i) => ({ i, e, flows }));
  });
}

function showIpsec(d: Router, peer?: string): string {
  const v = d.ipsec;
  const now = d.network?.scheduler.now ?? 0;
  const out: string[] = [];
  for (const { i, e, flows } of places(d)) {
    const at = v.peerOf(e);
    const own = v.tunnelOf(e) ? d.tunnels.addressOf(i) : d.cryptoAddress(i);
    if (!at || (peer !== undefined && at !== peer)) continue;
    const t = v.tunnels.get(at);
    const up = t?.state === 'up' && v.entryAt(t) === e;
    out.push(`interface: ${i.name}`, `    Crypto map tag: ${e.map}, local addr ${own ?? '0.0.0.0'}`);
    // All lines of the access list share one pair of keys here, so they share the counters too.
    flows.forEach(([local, remote], k) => {
      const [sent, got] = up && k === 0 ? [t!.sent.packets, t!.received.packets] : [0, 0];
      const proto = v.tunnelOf(e) && i.tunnel!.mode !== 'ipsec' ? '47' : '0';
      const mode = v.transforms.get(e.proposals[0] ?? '')?.mode === 'transport' && e.tunnel !== undefined ? 'Transport' : 'Tunnel';
      const side = (dir: 'inbound' | 'outbound', n: number) => [
        `     ${dir} esp sas:`,
        ...(up ? [`      spi: ${spi(n)}`, `        transform: ${transformText({ encryption: t!.esp!.split('/')[0]!, integrity: t!.esp!.split('/')[1]! }).replace(/ esp-/g, ' esp-')} ,`, `        in use settings ={${mode}${t!.natt === undefined ? '' : ' UDP-Encaps'}, }`, `        sa timing: remaining key lifetime (k/sec): (4608000/${Math.max(0, v.saLifetime - (Math.floor((now - t!.upSince!) / 1000) % v.saLifetime))})`, '        Status: ACTIVE(ACTIVE)'] : []),
        '',
      ];
      out.push('', '   protected vrf: (none)', `   local  ident (addr/mask/prot/port): (${local}/${proto}/0)`, `   remote ident (addr/mask/prot/port): (${remote}/${proto}/0)`, `   current_peer ${at} port ${t?.natt === undefined ? 500 : 4500}`, `    #pkts encaps: ${sent}, #pkts encrypt: ${sent}, #pkts digest: ${sent}`, `    #pkts decaps: ${got}, #pkts decrypt: ${got}, #pkts verify: ${got}`, '', `     local crypto endpt.: ${own ?? '0.0.0.0'}, remote crypto endpt.: ${at}`, `     current outbound spi: ${up ? spi(t!.spiOut) : '0x0(0)'}`, `     PFS (Y/N): ${up && t!.pfs ? `Y, DH group: group${t!.pfs.group}` : 'N, DH group: none'}`, '', ...side('inbound', t?.spiIn ?? 0), ...side('outbound', t?.spiOut ?? 0));
    });
  }
  return out.join('\n').trimEnd();
}

function showMaps(d: Router): string {
  const v = d.ipsec;
  const names = [...new Set(v.entries.map((e) => e.map))];
  if (!names.length) return 'No crypto maps found.';
  return names.map((n) => {
    const used = places(d).filter((p) => p.e.map === n);
    return [
      `Crypto Map IPv4 "${n}"`,
      ...v.entries.filter((e) => e.map === n).flatMap((e) => [
        `Crypto Map IPv4 "${n}" ${e.seq} ipsec-isakmp`,
        ...e.peers.map((p) => `        Peer = ${p}`),
        ...(e.acl !== undefined ? [`        Extended IP access list ${e.acl}`, ...(d.acls.get(e.acl)?.entries ?? []).map((x) => `            access-list ${e.acl} ${formatAclEntry(x, 'extended')}`)] : []),
        ...(e.ikev2 !== undefined ? [`        IKEv2 Profile: ${e.ikev2}`] : []),
        `        Current peer: ${v.peerOf(e) ?? 'none'}`,
        `        Security association lifetime: 4608000 kilobytes/${v.saLifetime} seconds`,
        `        PFS (Y/N): ${e.pfs === undefined ? 'N' : `Y\n        DH group:  group${e.pfs}`}`,
        '        Transform sets={',
        ...e.proposals.flatMap((t) => (v.transforms.has(t) ? [`                ${t}:  { ${transformText(v.transforms.get(t)!)}  } ,`] : [])),
        '        }',
      ]),
      `        Interfaces using crypto map ${n}:`,
      ...[...new Set(used.map((p) => p.i.name))].map((x) => `                ${x}`),
    ].join('\n');
  }).join('\n\n');
}

/** The same with the SA counters of each flow. */
export function showSessionsDetail(d: Router): string {
  const sa = [...d.ipsec.tunnels.values()].filter((t) => t.state === 'up');
  return [showSessions(d), ...(sa.length ? ['', 'Code: C - IKE Configuration mode, D - Dead Peer Detection, N - NAT-traversal', ...sa.map((t) => `Peer: ${t.peer}  Capabilities: ${t.natt === undefined ? '(none)' : 'N'}\n        Inbound:  #pkts dec'ed ${t.received.packets}\n        Outbound: #pkts enc'ed ${t.sent.packets}`)] : [])].join('\n');
}

function showSessions(d: Router): string {
  const v = d.ipsec;
  const rows = places(d).flatMap(({ i, e, flows }) => {
    const peer = v.peerOf(e);
    if (!peer) return [];
    const t = v.tunnels.get(peer);
    const up = t?.state === 'up' && v.entryAt(t) === e;
    const own = v.tunnelOf(e) ? d.tunnels.addressOf(i) : d.cryptoAddress(i);
    const port = t?.natt === undefined ? 500 : 4500;
    return ['', `Interface: ${i.name}`, `Session status: ${up ? 'UP-ACTIVE' : t && t.state !== 'down' ? 'DOWN-NEGOTIATING' : 'DOWN'}`, `Peer: ${peer} port ${port}`, ...(up ? [`  Session ID: ${t!.session}`, `  IKEv${v.version(e)} SA: local ${own}/${port} remote ${peer}/${port} Active`] : []), ...flows.flatMap(([a, b]) => [`  IPSEC FLOW: permit ${v.tunnelOf(e) && i.tunnel!.mode !== 'ipsec' ? '47' : 'ip'} ${a.replace(/\/255\.255\.255\.255$/, '').replace(/^(\d+\.\d+\.\d+\.\d+)$/, 'host $1')} ${b.replace(/\/255\.255\.255\.255$/, '').replace(/^(\d+\.\d+\.\d+\.\d+)$/, 'host $1')}`, `        Active SAs: ${up ? 2 : 0}, origin: crypto map`])];
  });
  return ['Crypto session current status', ...rows].join('\n');
}

/** The lines `show interfaces` adds for a tunnel. */
export function tunnelDetail(i: Interface): string[] {
  const t = i.tunnel!;
  const d = i.device as Router;
  const from = d.tunnels.sourceOf(i);
  return [
    `  Keepalive ${t.keepalive ? `set (${t.keepalive.period} sec), retries ${t.keepalive.retries}` : 'not set'}`,
    `  Tunnel source ${d.tunnels.addressOf(i) ?? 'UNKNOWN'}${from && t.source === from.name ? ` (${shortName(from.name)})` : ''}, destination ${t.destination ?? 'UNKNOWN'}${t.vrf ? `, fvrf ${t.vrf}` : ''}`,
    `  Tunnel protocol/transport ${t.mode === 'gre' ? 'GRE/IP' : t.six ? 'IPv6/IP' : t.mode === 'ipip' ? 'IP/IP' : 'IPSEC/IP'}`,
    ...(t.mode === 'gre' ? [`    ${t.key === undefined ? 'Key disabled' : `Key 0x${t.key.toString(16).toUpperCase()}`}, sequencing disabled`] : []),
    '  Tunnel TTL 255',
    `  Tunnel transport MTU ${d.tunnels.mtuOf(i)} bytes`,
    ...(t.protection ? [`  Tunnel protection via IPSec (profile "${t.protection}")`] : []),
  ];
}

export function tunnelConfig(i: Interface): string[] {
  const t = i.tunnel;
  return [
    ...(i.cryptoMap !== undefined ? [` crypto map ${i.cryptoMap}`] : []),
    ...(t ? [
      ...(t.keepalive ? [` keepalive ${t.keepalive.period} ${t.keepalive.retries}`] : []),
      ...(t.source ? [` tunnel source ${t.source}`] : []),
      ...(t.mode === 'ipsec' ? [' tunnel mode ipsec ipv4'] : t.mode === 'ipip' ? [t.six ? ' tunnel mode ipv6ip' : ' tunnel mode ipip'] : []),
      ...(t.multipoint ? [' tunnel mode gre multipoint'] : []),
      ...(t.destination ? [` tunnel destination ${t.destination}`] : []),
      ...(t.key !== undefined ? [` tunnel key ${t.key}`] : []),
      ...(t.vrf ? [` tunnel vrf ${t.vrf}`] : []),
      ...(t.protection ? [` tunnel protection ipsec profile ${t.protection}${t.shared ? ' shared' : ''}`] : []),
      ...nhrpConfig(t),
      ...(t.ifState ? [' if-state nhrp'] : []),
    ] : []),
  ];
}
