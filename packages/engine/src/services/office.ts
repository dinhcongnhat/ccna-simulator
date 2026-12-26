import { isValidIp } from '../core/addressing';
import type { TcpData } from '../core/frames';
import type { Tcb } from '../core/tcp';
import type { Pc, PrinterSettings } from '../devices/pc';
import { DATA_LIMIT, FOLDER_FILES, TEXT_LIMIT, isRasterFile } from './files';
import { USER_DIR, type SharedFile } from './shares';

type PrintRequest = {
  op: 'print';
  file: SharedFile;
  copies: number;
  duplex: boolean;
  raw?: boolean;
  first?: number;
  last?: number;
  landscape?: boolean;
  monochrome?: boolean;
};
type OfficeAction = { op: 'status' } | { op: 'scan'; folder?: 'Documents' | 'Pictures'; prefix?: string } | PrintRequest;
export type PrintJob = Required<Omit<PrintRequest, 'op'>> & { source: string; id: number; sheets: number };

// A4 text approximation. Keep images and HTML intact as single, scalable documents.
export function printPages(file: SharedFile, landscape = false): SharedFile[] {
  if (isRasterFile(file.content) || /\.html?$/i.test(file.name)) return [file];
  const columns = landscape ? 90 : 60,
    lines = landscape ? 20 : 30;
  const pages: SharedFile[] = [];
  let page: string[] = [];
  function flush() {
    pages.push({ name: file.name, content: page.join('\n') });
    page = [];
  }
  for (const row of file.content.split(/\r?\n/)) {
    const chars = Array.from(row);
    for (let i = 0; i < Math.max(1, chars.length); i += columns) {
      page.push(chars.slice(i, i + columns).join(''));
      if (page.length === lines) flush();
    }
  }
  if (page.length) flush();
  return pages;
}
export function printSheets(pages: number, copies: number, duplex: boolean) {
  return copies * Math.ceil(pages / (duplex ? 2 : 1));
}
export type OfficeReply =
  | { ok: false; error: 'address' | 'offline' | 'unsupported' | 'invalid' | 'paper' | 'empty' | 'storage' }
  | {
      ok: true;
      model: string;
      location: string;
      paper: number;
      jobs: number;
      duplex: boolean;
      scannerOnly: boolean;
      loaded: boolean;
      scan?: string;
      saved?: string;
      sheets?: number;
    };
const fail = (error: Extract<OfficeReply, { ok: false }>['error']): OfficeReply => ({ ok: false, error });
const ports = { ipp: 631, jetdirect: 9100, escl: 80 };
const protocol = (a: OfficeAction) => (a.op === 'scan' ? 'escl' : a.op === 'print' && a.raw ? 'jetdirect' : 'ipp');
const validText = (s: unknown, n: number): s is string => typeof s === 'string' && s.length <= n;
const validDocument = (s: unknown): s is string => validText(s, 4096) || (validText(s, DATA_LIMIT) && isRasterFile(s));
const validTarget = (s: string) => validText(s, 253) && /^[A-Za-z0-9.-]+$/.test(s);

/** Bounded simulation of IPP / raw printing and eSCL over the lab's TCP stack.
 * Only the receiving printer commits a job. Wire data stays inside the topology. */
