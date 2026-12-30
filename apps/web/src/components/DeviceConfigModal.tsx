import {CallOverlay} from '../features/devices/phone/CallOverlay';
import { useLayoutEffect, useState, useRef } from 'react';
import { Desktop } from '../features/devices/pc/Desktop';
import type { DesktopApp } from '../features/devices/pc/DesktopPreview';
import type { SerialLine } from '../features/devices/pc/Putty';
import { useUiPrefs } from '../i18n/locale';
import { Glyph } from './Glyph';
import { LightweightAp, Pc, WirelessController, type Device, type Shell } from '@ccna-sim/engine';
import { DeviceIcon, baseIcon, ICON_LABEL, iconKindOf } from './DeviceIcon';
import { DeviceConfigView } from './DeviceConfigView';
import { useNetwork } from '../state/network';
import { useStudio } from '../state/studio';

export interface DeviceConfigModalProps {
  device: Device;
  startDesktop?: boolean;
  initialApp?: DesktopApp;
  /** What the computer's serial port is plugged into (Data Center only). */
  serial?: SerialLine;
  shell?: Shell;
  /** Optional physical power toggle (available in Data Center Studio). */
  powered?: boolean;
  onTogglePower?: () => void;
  /** Optional physical rename callback (keeps rack/physical state synced). */
  onRename?: (nextHostname: string) => void;
  /** Notify store that live engine state changed. */
  onChanged: () => void;
  onClose: () => void;
}

export function DeviceConfigModal({
  device,
  startDesktop,
  initialApp,
  serial,
  shell,
  powered = device.powered,
  onTogglePower,
  onRename,
  onChanged,
  onClose,
}: DeviceConfigModalProps) {
  useNetwork((s) => s.version);
  useStudio((s) => s.projection.revision);

  const vi = useUiPrefs((s) => s.locale) === 'vi';
  const [desktop, setDesktop] = useState(Boolean(startDesktop));
  const dialog = useRef<HTMLDialogElement>(null);
  const kind = iconKindOf(device);
  const pc = device instanceof Pc && !(device instanceof LightweightAp) ? device : null;
  const ap = device instanceof LightweightAp ? device : null;
  const wlc = device instanceof WirelessController ? device : null;

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  const subtitle = (() => {
    if (!powered) return 'POWER OFF';
    if (pc?.nic.ip) return `${pc.nic.ip.address}/${pc.nic.ip.prefix}`;
    if (ap?.nic.ip) return `${ap.nic.ip.address}/${ap.nic.ip.prefix}`;
    if (wlc?.management.ip) return `${wlc.management.ip.address}/${wlc.management.ip.prefix}`;
    return '';
  })();

  return (
    <dialog
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="devcfg-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${device.hostname} GUI Configuration`}
      data-testid="device-config-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {device.network&&<CallOverlay topology={device.network} change={onChanged}/>}
      <div className="devcfg-window">
        <div className="devcfg-titlebar">
          <div className="devcfg-title-left">
            <DeviceIcon kind={kind} size={32} />
            <div className="devcfg-title-text">
              <strong>{device.hostname}</strong>
              <span>
                {[ICON_LABEL[baseIcon(device)], subtitle].filter(Boolean).join(' · ')}
              </span>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {pc?.hasDesktop && powered && (
              <button className="btn-xs pc-mode" type="button" onClick={() => setDesktop(!desktop)}>
                <Glyph name={desktop ? 'ip' : 'desktop'} />
                {desktop ? (vi ? 'Cấu hình' : 'Config') : 'Desktop'}
              </button>
            )}
            {onTogglePower && (
              <button type="button" className="btn-xs pc-mode" onClick={onTogglePower} title={powered ? (vi ? 'Tắt nguồn' : 'Power off') : vi ? 'Bật nguồn' : 'Power on'} aria-pressed={powered}>
                <Glyph name="power" />
                {powered ? (vi ? 'Đang bật' : 'Power ON') : vi ? 'Đã tắt' : 'Power OFF'}
              </button>
            )}
            <button type="button" className="devcfg-close" data-testid="devcfg-close-btn" aria-label="Close configuration" onClick={onClose}>
              <Glyph name="close" />
            </button>
          </div>
        </div>

        {pc?.hasDesktop && desktop ? (
          powered ? (
            <Desktop pc={pc} shell={shell} initialApp={initialApp} serial={serial} onChanged={onChanged} onRename={onRename} />
          ) : (
            <div className="pc-off">{vi ? 'Đã tắt nguồn' : 'Powered off'}</div>
          )
        ) : (
          <DeviceConfigView device={device} shell={shell} variant="modal" onRename={onRename} onChanged={onChanged} />
        )}
      </div>
    </dialog>
  );
}
