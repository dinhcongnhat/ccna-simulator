import { fingerprint, decodeCertificate, DAY, serialText, type Certificate, type Pki, type Trustpoint } from '../security/pki';
import { CONFIG_MODES, EXEC, int, wrong, type Command, type Mode, type Session } from './common';

/**
 * Keys, certificates and being an authority. Routers say `crypto pki`, firewalls `crypto ca`; apart from that
 * word the commands are the same.
 */

const POINT: Mode[] = ['config-ca-trustpoint'];
const CHAIN: Mode[] = ['config-ca-chain'];
const SERVER: Mode[] = ['config-ca-server'];
const date = (ms: number): string => new Date(ms).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');

const show = (c: Certificate, title: string, t: Trustpoint): string =>
  [`${title}\n  Status: Available`, `  Certificate Serial Number (hex): ${serialText(c.serial)}`, `  Certificate Usage: ${c.ca ? 'Signature (certificate authority)' : 'General Purpose'}`, `  Issuer: ${c.issuer}`, `  Subject: ${c.subject}`, ...(c.san?.length ? [`  Subject Alternative Names: ${c.san.join(', ')}`] : []), `  Validity Date:\n    start date: ${date(c.from)}\n    end   date: ${date(c.to)}`, `  Fingerprint: ${fingerprint(c)}`, `  Associated Trustpoints: ${t.name}`].join('\n');

