import { useEffect, useRef, useState } from 'react';
import type { CameraAim } from '@ccna-sim/engine';
import { type HostProps } from '../shared';
import { CameraScreen } from './CameraScreen';


export function CameraPanel({ pc, isVi, notify, ipForm, live, onChanged }: HostProps & { ipForm: React.ReactNode; /** There is room for the picture. */ live: boolean; onChanged: () => void }) {
  const [camLoc, setCamLoc] = useState(() => pc?.cameraConfig?.location ?? 'Main Entrance');
  const [camRes, setCamRes] = useState<'720p' | '1080p' | '4K'>(() => pc?.cameraConfig?.resolution ?? '1080p');
  const [camRtsp, setCamRtsp] = useState(() => String(pc?.cameraConfig?.rtspPort ?? 554));
  const [camPath, setCamPath] = useState(() => pc?.cameraConfig?.streamPath ?? '/stream1');
  const [camMotion, setCamMotion] = useState(() => pc?.cameraConfig?.motionDetect ?? true);
  const stream = pc.camera.stream;
  const [, redraw] = useState(0);
  // The lab hears of a new direction once the hand rests.
  const settle = useRef(0);
  const changed = useRef(onChanged);
  changed.current = onChanged;
  const aim = (next: CameraAim) => {
    pc.aimCamera(next);
    redraw((n) => n + 1);
    window.clearTimeout(settle.current);
    settle.current = window.setTimeout(() => {
      settle.current = 0;
      changed.current();
    }, 500);
  };
  useEffect(
    () => () => {
      if (!settle.current) return;
      window.clearTimeout(settle.current);
      changed.current();
    },
    [],
  );
  const applyCameraMeta = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pc) return;
    try {
      pc.configureCamera({
        location: camLoc.trim() || pc.hostname,
        resolution: camRes,
        rtspPort: Number(camRtsp),
        httpPort: pc.cameraConfig?.httpPort ?? 80,
        streamPath: camPath.trim().startsWith('/') ? camPath.trim() : `/${camPath.trim()}`,
        motionDetect: camMotion,
      });
    } catch {
      return notify(isVi ? 'Kiểm tra cổng RTSP (1-65535, khác 80 và 443) và đường dẫn luồng.' : 'Check the RTSP port (1-65535, not 80 or 443) and the stream path.');
    }
    notify(isVi ? 'Đã lưu cấu hình Camera IP.' : 'Saved IP Camera stream settings.');
  };

  return (
    <>
      <div className="cam-page" data-testid="camera-status-card">
        {live &&
          (stream && pc.powered && pc.network ? (
            <CameraScreen network={pc.network} stream={stream} vi={isVi} onAim={aim} />
          ) : (
            <p className="cam-off">{isVi ? 'Đã tắt nguồn' : 'Powered off'}</p>
          ))}
        <div className="cam-facts">
          <span>
            rtsp://{pc.nic.ip?.address ?? '0.0.0.0'}:{pc.cameraConfig?.rtspPort}
            {pc.cameraConfig?.streamPath}
          </span>
          <span>{!pc.nic.isUp ? (isVi ? 'Chưa nối cáp' : 'No link') : pc.nic.ip ? (isVi ? 'Đang phát' : 'Streaming') : isVi ? 'Chưa có IP' : 'No IP'}</span>
          <span>{pc.nic.mac}</span>
        </div>
      </div>

      {ipForm}

      <form className="devcfg-section" onSubmit={applyCameraMeta}>
        <h3>{isVi ? 'Thông số luồng Video & Vị trí' : 'Video Stream & Location'}</h3>
        <div className="devcfg-grid-2">
          <label className="devcfg-field">
            {isVi ? 'Vị trí lắp đặt' : 'Location'}
            <input type="text" value={camLoc} onChange={(e) => setCamLoc(e.target.value)} />
          </label>
          <label className="devcfg-field">
            {isVi ? 'Độ phân giải' : 'Resolution'}
            <select value={camRes} onChange={(e) => setCamRes(e.target.value as '720p' | '1080p' | '4K')}>
              <option value="720p">720p HD</option>
              <option value="1080p">1080p Full HD</option>
              <option value="4K">4K UHD</option>
            </select>
          </label>
          <label className="devcfg-field">
            RTSP Port
            <input type="number" value={camRtsp} onChange={(e) => setCamRtsp(e.target.value)} />
          </label>
          <label className="devcfg-field">
            Stream Path
            <input type="text" value={camPath} onChange={(e) => setCamPath(e.target.value)} />
          </label>
        </div>
        <label className="toolbar-check">
          <input type="checkbox" checked={camMotion} onChange={(e) => setCamMotion(e.target.checked)} />
          {isVi ? 'Bật cảnh báo chuyển động' : 'Enable motion detection alerts'}
        </label>
        <div>
          <button type="submit" className="btn-primary">
            {isVi ? 'Lưu thông số Camera' : 'Save Camera Settings'}
          </button>
        </div>
      </form>
    </>
  );
}
