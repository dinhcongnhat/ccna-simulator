import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Id, PortRef } from '@ccna-sim/contracts';
import { useStudio } from '../../state/studio';
import { useUiPrefs } from '../../i18n/locale';
import { cableAt, cablesOf, duplicate, nudge, openConsole, remove, setLock, setPower, unmount, unplug } from './actions';

export type MenuTarget = { x: number; y: number } & ({ deviceId: Id } | { port: PortRef } | { cableId: Id });
type Item = { id: string; text: string; run: () => void; keep?: boolean; danger?: boolean; hint?: string } | '-';

/** The menu of a device, a port or a cable. Right click, long press, or the ⋯ button open it. */
export function RackMenu({ target, onClose }: { target: MenuTarget; onClose: () => void }) {
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  const { projection, selectedIds, openGuiConfig, setPortZoom, startCableTool, selectCable, dispatch } = useStudio();
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: target.x, top: target.y });
  const [ask, setAsk] = useState<'name' | 'label' | 'remove'>();
  const [text, setText] = useState('');

  useLayoutEffect(() => {
    const r = box.current!.getBoundingClientRect();
    setPos({ left: Math.max(6, Math.min(target.x, innerWidth - r.width - 6)), top: Math.max(6, Math.min(target.y, innerHeight - r.height - 6)) });
    box.current!.querySelector<HTMLElement>('input, button')?.focus();
  }, [target, ask]);
  useEffect(() => {
    const away = (e: Event) => !box.current?.contains(e.target as Node) && onClose();
    window.addEventListener('pointerdown', away);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('pointerdown', away);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);

  const port = 'port' in target ? target.port : undefined;
  const deviceId = 'deviceId' in target ? target.deviceId : port?.deviceId;
  const device = projection.devices.find((d) => d.id === deviceId);
  const cableId = 'cableId' in target ? target.cableId : port && cableAt(port);
  const cable = projection.cables.find((c) => c.id === cableId);
  const socket = port && device?.ports.find((p) => p.id === port.portId);
  const nameOf = (ref: PortRef) => {
    const d = projection.devices.find((x) => x.id === ref.deviceId);
    const p = d?.ports.find((x) => x.id === ref.portId);
    return `${d?.hostname ?? ref.deviceId} ${p?.nativeName ?? p?.label ?? ref.portId}`;
  };
  // Acting on one of several picked devices acts on all of them.
  const ids = deviceId && selectedIds.includes(deviceId) ? selectedIds : deviceId ? [deviceId] : [];
  const many = ids.length > 1 ? ` (${ids.length})` : '';
  const labelItem: Item = {
    id: 'label',
    text: vi ? 'Dán nhãn cáp…' : 'Label cable…',
    keep: true,
    run: () => {
      setText(cable!.label);
      setAsk('label');
    },
  };
  const unplugItem: Item = { id: 'unplug', text: vi ? 'Rút cáp' : 'Unplug cable', hint: 'Del', run: () => unplug([cableId!]) };

  const items: Item[] = cable && !port
    ? [unplugItem, labelItem]
    : port && socket && device
      ? [
          ...(cable
            ? [unplugItem, labelItem, { id: 'trace', text: vi ? 'Chọn cáp này' : 'Select this cable', run: () => selectCable(cable.id) }]
            : socket.supported
              ? [{ id: 'plug', text: vi ? 'Đấu cáp từ cổng này' : 'Run a cable from here', hint: 'C', run: () => startCableTool('auto', false, port) }]
              : []),
          '-' as const,
          { id: 'zoom', text: vi ? 'Phóng to các cổng' : 'Enlarge all ports', run: () => setPortZoom(device.id) },
          ...(device.engineKind ? [{ id: 'gui', text: vi ? `Cấu hình ${device.hostname}` : `Configure ${device.hostname}`, run: () => openGuiConfig(device.id) }] : []),
        ]
      : device
        ? [
            ...(device.engineKind
              ? [
                  { id: 'cli', text: 'CLI', run: () => openConsole(device.id) },
                  { id: 'gui', text: vi ? 'Cấu hình GUI' : 'GUI configuration', run: () => openGuiConfig(device.id) },
                ]
              : []),
            { id: 'zoom', text: vi ? 'Phóng to các cổng' : 'Enlarge all ports', run: () => setPortZoom(device.id) },
            '-' as const,
            { id: 'power', text: (device.powerSwitchOn ? (vi ? 'Tắt nguồn' : 'Power off') : vi ? 'Bật nguồn' : 'Power on') + many, run: () => setPower(ids, !device.powerSwitchOn) },
            ...(device.placement
              ? [
                  { id: 'up', text: (vi ? 'Lên một bậc' : 'Move up') + many, hint: '↑', keep: true, run: () => nudge(ids, 1) },
                  { id: 'down', text: (vi ? 'Xuống một bậc' : 'Move down') + many, hint: '↓', keep: true, run: () => nudge(ids, -1) },
                  { id: 'lock', text: (device.placement.locked ? (vi ? 'Mở khóa vị trí' : 'Unlock position') : vi ? 'Khóa vị trí' : 'Lock position') + many, run: () => setLock(ids, !device.placement!.locked) },
                  { id: 'unmount', text: (vi ? 'Tháo khỏi tủ' : 'Take out of the rack') + many, run: () => unmount(ids) },
                ]
              : []),
            ...(cablesOf(ids).length ? [{ id: 'unplug-all', text: (vi ? 'Rút hết cáp' : 'Unplug every cable') + ` (${cablesOf(ids).length})`, run: () => unplug(cablesOf(ids)) }] : []),
            '-' as const,
            { id: 'rename', text: vi ? 'Đổi tên…' : 'Rename…', keep: true, run: () => { setText(device.hostname); setAsk('name'); } },
            { id: 'duplicate', text: vi ? 'Nhân bản (chưa cấu hình)' : 'Duplicate (unconfigured)', run: () => duplicate(device.id) },
            ...(device.engineKind ? [{ id: 'duplicate-config', text: vi ? 'Nhân bản kèm cấu hình' : 'Duplicate with configuration', run: () => duplicate(device.id, true) }] : []),
            { id: 'remove', text: (vi ? 'Xóa…' : 'Delete…') + many, keep: true, danger: true, run: () => setAsk('remove') },
          ]
        : [];

  const move = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      return onClose();
    }
    if (ask || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    e.preventDefault();
    e.stopPropagation();
    const all = [...box.current!.querySelectorAll<HTMLElement>('[role=menuitem]')];
    const i = all.indexOf(document.activeElement as HTMLElement);
    all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
  };

  return (
    <div
      ref={box}
      className="rack-menu"
      role={ask ? 'dialog' : 'menu'}
      aria-label={device?.hostname ?? cable?.label}
      data-testid="rack-menu"
      style={pos}
      onKeyDown={move}
      onContextMenu={(e) => e.preventDefault()}
    >
      <header>{cable && !port ? `${nameOf(cable.a)} ↔ ${nameOf(cable.b)}` : port ? nameOf(port) : ids.length > 1 ? `${ids.length} ${vi ? 'thiết bị' : 'devices'}` : device?.hostname}</header>
      {ask === 'remove' ? (
        <div className="rack-menu-form">
          <p>{vi ? 'Xóa thiết bị cùng các dây đang cắm? Có thể hoàn tác.' : 'Delete it with its cables? This can be undone.'}</p>
          <button type="button" className="btn-danger" data-testid="rack-menu-confirm" onClick={() => { remove(ids); onClose(); }}>
            {vi ? 'Xóa' : 'Delete'}
          </button>
          <button type="button" onClick={onClose}>{vi ? 'Hủy' : 'Cancel'}</button>
        </div>
      ) : ask ? (
        <form
          className="rack-menu-form"
          onSubmit={(e) => {
            e.preventDefault();
            const value = text.trim();
            if (ask === 'name' ? !value || value === device?.hostname : value === cable?.label) return onClose();
            const res = dispatch(
              ask === 'name'
                ? { type: 'device.rename', deviceId: device!.id, hostname: value }
                : { type: 'cable.update', cableId: cable!.id, label: value },
            );
            if (res.ok) onClose();
          }}
        >
          <input aria-label={ask === 'name' ? 'Hostname' : vi ? 'Nhãn cáp' : 'Cable label'} maxLength={64} spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
          <button type="submit" className="btn-primary">{vi ? 'Lưu' : 'Save'}</button>
        </form>
      ) : (
        items.map((it, i) =>
          it === '-' ? (
            <hr key={i} />
          ) : (
            <button
              key={it.id}
              type="button"
              role="menuitem"
              className={it.danger ? 'danger' : ''}
              data-testid={`rack-menu-${it.id}`}
              onClick={() => {
                it.run();
                if (!it.keep) onClose();
              }}
            >
              {it.text}
              {it.hint && <kbd>{it.hint}</kbd>}
            </button>
          ),
        )
      )}
    </div>
  );
}
