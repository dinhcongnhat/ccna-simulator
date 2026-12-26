import { isValidIp } from '../core/addressing';
import { isValidIpv6 } from '../core/ipv6';
import type { Tcb } from '../core/tcp';
import type { TcpData } from '../core/frames';
import type { Pc } from '../devices/pc';
import { chainProblem, commonName, encodeCertificate, decodeCertificate, fingerprint, type Certificate, type PkiSnapshot } from '../security/pki';
import { TlsSession } from '../security/tls-session';
import { fitsFile } from './files';

export interface SiteCertificate {
  cn: string;
  san: string[];
  issuer: string;
  expires: number;
  /** A certificate from an authority of the lab (a firewall, a router): it, then who signed it, up to the root. */
  chain?: Certificate[];
  /** On the server only: which of its keys belongs to the chain. */
  keypair?: string;
}
export interface WebFile {
  body: string;
  contentType: string;
  forbidden?: boolean;
  redirect?: string;
}
export interface WebSite {
  title: string;
  files: Map<string, WebFile>;
  certificate: SiteCertificate;
  maintenance: boolean;
}
export interface WebConfig {
  http: boolean;
  https: boolean;
  /** CAs this computer was told to trust: fingerprint and name. */
  trusted?: [string, string][];
  /** Its own keys and certificates. */
  pki?: PkiSnapshot;
  sites: [string, Omit<WebSite, 'files' | 'certificate'> & { certificate: Omit<SiteCertificate, 'chain'> & { chain?: string[] }; files: [string, WebFile][] }][];
}

export const WEB_EPOCH = Date.UTC(2026, 0, 1);
export const HTML = 'text/html';
export const SITE_FILES = 256;
export function createSite(host: string): WebSite {
  return {
    title: host,
    maintenance: false,
    certificate: { cn: host, san: [], issuer: host, expires: WEB_EPOCH + 365 * 86400000 },
    files: new Map([
      ['/index.html', { contentType: HTML, body: '<h1>Intranet</h1><p>Welcome to the lab.</p><a href="/login.html">Sign in</a>' }],
      ['/login.html', { contentType: HTML, body: '<h1>Sign in</h1><p>Static training page</p><a href="/">Home</a>' }],
      ['/404.html', { contentType: HTML, body: '<h1>Page not found</h1><a href="/">Home</a>' }],
    ]),
  };
}
const reasons = { 200: 'OK', 301: 'Moved Permanently', 403: 'Forbidden', 404: 'Not Found', 503: 'Service Unavailable' };
type Status = keyof typeof reasons;
export interface WebResponse {
  title: string;
  status: Status;
  headers: string;
  body: string;
  contentType: string;
  location?: string;
}
export interface WebResult {
  url: string;
  ip?: string;
  elapsedMs: number;
  error?: string;
  certificate?: SiteCertificate;
  warning?: string;
  response?: WebResponse;
  request?: string;
}

/** The file behind an address: as it is written, with its escapes undone, or the index of a folder. */
export function siteFile(site: WebSite, path: string): WebFile | undefined {
  let plain = path;
  try {
    plain = decodeURIComponent(path);
  } catch {
    /* not an escape: the path as it is */
  }
  for (const p of path === plain ? [path] : [path, plain, encodeURI(plain)]) {
    const file = site.files.get(p) ?? site.files.get(p.replace(/\/?$/, '/index.html'));
    if (file) return file;
  }
  return undefined;
}

function response(site: WebSite, path: string, head: boolean): WebResponse {
  const file = siteFile(site, path);
  const status = site.maintenance ? 503 : !file ? 404 : file.forbidden ? 403 : file.redirect ? 301 : 200;
  const page = status === 200 ? file : site.files.get('/' + status + '.html');
  const body = page?.body ?? reasons[status];
  const contentType = page?.contentType ?? 'text/plain';
  const location = status === 301 ? file?.redirect : undefined;
  const headers = [
    `HTTP/1.1 ${status} ${reasons[status]}`,
    'Content-Type: ' + contentType,
    ...(location ? ['Location: ' + location] : []),
    'Connection: close',
  ].join('\r\n');
  return { title: site.title, status, headers, location, contentType, body: head ? '' : body };
}

