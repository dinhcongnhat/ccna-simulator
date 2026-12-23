import { parsePrefix } from '../core/addressing';
import { displayIfName } from '../devices/device';
import { NoSuchCommand } from '../core/input-error';
import { isV6 } from '../ipv6/convert';
import { Firewall } from '../devices/firewall';
import type { Tunnel, TunnelGroup } from '../security/vpn';
import { DH_GROUPS, GCM_ENCRYPTION, IKE_ENCRYPTION, IKE_INTEGRITY } from '../security/vpn';
import type { FwIpsecProfile } from '../security/fw-vpn';
import type { IsakmpPolicy } from '../security/ios-vpn';
import type { ConnectionProfile, GroupPolicy, UserAttributes } from '../security/remote-access';
import { CONFIG_MODES, EXEC, IF_MODES, iface, int, ip, wrong, type Command, type Mode, type Session } from './common';
import { KEPT_MARK, checked } from './kept';

/** VPN on a firewall beyond IKEv2 with a crypto map: IKEv1, tunnel interfaces, and what groups and single users may do. */

function fw(s: Session): Firewall {
  if (!(s.device instanceof Firewall)) throw new NoSuchCommand();
  return s.device;
}
const words = (t: string | undefined) => (t ?? '').split(/\s+/).filter(Boolean);
const vpn = (s: Session) => fw(s).vpn;
const V1: Mode[] = ['config-ikev1-policy'];
const V2: Mode[] = ['config-ikev2-policy'];
const PROPOSAL: Mode[] = ['config-ipsec-proposal'];
const PROFILE: Mode[] = ['config-fw-ipsec-profile'];
const TUNNEL: Mode[] = ['config-tunnel-ipsec'];
const GENERAL: Mode[] = ['config-tunnel-general'];
const PORTAL: Mode[] = ['config-tunnel-webvpn'];
const POLICY: Mode[] = ['config-group-policy'];
const USER: Mode[] = ['config-username'];
const WEBVPN: Mode[] = ['config-webvpn'];
const WEAK = ['des', 'md5'];

function must<T>(x: T | undefined): T {
  if (x === undefined) throw new Error('% Invalid input detected');
  return x;
}
const v1policy = (s: Session): IsakmpPolicy => must(vpn(s).v1policies.get(Number(s.currentName)));
const profile = (s: Session): FwIpsecProfile => must(vpn(s).profiles.get(s.currentName ?? ''));
const site = (s: Session): TunnelGroup | undefined => vpn(s).groups.get(s.currentName ?? '');
const users = (s: Session): ConnectionProfile | undefined => fw(s).users.profiles.get(s.currentName ?? '');
const siteOnly = (s: Session): TunnelGroup => {
  const g = site(s);
  if (!g) throw new Error('Only for a tunnel-group of type ipsec-l2l');
  return g;
};
const usersOnly = (s: Session): ConnectionProfile => {
  const g = users(s);
  if (!g) throw new Error('Only for a tunnel-group of type remote-access');
  return g;
};
const policy = (s: Session): GroupPolicy => must(fw(s).users.policies.get(s.currentName ?? ''));
const user = (s: Session): UserAttributes => {
  const { attributes } = fw(s).users;
  if (!attributes.has(s.currentName!)) attributes.set(s.currentName!, {});
  return attributes.get(s.currentName!)!;
};
const secret = (k: string) => k.trim().replace(/^[08]\s+/, '');

/** `aes-256`, or several with spaces; each has to be one of `list`. */
function several(text: string | undefined, list: readonly string[]): string[] {
  const w = words(text?.toLowerCase());
  for (const x of w) {
    if (WEAK.includes(x)) throw new Error(`${x} is no longer supported: it is not safe`);
    if (!list.includes(x)) throw wrong(x);
  }
  if (!w.length) throw wrong(text);
  return [...new Set(w)];
}
function group(word: string | undefined): number {
  const n = int(word?.replace(/^group/i, ''), 1, 31);
  if (!DH_GROUPS.includes(n as 14)) throw new Error(`Diffie-Hellman group ${n} is not supported: ${DH_GROUPS.join(', ')}`);
  return n;
}
function transforms(text: string): { encryption: string; integrity: string } {
  let encryption: string | undefined;
  let integrity: string | undefined;
  for (const w of words(text.toLowerCase())) {
    const [, c] = /^esp-(aes(?:-192|-256)?|3des)$/.exec(w) ?? [];
    const [, h] = /^esp-(sha|sha256|sha384|sha512)-hmac$/.exec(w) ?? [];
    if (/^esp-(des|md5-hmac|null|none)$/.test(w)) throw new Error(`${w} is no longer supported: it is not safe`);
    if (c && !encryption) encryption = c;
    else if (h && !integrity) integrity = h;
    else throw wrong(w);
  }
  if (!encryption || !integrity) throw new Error('A transform set needs encryption and integrity: esp-aes-256 esp-sha-hmac');
  return { encryption, integrity };
}
const known = (s: Session, names: string[], kind: 'proposals' | 'transforms'): string[] => {
  for (const n of names) if (!vpn(s)[kind].has(n)) throw new Error(kind === 'proposals' ? `ipsec-proposal ${n} does not exist` : `ikev1 transform-set ${n} does not exist`);
  return names;
};
const entry = (s: Session, map: string | undefined, seq: string | undefined) => vpn(s).entry(map!, int(seq, 1, 65_535));
/** An entry that is there; `no` never makes one. */
const old = (s: Session, map: string | undefined, seq: string | undefined) => vpn(s).maps.find((e) => e.map === map && e.seq === int(seq, 1, 65_535));

