import { useState } from 'react';
import { type HostProps } from '../shared';

export function CameraPanel({ pc, isVi, notify, ipForm }: HostProps & { ipForm: React.ReactNode }) {
  const [camLoc, setCamLoc] = useState(() => pc?.cameraConfig?.location ?? 'Main Entrance');
  const [camRes, setCamRes] = useState<'720p' | '1080p' | '4K'>(() => pc?.cameraConfig?.resolution ?? '1080p');
  const [camRtsp, setCamRtsp] = useState(() => String(pc?.cameraConfig?.rtspPort ?? 554));
  const [camPath, setCamPath] = useState(() => pc?.cameraConfig?.streamPath ?? '/stream1');
  const [camMotion, setCamMotion] = useState(() => pc?.cameraConfig?.motionDetect ?? true);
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
      <div className="devcfg-camera-feed" data-testid="camera-status-card">
        <div className="devcfg-section-head">
          <div>
            <strong style={{ color: '#fff', fontSize: 'var(--fs-base)' }}>
              {camLoc} — {pc.hostname}
            </strong>
            <div style={{ color: '#9db4d3', fontSize: 'var(--fs-sm)', fontFamily: 'var(--font-mono)' }}>
              rtsp://{pc.nic.ip?.address ?? '0.0.0.0'}:{camRtsp}
              {camPath}
            </div>
          </div>
          <span className="devcfg-camera-badge">
            {camRes} · {!pc.nic.isUp ? (isVi ? 'Chưa nối cáp' : 'No link') : pc.nic.ip ? (isVi ? 'Đang phát' : 'Streaming') : isVi ? 'Chưa có IP' : 'No IP'}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 'var(--fs-sm)', color: '#cbd5e1' }}>
          <span>RTSP {pc.cameraConfig?.rtspPort} · HTTP {pc.httpEnabled ? 80 : '—'}</span>
          <span>MAC: {pc.nic.mac}</span>
          <span>{camMotion ? (isVi ? 'Phát hiện chuyển động: BẬT' : 'Motion: ON') : isVi ? 'Chuyển động: TẮT' : 'Motion: OFF'}</span>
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