/** Endpoints exchange data only through delivered TCP segments. State expires with the TCB. */
export class HttpService {
  readonly sites = new Map<string, WebSite>();
  readonly defaultSite: WebSite;
  /** CAs in the "Trusted Root" store, and those met while browsing that are not in it: fingerprint to name. */
  readonly trusted = new Map<string, string>();
  readonly met = new Map<string, string>();
  private readonly handshakes = new WeakMap<Tcb, { name: string; tls: TlsSession }>();
  private connections = 0;
  private readonly inbox = new WeakMap<Tcb, TcpData[]>();
  constructor(private readonly host: Pc) {
    this.defaultSite = createSite(host.hostname);
    this.sites.set('*', this.defaultSite);
  }

  /**
   * Asks an authority of the lab for a certificate, for the user of this computer or for one of its web sites, and
   * puts it to use once it was issued.
   */
  enroll(url: string, subject: string, options: { san?: string[]; site?: string } = {}): string {
    const { pki } = this.host;
    const name = options.site === undefined ? 'USER' : `WEB-${options.site}`;
    let result = 'the certificate authority does not answer';
    const site = options.site === undefined ? undefined : this.sites.get(options.site);
    if (options.site !== undefined && !site) return `there is no site ${options.site}`;
    try {
      pki.request(name, url, subject, options.san, (r) => void (result = r));
      this.host.network?.run();
    } catch (e) {
      return (e as Error).message;
    }
    const t = pki.trustpoints.get(name);
    const root = t?.authority?.[t.authority.length - 1];
    if (root && !this.trusts(root)) this.met.set(fingerprint(root), root.subject);
    if (result === 'granted' && t?.certificate && site) site.certificate = { cn: commonName(t.certificate.subject), san: [...(t.certificate.san ?? [])], issuer: t.certificate.issuer, expires: t.certificate.to, chain: pki.chainOf(t), keypair: t.keypair };
    return result;
  }

  /** A TLS end of this computer, with a key nobody else has. */
  session(role: 'client' | 'server'): TlsSession {
    return new TlsSession(role, `${this.host.nic.mac}|${role}|${++this.connections}|${this.host.network?.scheduler.now ?? 0}`);
  }

  trusts(c: Certificate): boolean {
    const id = fingerprint(c);
    if (this.trusted.has(id)) return true;
    // Labs saved before certificates had real signatures knew an authority by a shorter number.
    const old = [...this.trusted].find(([k, name]) => k.length === 16 && name === c.subject && c.ca && c.issuer === c.subject);
    if (!old) return false;
    this.trusted.delete(old[0]);
    this.trusted.set(id, old[1]);
    return true;
  }

  /** Why this computer does not trust a chain. The authority at its end is remembered, so that the user can add it. */
  doubts(chain: Certificate[]): string | undefined {
    const problem = chainProblem(chain, (c) => this.trusts(c), WEB_EPOCH + (this.host.network?.scheduler.now ?? 0));
    const top = chain[chain.length - 1];
    if (problem && top?.ca && !this.trusts(top)) this.met.set(fingerprint(top), top.subject);
    return problem;
  }

  /** Characters in the pages of all sites. */
  get size(): number {
    let used = 0;
    for (const site of this.sites.values()) for (const file of site.files.values()) used += file.body.length;
    return used;
  }

  /** Save only authored content. Connections and DNS cache belong to the running session. */
  snapshot(): WebConfig {
    return {
      http: this.host.httpEnabled,
      https: this.host.httpsEnabled,
      ...(this.trusted.size ? { trusted: [...this.trusted] } : {}),
      ...(this.host.pki.snapshot() ? { pki: this.host.pki.snapshot() } : {}),
      sites: [...this.sites].map(([name, site]) => [
        name,
        {
          title: site.title,
          maintenance: site.maintenance,
          certificate: { cn: site.certificate.cn, issuer: site.certificate.issuer, expires: site.certificate.expires, san: [...site.certificate.san], ...(site.certificate.chain ? { chain: site.certificate.chain.map(encodeCertificate), keypair: site.certificate.keypair } : {}) },
          files: [...site.files].map(([path, file]) => [path, { ...file }]),
        },
      ]),
    };
  }