type Holder = { extras?: Map<string, string> };
/** Settings that are only kept, in the object the mode is about. `key`: how many words name the setting. */
function kept(modes: Mode[], holder: (s: Session) => Holder, section: string, list: [syntax: string, help: string, key?: number][]): Command[] {
  const seen = new Set<string>();
  return list.flatMap(([syntax, help, key]): Command[] => {
    const tokens = syntax.split(' ');
    const first = tokens.findIndex((t) => t.startsWith('<'));
    const n = key ?? (first < 0 ? tokens.length : first);
    const fill = (args: string[], upTo: number) => {
      let k = 0;
      return tokens.slice(0, upTo).map((t) => (t.startsWith('<') ? (t.endsWith('...>') ? args[k++]! : checked(t, args[k++]!)) : t)).join(' ');
    };
    const set: Command = { syntax, modes, help: `${help} ${KEPT_MARK}`, ...(tokens.at(-1)!.includes('|') ? { choices: tokens.at(-1)!.slice(1, -1).split('|') } : {}), run: (s, args) => {
      const h = holder(s);
      (h.extras ??= new Map()).set(`${section}${fill(args, n)}`, fill(args, tokens.length));
    } };
    const bare = tokens.slice(0, n).join(' ');
    const undo = [bare, ...(bare === syntax ? [] : [syntax])].filter((f) => !seen.has(f) && !!seen.add(f)).map((f): Command => ({ syntax: `no ${f}`, modes, help: `Remove: ${help.toLowerCase()}`, run: (s, args) => void holder(s).extras?.delete(`${section}${fill(args, n)}`) }));
    return [set, ...undo];
  });
}

/** `no <setting>` and `no <setting> <value>`. */
const off = (syntax: string, value: string, modes: Mode[], help: string, run: (s: Session, args: string[]) => void): Command[] =>
  [`no ${syntax}`, `no ${syntax} ${value}`].map((x) => ({ syntax: x, modes, help, run: (s: Session, a: string[]) => run(s, a) }));

const allGone = (s: Session, which: (t: Tunnel) => boolean) => {
  for (const t of [...vpn(s).tunnels.values()].filter(which)) vpn(s).drop(t.peer, 'Administrator Reset');
};

