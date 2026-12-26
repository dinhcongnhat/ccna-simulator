import { useEffect, useRef, useState } from 'react';
import { parseCameraAddress, Pc, RTSP_PORT, type CameraAim, type CameraError, type CameraResult, type CameraStream } from '@ccna-sim/engine';
import { Glyph } from '../../../components/Glyph';
import { CameraScreen } from './CameraScreen';

const errors: Record<CameraError, readonly [string, string]> = {
  address: ['Địa chỉ không đúng hoặc không phân giải được tên.', 'Bad address, or a name nobody knows.'],
  local: ['Máy này chưa có mạng. Kiểm tra cáp và IP.', 'This computer is offline. Check its cable and IP.'],
  route: ['Không có đường tới camera. Kiểm tra gateway.', 'No route to the camera. Check the gateway.'],
  offline: ['Camera không trả lời. Kiểm tra nguồn, cáp, IP và VLAN.', 'No reply. Check power, cable, IP and VLAN.'],
  blocked: ['Bị chặn trên đường đi. Kiểm tra định tuyến và ACL.', 'Blocked on the way. Check routing and ACLs.'],
  refused: ['Không có camera ở cổng này.', 'No camera on this port.'],
  path: ['Sai đường dẫn luồng.', 'Wrong stream path.'],
  invalid: ['Camera từ chối yêu cầu.', 'The camera turned the request down.'],
  lost: ['Mất kết nối.', 'Connection lost.'],
};
/** How often a watched camera is asked whether it is still there. */
const CHECK_MS = 4000;
/** The lab hears of a new direction once the hand rests. */
const SETTLE_MS = 500;

/** The application a computer watches cameras with. It gets the picture only if the network lets it through. */
export function CameraApp({ pc, vi, active, onChanged }: { pc: Pc; vi: boolean; /** Its window is the one in front. */ active: boolean; onChanged: () => void }) {
  const t = (v: string, e: string) => (vi ? v : e);
  const [address, setAddress] = useState(pc.camera.list[0] ?? '');
  const [live, setLive] = useState<{ stream: CameraStream; at: string }>();
  const [error, setError] = useState<CameraError>();
  const settle = useRef(0);
  const changed = useRef(onChanged);
  changed.current = onChanged;

  const take = (r: CameraResult) => {
    if (r.ok) {
      setLive({ stream: r.stream, at: `${r.ip}:${r.port}` });
      setError(undefined);
    } else {
      setLive(undefined);
      setError(r.error);
    }
    return r.ok;
  };
  const connect = (to: string) => {
    setAddress(to);
    const target = parseCameraAddress(to);
    if (take(target ? pc.camera.open(target) : { ok: false, error: 'address' })) pc.camera.remember(to);
    changed.current();
  };
  const leave = () => {
    pc.camera.close();
    setLive(undefined);
    setError(undefined);
  };
  const steer = (aim: CameraAim) => {
    take(pc.camera.steer(aim));
    window.clearTimeout(settle.current);
    settle.current = window.setTimeout(() => {
      settle.current = 0;
      changed.current();
    }, SETTLE_MS);
  };

  const watching = Boolean(live);
  useEffect(() => {
    if (!watching || !active) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') take(pc.camera.check());
    }, CHECK_MS);
    return () => window.clearInterval(timer);
  }, [watching, active, pc]);
  useEffect(
    () => () => {
      pc.camera.close();
      if (settle.current) {
        window.clearTimeout(settle.current);
        changed.current();
      }
    },
    [pc],
  );

  const network = pc.network;
  const saved = pc.camera.list;
  const found = Array.from(network?.devices.values() ?? []).flatMap((d) => {
    if (!(d instanceof Pc) || !d.isCamera || !d.nic.ip) return [];
    const port = d.cameraConfig?.rtspPort ?? RTSP_PORT;
    return [{ name: d.hostname, at: d.nic.ip.address + (port === RTSP_PORT ? '' : `:${port}`) }];
  });
  const rows = [...found, ...saved.filter((a) => !found.some((f) => f.at === a)).map((a) => ({ name: '', at: a }))];

  return (
    <div className="cam-app" data-testid="camera-app">
      <form
        className="cam-bar"
        onSubmit={(e) => {
          e.preventDefault();
          connect(address);
        }}
      >
        <input aria-label={t('Địa chỉ camera', 'Camera address')} data-testid="cam-address" placeholder="192.168.1.50 · rtsp://…" value={address} maxLength={330} spellCheck={false} autoComplete="off" onChange={(e) => setAddress(e.target.value)} />
        <button type="submit" className="btn-primary" data-testid="cam-connect" disabled={!address.trim()}>
          {t('Kết nối', 'Connect')}
        </button>
        {live && (
          <button type="button" data-testid="cam-leave" onClick={leave}>
            {t('Ngắt', 'Disconnect')}
          </button>
        )}
      </form>
      {error && (
        <p className="cam-error" role="alert" data-testid="cam-error" data-error={error}>
          {errors[error][vi ? 0 : 1]}
        </p>
      )}
      {live && network ? (
        <CameraScreen key={live.stream.deviceId} network={network} stream={live.stream} vi={vi} onAim={steer} />
      ) : (
        <div className="cam-list">
          {rows.length ? (
            rows.map((r) => (
              <div key={r.at} className="cam-row">
                <button type="button" data-testid="cam-pick" onClick={() => connect(r.at)}>
                  <Glyph name="camera" size={20} />
                  <strong>{r.name || r.at}</strong>
                  {r.name && <span>{r.at}</span>}
                </button>
                {saved.includes(r.at) && !r.name && (
                  <button
                    type="button"
                    className="btn-icon"
                    aria-label={t('Xóa ', 'Remove ') + r.at}
                    title={t('Xóa', 'Remove')}
                    onClick={() => {
                      pc.camera.forget(r.at);
                      changed.current();
                    }}
                  >
                    <Glyph name="close" size={14} />
                  </button>
                )}
              </div>
            ))
          ) : (
            <p className="cam-empty">
              <Glyph name="camera" size={34} />
              {t('Chưa có camera nào có IP.', 'No camera has an IP yet.')}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
