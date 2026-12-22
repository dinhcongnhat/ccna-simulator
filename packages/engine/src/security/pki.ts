import type { ScheduledEvent } from '../core/scheduler';
import { publicKey, hex, sha, sign, signingKey, verify } from './crypto';

/**
 * Certificates: who a device, a computer or a web site is, signed by an authority others trust. An authority
 * may itself be signed by another one, up to a root. Devices ask for certificates over HTTP (SCEP), and look up
 * which ones were taken back in the authority's revocation list. Signatures are real ECDSA P-256; the certificate
 * itself is a plain record instead of X.509.
 */

/** The simulated clock starts here, for dates in certificates. */
export const PKI_EPOCH = Date.UTC(2026, 0, 1);
export const DAY = 86_400_000;
/** How long a revocation list is good for before it is fetched again. */
const CRL_MS = DAY;
const MAX_CHAIN = 6;
const MAX_ISSUED = 512;

export interface Certificate {
  serial: number;
  subject: string;
  issuer: string;
  from: number;
  to: number;
  key: string;
  /** Names a web site answers to. */
  san?: string[];
  /** May sign other certificates. */
  ca?: boolean;
  signature: string;
}

export interface CertRequest {
  subject: string;
  key: string;
  san?: string[];
  ca?: boolean;
  signature: string;
}

export interface RevocationList {
  issuer: string;
  serials: number[];
  at: number;
  signature: string;
}

/** What travels between a device and an authority, on TCP 80. */
export type PkiMessage =
  | { op: 'get-ca' }
  | { op: 'enroll'; request: CertRequest }
  | { op: 'get-crl' }
  | { op: 'ca'; chain: Certificate[] }
  | { op: 'issued'; chain: Certificate[] }
  | { op: 'crl'; crl: RevocationList }
  | { op: 'pending'; id: number }
  | { op: 'refused'; reason: string };

const signedPart = (c: Omit<Certificate, 'signature'>): string => JSON.stringify([c.serial, c.subject, c.issuer, c.from, c.to, c.key, c.san ?? [], c.ca ?? false]);
const requestPart = (r: Omit<CertRequest, 'signature'>): string => JSON.stringify(['request', r.subject, r.key, r.san ?? [], r.ca ?? false]);
const crlPart = (r: Omit<RevocationList, 'signature'>): string => JSON.stringify(['crl', r.issuer, r.serials, r.at]);

export const fingerprint = (c: Certificate): string => hex(sha(signedPart(c))).slice(0, 40).toUpperCase();
/** `CN=vpn.lab,O=Lab` gives `vpn.lab`. */
export const commonName = (subject: string): string => /(?:^|,)\s*CN=([^,]+)/i.exec(subject)?.[1]?.trim() ?? subject;
export const serialText = (n: number): string => n.toString(16).padStart(8, '0');

export const encodeCertificate = (c: Certificate): string => hex(new Uint8Array([...encodeURIComponent(JSON.stringify([c.serial, c.subject, c.issuer, c.from, c.to, c.key, c.san ?? [], c.ca ? 1 : 0, c.signature]))].map((x) => x.charCodeAt(0))));
export function decodeCertificate(blob: string): Certificate {
  try {
    const text = decodeURIComponent((blob.match(/../g) ?? []).map((x) => String.fromCharCode(parseInt(x, 16))).join(''));
    const [serial, subject, issuer, from, to, key, san, ca, signature] = JSON.parse(text) as [number, string, string, number, number, string, string[], number, string];
    if (![serial, from, to].every(Number.isFinite) || ![subject, issuer, key, signature].every((x) => typeof x === 'string') || !Array.isArray(san)) throw new Error();
    return { serial, subject, issuer, from, to, key, ...(san.length ? { san: san.map(String) } : {}), ...(ca ? { ca: true } : {}), signature };
  } catch {
    throw new Error('% Not a certificate');
  }
}