export const FIREWALL_VPN_COMMANDS: Command[] = [
  // ---- IKEv1
  { syntax: 'crypto ikev1 policy <1-65535>', modes: CONFIG_MODES, help: 'Phase 1 of IKEv1; the lowest number is tried first', run: (s, [n]) => {
    const seq = int(n, 1, 65_535);
    const { v1policies } = vpn(s);
    if (!v1policies.has(seq)) v1policies.set(seq, { seq, auth: 'pre-share', encryption: '3des', integrity: 'sha', group: 14, lifetime: 86_400 });
    s.currentName = String(seq);
    s.mode = 'config-ikev1-policy';
  } },
  { syntax: 'no crypto ikev1 policy <1-65535>', modes: ['config'], help: 'Delete the policy', run: (s, [n]) => void vpn(s).v1policies.delete(int(n, 1, 65_535)) },
  { syntax: 'authentication <pre-share|rsa-sig>', modes: V1, help: 'pre-share (a key) | rsa-sig (certificates)', choices: ['pre-share', 'rsa-sig'], run: (s, [w]) => {
    if (w !== 'pre-share' && w !== 'rsa-sig') throw wrong(w);
    v1policy(s).auth = w;
  } },
  { syntax: 'encryption <algorithm>', modes: V1, help: IKE_ENCRYPTION.join(' | '), choices: [...IKE_ENCRYPTION], run: (s, [w]) => void (v1policy(s).encryption = several(w, IKE_ENCRYPTION)[0]!) },
  { syntax: 'hash <algorithm>', modes: V1, help: IKE_INTEGRITY.join(' | '), choices: [...IKE_INTEGRITY], run: (s, [w]) => void (v1policy(s).integrity = several(w, IKE_INTEGRITY)[0]!) },
  { syntax: 'group <number>', modes: V1, help: `Diffie-Hellman group: ${DH_GROUPS.join(' | ')}`, choices: DH_GROUPS.map(String), run: (s, [n]) => void (v1policy(s).group = group(n)) },
  { syntax: 'lifetime <120-2147483647>', modes: V1, help: 'Seconds before phase 1 is negotiated again', run: (s, [n]) => void (v1policy(s).lifetime = int(n, 120, 2_147_483_647)) },
  { syntax: 'no lifetime', modes: V1, help: 'One day', run: (s) => void (v1policy(s).lifetime = 86_400) },
  { syntax: 'crypto ikev1 enable <nameif>', modes: ['config'], help: 'Answer and start IKEv1 on this interface', run: (s, [n]) => {
    if (!fw(s).interfaceNamed(n!)) throw new Error(`Interface "${n}" does not exist (set it with nameif)`);
    vpn(s).v1enabled.add(n!);
  } },
  { syntax: 'no crypto ikev1 enable <nameif>', modes: ['config'], help: 'No IKEv1 on this interface', run: (s, [n]) => {
    vpn(s).v1enabled.delete(n!);
    allGone(s, (t) => t.v === 1 && t.iface === n);
  } },
  { syntax: 'crypto ipsec ikev1 transform-set <name> <transforms...>', modes: ['config'], help: 'esp-aes[-192 | -256] or esp-3des, with esp-sha[256 | 384 | 512]-hmac', choices: ['esp-aes-256', 'esp-aes-192', 'esp-aes', 'esp-3des', 'esp-sha-hmac', 'esp-sha256-hmac', 'esp-sha512-hmac'], run: (s, [n, t]) => {
    const { transforms: sets } = vpn(s);
    if (/^mode transport$/i.test(t!.trim())) {
      if (!sets.has(n!)) throw new Error(`transform-set ${n} does not exist`);
      throw new Error('Transport mode is only for L2TP clients; between sites the firewall uses tunnel mode');
    }
    sets.set(n!, { ...transforms(t!), mode: 'tunnel' });
  } },
  ...off('crypto ipsec ikev1 transform-set <name>', '<transforms...>', ['config'], 'Remove the transform set', (s, [n]) => {
    if ([...vpn(s).maps, ...vpn(s).profiles.values()].some((e) => e.v1?.includes(n!))) throw new Error(`Transform set ${n} is in use`);
    vpn(s).transforms.delete(n!);
  }),

  // ---- IKEv2: more than one algorithm, GCM, PRF
  { syntax: 'encryption <algorithms...>', modes: V2, help: [...IKE_ENCRYPTION, ...GCM_ENCRYPTION].join(' | '), choices: [...IKE_ENCRYPTION, ...GCM_ENCRYPTION], run: (s, [w]) => void (must(vpn(s).policies.get(Number(s.currentName))).encryption = several(w, [...IKE_ENCRYPTION, ...GCM_ENCRYPTION]).join(' ')) },
  { syntax: 'integrity <algorithms...>', modes: V2, help: `${IKE_INTEGRITY.join(' | ')} | null (with aes-gcm)`, choices: [...IKE_INTEGRITY, 'null'], run: (s, [w]) => void (must(vpn(s).policies.get(Number(s.currentName))).integrity = several(w, [...IKE_INTEGRITY, 'null']).join(' ')) },
  { syntax: 'prf <algorithm>', modes: V2, help: `What keys are made with: ${IKE_INTEGRITY.join(' | ')}`, choices: [...IKE_INTEGRITY], run: (s, [w]) => void (must(vpn(s).policies.get(Number(s.currentName))).prf = several(w, IKE_INTEGRITY)[0]) },
  ...off('prf', '<algorithm>', V2, 'The same as the integrity algorithm', (s) => void delete must(vpn(s).policies.get(Number(s.currentName))).prf),
  { syntax: 'group <numbers...>', modes: V2, help: `Diffie-Hellman groups, best first: ${DH_GROUPS.join(' | ')}`, choices: DH_GROUPS.map(String), run: (s, [w]) => {
    const [first, ...more] = [...new Set(words(w).map(group))];
    if (first === undefined) throw wrong(w);
    Object.assign(must(vpn(s).policies.get(Number(s.currentName))), { group: first, groups: more.length ? more : undefined });
  } },
  { syntax: 'protocol esp encryption <algorithms...>', modes: PROPOSAL, help: [...IKE_ENCRYPTION, ...GCM_ENCRYPTION].join(' | '), choices: [...IKE_ENCRYPTION, ...GCM_ENCRYPTION], run: (s, [w]) => void (must(vpn(s).proposals.get(s.currentName ?? '')).encryption = several(w, [...IKE_ENCRYPTION, ...GCM_ENCRYPTION]).join(' ')) },
  { syntax: 'protocol esp integrity <algorithms...>', modes: PROPOSAL, help: `${IKE_INTEGRITY.join(' | ')} | null (with aes-gcm)`, choices: [...IKE_INTEGRITY, 'null'], run: (s, [w]) => {
    const list = several(w?.replace(/\bsha-(\d)/g, 'sha$1').replace(/\bsha1\b|\bsha-1\b/g, 'sha'), [...IKE_INTEGRITY, 'null']);
    must(vpn(s).proposals.get(s.currentName ?? '')).integrity = list.join(' ');
  } },
  { syntax: 'crypto ikev2 enable <nameif> client-services port <1-65535>', modes: ['config'], help: 'IKEv2 here, for computers as well (port 443)', run: (s, [n, p]) => {
    if (int(p, 1, 65_535) !== 443) throw new Error('Client services use port 443');
    s.execute(`crypto ikev2 enable ${n}`);
  } },
  { syntax: 'no crypto ikev2 enable <nameif> client-services port <1-65535>', modes: ['config'], help: 'Stop negotiating on this interface', run: (s, [n]) => void vpn(s).enabled.delete(n!) },

  // ---- crypto map
  { syntax: 'crypto map <map> <number> set ikev1 transform-set <names...>', modes: ['config'], help: 'IKEv1 for this peer: transform sets to offer, best first', run: (s, [m, n, names]) => void (entry(s, m, n).v1 = known(s, words(names), 'transforms')) },
  { syntax: 'crypto map <map> <number> set pfs', modes: ['config'], help: 'A key exchange of its own for each tunnel (group14)', run: (s, [m, n]) => void (entry(s, m, n).pfs = 14) },
  { syntax: 'crypto map <map> <number> set pfs <group>', modes: ['config'], help: `A key exchange of its own for each tunnel: ${DH_GROUPS.map((g) => `group${g}`).join(' | ')}`, choices: DH_GROUPS.map((g) => `group${g}`), run: (s, [m, n, g]) => void (entry(s, m, n).pfs = group(g)) },
  { syntax: 'crypto map <map> <number> set security-association lifetime seconds <120-2147483647>', modes: ['config'], help: 'How long the keys of the traffic last', run: (s, [m, n, t]) => void (entry(s, m, n).saLifetime = int(t, 120, 2_147_483_647)) },
  { syntax: 'crypto map <map> <number> set connection-type <originate-only|answer-only|bidirectional>', modes: ['config'], help: 'Who may start the tunnel', choices: ['originate-only', 'answer-only', 'bidirectional'], run: (s, [m, n, w]) => {
    if (w !== 'originate-only' && w !== 'answer-only' && w !== 'bidirectional') throw wrong(w);
    entry(s, m, n).direction = w === 'bidirectional' ? undefined : w;
  } },
  { syntax: 'crypto map <map> <number> set trustpoint <name>', modes: ['config'], help: 'Certificate for IKEv1 with this peer', run: (s, [m, n, t]) => {
    if (!fw(s).pki.trustpoints.has(t!)) throw new Error(`Trustpoint ${t} does not exist (crypto ca trustpoint ${t})`);
    entry(s, m, n).trustpoint = t;
  } },
  ...(['reverse-route', 'reverse-route static'] as const).map((w): Command => ({ syntax: `crypto map <map> <number> set ${w}`, modes: ['config'], help: 'Static routes to the networks behind the peer', run: (s, [m, n]) => void (entry(s, m, n).reverseRoute = true) })),
  { syntax: 'crypto map <map> <number> set nat-t-disable', modes: ['config'], help: 'ESP stays outside UDP 4500, even behind a NAT', run: (s, [m, n]) => void (entry(s, m, n).noNatt = true) },
  ...([['ikev1 <rest...>', 'v1'], ['pfs', 'pfs'], ['pfs <group>', 'pfs'], ['security-association lifetime', 'saLifetime'], ['security-association lifetime seconds <n>', 'saLifetime'], ['connection-type', 'direction'], ['connection-type <type>', 'direction'], ['trustpoint', 'trustpoint'], ['trustpoint <name>', 'trustpoint'], ['reverse-route', 'reverseRoute'], ['nat-t-disable', 'noNatt']] as const).map(([w, key]): Command => ({ syntax: `no crypto map <map> <number> set ${w}`, modes: ['config'], help: 'Remove this setting', run: (s, [m, n]) => {
    const e = old(s, m, n);
    if (e) delete e[key];
  } })),
  { syntax: 'crypto ipsec security-association lifetime seconds <120-2147483647>', modes: ['config'], help: 'How long the keys of the traffic last (28800)', run: (s, [n]) => void (vpn(s).saLifetime = int(n, 120, 2_147_483_647)) },
  ...off('crypto ipsec security-association lifetime seconds', '<n>', ['config'], 'Eight hours', (s) => void (vpn(s).saLifetime = 28_800)),

  // ---- tunnel interfaces
  { syntax: 'crypto ipsec profile <name>', modes: CONFIG_MODES, help: 'Protection for tunnel interfaces', run: (s, [n]) => {
    const { profiles } = vpn(s);
    if (!profiles.has(n!)) profiles.set(n!, { proposals: [], v1: [] });
    s.currentName = n;
    s.mode = 'config-fw-ipsec-profile';
  } },
  { syntax: 'no crypto ipsec profile <name>', modes: ['config'], help: 'Remove the profile', run: (s, [n]) => {
    const i = fw(s).interfaces.find((x) => x.tunnel?.protection === n);
    if (i) throw new Error(`Profile ${n} is used by ${i.name}`);
    vpn(s).profiles.delete(n!);
  } },
  { syntax: 'set ikev2 ipsec-proposal <names...>', modes: PROFILE, help: 'Proposals to offer with IKEv2', run: (s, [w]) => void (profile(s).proposals = known(s, words(w), 'proposals')) },
  { syntax: 'set ikev1 transform-set <names...>', modes: PROFILE, help: 'Transform sets to offer with IKEv1', run: (s, [w]) => void (profile(s).v1 = known(s, words(w), 'transforms')) },
  { syntax: 'set pfs <group>', modes: PROFILE, help: 'A key exchange of its own for each tunnel', choices: DH_GROUPS.map((g) => `group${g}`), run: (s, [g]) => void (profile(s).pfs = group(g)) },
  { syntax: 'set security-association lifetime seconds <120-2147483647>', modes: PROFILE, help: 'How long the keys of the traffic last', run: (s, [n]) => void (profile(s).saLifetime = int(n, 120, 2_147_483_647)) },
  { syntax: 'set trustpoint <name>', modes: PROFILE, help: 'Certificate for IKEv1', run: (s, [t]) => void (profile(s).trustpoint = t) },
  { syntax: 'responder-only', modes: PROFILE, help: 'Wait for the other side to start', run: (s) => void (profile(s).responder = true) },
  { syntax: 'no responder-only', modes: PROFILE, help: 'Start the tunnel as well', run: (s) => void delete profile(s).responder },
  ...([['ikev2 ipsec-proposal', () => ({ proposals: [] })], ['ikev1 transform-set', () => ({ v1: [] })], ['pfs', () => ({ pfs: undefined })], ['security-association lifetime', () => ({ saLifetime: undefined })], ['trustpoint', () => ({ trustpoint: undefined })]] as const).flatMap(([w, clean]) => off(`set ${w}`, '<rest...>', PROFILE, 'Remove this setting', (s) => void Object.assign(profile(s), clean()))),
  { syntax: 'tunnel source interface <nameif>', modes: IF_MODES, help: 'The named interface the tunnel starts at', run: (s, [n]) => {
    const t = tunnel(s);
    const i = fw(s).interfaceNamed(n!) ?? fw(s).findIface(n!);
    t.source = i?.name ?? displayIfName(n!);
  } },
  { syntax: 'tunnel destination <ip>', modes: IF_MODES, help: 'Address of the far end', run: (s, [a]) => void (tunnel(s).destination = ip(a)) },
  { syntax: 'tunnel mode ipsec ipv4', modes: IF_MODES, help: 'IPsec without anything between (the only mode)', run: (s) => void (tunnel(s).mode = 'ipsec') },
  { syntax: 'tunnel protection ipsec profile <profile>', modes: IF_MODES, help: 'Encrypt with this profile', run: (s, [n]) => void (tunnel(s).protection = n) },
  ...off('tunnel source interface', '<nameif>', IF_MODES, 'No source', (s) => void delete tunnel(s).source),
  ...off('tunnel destination', '<ip>', IF_MODES, 'No far end', (s) => void delete tunnel(s).destination),
  ...off('tunnel protection ipsec profile', '<profile>', IF_MODES, 'No protection: the tunnel goes down', (s) => void delete tunnel(s).protection),

  // ---- tunnel-group
  { syntax: 'tunnel-group <name> general-attributes', modes: CONFIG_MODES, help: 'Policy of another site; for users also pool and login servers', run: (s, [n]) => {
    const d = fw(s);
    if (!d.vpn.groups.has(n!) && !d.users.profiles.has(n!)) throw new Error(`Create it first: tunnel-group ${n} type remote-access`);
    s.currentName = n;
    s.mode = 'config-tunnel-general';
  } },
  { syntax: 'default-group-policy <name>', modes: GENERAL, help: 'Policy for this tunnel group', run: (s, [n]) => {
    if (!fw(s).users.policies.has(n!)) throw new Error(`group-policy ${n} does not exist`);
    (site(s) ?? usersOnly(s)).policy = n;
  } },
  ...off('default-group-policy', '<name>', GENERAL, 'The default policy', (s) => void delete (site(s) ?? usersOnly(s)).policy),
  { syntax: 'strip-realm', modes: GENERAL, help: 'an@corp.vn logs in as an', run: (s) => void (usersOnly(s).stripRealm = true) },
  { syntax: 'no strip-realm', modes: GENERAL, help: 'Names stay as they were typed', run: (s) => void delete usersOnly(s).stripRealm },
  { syntax: 'address-pool (<nameif>) <name>', modes: GENERAL, help: 'Pool for users of one interface', run: (s, [, n]) => s.execute(`address-pool ${n}`) },
  { syntax: 'ikev1 pre-shared-key <key...>', modes: TUNNEL, help: 'The key both sides know, for IKEv1', run: (s, [k]) => {
    const g = siteOnly(s);
    Object.assign(g, { v1key: secret(k!), v1trustpoint: undefined });
  } },
  ...off('ikev1 pre-shared-key', '<key...>', TUNNEL, 'Forget the key', (s) => void delete siteOnly(s).v1key),
  { syntax: 'ikev1 trust-point <name>', modes: TUNNEL, help: 'Certificates instead of a key, for IKEv1', run: (s, [t]) => {
    if (!fw(s).pki.trustpoints.has(t!)) throw new Error(`Trustpoint ${t} does not exist (crypto ca trustpoint ${t})`);
    Object.assign(siteOnly(s), { v1trustpoint: t, v1key: undefined });
  } },
  ...off('ikev1 trust-point', '<name>', TUNNEL, 'No certificate', (s) => void delete siteOnly(s).v1trustpoint),
  { syntax: 'isakmp keepalive threshold <10-3600> retry <2-10>', modes: TUNNEL, help: 'Notice a peer that is gone', run: (s, [t, n]) => void (siteOnly(s).keepalive = { threshold: int(t, 10, 3600), retry: int(n, 2, 10) }) },
  { syntax: 'isakmp keepalive disable', modes: TUNNEL, help: 'Do not ask whether the peer is there', run: (s) => void (siteOnly(s).keepalive = 'disable') },
  ...off('isakmp keepalive', '<rest...>', TUNNEL, 'Back to the default', (s) => void delete siteOnly(s).keepalive),
  ...kept(TUNNEL, (s) => site(s) ?? usersOnly(s), 'ipsec ', [
    ['peer-id-validate <req|cert|nocheck>', 'Whether the name of the peer has to fit its certificate'],
    ['chain', 'Send the whole chain of certificates'],
    ['ikev1 user-authentication <xauth|hybrid|none>', 'Login of users with IKEv1'],
    ['ikev1 radius-sdi-xauth', 'One-time passwords'],
  ]),
  ...kept(GENERAL, (s) => site(s) ?? usersOnly(s), 'general ', [
    ['accounting-server-group <name>', 'Servers that keep the times users connect'],
    ['authorization-server-group <name>', 'Servers that say what users may do'],
    ['authorization-required', 'Users without an answer from those servers stay out'],
    ['secondary-authentication-server-group <name>', 'A second login'],
    ['username-from-certificate <fields...>', 'Which part of the certificate is the name'],
    ['password-management', 'Tell users that a password runs out'],
    ['password-management password-expire-in-days <0-180>', 'Tell users that a password runs out', 1],
    ['strip-group', 'Leave the group out of the name'],
    ['override-account-disable', 'Let accounts in that are switched off'],
    ['dhcp-server <address>', 'Addresses from a DHCP server'],
    ['nat-assigned-to-public-ip <nameif>', 'Translate users to their public address'],
    ['scep-enrollment enable', 'Users get certificates here'],
  ]),
  ...kept(PORTAL, usersOnly, 'webvpn ', [
    ['group-url <url> enable', 'An address that chooses this group', 2],
    ['customization <name>', 'Look of the login page'],
    ['nbns-server <address>', 'Names of Windows computers', 2],
    ['radius-reject-message', 'Show why a login was refused'],
    ['proxy-auth sdi', 'One-time passwords'],
    ['override-svc-download enable', 'No client download'],
    ['without-csd', 'No host scan'],
    ['dns-group <name>', 'DNS servers of this group'],
  ]),

  // ---- group-policy
  { syntax: 'vpn-session-timeout <minutes>', modes: POLICY, help: 'Longest connection in minutes, or none', run: (s, [n]) => void (policy(s).session = n === 'none' ? undefined : int(n, 1, 35_791_394)) },
  ...off('vpn-session-timeout', '<minutes>', POLICY, 'As long as users like', (s) => void delete policy(s).session),
  { syntax: 'group-lock value <name>', modes: POLICY, help: 'Only users who choose this tunnel group', run: (s, [n]) => void (policy(s).lock = n) },
  ...['no group-lock', 'no group-lock value <name>', 'group-lock none'].map((syntax): Command => ({ syntax, modes: POLICY, help: 'Any tunnel group', run: (s) => void delete policy(s).lock })),
  { syntax: 'address-pools value <names...>', modes: POLICY, help: 'Pools instead of the one of the tunnel group', run: (s, [w]) => {
    const names = words(w);
    for (const n of names) if (!fw(s).pools.has(n)) throw new Error(`ip local pool ${n} does not exist`);
    policy(s).pools = names;
  } },
  ...['no address-pools', 'no address-pools value <names...>', 'address-pools none'].map((syntax): Command => ({ syntax, modes: POLICY, help: 'The pool of the tunnel group', run: (s) => void delete policy(s).pools })),
  { syntax: 'vpn-filter none', modes: POLICY, help: 'No filter', run: (s) => void delete policy(s).filter },
  ...kept(POLICY, policy, '', [
    ['wins-server value <addresses...>', 'WINS servers', 1],
    ['split-dns value <names...>', 'Domains asked through the tunnel', 1],
    ['split-tunnel-all-dns <enable|disable>', 'All names through the tunnel'],
    ['dhcp-network-scope <address>', 'Network to ask the DHCP server for'],
    ['vpn-access-hours value <name>', 'When users may connect', 1],
    ['vlan <1-4094>', 'VLAN of these users'],
    ['pfs <enable|disable>', 'A key exchange of its own for each tunnel'],
    ['password-storage <enable|disable>', 'Clients may keep the password'],
    ['ip-comp <enable|disable>', 'Compression'],
    ['ipv6-vpn-tunnel-protocol <protocols...>', 'How users may connect over IPv6'],
    ['periodic-authentication certificate <1-168>', 'Check the certificate again every so many hours'],
    ['re-xauth <enable|disable>', 'Log in again when keys are renewed'],
    ['ipsec-udp <enable|disable>', 'IPsec in UDP'],
    ['backup-servers <rest...>', 'Other servers for the clients'],
    ['gateway-fqdn value <name>', 'Name of this firewall', 1],
    ['msie-proxy <rest...>', 'Proxy of the browser'],
    ['client-bypass-protocol <enable|disable>', 'IPv6 around the tunnel'],
    ['anyconnect-custom <rest...>', 'Settings of the client'],
    ['smartcard-removal-disconnect <enable|disable>', 'End the connection with the card'],
    ['security-group-tag value <2-65519>', 'Tag of these users', 1],
  ]),

  // ---- username attributes
  { syntax: 'username <name> attributes', modes: CONFIG_MODES, help: 'What is different for one user', run: (s, [n]) => {
    if (!fw(s).mgmt.users.has(n!)) throw new Error(`User ${n} does not exist: username ${n} password <password> first`);
    s.currentName = n;
    s.mode = 'config-username';
  } },
  { syntax: 'no username <name> attributes', modes: ['config'], help: 'Nothing special for this user', run: (s, [n]) => void fw(s).users.attributes.delete(n!) },
  { syntax: 'no username <name>', modes: ['config'], help: 'Delete a local user', run: (s, [n]) => {
    fw(s).mgmt.users.delete(n!);
    fw(s).users.attributes.delete(n!);
  } },
  { syntax: 'vpn-group-policy <name>', modes: USER, help: 'Group policy of this user', run: (s, [n]) => {
    if (!fw(s).users.policies.has(n!)) throw new Error(`group-policy ${n} does not exist`);
    user(s).policy = n;
  } },
  { syntax: 'service-type <admin|nas-prompt|remote-access>', modes: USER, help: 'admin | nas-prompt (command line) | remote-access (VPN only)', choices: ['admin', 'nas-prompt', 'remote-access'], run: (s, [w]) => {
    if (w !== 'admin' && w !== 'nas-prompt' && w !== 'remote-access') throw wrong(w);
    user(s).service = w;
  } },
  { syntax: 'vpn-filter value <name>', modes: USER, help: 'Extended access list: what this user may reach', run: (s, [n]) => {
    if (!fw(s).engine.policy.acls.has(n!)) throw new Error(`access-list ${n} does not exist`);
    user(s).filter = n;
  } },
  { syntax: 'vpn-framed-ip-address <ip> <mask>', modes: USER, help: 'This user always gets this address', run: (s, [a, m]) => void Object.assign(user(s), { address: ip(a), mask: parsePrefix(m!) }) },
  { syntax: 'group-lock value <name>', modes: USER, help: 'Only by this tunnel group', run: (s, [n]) => void (user(s).lock = n) },
  { syntax: 'vpn-simultaneous-logins <0-100>', modes: USER, help: 'Connections at once', run: (s, [n]) => void (user(s).logins = int(n, 0, 100)) },
  { syntax: 'vpn-idle-timeout <minutes>', modes: USER, help: 'Minutes without traffic, or none', run: (s, [n]) => void (user(s).idle = n === 'none' ? 'none' : int(n, 1, 35_791_394)) },
  { syntax: 'vpn-session-timeout <minutes>', modes: USER, help: 'Longest connection in minutes', run: (s, [n]) => void (user(s).session = n === 'none' ? undefined : int(n, 1, 35_791_394)) },
  ...([['vpn-group-policy', 'policy'], ['service-type', 'service'], ['vpn-filter', 'filter'], ['vpn-framed-ip-address', 'address'], ['group-lock', 'lock'], ['vpn-simultaneous-logins', 'logins'], ['vpn-idle-timeout', 'idle'], ['vpn-session-timeout', 'session']] as const).flatMap(([w, key]) => off(w, '<rest...>', USER, 'As the group policy says', (s) => void delete user(s)[key])),
  ...kept(USER, user, '', [
    ['ssh authentication <rest...>', 'Public key for SSH'],
    ['vpn-tunnel-protocol <protocols...>', 'How this user may connect'],
    ['vpn-access-hours value <name>', 'When this user may connect', 1],
    ['password-storage <enable|disable>', 'The client may keep the password'],
    ['memberof <groups...>', 'Groups of this user'],
  ]),

  // ---- webvpn
  ...kept(WEBVPN, (s) => fw(s).users as Holder, '', [
    ['anyconnect image <file> <1-65535>', 'Client offered for download', 3],
    ['anyconnect image <file> <1-65535> regex <text...>', 'Client offered for download', 3],
    ['anyconnect profiles <name> <file>', 'Settings file for the clients', 3],
    ['port <1-65535>', 'Port of the login page'],
    ['dtls port <1-65535>', 'Port of DTLS'],
    ['anyconnect-essentials', 'Clients only, no portal'],
    ['http-headers', 'Security headers'],
    ['hostscan image <file>', 'Host scan'],
    ['hostscan enable', 'Check the computers of users'],
    ['cache', 'Cache of the portal'],
    ['error-recovery disable', 'No recovery'],
    ['default-idle-timeout <60-86400>', 'Idle time of the portal'],
    ['keepout <text...>', 'Text when the portal is closed'],
    ['csd image <file>', 'Secure desktop'],
    ['csd enable', 'Secure desktop'],
  ]),

  // ---- show and clear
  { syntax: 'show crypto ikev1 sa', modes: EXEC, help: 'IKEv1 negotiations with VPN peers', run: (s) => showIkev1(fw(s)) },
  { syntax: 'show crypto ikev1 sa detail', modes: EXEC, help: 'IKEv1 negotiations in full', run: (s) => showIkev1(fw(s), true) },
  { syntax: 'show crypto ikev2 stats', modes: EXEC, help: 'IKEv2 negotiations since the start', run: (s) => stats(fw(s), 2) },
  { syntax: 'show crypto ikev1 stats', modes: EXEC, help: 'IKEv1 negotiations since the start', run: (s) => stats(fw(s), 1) },
  { syntax: 'clear crypto ikev1 sa', modes: ['privileged'], help: 'Take the IKEv1 tunnels down', run: (s) => allGone(s, (t) => t.v === 1) },
  { syntax: 'clear crypto ikev1 sa <ip>', modes: ['privileged'], help: 'Take one tunnel down', run: (s, [a]) => allGone(s, (t) => t.peer === a) },
  { syntax: 'clear crypto ikev2 sa <ip>', modes: ['privileged'], help: 'Take one tunnel down', run: (s, [a]) => allGone(s, (t) => t.peer === a) },
  { syntax: 'clear crypto ipsec sa peer <ip>', modes: ['privileged'], help: 'Take one tunnel down', run: (s, [a]) => allGone(s, (t) => t.peer === a) },
  { syntax: 'vpn-sessiondb logoff ipaddress <ip>', modes: ['privileged'], help: 'Take the tunnel of one site down', run: (s, [a]) => allGone(s, (t) => t.peer === a) },
  { syntax: 'vpn-sessiondb logoff l2l', modes: ['privileged'], help: 'Take every site-to-site tunnel down', run: (s) => allGone(s, () => true) },
  { syntax: 'vpn-sessiondb logoff tunnel-group <name>', modes: ['privileged'], help: 'Disconnect everybody of one tunnel group', run: (s, [n]) => {
    fw(s).users.endAll((x) => x.profile === n);
    allGone(s, (t) => t.peer === n);
  } },
  { syntax: 'show crypto map', modes: EXEC, help: 'Crypto maps and where they are used', run: (s) => showMaps(fw(s)) },
  { syntax: 'show crypto ipsec profile', modes: EXEC, help: 'Profiles of tunnel interfaces', run: (s) => [...vpn(s).profiles].map(([n, p]) => [`IPsec profile ${n}`, `    IKEv2 proposals: ${p.proposals.join(' ') || 'none'}`, `    IKEv1 transform sets: ${p.v1.join(' ') || 'none'}`, `    PFS (Y/N): ${p.pfs === undefined ? 'N' : `Y, group${p.pfs}`}`, `    Used by: ${fw(s).interfaces.filter((i) => i.tunnel?.protection === n).map((i) => i.name).join(', ') || 'nothing'}`].join('\n')).join('\n') || 'No IPsec profiles' },
];

