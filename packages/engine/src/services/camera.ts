import { isValidIp } from '../core/addressing';
import type { TcpData } from '../core/frames';
import type { Tcb } from '../core/tcp';
import type { Pc } from '../devices/pc';

/** Which way a camera looks, in degrees: `pan` to the right of straight ahead, `tilt` downwards; `zoom` 1 to 4 times. */
export interface CameraAim {
  pan: number;
  tilt: number;
  zoom: number;
}
export const CAMERA_AIM_LIMITS = { pan: [-180, 180], tilt: [-30, 90], zoom: [1, 4] } as const;
/** As it is mounted on its pole: over the desk and the racks, a little downwards. */
export const DEFAULT_CAMERA_AIM: CameraAim = { pan: -62, tilt: 24, zoom: 1 };
/** What the lens takes in from top to bottom without zoom, in degrees. */
export const CAMERA_LENS_DEG = 56;

/** Turning goes round and round; up, down and zoom end somewhere. Undefined when something is not a number. */
export function cameraAim(aim: Partial<CameraAim>, from: CameraAim = DEFAULT_CAMERA_AIM): CameraAim | undefined {
  const { pan, tilt, zoom } = { ...from, ...aim };
  if (![pan, tilt, zoom].every((v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e6)) return undefined;
  const clamp = (v: number, [low, high]: readonly [number, number]) => Math.min(high, Math.max(low, v));
  const round = (v: number) => Math.round(v * 100) / 100 + 0;
  return { pan: round(((((pan + 180) % 360) + 360) % 360) - 180), tilt: round(clamp(tilt, CAMERA_AIM_LIMITS.tilt)), zoom: round(clamp(zoom, CAMERA_AIM_LIMITS.zoom)) };
}

/** What a camera tells whoever watches it. The picture itself is drawn by the application, from where the camera stands. */
export interface CameraStream extends CameraAim {
  /** The camera in the topology. */
  deviceId: string;
  name: string;
  location: string;
  resolution: '720p' | '1080p' | '4K';
  motionDetect: boolean;
}
export type CameraReply = { ok: true; stream: CameraStream } | { ok: false; error: 'path' | 'invalid' };

export interface CameraTarget {
  host: string;
  port: number;
  /** Left out, the camera answers with the stream it has. */
  path?: string;
}
/** `address`: not an address, or a name nobody knows. `local`: this computer has no link or no IP. `refused`: no camera on that port. `path`: no such stream. */
export type CameraError = 'address' | 'local' | 'route' | 'offline' | 'blocked' | 'refused' | 'path' | 'invalid' | 'lost';
export type CameraResult = { ok: true; stream: CameraStream; ip: string; port: number } | { ok: false; error: CameraError };

export const RTSP_PORT = 554;
export const MAX_SAVED_CAMERAS = 16;
const PATH = /^\/[\w./-]{0,63}$/;

/** `10.0.0.5`, `10.0.0.5:8554`, `cam.lab` or `rtsp://10.0.0.5:554/stream1`. */
export function parseCameraAddress(text: string): CameraTarget | undefined {
  const parts = /^(?:rtsp:\/\/)?([A-Za-z0-9.-]{1,253})(?::(\d{1,5}))?(\/.*)?$/i.exec(text.trim());
  if (!parts) return undefined;
  const [, host = '', digits, path] = parts;
  const port = digits === undefined ? RTSP_PORT : Number(digits);
  if (port < 1 || port > 65535 || (path && !PATH.test(path))) return undefined;
  // Digits and dots only: an address, so it has to be a whole one.
  if (/^[\d.]+$/.test(host) && !isValidIp(host)) return undefined;
  return { host, port, ...(path && path !== '/' ? { path } : {}) };
}

const REASON = { path: '404 Not Found', invalid: '400 Bad Request' } as const;

/** Both ends of a simulated RTSP session: a camera that answers, and the application on a computer that watches it. Nothing leaves the topology. */
export class CameraService {
  private readonly replies = new WeakMap<Tcb, CameraReply>();
  private session: { conn: Tcb; target: CameraTarget; ip: string; sequence: number } | undefined;
  private saved: string[] = [];

  constructor(private readonly host: Pc) {}

  /** Addresses this computer remembers. */
  get list(): readonly string[] {
    return this.saved;
  }
  remember(address: string): boolean {
    const text = address.trim();
    if (!this.host.hasDesktop || !parseCameraAddress(text)) return false;
    this.saved = [text, ...this.saved.filter((a) => a !== text)].slice(0, MAX_SAVED_CAMERAS);
    return true;
  }
  forget(address: string): void {
    this.saved = this.saved.filter((a) => a !== address);
  }
  restore(addresses: unknown): void {
    if (!Array.isArray(addresses)) return;
    for (const a of addresses.slice(0, MAX_SAVED_CAMERAS).reverse()) if (typeof a === 'string' && a.length <= 340) this.remember(a);
  }

  // ---- the camera

  /** What this camera shows at the moment. */
  get stream(): CameraStream | undefined {
    const c = this.host.cameraConfig;
    if (!this.host.isCamera || !c) return undefined;
    return { deviceId: this.host.id, name: this.host.hostname, location: c.location, resolution: c.resolution, motionDetect: c.motionDetect, ...this.host.cameraAim };
  }

  private serve(text: string): CameraReply {
    const stream = this.stream;
    const [line = '', ...headers] = text.split('\r\n');
    const [, method, path = '/'] = /^(DESCRIBE|PLAY|GET_PARAMETER|SET_PARAMETER) rtsp:\/\/[^/\s]+(\/\S*)? RTSP\/1\.0$/.exec(line) ?? [];
    if (!stream || !method) return { ok: false, error: 'invalid' };
    if (path !== '/' && path !== this.host.cameraConfig!.streamPath) return { ok: false, error: 'path' };
    if (method === 'SET_PARAMETER') {
      const value = (name: string) => headers.find((h) => h.startsWith(`${name}: `))?.slice(name.length + 2);
      const [pan, tilt, zoom] = ['pan', 'tilt', 'zoom'].map((n) => (value(n)?.trim() ? Number(value(n)) : NaN));
      if (!this.host.aimCamera({ pan, tilt, zoom })) return { ok: false, error: 'invalid' };
    }
    return { ok: true, stream: this.stream! };
  }

  receive(conn: Tcb, data: TcpData): void {
    if (conn.active) {
      if (data.cameraReply) this.replies.set(conn, data.cameraReply);
      return;
    }
    if (conn.localPort !== this.host.cameraConfig?.rtspPort || data.cameraReply || data.text.length > 1024) return;
    const reply = this.serve(data.text);
    const sequence = /\r\nCSeq: (\d{1,9})/.exec(data.text)?.[1] ?? '0';
    this.host.tcpSend(conn, { app: 'rtsp', text: `RTSP/1.0 ${reply.ok ? '200 OK' : REASON[reply.error]}\r\nCSeq: ${sequence}\r\n`, cameraReply: reply });
  }

  // ---- the application on the computer

  private ask(method: string, headers: readonly string[] = []): CameraReply | undefined {
    const s = this.session;
    if (!s || s.conn.state !== 'ESTABLISHED') return undefined;
    this.replies.delete(s.conn);
    const text = [`${method} rtsp://${s.ip}:${s.target.port}${s.target.path ?? '/'} RTSP/1.0`, `CSeq: ${++s.sequence}`, ...headers, ''].join('\r\n');
    this.host.tcpSend(s.conn, { app: 'rtsp', text });
    this.host.network?.run();
    return this.replies.get(s.conn);
  }
  private result(reply: CameraReply | undefined): CameraResult {
    if (!reply) this.drop();
    if (!reply) return { ok: false, error: 'lost' };
    return reply.ok ? { ok: true, stream: reply.stream, ip: this.session!.ip, port: this.session!.target.port } : reply;
  }
  /** Nobody is there any more to say goodbye to. */
  private drop(): void {
    const conn = this.session?.conn;
    this.session = undefined;
    if (conn) this.host.tcpClose(conn);
  }

  /** Connects over the network of the lab and asks for the picture. */
  open(target: CameraTarget): CameraResult {
    this.close();
    const { host } = this;
    if (!host.hasDesktop || !host.powered || !host.nic.isUp) return { ok: false, error: 'local' };
    const ip = isValidIp(target.host) ? target.host : host.resolveName(target.host).address;
    if (!ip) return { ok: false, error: 'address' };
    const link = host.connect(ip, target.port);
    host.network?.run();
    if (!link.conn) return { ok: false, error: link.status === 'refused' ? 'refused' : link.status === 'no-route' ? 'route' : link.status === 'unreachable' ? 'blocked' : 'offline' };
    this.session = { conn: link.conn, target, ip, sequence: 0 };
    const described = this.ask('DESCRIBE', ['Accept: application/sdp']);
    // Something else listens there: it takes the connection and has nothing to say.
    if (!described) {
      this.drop();
      return { ok: false, error: 'refused' };
    }
    const result = this.result(described.ok ? this.ask('PLAY', ['Range: npt=now-']) : described);
    if (!result.ok) this.close();
    return result;
  }
  /** Whether the picture still comes, and which way the camera looks now. */
  check(): CameraResult {
    return this.result(this.ask('GET_PARAMETER'));
  }
  /** Turns the camera that is being watched. */
  steer(aim: Partial<CameraAim>): CameraResult {
    const next = cameraAim(aim);
    if (!next) return { ok: false, error: 'invalid' };
    return this.result(this.ask('SET_PARAMETER', [`pan: ${next.pan}`, `tilt: ${next.tilt}`, `zoom: ${next.zoom}`]));
  }
  get watching(): boolean {
    return this.session !== undefined;
  }
  close(): void {
    this.drop();
  }
}