/** Why a chain (the certificate itself first, then who signed it) cannot be trusted; undefined when it can. */
export function chainProblem(chain: Certificate[], trusted: (c: Certificate) => boolean, now: number, revoked: (c: Certificate) => boolean = () => false): string | undefined {
  if (!chain.length || chain.length > MAX_CHAIN) return 'no certificate';
  for (const [k, c] of chain.entries()) {
    if (now < c.from) return `the certificate of ${c.subject} is not valid yet`;
    if (now >= c.to) return `the certificate of ${c.subject} has expired`;
    if (revoked(c)) return `the certificate of ${c.subject} was revoked`;
    if (trusted(c)) return undefined;
    const by = chain[k + 1];
    if (!by) break;
    if (!by.ca) return `${by.subject} is not a certificate authority`;
    if (by.subject !== c.issuer || !verify(by.key, signedPart(c), c.signature)) return `the certificate of ${c.subject} was not signed by ${by.subject}`;
  }
  return `it was signed by an authority that is not trusted here: ${chain[chain.length - 1]!.issuer}`;
}

export interface Trustpoint {
  name: string;
  /** Signed by itself, by an authority on the network, or by one whose certificate is typed in. */
  enrollment: 'self' | 'url' | 'terminal';
  url?: string;
  subject: string;
  keypair?: string;
  san?: string[];
  /** Asks to be an authority itself. */
  subCa?: boolean;
  /** `revocation-check crl`. */
  checkCrl?: boolean;
  /** The authority, up to its root. */
  authority?: Certificate[];
  certificate?: Certificate;
  crl?: RevocationList;
}

interface Entry {
  serial: number;
  subject: string;
  to: number;
  revoked?: boolean;
}

export interface CaServer {
  /** Its own certificate and key are those of the trustpoint of this name. */
  name: string;
  running: boolean;
  /** Give every certificate asked for; one for another authority always waits for an administrator. */
  auto: boolean;
  days: number;
  entries: Entry[];
  waiting: { id: number; request: CertRequest; from: string; granted?: Certificate[] }[];
}

export interface PkiSnapshot {
  keys: [string, string][];
  points: { name: string; url: string; subject: string; keypair: string; san: string[]; authority: string[]; certificate?: string }[];
}

export interface PkiHost {
  now(): number;
  log(line: string): void;
  /** Something only this device has. */
  readonly seed: string;
  hostname(): string;
  /** Opens a connection to port 80 and sends the message once it is up. `done` gets the answer, or nothing. */
  ask(host: string, port: number, message: PkiMessage, done: (answer: PkiMessage | undefined) => void): void;
  changed?(): void;
  schedule?(ms: number, label: string, run: () => void): ScheduledEvent | undefined;
}

export class Pki {
  /** Private keys by label. */
  readonly keys = new Map<string, string>();
  readonly trustpoints = new Map<string, Trustpoint>();
  server?: CaServer;
  private counter = 0;
  private readonly asking = new Set<string>();

  constructor(private readonly host: PkiHost) {}

  get now(): number {
    return PKI_EPOCH + this.host.now();
  }

  trustpoint(name: string): Trustpoint {
    let t = this.trustpoints.get(name);
    if (!t) this.trustpoints.set(name, (t = { name, enrollment: 'self', subject: `CN=${name}` }));
    return t;
  }

  generate(label: string): string {
    const secret = signingKey(`${this.host.seed}|${label}|${++this.counter}|${this.host.now()}`);
    this.keys.set(label, secret);
    for (const t of this.trustpoints.values()) if (t.keypair === label) t.certificate = undefined;
    return secret;
  }

  /** The private key of a trustpoint. One signed by itself without a key pair gets the same key on both units of a pair. */
  secretOf(t: Trustpoint): string | undefined {
    if (t.keypair) return this.keys.get(t.keypair);
    return t.enrollment === 'self' ? signingKey(`ca|${t.name}|${t.subject}`) : undefined;
  }

  /** The certificate of a trustpoint followed by its authorities. Empty when it has none. */
  chainOf(t: Trustpoint | undefined): Certificate[] {
    if (!t) return [];
    if (t.enrollment !== 'self') return t.certificate ? [t.certificate, ...(t.authority ?? [])] : [];
    const secret = this.secretOf(t);
    if (!secret) return [];
    const key = publicKey(secret);
    if (t.certificate?.key !== key || t.certificate.subject !== t.subject) {
      const body = { serial: 1, subject: t.subject, issuer: t.subject, from: PKI_EPOCH - DAY, to: PKI_EPOCH + 3650 * DAY, key, ca: true };
      t.certificate = { ...body, signature: sign(secret, signedPart(body)) };
    }
    return [t.certificate];
  }

