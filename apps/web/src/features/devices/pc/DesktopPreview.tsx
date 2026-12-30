import { useState } from 'react';
import type { Pc } from '@ccna-sim/engine';
import { DeviceIcon, iconKindOf } from '../../../components/DeviceIcon';
import { Glyph } from '../../../components/Glyph';
import { useUiPrefs } from '../../../i18n/locale';
import { remoteState } from './remoteState';

/** The desktop of a computer as it is seen from outside. Its programs are in Desktop.tsx, loaded when one is opened. */

export const titles = {
  computer: ['This PC','This PC'],
  ip: ['Cấu hình IP', 'IP Config'],
  cli: ['CMD', 'CMD'],
  putty: ['PuTTY', 'PuTTY'],
  files: ['Chia sẻ tệp', 'Share Folder'],
  browser: ['Trình duyệt', 'Browser'],
  camera: ['Camera', 'Camera'],
  office:['In & quét','Print & Scan'],
  tools: ['Chẩn đoán', 'Diagnostics'],
  site: ['Web Server', 'Web Server'],
  wifi: ['Wi-Fi', 'Wi-Fi'],
  vpn: ['VPN', 'VPN'],
  dial: ['Quay số PPPoE', 'PPPoE dial-up'],
} as const;
export type DesktopApp = keyof typeof titles;
type OpenDesktop = (id: string, app?: DesktopApp) => void;

export function MonitorButton({ name, open }: { name: string; open: () => void }) {
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  return (
    <button
      type="button"
      className="pc-screen nodrag nopan"
      title={(vi ? 'Mở màn hình ' : 'Open desktop ') + name}
      aria-label={'Desktop ' + name}
      onClick={(e) => {
        e.stopPropagation();
        open();
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    />
  );
}

export function DesktopSurface({
  pc,
  launch,
  active,
  running = [],
  toggle,
  preview = false,
  serial = false,
}: {
  /** There is a serial port with a cable to look at (Data Center only). */
  serial?: boolean;
  preview?: boolean;
  pc: Pc;
  launch: (app: DesktopApp) => void;
  active?: DesktopApp;
  running?: DesktopApp[];
  toggle: () => void;
}) {
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  const apps = (Object.keys(titles) as DesktopApp[]).filter((a) => (a !== 'wifi' || pc.wifi) && (a !== 'putty' || serial));
  const remote = remoteState(pc);
  const address = pc.nic.ip?.address ?? pc.remote.dialSession?.local ?? (vi ? 'Chưa có IP' : 'No IP');
  return (
    <>
      <div className="pc-shortcuts" inert={!!active}>
        {apps.map((a) => (
          <button type="button" key={a} data-testid={(preview ? 'pc-preview-' : 'pc-app-') + a} onClick={() => launch(a)}>
            <span className={'pc-icon app-' + a}>
              <Glyph name={a} size={27} />
            </span>
            {titles[a][vi ? 0 : 1]}
          </button>
        ))}
      </div>
      <div className="pc-taskbar">
        <button
          type="button"
          onClick={toggle}
          title={preview ? (vi ? 'Mở màn hình' : 'Open desktop') : active ? 'Desktop' : titles.ip[vi ? 0 : 1]}
        >
          <Glyph name={preview ? 'expand' : active ? 'grid' : 'ip'} size={18} />
        </button>
        <div className="pc-running">
          {running.map((a) => (
            <button
              key={a}
              type="button"
              aria-pressed={active === a}
              onClick={() => (active === a ? toggle() : launch(a))}
              title={titles[a][vi ? 0 : 1]}
            >
              <Glyph name={a} />
              {active === a && <span>{titles[a][vi ? 0 : 1]}</span>}
            </button>
          ))}
        </div>
        <span className="pc-spacer" />
        {remote && <span className="pc-remote" data-testid="pc-remote" title={remote === 'vpn' ? (vi ? 'Đang dùng VPN' : 'On the VPN') : vi ? 'Đang dùng kết nối PPPoE' : 'Dialled in with PPPoE'}><Glyph name={remote} /></span>}
        {pc.shares.enabled && <Glyph name="files" />}
        <span className="pc-address">
          <i className={pc.nic.isUp ? 'online' : ''} />
          {address}
        </span>
      </div>
    </>
  );
}

export function DesktopPreview({ pcs, open }: { pcs: Pc[]; open: OpenDesktop }) {
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  const [id, choose] = useState<string>();
  const pc = pcs.find((d) => d.id === id) ?? pcs[0]!;
  return (
    <div className="pc-preview">
      <div className="pc-preview-head">
        <Glyph name="desktop" size={19} />
        <strong>{pc.hostname}</strong>
        <span>Desktop</span>
        <span className="pc-spacer" />
        <button
          type="button"
          title={vi ? 'Phóng to' : 'Expand'}
          aria-label={(vi ? 'Phóng to ' : 'Expand ') + pc.hostname}
          onClick={() => open(pc.id)}
          disabled={!pc.powered}
        >
          <Glyph name="expand" />
        </button>
      </div>
      <div className="pc-surface">
        {pc.powered ? (
          <DesktopSurface preview pc={pc} launch={(a) => open(pc.id, a)} toggle={() => open(pc.id)} />
        ) : (
          <strong className="pc-off">{vi ? 'Đã tắt nguồn' : 'Powered off'}</strong>
        )}
      </div>
      <div className="pc-list-title">
        {vi ? 'Máy trong lab' : 'Lab computers'}
        <span>{pcs.length}</span>
      </div>
      <div className="pc-list">
        {pcs.map((d) => (
          <button key={d.id} type="button" aria-pressed={d === pc} onClick={() => choose(d.id)}>
            <DeviceIcon kind={iconKindOf(d)} size={34} />
            <strong>{d.hostname}</strong>
            <span className="pc-spacer" />
            <span className="pc-address">
              <i className={d.nic.isUp ? 'online' : ''} />
              {d.nic.ip?.address ?? '—'}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