export function pkiCommands(word: 'ca' | 'pki', pkiOf: (s: Session) => Pki, usedBy: (s: Session, name: string) => string | undefined): Command[] {
  const c = `crypto ${word}`;
  const point = (s: Session, name = s.currentName): Trustpoint => {
    const t = pkiOf(s).trustpoints.get(name ?? '');
    if (!t) throw new Error(`Trustpoint ${name} does not exist (${c} trustpoint ${name})`);
    return t;
  };
  const server = (s: Session) => {
    const { server } = pkiOf(s);
    if (!server) throw new Error(`This device is not a certificate authority (${c} server)`);
    return server;
  };
  const waited = (s: Session, start: (done: (r: string) => void) => void): string => {
    let result = 'the certificate authority does not answer';
    start((r) => void (result = r));
    s.device.network?.run();
    return result;
  };
  const authenticate = (s: Session, name: string | undefined): string => {
    const t = point(s, name);
    if (t.enrollment !== 'url') throw new Error(`Trustpoint ${t.name} has no enrollment url; add the certificate under ${c} certificate chain ${t.name}`);
    const error = waited(s, (done) => pkiOf(s).authenticate(t, (e) => done(e ?? '')));
    if (error) throw new Error(`% Error in receiving Certificate Authority certificate: ${error}`);
    const own = t.authority![0]!;
    return `Certificate has the following attributes:\n       Subject: ${own.subject}\n   Fingerprint: ${fingerprint(own)}\n${t.authority!.slice(1).map((a) => `     Signed by: ${a.subject}\n`).join('')}Compare the fingerprint with the administrator of the authority.\nTrustpoint CA certificate accepted.`;
  };
  const enroll = (s: Session, name: string | undefined): string => {
    const t = point(s, name);
    const result = waited(s, (done) => pkiOf(s).enroll(t, done));
    if (result === 'granted') return `% The subject name in the certificate will include: ${t.subject}\nThe certificate has been granted by CA!`;
    if (result === 'pending') return `% Certificate request sent to Certificate Authority\n% It waits for an administrator there. Enter ${c} enroll ${t.name} again once it was granted.`;
    throw new Error(`% Certificate enrollment failed: ${result}`);
  };
  const which = (w: string | undefined): number | 'all' => (w?.toLowerCase() === 'all' ? 'all' : int(w, 1, 100_000));
  const serial = (w: string | undefined): number => {
    const n = parseInt((w ?? '').replace(/^0x/i, ''), 16);
    if (!/^(0x)?[\da-f]{1,8}$/i.test(w ?? '')) throw wrong(w);
    return n;
  };
  const named = word === 'pki' ? ' <name>' : '';
  const rest = (args: string[]): string | undefined => args[word === 'pki' ? 1 : 0];

  return [
    { syntax: 'crypto key generate ecdsa label <label>', modes: ['config'], help: 'Make a key pair for a certificate', run: (s, [n]) => {
      pkiOf(s).generate(n!);
      return `INFO: The name for the keys will be: ${n}\nKeypair generation process begin. Please wait...`;
    } },
    { syntax: 'crypto key import ecdsa label <label> <private-key>', modes: ['config'], help: 'Put a key pair back, or copy one from another device', run: (s, [n, k]) => {
      if (!/^[\da-f]{64}$/i.test(k!)) throw wrong(k);
      pkiOf(s).keys.set(n!, k!.toLowerCase());
    } },
    ...['no crypto key import ecdsa label <label>', 'no crypto key import ecdsa label <label> <private-key>', 'crypto key zeroize ecdsa label <label>'].map((syntax): Command => ({ syntax, modes: ['config'], help: 'Destroy a key pair', run: (s, [n]) => {
      if (!pkiOf(s).keys.delete(n!)) throw new Error(`There is no key pair ${n}`);
    } })),
    { syntax: 'show crypto key mypubkey ecdsa', modes: EXEC, help: 'Key pairs of this device', run: (s) => [...pkiOf(s).keys.keys()].map((n) => `Key name: ${n}\n Usage: General Purpose Key\n Key type: EC (secp256r1)`).join('\n') || 'No key pairs' },

    { syntax: `${c} trustpoint <name>`, modes: CONFIG_MODES, help: 'An authority: our own, or one that signs our certificate', run: (s, [n]) => {
      pkiOf(s).trustpoint(n!);
      s.currentName = n;
      s.mode = 'config-ca-trustpoint';
    } },
    { syntax: `no ${c} trustpoint <name>`, modes: ['config'], help: 'Remove it, and its certificates', run: (s, [n]) => {
      const pki = pkiOf(s);
      const user = usedBy(s, n!) ?? (pki.server?.name === n && pki.server?.running ? 'the certificate authority of this device' : undefined);
      if (user) throw new Error(`Trustpoint ${n} is used by ${user}`);
      if (pki.server?.name === n) return pki.removeServer();
      pki.trustpoints.delete(n!);
    } },
    ...(['self', 'terminal'] as const).map((kind): Command => ({ syntax: `enrollment ${kind}`, modes: POINT, help: kind === 'self' ? 'An authority that signs itself (a root)' : 'Certificates are typed in under certificate chain', run: (s) => void Object.assign(point(s), { enrollment: kind, url: undefined, certificate: undefined, ...(kind === 'self' ? { authority: undefined } : {}) }) })),
    ...(word === 'pki' ? [{ syntax: 'enrollment selfsigned', modes: POINT, help: 'An authority that signs itself (a root)', run: (s: Session) => void Object.assign(point(s), { enrollment: 'self', url: undefined, certificate: undefined, authority: undefined }) } satisfies Command] : []),
    { syntax: 'enrollment url <url>', modes: POINT, help: 'Ask the authority at http://<address>', run: (s, [u]) => {
      if (!/^http:\/\/([\w.-]+|\[[\da-f:]+\])(:\d+)?(\/\S*)?$/i.test(u!)) throw wrong(u);
      const t = point(s);
      if (t.url !== u) Object.assign(t, { enrollment: 'url', url: u, authority: undefined, certificate: undefined, crl: undefined });
    } },
    { syntax: 'subject-name <name...>', modes: POINT, help: 'Who the certificate is for: CN=...', run: (s, [n]) => {
      if (!/^CN=.{1,120}$/i.test(n!)) throw wrong(n);
      const t = point(s);
      if (t.subject !== n) Object.assign(t, { subject: n, ...(t.enrollment === 'self' ? { certificate: undefined } : {}) });
    } },
    ...['no subject-name', 'no subject-name <name...>'].map((syntax): Command => ({ syntax, modes: POINT, help: 'Back to the name of the trustpoint', run: (s) => void (point(s).subject = `CN=${point(s).name}`) })),
    { syntax: 'subject-alt-name <names...>', modes: POINT, help: 'Other names and addresses the certificate is good for', run: (s, [n]) => void (point(s).san = n!.split(/\s+/)) },
    ...['no subject-alt-name', 'no subject-alt-name <names...>'].map((syntax): Command => ({ syntax, modes: POINT, help: 'No other names', run: (s) => void (point(s).san = undefined) })),
    { syntax: 'keypair <label>', modes: POINT, help: 'The key pair to use (crypto key generate ecdsa label ...)', run: (s, [n]) => {
      const pki = pkiOf(s);
      if (!pki.keys.has(n!)) throw new Error(`There is no key pair ${n} (crypto key generate ecdsa label ${n})`);
      point(s).keypair = n;
    } },
    ...['no keypair', 'no keypair <label>'].map((syntax): Command => ({ syntax, modes: POINT, help: 'Forget the key pair', run: (s) => void (point(s).keypair = undefined) })),
    { syntax: 'ca-certificate', modes: POINT, help: 'Ask for a certificate that may sign others: an authority below another one', run: (s) => void (point(s).subCa = true) },
    { syntax: 'no ca-certificate', modes: POINT, help: 'An ordinary certificate', run: (s) => void (point(s).subCa = undefined) },
    { syntax: 'revocation-check <method>', modes: POINT, help: 'crl (ask the authority which certificates it took back) | none', choices: ['crl', 'none'], run: (s, [m]) => {
      if (m !== 'crl' && m !== 'none') throw wrong(m);
      point(s).checkCrl = m === 'crl' || undefined;
    } },
    ...['no revocation-check', 'no revocation-check <method>'].map((syntax): Command => ({ syntax, modes: POINT, help: 'Do not check', run: (s) => void (point(s).checkCrl = undefined) })),
    { syntax: `${c} authenticate <trustpoint>`, modes: ['config'], help: 'Fetch the certificate of the authority', run: (s, [n]) => authenticate(s, n) },
    { syntax: `${c} enroll <trustpoint>`, modes: ['config'], help: 'Ask the authority for our certificate', run: (s, [n]) => enroll(s, n) },
    { syntax: `${c} crl request <trustpoint>`, modes: ['config'], help: 'Fetch the revocation list now', run: (s, [n]) => {
      const t = point(s, n);
      pkiOf(s).refresh(t);
      s.device.network?.run();
      return t.crl ? `CRL of ${t.crl.issuer}: ${t.crl.serials.length} revoked` : '% The revocation list could not be fetched';
    } },
    { syntax: `${c} certificate chain <trustpoint>`, modes: CONFIG_MODES, help: 'The certificates themselves', run: (s, [n]) => {
      point(s, n);
      s.currentName = n;
      s.mode = 'config-ca-chain';
      const t = point(s);
      if (t.enrollment !== 'self') t.authority = undefined;
    } },
    { syntax: 'certificate ca <data>', modes: CHAIN, help: 'The authority; one line each, up to the root', run: (s, [d]) => {
      const t = point(s);
      const cert = decodeCertificate(d!);
      t.authority = [...(t.authority ?? []).filter((a) => a.key !== cert.key), cert];
    } },
    { syntax: 'certificate <data>', modes: CHAIN, help: 'Our own certificate', run: (s, [d]) => void (point(s).certificate = decodeCertificate(d!)) },
    { syntax: `no ${c} certificate chain <trustpoint>`, modes: ['config'], help: 'Remove the certificates', run: (s, [n]) => void Object.assign(point(s, n), { authority: undefined, certificate: undefined }) },
    { syntax: `show ${c} certificates`, modes: EXEC, help: 'Certificates of this device and their authorities', run: (s) => {
      const pki = pkiOf(s);
      const all = [...pki.trustpoints.values()].flatMap((t) => (t.enrollment === 'self' ? pki.chainOf(t).map((x) => show(x, 'CA Certificate', t)) : [...(t.certificate ? [show(t.certificate, t.certificate.ca ? 'CA Certificate (of this device)' : 'Certificate', t)] : []), ...(t.authority ?? []).map((x) => show(x, 'CA Certificate', t))]));
      return all.join('\n\n') || 'No certificates';
    } },
    { syntax: `show ${c} crls`, modes: EXEC, help: 'Revocation lists that were fetched', run: (s) => [...pkiOf(s).trustpoints.values()].flatMap((t) => (t.crl ? [`CRL Issuer Name: ${t.crl.issuer}\n    LastUpdate: ${date(t.crl.at)}\n    Revoked certificates: ${t.crl.serials.map(serialText).join(', ') || 'none'}`] : [])).join('\n') || 'No revocation lists' },

    // ---- being the authority
    { syntax: `${c} server${named}`, modes: CONFIG_MODES, help: 'Make this device a certificate authority', run: (s, [n]) => {
      pkiOf(s).createServer(n ?? 'LOCAL-CA-SERVER');
      s.mode = 'config-ca-server';
    } },
    { syntax: `no ${c} server${named}`, modes: ['config'], help: 'Stop being an authority', run: (s) => pkiOf(s).removeServer() },
    { syntax: 'issuer-name <name...>', modes: SERVER, help: 'The name of the authority: CN=...', run: (s, [n]) => {
      if (!/^CN=.{1,120}$/i.test(n!)) throw wrong(n);
      if (server(s).running) throw new Error('Shut the authority down first (shutdown)');
      const t = pkiOf(s).authority!;
      if (t.subject !== n) Object.assign(t, { subject: n, certificate: undefined });
    } },
    { syntax: 'lifetime certificate <days>', modes: SERVER, help: 'How long certificates are good for (1 to 1825 days)', run: (s, [n]) => void (server(s).days = int(n, 1, 1825)) },
    { syntax: 'grant auto', modes: SERVER, help: 'Sign every request; those of other authorities still wait', run: (s) => void (server(s).auto = true) },
    { syntax: 'no grant auto', modes: SERVER, help: 'Every request waits for an administrator', run: (s) => void (server(s).auto = false) },
    { syntax: 'database entry <serial> <state> <expires> <subject...>', modes: SERVER, help: 'A certificate that was issued (written by the device)', run: (s, [n, state, to, subject]) => {
      const { entries } = server(s);
      if (!['valid', 'revoked'].includes(state!) || !Number.isFinite(Number(to))) throw wrong(state);
      const e = { serial: serial(n), subject: subject!, to: Number(to), ...(state === 'revoked' ? { revoked: true } : {}) };
      const at = entries.findIndex((x) => x.serial === e.serial);
      if (at >= 0) entries[at] = e;
      else entries.push(e);
    } },
    { syntax: 'no shutdown', modes: SERVER, help: 'Start answering requests on TCP 80', run: (s) => {
      const pki = pkiOf(s);
      if (!pki.isAuthority(pki.authority)) throw new Error(`The trustpoint ${server(s).name} has no certificate for an authority yet: authenticate and enroll it first`);
      server(s).running = true;
      return 'INFO: Certificate Server enabled.';
    } },
    { syntax: 'shutdown', modes: SERVER, help: 'Stop answering', run: (s) => void (server(s).running = false) },
    { syntax: `${c} server${named} grant <request>`, modes: EXEC, help: 'Sign a waiting request: its number, or all', run: (s, args) => {
      server(s);
      const n = pkiOf(s).grant(which(rest(args)));
      if (!n) throw new Error('% No such request');
      return `${n} request${n > 1 ? 's' : ''} granted; the device gets its certificate when it asks again`;
    } },
    { syntax: `${c} server${named} reject <request>`, modes: EXEC, help: 'Turn a waiting request down', run: (s, args) => {
      if (!pkiOf(s).reject(which(rest(args)))) throw new Error('% No such request');
    } },
    { syntax: `${c} server${named} revoke <serial>`, modes: EXEC, help: 'Take a certificate back', run: (s, args) => {
      const n = serial(rest(args));
      if (!pkiOf(s).revoke(n)) throw new Error('% No certificate with this serial number');
      return `% Certificate ${serialText(n)} successfully revoked.`;
    } },
    { syntax: `show ${c} server`, modes: EXEC, help: 'State of the authority, waiting requests and issued certificates', run: (s) => {
      const pki = pkiOf(s);
      const cs = server(s);
      const own = pki.chainOf(pki.authority)[0];
      return [
        `Certificate Server ${cs.name}:`,
        `    Status: ${cs.running ? 'enabled' : 'disabled'}`,
        `    Issuer name: ${pki.authority?.subject}`,
        ...(own ? [`    CA cert fingerprint: ${fingerprint(own)}`, `    CA certificate expiration timer: ${date(own.to)}`] : ['    CA certificate: none yet']),
        `    Granting mode is: ${cs.auto ? 'auto' : 'manual'}`,
        `    Certificate lifetime: ${cs.days} days (${cs.days * (DAY / 3_600_000)} hours)`,
        '    Requests waiting:',
        ...(cs.waiting.length ? cs.waiting.map((w) => `      ${String(w.id).padEnd(5)} ${w.granted ? 'granted ' : 'pending '} ${w.from.padEnd(20)} ${w.request.subject}${w.request.ca ? ' (authority)' : ''}`) : ['      none']),
        '    Certificates issued:',
        ...(cs.entries.length ? cs.entries.map((e) => `      ${serialText(e.serial)}  ${e.revoked ? 'revoked' : 'valid  '}  ${date(e.to)}  ${e.subject}`) : ['      none']),
      ].join('\n');
    } },
  ];
}
