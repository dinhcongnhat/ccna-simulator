import { siteFile, typeOfFile, type Pc, type WebSite } from '@ccna-sim/engine';
import type { Load } from './assemble';
import { localUrl } from './Preview';

/** Reads what a page links to over the simulated network, as this computer. */
export function labLoader(pc: Pc, page: string, insecure: boolean): Load {
  const home = new URL(page).host;
  /** Hosts that did not answer are not asked again for every file. */
  const dead = new Set<string>();
  return (link) => {
    let url = link;
    for (let hops = 0; hops < 5; hops++) {
      const { host } = new URL(url);
      if (dead.has(host)) return undefined;
      const { response } = pc.web.fetch(url, { insecure: insecure && host === home });
      if (!response) {
        dead.add(host);
        return undefined;
      }
      if (response.location) {
        const next = localUrl(response.location, url);
        if (!next) return undefined;
        url = next;
        continue;
      }
      return response;
    }
    return undefined;
  };
}

/** Files of a folder on a computer of the lab, for a page opened from there. */
const DISK = 'http://disk.lab/';
export const diskUrl = (path: string) => DISK + path.replace(':', '').split('\\').map(encodeURIComponent).join('/');
export function diskLoader(pc: Pc): Load {
  return (link) => {
    if (!link.startsWith(DISK)) return undefined;
    const parts = decodeURIComponent(new URL(link).pathname).slice(1).split('/');
    const name = parts.pop()!;
    const folder = [parts[0]?.toUpperCase() + ':', ...parts.slice(1)].join('\\');
    const file = pc.shares.directory(folder)?.files.find((f) => f.name.toLowerCase() === name.toLowerCase());
    return file && { body: file.content, contentType: typeOfFile(file.name, file.content) };
  };
}
export function siteLoader(site: WebSite, base: string): Load {
  return (link) => (link.startsWith(base) ? siteFile(site, new URL(link).pathname) : undefined);
}