  /** Makes a certificate in the name of a trustpoint that is an authority. */
  issue(t: Trustpoint, what: { subject: string; key: string; san?: string[]; ca?: boolean; from?: number; to: number; serial: number }): Certificate {
    const [own] = this.chainOf(t);
    const secret = this.secretOf(t);
    if (!own?.ca || !secret) throw new Error(`Trustpoint ${t.name} is not a certificate authority`);
    const body = { serial: what.serial, subject: what.subject, issuer: own.subject, from: what.from ?? this.now, to: Math.min(what.to, own.to), key: what.key, ...(what.san?.length ? { san: what.san } : {}), ...(what.ca ? { ca: true } : {}) };
    return { ...body, signature: sign(secret, signedPart(body)) };
  }

  isAuthority(t: Trustpoint | undefined): boolean {
    return this.chainOf(t)[0]?.ca === true;
  }

  signature(t: Trustpoint, text: string): string {
    return sign(this.secretOf(t)!, text);
  }

  /** Why somebody else's chain is not good enough here, as one trustpoint (or any) sees it. */
  problem(chain: Certificate[], only?: Trustpoint): string | undefined {
    const points = only ? [only] : [...this.trustpoints.values()];
    const known = new Set(points.flatMap((t) => (t.enrollment === 'self' ? this.chainOf(t) : (t.authority ?? []))).map(fingerprint));
    const via = points.find((t) => (t.authority ?? []).some((a) => a.subject === chain[0]?.issuer));
    if (via?.checkCrl && !this.fresh(via)) {
      this.refresh(via);
      return `the revocation list of ${chain[0]!.issuer} could not be fetched yet`;
    }
    const revoked = (c: Certificate) => points.some((t) => t.checkCrl && t.crl?.issuer === c.issuer && t.crl.serials.includes(c.serial));
    return chainProblem(chain, (c) => known.has(fingerprint(c)), this.now, revoked);
  }

  private fresh(t: Trustpoint): boolean {
    return t.crl !== undefined && this.now - t.crl.at < CRL_MS;
  }

  // ---------------------------------------------------------------- asking an authority

  private ask(t: Trustpoint, m: PkiMessage, done: (a: PkiMessage | undefined) => void): void {
    const url = /^http:\/\/([\w.-]+|\[[\da-f:]+\])(?::(\d+))?(?:\/.*)?$/i.exec(t.url ?? '');
    if (!url) throw new Error(`Trustpoint ${t.name} has no enrollment url`);
    this.host.ask(url[1]!.replace(/^\[|\]$/g, ''), Number(url[2] ?? 80), m, done);
  }

  /** Fetches the certificate of the authority. An administrator should compare the fingerprint before trusting it. */
  authenticate(t: Trustpoint, done: (error?: string) => void): void {
    this.ask(t, { op: 'get-ca' }, (a) => {
      if (a?.op !== 'ca') return done(a ? 'the server is not a certificate authority' : 'the certificate authority does not answer');
      const root = a.chain[a.chain.length - 1];
      const wrong = root ? chainProblem(a.chain, (c) => c === root, this.now) : 'no certificate';
      if (wrong) return done(wrong);
      Object.assign(t, { authority: a.chain, certificate: undefined, crl: undefined });
      done();
      if (t.checkCrl) this.refresh(t);
    });
  }

  enroll(t: Trustpoint, done: (result: 'granted' | 'pending' | string) => void): void {
    if (t.enrollment === 'self') throw new Error(`Trustpoint ${t.name} signs its own certificate`);
    if (!t.authority) throw new Error(`Get the certificate of the authority first (authenticate ${t.name})`);
    if (!t.keypair) t.keypair = t.name;
    const secret = this.keys.get(t.keypair) ?? this.generate(t.keypair);
    const body = { subject: t.subject, key: publicKey(secret), ...(t.san?.length ? { san: t.san } : {}), ...(t.subCa ? { ca: true } : {}) };
    this.ask(t, { op: 'enroll', request: { ...body, signature: sign(secret, requestPart(body)) } }, (a) => {
      if (a?.op === 'pending') return done('pending');
      if (a?.op !== 'issued') return done(a?.op === 'refused' ? a.reason : 'the certificate authority does not answer');
      const mine = a.chain[0];
      const known = new Set(t.authority!.map(fingerprint));
      const wrong = mine?.key !== body.key ? 'the certificate is not for our key' : chainProblem(a.chain, (c) => known.has(fingerprint(c)), this.now);
      if (wrong) return done(wrong);
      t.certificate = mine;
      this.host.changed?.();
      done('granted');
    });
  }