function tunnel(s: Session) {
  fw(s);
  const { tunnel: t } = iface(s);
  if (!t) throw new Error('Only for a tunnel interface');
  return t;
}

function showIkev1(d: Firewall, detail = false): string {
  const list = [...d.vpn.tunnels.values()].filter((t) => t.v === 1 && t.state !== 'down');
  if (!list.length) return 'There are no IKEv1 SAs';
  const now = d.network?.scheduler.now ?? 0;
  const active = list.filter((t) => t.state === 'up').length;
  return [
    'IKEv1 SAs:', '',
    `   Active SA: ${active}`,
    '    Rekey SA: 0 (A tunnel will report 1 Active and 1 Rekey SA during rekey)',
    `Total IKE SA: ${list.length}`, '',
    ...list.flatMap((t, k) => {
      const [encryption, hash, g] = (t.ike ?? '//').split('/');
      const auth = d.vpn.groups.get(t.peer)?.v1trustpoint ? 'rsa' : 'preshared';
      return [
        `${k + 1}   IKE Peer: ${t.peer}`,
        `    Type    : L2L             Role    : ${t.initiator ? 'initiator' : 'responder'}`,
        `    Rekey   : no              State   : ${t.state === 'up' ? 'MM_ACTIVE' : t.initiator ? (t.keys ? 'MM_WAIT_MSG6' : t.ike ? 'MM_WAIT_MSG4' : 'MM_WAIT_MSG2') : t.keys ? 'MM_WAIT_MSG5' : 'MM_WAIT_MSG3'}`,
        ...(detail ? [`    Encrypt : ${encryption!.padEnd(16)}Hash    : ${hash}`, `    Auth    : ${auth.padEnd(16)}Lifetime: ${d.vpn.lifetime(t)}`, ...(t.upSince === undefined ? [] : [`    Lifetime Remaining: ${d.vpn.lifetime(t) - Math.floor((now - t.upSince) / 1000)}`]), `    D-H     : ${g}`] : []),
      ];
    }),
  ].join('\n');
}

