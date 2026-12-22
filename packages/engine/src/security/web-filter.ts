import type { TcpData } from '../core/frames';

/** One line of a `url-filter`: a domain (with everything under it), or `*` for any site, and perhaps only one part of the site. */
export interface FilterRule {
  action: 'permit' | 'deny';
  domain: string;
  /** `url <domain>/<path>`: pages whose address starts with this. Always starts with `/`. */
  path?: string;
  hits: number;
}

export interface WebRequest {
  host: string;
  url: string;
  /** The page asked for. Unknown at the greeting of a TLS session. */
  path?: string;
}

export const ruleText = (r: Pick<FilterRule, 'action' | 'domain' | 'path'>): string => (r.path === undefined ? `${r.action} domain ${r.domain}` : `${r.action} url ${r.domain}${r.path}`);

/** `/a/%62/../c` and `/a/c` are the same page: a filter must not be fooled by the spelling. */
function plainPath(path: string): string {
  let text = path.split(/[?#]/)[0]!;
  try {
    text = decodeURIComponent(text);
  } catch {
    // Not valid percent-encoding: compared as it is.
  }
  const out: string[] = [];
  for (const part of text.split('/')) {
    if (part === '..') out.pop();
    else if (part !== '' && part !== '.') out.push(part);
  }
  return `/${out.join('/')}`.toLowerCase();
}

/** `/games` covers `/games` and `/games/chess`, not `/gamestore`; `/ad*` covers everything that starts so. */
function under(path: string, rule: string): boolean {
  if (rule.endsWith('*')) return path.startsWith(plainPath(rule.slice(0, -1)) + (rule.endsWith('/*') && rule !== '/*' ? '/' : ''));
  const prefix = plainPath(rule);
  return prefix === '/' || path === prefix || path.startsWith(`${prefix}/`);
}

/**
 * Decides which web sites and pages may be opened, by the request in clear HTTP or in HTTPS the firewall
 * decrypts. In HTTPS it does not decrypt only the name of the site is visible, so lines about pages are skipped there.
 */
export class WebFilter {
  readonly rules: FilterRule[] = [];
  /** What happens to sites no rule names. */
  fallback: 'permit' | 'deny' = 'permit';
  checked = 0;

  constructor(readonly name: string) {}

  /** `decrypted`: the page will be known later, so the greeting is only refused when no page of the site could pass. */
  check(q: WebRequest, decrypted = false): { action: 'permit' | 'deny'; rule: string } | undefined {
    const name = q.host.toLowerCase();
    const about = this.rules.filter((x) => x.domain === '*' || name === x.domain || name.endsWith(`.${x.domain}`));
    if (q.path === undefined && decrypted) {
      const first = about[0];
      if (first ? first.action !== 'deny' || first.path !== undefined : this.fallback !== 'deny') return undefined;
    }
    const path = q.path === undefined ? undefined : plainPath(q.path);
    this.checked++;
    const r = about.find((x) => x.path === undefined || (path !== undefined && under(path, x.path)));
    if (!r) return { action: this.fallback, rule: `default ${this.fallback}` };
    r.hits++;
    return { action: r.action, rule: ruleText(r) };
  }

  config(): string[] {
    return [`url-filter ${this.name}`, ...this.rules.map((r) => ` ${ruleText(r)}`), ...(this.fallback === 'deny' ? [' default deny'] : [])];
  }
}

/** What a client asks for: the request in clear or `decrypted` text, or only the server name in a TLS ClientHello. */
export function requestedHost(d: TcpData, decrypted = false): WebRequest | undefined {
  if (d.tls === 'ClientHello') {
    const host = d.text.replace(/^ClientHello /, '').trim();
    return host ? { host, url: `https://${host}/` } : undefined;
  }
  if (d.tls || (d.app !== 'http' && !(d.app === 'https' && decrypted))) return undefined;
  const m = /^\S+ (\S+) HTTP\/[\d.]+\r\nHost: (\[[^\]\s]+\]|[^\s:]+)/i.exec(d.text);
  return m ? { host: m[2]!, url: `${d.app}://${m[2]}${m[1]}`, path: m[1]! } : undefined;
}