  refresh(t: Trustpoint): void {
    if (!t.authority || !t.url || this.asking.has(t.name)) return;
    this.asking.add(t.name);
    this.ask(t, { op: 'get-crl' }, (a) => {
      this.asking.delete(t.name);
      const by = t.authority?.[0];
      if (a?.op !== 'crl' || !by) return this.host.log(`%PKI-3-CRL_FETCH_FAIL: CRL fetch for trustpoint ${t.name} failed`);
      const { signature, ...body } = a.crl;
      if (body.issuer !== by.subject || !verify(by.key, crlPart(body), signature)) return this.host.log(`%PKI-3-CRL_FETCH_FAIL: The CRL for trustpoint ${t.name} is not signed by ${by.subject}`);
      t.crl = a.crl;
    });
  }

  /** Lists that are getting old are fetched again. */
  tick(): void {
    for (const t of this.trustpoints.values()) if (t.checkCrl && t.enrollment === 'url' && !this.fresh(t)) this.refresh(t);
  }

  // ---------------------------------------------------------------- being an authority

  createServer(name: string): CaServer {
    if (this.server && this.server.name !== name) throw new Error(`This device is already the authority ${this.server.name}`);
    const known = this.trustpoints.get(name);
    if (!known) {
      const t = this.trustpoint(name);
      t.keypair = name;
      if (!this.keys.has(name)) this.generate(name);
    }
    return (this.server ??= { name, running: false, auto: false, days: 365, entries: [], waiting: [] });
  }

  /** Stops being an authority; the key and certificate made for it go too. */
  removeServer(): void {
    const name = this.server?.name;
    this.server = undefined;
    if (name === undefined) return;
    this.trustpoints.delete(name);
    this.keys.delete(name);
  }

  get authority(): Trustpoint | undefined {
    return this.server && this.trustpoints.get(this.server.name);
  }

  /** Whether requests on port 80 are answered. */
  get serving(): boolean {
    return this.server?.running === true && this.isAuthority(this.authority);
  }

  answer(m: PkiMessage, from: string): PkiMessage | undefined {
    const t = this.authority;
    if (!this.serving || !t || !this.server) return undefined;
    if (m.op === 'get-ca') return { op: 'ca', chain: this.chainOf(t) };
    if (m.op === 'get-crl') {
      const body = { issuer: t.subject, serials: this.server.entries.filter((e) => e.revoked).map((e) => e.serial), at: this.now };
      return { op: 'crl', crl: { ...body, signature: this.signature(t, crlPart(body)) } };
    }
    if (m.op !== 'enroll') return undefined;
    const { signature, ...body } = m.request;
    if (!verify(body.key, requestPart(body), signature)) return { op: 'refused', reason: 'the request is not signed with its own key' };
    const waiting = this.server.waiting.find((w) => w.request.key === body.key);
    if (waiting?.granted) {
      this.server.waiting.splice(this.server.waiting.indexOf(waiting), 1);
      return { op: 'issued', chain: waiting.granted };
    }
    if (waiting) return { op: 'pending', id: waiting.id };
    if (this.server.entries.length >= MAX_ISSUED) return { op: 'refused', reason: 'the authority has no room for more certificates' };
    if (this.server.auto && !body.ca) return { op: 'issued', chain: this.grantRequest(m.request) };
    if (this.server.waiting.length >= 50) return { op: 'refused', reason: 'too many requests are waiting' };
    const id = (this.server.waiting[this.server.waiting.length - 1]?.id ?? 0) + 1;
    this.server.waiting.push({ id, request: m.request, from });
    this.host.log(`%PKI-6-CSR_PENDING: Certificate request ${id} from ${from} for ${body.subject} waits for an administrator`);
    return { op: 'pending', id };
  }

  private grantRequest(r: CertRequest): Certificate[] {
    const server = this.server!;
    const serial = Math.max(1, ...server.entries.map((e) => e.serial)) + 1;
    const c = this.issue(this.authority!, { ...r, serial, to: this.now + server.days * DAY });
    server.entries.push({ serial, subject: r.subject, to: c.to });
    this.host.log(`%PKI-6-CERT_ISSUED: Certificate ${serialText(serial)} issued to ${r.subject}`);
    this.host.changed?.();
    return [c, ...this.chainOf(this.authority)];
  }

  grant(which: number | 'all'): number {
    const list = this.server?.waiting.filter((w) => !w.granted && (which === 'all' || w.id === which)) ?? [];
    for (const w of list) w.granted = this.grantRequest(w.request);
    return list.length;
  }