  restore(config: WebConfig) {
    const invalid = () => {
      throw new Error('Invalid web configuration');
    };
    if (!Array.isArray(config.sites) || config.sites.length > 32 || typeof config.http !== 'boolean' || typeof config.https !== 'boolean') invalid();
    const sites = new Map<string, WebSite>();
    for (const [name, site] of config.sites) {
      const cert = site.certificate;
      if (
        (name !== '*' && !/^[\w-]+(\.[\w-]+)*$/.test(name)) ||
        sites.has(name) ||
        typeof site.title !== 'string' ||
        typeof site.maintenance !== 'boolean' ||
        !Array.isArray(site.files) ||
        site.files.length > SITE_FILES ||
        typeof cert?.cn !== 'string' ||
        typeof cert.issuer !== 'string' ||
        !Array.isArray(cert.san) ||
        cert.san.some((n) => typeof n !== 'string') ||
        !Number.isFinite(cert.expires) ||
        !Number.isFinite(new Date(cert.expires).getTime())
      )
        invalid();
      for (const [path, file] of site.files) {
        if (
          !/^\/[^\s?#]+$/.test(path) ||
          typeof file.body !== 'string' ||
          !fitsFile(file.body) ||
          typeof file.contentType !== 'string' ||
          (file.redirect !== undefined && typeof file.redirect !== 'string')
        )
          invalid();
      }
      sites.set(name, {
        title: site.title,
        maintenance: site.maintenance,
        certificate: { cn: cert.cn, issuer: cert.issuer, expires: cert.expires, san: [...cert.san], ...(Array.isArray(cert.chain) && typeof cert.keypair === 'string' ? { chain: cert.chain.slice(0, 6).map(decodeCertificate), keypair: cert.keypair } : {}) },
        files: new Map(site.files.map(([path, file]) => [path, { ...file }])),
      });
    }
    if (!sites.has('*')) invalid();
    const trusted = config.trusted ?? [];
    if (!Array.isArray(trusted) || trusted.length > 32 || trusted.some((x) => !Array.isArray(x) || typeof x[0] !== 'string' || typeof x[1] !== 'string')) invalid();
    this.host.pki.restore(config.pki);
    this.trusted.clear();
    for (const [id, name] of trusted) this.trusted.set(id, name);
    this.host.httpEnabled = config.http;
    this.host.httpsEnabled = config.https;
    this.sites.clear();
    for (const [name, site] of sites) {
      this.sites.set(name, name === '*' ? Object.assign(this.defaultSite, site) : site);
    }
  }

  /** Puts a CA met while browsing, by name or fingerprint, into the trusted store. */
  trust(ca: string): string | undefined {
    const hit = [...this.met].find(([id, name]) => id === ca.toUpperCase() || name.toLowerCase() === ca.toLowerCase());
    if (!hit) return undefined;
    this.trusted.set(hit[0], hit[1]);
    this.met.delete(hit[0]);
    return hit[1];
  }

  distrust(ca: string): boolean {
    const hit = [...this.trusted].find(([id, name]) => id === ca.toUpperCase() || name.toLowerCase() === ca.toLowerCase());
    return hit !== undefined && this.trusted.delete(hit[0]);
  }

  receive(t: Tcb, data: TcpData) {
    if (t.active) {
      const queue = this.inbox.get(t);
      if (queue && queue.length < 4) queue.push(data);
      return;
    }
    if (t.localPort !== 80 && t.localPort !== 443) return;
    const secure = t.localPort === 443;
    if (data.app !== (secure ? 'https' : 'http')) return;
    if (secure && data.tls === 'ClientHello') {
      const name = data.text.slice('ClientHello '.length);
      const site = this.sites.get(name) ?? this.defaultSite;
      const cert = site.certificate;
      const { keypair, ...shown } = cert;
      const certificate = { ...shown, san: [...cert.san, ...(site === this.defaultSite ? [t.local] : [])] };
      const tls = this.session('server');
      if (!tls.finish(data.share)) return;
      this.handshakes.set(t, { name, tls });
      const secret = this.host.pki.keys.get(keypair ?? '');
      this.host.tcpSend(t, { app: 'https', tls: 'ServerHello', text: 'ServerHello', share: tls.share });
      this.host.tcpSend(t, { app: 'https', tls: 'Certificate', text: JSON.stringify(certificate), certificate, ...(secret ? { proof: tls.prove(secret) } : {}) });
      return;
    }
    const greeted = this.handshakes.get(t);
    if (secure) {
      const plain = greeted?.tls.open(data);
      if (!plain) return;
      data = plain;
    }
    const request = /^(GET|HEAD) (\/[^\s]*) HTTP\/1\.1\r\nHost: ([\w.-]+|\[[\da-f:.]+\])/i.exec(data.text);
    if (!request) return;
    const name = request[3]!.toLowerCase();
    if (secure && greeted?.name !== name) return;
    const reply = response(this.sites.get(name) ?? this.defaultSite, request[2]!.split('?')[0]!, request[1] === 'HEAD');
    const answer: TcpData = { app: data.app, text: reply.headers + '\r\n\r\n' + reply.body, web: reply };
    this.host.tcpSend(t, greeted && secure ? greeted.tls.seal(answer) : answer);
  }

  fetch(url: string, options: { head?: boolean; insecure?: boolean } = {}): WebResult {
    const now = () => this.host.network?.scheduler.now ?? 0;
    const start = now();
    const result: WebResult = { url, elapsedMs: 0 };
    const fail = (error: string) => Object.assign(result, { error, elapsedMs: now() - start });
    const m = /^(?:(https?):\/\/)?([\w.-]+|\[[\da-f:.]+\])(?::(\d+))?(\/[^\s#]*)?(?:#.*)?$/i.exec(url);
    const secure = m?.[1]?.toLowerCase() === 'https';
    const port = m?.[3] ? Number(m[3]) : secure ? 443 : 80;
    const name = m?.[2]?.toLowerCase() ?? '';
    if (!m || url.length > 2048 || port < 1 || port > 65535 || (/^[\d.]+$/.test(name) && !isValidIp(name)))
      return fail('(3) URL using bad/illegal format or missing URL');
    const usable = (a: string) => isValidIp(a) || isValidIpv6(a);
    const found = this.host.resolveName(name.replace(/^\[|\]$/g, ''));
    let ip = found.address;
    if (!ip || !usable(ip)) return fail('(6) Could not resolve host: ' + name);
    let connection = this.host.connect(ip, port);
    this.host.network?.run();
    // A name with several addresses: the next one is tried when nothing answers at this one.
    for (const other of (found.addresses ?? []).slice(1)) {
      if (connection.conn || !usable(other)) break;
      const next = this.host.connect(other, port);
      this.host.network?.run();
      if (next.conn) [ip, connection] = [other, next];
    }
    result.ip = ip;
    const t = connection.conn;
    const failed = `Failed to connect to ${ip} port ${port}: `;
    if (!t) {
      if (connection.status === 'refused') return fail('(7) ' + failed + 'Connection refused');
      if (connection.status === 'unreachable' || connection.status === 'no-route') return fail('(7) ' + failed + 'No route to host');
      return fail('(28) ' + failed + 'Timed out');
    }
    const queue: TcpData[] = [];
    // A server that closes in good order leaves the connection in TIME_WAIT; a reset leaves nothing.
    const reset = () => !this.host.tcp.find(t.local, t.localPort, t.remote, t.remotePort);
    this.inbox.set(t, queue);
    const tls = this.session('client');
    try {
      if (secure) {
        this.host.tcpSend(t, { app: 'https', tls: 'ClientHello', text: 'ClientHello ' + name, share: tls.share });
        this.host.network?.run();
        const cert = queue[1]?.certificate;
        if (reset()) return fail('(35) Recv failure: Connection reset by peer');
        if (queue[0]?.tls !== 'ServerHello' || !cert || !tls.finish(queue[0].share)) return fail('(35) TLS handshake failed');
        result.certificate = cert;
        const chain = cert.chain;
        if (chain && !tls.proves(chain[0]!, queue[1]!.proof)) return fail('(35) TLS handshake failed: the server does not hold the key of its certificate');
        const doubts = chain && this.doubts(chain);
        if (chain && doubts?.includes('not trusted here')) result.warning = `Certificate signed by an authority this computer does not trust: ${chain[chain.length - 1]!.subject}`;
        else if (cert.expires <= WEB_EPOCH + now()) result.warning = 'Certificate expired';
        else if (doubts) result.warning = `Certificate problem: ${doubts}`;
        else if (![cert.cn, ...cert.san].some((n) => n.toLowerCase() === name)) result.warning = 'Certificate name mismatch';
        if (result.warning && !options.insecure) return fail('(60) ' + result.warning);
      }
      result.request = `${options.head ? 'HEAD' : 'GET'} ${m[4] || '/'} HTTP/1.1\r\nHost: ${name}\r\n\r\n`;
      const asked: TcpData = { app: secure ? 'https' : 'http', text: result.request };
      this.host.tcpSend(t, secure ? tls.seal(asked) : asked);
      this.host.network?.run();
      result.response = queue.map((d) => (secure ? tls.open(d) : d)).find((d) => d?.web)?.web;
      if (!result.response) return fail(reset() ? '(56) Recv failure: Connection reset by peer' : '(28) No HTTP response');
      result.elapsedMs = now() - start;
      return result;
    } finally {
      this.inbox.delete(t);
      this.host.tcpClose(t);
    }
  }
}
