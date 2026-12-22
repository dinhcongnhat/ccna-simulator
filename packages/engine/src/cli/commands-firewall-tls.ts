import { NoSuchCommand } from '../core/input-error';
import { Firewall } from '../devices/firewall';
import type { AddrSpec } from '../security/policy';
import { SslPolicy } from '../security/tls';
import { pkiCommands } from './commands-pki';
import { CONFIG_MODES, EXEC, ip, wrong, type Command, type Mode, type Session } from './common';

/** Firewall commands for reading HTTPS: the CA it signs with, and what is decrypted. */

const fw = (s: Session): Firewall => {
  if (!(s.device instanceof Firewall)) throw new NoSuchCommand();
  return s.device;
};
const SSL: Mode[] = ['config-ssl-policy'];
const CLASS: Mode[] = ['config-fw-pmap-c'];

const policy = (s: Session): SslPolicy => fw(s).engine.sslPolicies.get(s.currentName!)!;

function server(s: Session, text: string): AddrSpec {
  const [k = '', name, ...rest] = text.trim().split(/\s+/);
  if (rest.length || name === undefined) throw wrong(rest[0] ?? k);
  if (k.toLowerCase() === 'host') return { k: 'host', ip: ip(name) };
  const { networks, groups } = fw(s).engine.policy;
  if (k.toLowerCase() === 'object') {
    if (!networks.has(name)) throw new Error(`object network ${name} does not exist`);
    return { k: 'object', name };
  }
  if (k.toLowerCase() !== 'object-group') throw wrong(k);
  if (!groups.has(name)) throw new Error(`object-group ${name} does not exist`);
  return { k: 'group', name };
}
const domain = (d: string | undefined): string => {
  const name = d!.toLowerCase().replace(/^\*\./, '');
  if (!/^[\w-]+(\.[\w-]+)*$/.test(name)) throw wrong(d);
  return name;
};
const same = (a: AddrSpec) => (b: AddrSpec) => JSON.stringify(a) === JSON.stringify(b);

export const FIREWALL_TLS_COMMANDS: Command[] = [
  ...pkiCommands('ca', (s) => fw(s).pki, ({ device }, name) => {
    const d = device as Firewall;
    const read = [...d.engine.sslPolicies.values()].find((p) => p.ca === name);
    if (read) return `ssl-policy ${read.name}`;
    if (d.sslTrust === name) return 'ssl trust-point';
    const group = [...d.vpn.groups.values()].find((g) => g.trustpoint === name)?.peer ?? [...d.users.profiles.values()].find((g) => g.trustpoint === name)?.name;
    return group && `tunnel-group ${group}`;
  }),
  { syntax: 'ssl trust-point <trustpoint>', modes: ['config'], help: 'The certificate VPN users are shown', run: (s, [n]) => {
    if (!fw(s).pki.trustpoints.has(n!)) throw new Error(`Trustpoint ${n} does not exist (crypto ca trustpoint ${n})`);
    fw(s).sslTrust = n;
  } },
  ...['no ssl trust-point', 'no ssl trust-point <trustpoint>'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'Show a temporary certificate again', run: (s) => void (fw(s).sslTrust = undefined) })),

  { syntax: 'ssl-policy <name>', modes: CONFIG_MODES, help: 'Which HTTPS connections the firewall reads', run: (s, [n]) => {
    const { sslPolicies } = fw(s).engine;
    if (!sslPolicies.has(n!)) sslPolicies.set(n!, new SslPolicy(n!));
    s.currentName = n;
    s.mode = 'config-ssl-policy';
  } },
  { syntax: 'no ssl-policy <name>', modes: ['config'], help: 'Delete the policy', run: (s, [n]) => {
    const e = fw(s).engine;
    if (e.activeSsl === n) throw new Error(`ssl-policy ${n} is in use by policy-map global_policy`);
    if (!e.sslPolicies.delete(n!)) throw new Error(`ssl-policy ${n} does not exist`);
  } },
  { syntax: 'decrypt resign <trustpoint>', modes: SSL, help: 'Read HTTPS to any other site, with a certificate signed again by this authority', run: (s, [n]) => {
    const { pki } = fw(s);
    if (!pki.trustpoints.has(n!)) throw new Error(`Trustpoint ${n} does not exist (crypto ca trustpoint ${n})`);
    if (!pki.isAuthority(pki.trustpoints.get(n!))) throw new Error(`Trustpoint ${n} is not a certificate authority: it needs enrollment self, or a certificate for an authority (ca-certificate)`);
    policy(s).ca = n;
  } },
  ...['no decrypt resign', 'no decrypt resign <trustpoint>'].map((syntax): Command => ({ syntax, modes: SSL, help: 'Leave other sites alone', run: (s) => void (policy(s).ca = undefined) })),
  { syntax: 'decrypt known-key <server...>', modes: SSL, help: 'host <ip> | object <name> | object-group <name>: one of our own servers, whose key the firewall holds', run: (s, [t]) => {
    const spec = server(s, t!);
    if (!policy(s).servers.some(same(spec))) policy(s).servers.push(spec);
  } },
  { syntax: 'no decrypt known-key <server...>', modes: SSL, help: 'Give up the key of a server', run: (s, [t]) => {
    const { servers } = policy(s);
    const k = servers.findIndex(same(server(s, t!)));
    if (k < 0) throw new Error('No such server');
    servers.splice(k, 1);
  } },
  { syntax: 'bypass domain <domain>', modes: SSL, help: 'Never read this domain or anything under it', run: (s, [d]) => {
    if (!policy(s).bypass.includes(domain(d))) policy(s).bypass.push(domain(d));
  } },
  { syntax: 'no bypass domain <domain>', modes: SSL, help: 'Read this domain again', run: (s, [d]) => {
    const { bypass } = policy(s);
    const k = bypass.indexOf(domain(d));
    if (k < 0) throw new Error('No such domain');
    bypass.splice(k, 1);
  } },
  { syntax: 'inspect tls <policy>', modes: CLASS, help: 'Decrypt HTTPS as this ssl-policy says, so that IPS can read it', run: (s, [n]) => {
    const e = fw(s).engine;
    if (!e.sslPolicies.has(n!)) throw new Error(`ssl-policy ${n} does not exist`);
    e.activeSsl = n;
  } },
  ...['no inspect tls', 'no inspect tls <policy>'].map((syntax): Command => ({ syntax, modes: CLASS, help: 'Stop reading HTTPS', run: (s) => void (fw(s).engine.activeSsl = undefined) })),
  { syntax: 'show ssl-policy', modes: EXEC, help: 'Policies for HTTPS and how many sessions they met', run: (s) => {
    const e = fw(s).engine;
    const open = [...e.conns.values()].filter((c) => c.tls).length;
    const rows = [...e.sslPolicies.values()].flatMap((p) => [
      `ssl-policy ${p.name}${e.activeSsl === p.name ? ' (in use)' : ''}`,
      ...p.config().slice(1).map((l) => ` ${l}`),
      `  sessions: ${p.counts.resign} signed again, ${p.counts['known-key']} with the key of the server, ${p.counts.bypass} bypassed, ${p.counts.untouched} not decrypted`,
    ]);
    return rows.length ? [...rows, `Decrypted connections open now: ${open}`].join('\n') : 'No ssl-policy is configured';
  } },
];

/** Running-config lines. */
export function firewallTlsConfig(d: Firewall): string[][] {
  const e = d.engine;
  return [
    d.pki.config('ca'),
    d.sslTrust ? [`ssl trust-point ${d.sslTrust}`] : [],
    [...e.sslPolicies.values()].flatMap((p) => p.config()),
  ];
}