export class OfficeService {
  private replies = new WeakMap<Tcb, OfficeReply>();
  private target = '';
  get address() {
    return this.target;
  }
  private platen = '';
  get document() {
    return this.platen;
  }
  readonly output: PrintJob[] = [];
  constructor(private host: Pc) {}
  setDocument(text: string) {
    if (!this.host.isPrinter || !validDocument(text)) return false;
    this.platen = text;
    return true;
  }
  restoreTarget(address: string) {
    if (this.host.hasDesktop && validTarget(address)) this.target = address;
  }
  configure(s: Pick<PrinterSettings, 'model' | 'location' | 'duplex'>) {
    const p = this.host.printerConfig;
    if (!p || !validText(s.model, 64) || !s.model.trim() || !validText(s.location, 80) || typeof s.duplex !== 'boolean') return false;
    p.model = s.model.trim();
    p.location = s.location.trim();
    p.duplex = s.duplex;
    return true;
  }
  restore(s: PrinterSettings) {
    if (
      !s ||
      !Number.isInteger(s.paperTrayPercent) ||
      s.paperTrayPercent < 0 ||
      s.paperTrayPercent > 100 ||
      !Number.isSafeInteger(s.jobsCompleted) ||
      s.jobsCompleted < 0 ||
      !['ready', 'offline'].includes(s.status) ||
      !this.configure(s)
    )
      return;
    const p = this.host.printerConfig!;
    p.status = s.status;
    p.paperTrayPercent = s.paperTrayPercent;
    p.jobsCompleted = s.jobsCompleted;
  }
  pause(value: boolean) {
    if (this.host.printerConfig) this.host.printerConfig.status = value ? 'offline' : 'ready';
  }
  refill() {
    if (this.host.printerConfig) this.host.printerConfig.paperTrayPercent = 100;
  }
  testPage() {
    return this.serve(
      {
        op: 'print',
        file: { name: 'Test.txt', content: this.host.hostname + ' · ' + (this.host.nic.ip?.address ?? '—') },
        copies: 1,
        duplex: false,
      },
      'local',
    );
  }
  private serve(a: OfficeAction, source: string): OfficeReply {
    const p = this.host.printerConfig;
    if (!p || !this.host.powered || p.status === 'offline') return fail('offline');
    let sheets: number | undefined;
    if (a.op === 'print') {
      if (this.host.scannerOnly) return fail('unsupported');
      const { file, copies, duplex, raw = false, landscape = false, monochrome = false } = a;
      if (
        !file ||
        !validText(file.name, 80) ||
        !file.name.trim() ||
        !validText(file.content, DATA_LIMIT) ||
        (file.content.length > TEXT_LIMIT && !isRasterFile(file.content)) ||
        !Number.isInteger(copies) ||
        copies < 1 ||
        copies > 20 ||
        [duplex, raw, landscape, monochrome].some((v) => typeof v !== 'boolean')
      )
        return fail('invalid');
      if (duplex && !p.duplex) return fail('unsupported');
      const pages = printPages(file, landscape).length;
      const { first = 1, last = pages } = a;
      if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last < first || last > pages) return fail('invalid');
      sheets = printSheets(last - first + 1, copies, duplex);
      if (sheets > p.paperTrayPercent) return fail('paper');
      p.paperTrayPercent -= sheets;
      this.output.unshift({
        file: { name: file.name, content: file.content },
        source,
        copies,
        duplex,
        first,
        last,
        raw,
        landscape,
        monochrome,
        sheets,
        id: ++p.jobsCompleted,
      });
      if (this.output.length > 8) this.output.pop();
    } else if (a.op === 'scan') {
      if (!this.platen.trim()) return fail('empty');
    } else if (a.op !== 'status') return fail('invalid');
    return {
      ok: true,
      model: p.model,
      sheets,
      location: p.location,
      paper: p.paperTrayPercent,
      jobs: p.jobsCompleted,
      duplex: p.duplex,
      scannerOnly: this.host.scannerOnly,
      loaded: !!this.platen.trim(),
      scan: a.op === 'scan' ? this.platen : undefined,
    };
  }
  receive(t: Tcb, d: TcpData) {
    if (d.app !== 'ipp' && d.app !== 'jetdirect' && d.app !== 'escl') return;
    const port = ports[d.app];
    if (t.active) {
      if (t.remotePort === port && d.officeReply) this.replies.set(t, d.officeReply);
      return;
    }
    if (t.localPort !== port || !this.host.isPrinter || d.text.length > 3 * DATA_LIMIT) return;
    let reply: OfficeReply;
    try {
      const a: OfficeAction = JSON.parse(d.text);
      reply = protocol(a) === d.app || (d.app === 'escl' && a.op === 'status') ? this.serve(a, t.remote) : fail('invalid');
    } catch {
      reply = fail('invalid');
    }
    this.host.tcpSend(t, { app: d.app, text: JSON.stringify(reply), officeReply: reply });
  }
  request(address: string, action: OfficeAction): OfficeReply {
    if (!this.host.hasDesktop || !this.host.powered || !this.host.nic.isUp) return fail('offline');
    if (!validTarget(address)) return fail('address');
    const ip = this.host.resolveName(address).address;
    if (!ip || !isValidIp(ip)) return fail('address');
    if (
      action.op === 'scan' &&
      ((action.folder !== undefined && !['Pictures', 'Documents'].includes(action.folder)) ||
        (action.prefix !== undefined &&
          (typeof action.prefix !== 'string' || !/^[\p{L}\p{M}\p{N}_ -]{1,32}$/u.test(action.prefix) || !action.prefix.trim())))
    )
      return fail('invalid');
    let app: keyof typeof ports = protocol(action);
    let session = this.host.connect(ip, ports[app]);
    this.host.network?.run();
    // A scanner without print capability exposes only its scanner endpoint.
    if (action.op === 'status' && session.status === 'refused') {
      app = 'escl';
      session = this.host.connect(ip, ports[app]);
    }
    this.host.network?.run();
    const t = session.conn;
    if (!t) return fail(session.status === 'refused' ? 'unsupported' : 'offline');
    try {
      this.host.tcpSend(t, { app, text: JSON.stringify(action) });
      this.host.network?.run();
      const r = this.replies.get(t);
      if (!r) return fail('offline');
      if (!r.ok) return r;
      this.target = address;
      if (action.op === 'scan') {
        if (!validDocument(r.scan)) return fail('invalid');
        const dir = USER_DIR + '\\' + (action.folder ?? 'Documents');
        for (let i = 1; i <= FOLDER_FILES + 1; i++) {
          const extension = isRasterFile(r.scan) ? r.scan.slice(11, r.scan.indexOf(';')) : 'txt';
          const name = (action.prefix?.trim() ?? 'Scan') + '-' + String(i).padStart(3, '0') + '.' + extension;
          const saved = this.host.shares.save({ name, content: r.scan }, false, dir);
          if (saved.ok) return { ...r, saved: name };
          if (saved.error !== 'exists') break;
        }
        return fail('storage');
      }
      return r;
    } finally {
      this.host.tcpClose(t);
      this.host.network?.run();
    }
  }
}