  reject(which: number | 'all'): number {
    const { server } = this;
    if (!server) return 0;
    const before = server.waiting.length;
    server.waiting = server.waiting.filter((w) => !(which === 'all' || w.id === which));
    return before - server.waiting.length;
  }

  revoke(serial: number): boolean {
    const e = this.server?.entries.find((x) => x.serial === serial);
    if (!e) return false;
    e.revoked = true;
    this.host.changed?.();
    return true;
  }

  /** Asks for a certificate from start to finish, as a computer does: the authority first, then the certificate. */
  request(name: string, url: string, subject: string, san: string[] | undefined, done: (result: 'granted' | 'pending' | string) => void): void {
    const t = this.trustpoint(name);
    if (t.url !== url || t.subject !== subject) Object.assign(t, { enrollment: 'url', url, subject, authority: undefined, certificate: undefined });
    t.san = san;
    if (t.authority) return this.enroll(t, done);
    this.authenticate(t, (error) => (error ? done(error) : this.enroll(t, done)));
  }

  /** Certificates of a computer, for the saved lab. */
  snapshot(): PkiSnapshot | undefined {
    if (!this.trustpoints.size) return undefined;
    return { keys: [...this.keys], points: [...this.trustpoints.values()].map((t) => ({ name: t.name, url: t.url ?? '', subject: t.subject, keypair: t.keypair ?? '', san: t.san ?? [], authority: (t.authority ?? []).map(encodeCertificate), ...(t.certificate ? { certificate: encodeCertificate(t.certificate) } : {}) })) };
  }

  restore(s: PkiSnapshot | undefined): void {
    this.keys.clear();
    this.trustpoints.clear();
    if (!s) return;
    if (!Array.isArray(s.keys) || !Array.isArray(s.points) || s.points.length > 32 || s.keys.some((k) => !/^[\da-f]{64}$/.test(String(k[1])))) throw new Error('Invalid certificates');
    for (const [label, secret] of s.keys) this.keys.set(String(label), secret);
    for (const p of s.points) {
      this.trustpoints.set(String(p.name), {
        name: String(p.name), enrollment: 'url', url: String(p.url), subject: String(p.subject), ...(p.keypair ? { keypair: String(p.keypair) } : {}), ...(p.san?.length ? { san: p.san.map(String) } : {}),
        ...(p.authority?.length ? { authority: p.authority.slice(0, MAX_CHAIN).map(decodeCertificate) } : {}), ...(p.certificate ? { certificate: decodeCertificate(p.certificate) } : {}),
      });
    }
  }

  // ---------------------------------------------------------------- configuration

  /** `word` is `ca` on a firewall and `pki` on a router. */
  config(word: 'ca' | 'pki'): string[] {
    const out: string[] = [];
    for (const [label, secret] of this.keys) out.push(`crypto key import ecdsa label ${label} ${secret}`);
    const { server } = this;
    for (const t of this.trustpoints.values()) {
      out.push(
        `crypto ${word} trustpoint ${t.name}`,
        t.enrollment === 'url' ? ` enrollment url ${t.url}` : ` enrollment ${t.enrollment}`,
        ` subject-name ${t.subject}`,
        ...(t.san?.length ? [` subject-alt-name ${t.san.join(' ')}`] : []),
        ...(t.keypair ? [` keypair ${t.keypair}`] : []),
        ...(t.subCa ? [' ca-certificate'] : []),
        ...(t.checkCrl ? [' revocation-check crl'] : []),
      );
      if (t.enrollment !== 'self' && (t.authority || t.certificate))
        out.push(`crypto ${word} certificate chain ${t.name}`, ...(t.authority ?? []).map((c) => ` certificate ca ${encodeCertificate(c)}`), ...(t.certificate ? [` certificate ${encodeCertificate(t.certificate)}`] : []));
    }
    if (server)
      out.push(
        `crypto ${word} server${word === 'pki' ? ` ${server.name}` : ''}`,
        ` lifetime certificate ${server.days}`,
        ...(server.auto ? [' grant auto'] : []),
        ...server.entries.map((e) => ` database entry ${serialText(e.serial)} ${e.revoked ? 'revoked' : 'valid'} ${e.to} ${e.subject}`),
        ...(server.running ? [' no shutdown'] : []),
      );
    return out;
  }
}