function stats(d: Firewall, v: 1 | 2): string {
  const list = [...d.vpn.tunnels.values()].filter((t) => (t.v ?? 2) === v);
  const count = (f: (t: Tunnel) => boolean) => list.filter(f).length;
  return [`Global IKEv${v} Statistics`, `  Active Tunnels:              ${count((t) => t.state === 'up')}`, `  In Negotiation:              ${count((t) => t.state === 'init' || t.state === 'auth')}`, `  Failed:                      ${count((t) => t.state === 'down' && t.error !== undefined)}`, `  Out Packets:                 ${list.reduce((n, t) => n + t.sent.packets, 0)}`, `  In Packets:                  ${list.reduce((n, t) => n + t.received.packets, 0)}`].join('\n');
}

function showMaps(d: Firewall): string {
  const lines = d.vpn.entries.flatMap((e) => {
    const on = e.tunnel ?? [...d.vpn.mapOn].filter(([, m]) => m === e.map).map(([n]) => n).join(', ');
    return [
      `Crypto Map: "${e.map}" ${e.seq} ${on ? `interface: ${on}` : '(not on any interface)'}`,
      ...(e.peers.length ? [`    Peer${e.peers.length > 1 ? 's' : ''}: ${e.peers.join(', ')}${e.peers.some((p) => d.vpn.isUp(p)) ? ' (up)' : ''}`] : []),
      ...(e.acl ? [`    access-list ${e.acl}`] : []),
      ...(e.dynamic ? [`    dynamic map ${e.dynamic}`] : []),
      `    IKEv1 transform sets: ${e.v1?.join(' ') || 'none'}    IKEv2 proposals: ${e.proposals.join(' ') || 'none'}`,
      `    PFS (Y/N): ${e.pfs === undefined ? 'N' : `Y, group${e.pfs}`}    Security association lifetime: ${e.saLifetime ?? d.vpn.saLifetime} seconds`,
    ];
  });
  return lines.join('\n') || 'No crypto maps found.';
}

/** `interface Tunnel1` in the configuration: the source goes by its name. */
export function firewallTunnelLine(d: Firewall, line: string): string {
  const m = /^ tunnel source (\S+)$/.exec(line);
  if (!m || isV6(m[1]!)) return line;
  return ` tunnel source interface ${d.findIface(m[1]!)?.nameif ?? m[1]}`;
}
