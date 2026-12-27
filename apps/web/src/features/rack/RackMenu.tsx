import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Id, PortRef } from '@ccna-sim/contracts';
import { modulesFor } from '@ccna-sim/device-catalog';
import { RACK_ONLY, roomOn, standsOf } from '@ccna-sim/lab-domain';
import { opticsFor, type Cage, type Optic } from '@ccna-sim/engine';
import { useStudio } from '../../state/studio';
import { useUiPrefs } from '../../i18n/locale';
import { addModule, addRack, cableAt, cablesOf, duplicate, farEnd, goToPort, nudge, openConsole, remove, removeModule, removeRacks, setLock, setPower, pileChoices, pileOf, pileOn, putOnStand, ringOf, stackUp, standName, stepOnStand, toNewStand, unmount, unpile, unplug } from './actions';
import { opticLabel } from '../../components/OpticSelect';
import { moduleName } from './messages';

export type MenuTarget = { x: number; y: number; ask?: 'module' | 'remove' } & ({ deviceId: Id } | { port: PortRef } | { cableId: Id } | { rackId: Id });
type Item = { id: string; text: string; run: () => void; keep?: boolean; danger?: boolean; hint?: string } | '-';

/** The menu of a device, a port, a cable or a cabinet. Right click, long press, or the ⋯ button open it. */
export function RackMenu({ target, onClose, onZoom }: { target: MenuTarget; onClose: () => void; /** How this view enlarges the ports of a device. */ onZoom?: (id: Id) => void }) {
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  const { projection, runtime, selectedIds, openGuiConfig, setPortZoom: zoomPorts, startCableTool, holdCable, selectCable, dispatch } = useStudio();
  const setPortZoom = onZoom ?? zoomPorts;
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: target.x, top: target.y });
  const [ask, setAsk] = useState<'name' | 'label' | 'remove' | 'rack' | 'optic' | 'module' | 'stand' | 'pile' | undefined>(target.ask);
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
  const rack = 'rackId' in target ? projection.racks.find((r) => r.id === target.rackId) : undefined;
  const far = port && farEnd(port);
  const physical = runtime.currentPhysical.devices.find((d) => d.id === deviceId);
  const room = physical ? modulesFor(physical) : [];
  const fitted = physical?.modules ?? [];
  const nameOf = (ref: PortRef) => {
    const d = projection.devices.find((x) => x.id === ref.deviceId);
    const p = d?.ports.find((x) => x.id === ref.portId);
    return `${d?.hostname ?? ref.deviceId} ${p?.nativeName ?? p?.label ?? ref.portId}`;
  };
  // Acting on one of several picked devices acts on all of them.
  const ids = deviceId && selectedIds.includes(deviceId) ? selectedIds : deviceId ? [deviceId] : [];
  const many = ids.length > 1 ? ` (${ids.length})` : '';
  const piles = device && !device.placement ? pileChoices(runtime.currentPhysical, device.id) : { onto: [], out: false };
  /** Picked together: they go on the one that was picked first. */
  const flat = ids.filter((id) => pileChoices(runtime.currentPhysical, id).onto.length > 0 && !projection.devices.find((d) => d.id === id)?.placement);
  const ring = device ? ringOf(runtime.currentPhysical, device.id, ids) : [];
  const pileItems: Item[] = [
    ...(ids.length > 1 && flat.length === ids.length
      ? [{ id: 'pile-all', text: (vi ? 'Xếp chồng lên nhau' : 'Pile them up') + many, run: () => pileOn(ids.slice(1), ids[0]!) }]
      : ids.length === 1 && piles.onto.length
        ? [{ id: 'pile', text: vi ? 'Đặt chồng lên…' : 'Put on top of…', keep: true, run: () => setAsk('pile') }]
        : []),
    ...(ids.length === 1 && piles.out ? [{ id: 'unpile', text: vi ? 'Lấy ra khỏi chồng' : 'Take out of the pile', run: () => unpile(device!.id) }] : []),
    ...(ring.length ? [{ id: 'ring', text: (vi ? 'Cắm dây Stack thành vòng' : 'Join with stack cables') + ` (${ring.length})`, run: () => stackUp(ring) }] : []),
  ];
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
            ? [
                { id: 'hold', text: vi ? 'Rút và cầm đầu dây này' : 'Pull this plug and hold it', hint: vi ? 'bấm đúp' : 'double-click', run: () => holdCable(port) },
                ...(far ? [{ id: 'far', text: vi ? `Tới đầu kia: ${nameOf(far)}` : `Go to the other end: ${nameOf(far)}`, run: () => goToPort(far) }] : []),
                unplugItem, labelItem, { id: 'trace', text: vi ? 'Chọn cáp này' : 'Select this cable', run: () => selectCable(cable.id) }]
            : socket.supported
              ? [
                  { id: 'hold', text: vi ? 'Kéo dây từ cổng này' : 'Pull a cable from here', hint: vi ? 'bấm đúp' : 'double-click', run: () => holdCable(port) },
                  { id: 'plug', text: vi ? 'Đấu cáp, chọn từ danh sách' : 'Run a cable, choose from a list', hint: 'C', run: () => startCableTool('auto', false, port) },
                ]
              : []),
          ...(socket.connector === 'sfp' && cable?.media !== 'sfp-dac'
            ? [{ id: 'optic', text: vi ? 'Đổi module SFP…' : 'Change the SFP module…', keep: true, run: () => setAsk('optic') }]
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
            ...(room.length || fitted.length ? [{ id: 'module', text: vi ? 'Lắp thêm cổng (SFP, 10G, 100G)…' : 'Add ports (SFP, 10G, 100G)…', keep: true, run: () => setAsk('module') }] : []),
            '-' as const,
            { id: 'power', text: (device.powerSwitchOn ? (vi ? 'Tắt nguồn' : 'Power off') : vi ? 'Bật nguồn' : 'Power on') + many, run: () => setPower(ids, !device.powerSwitchOn) },
            ...(device.placement
              ? [
                  { id: 'up', text: (vi ? 'Lên một bậc' : 'Move up') + many, hint: '↑', keep: true, run: () => nudge(ids, 1) },
                  { id: 'down', text: (vi ? 'Xuống một bậc' : 'Move down') + many, hint: '↓', keep: true, run: () => nudge(ids, -1) },
                  { id: 'lock', text: (device.placement.locked ? (vi ? 'Mở khóa vị trí' : 'Unlock position') : vi ? 'Khóa vị trí' : 'Lock position') + many, run: () => setLock(ids, !device.placement!.locked) },
                  { id: 'unmount', text: (vi ? 'Đặt lên bàn' : 'Put on the desk') + many, run: () => unmount(ids) },
                ]
              : device.aim
                ? ids.length === 1
                  ? [
                      { id: 'left', text: vi ? 'Lên cao hơn' : 'Move up the pole', keep: true, run: () => stepOnStand(device.id, -1) },
                      { id: 'right', text: vi ? 'Xuống thấp hơn' : 'Move down the pole', keep: true, run: () => stepOnStand(device.id, 1) },
                      { id: 'stand', text: vi ? 'Sang cột khác…' : 'To another pole…', keep: true, run: () => setAsk('stand') },
                    ]
                  : []
                : ids.length === 1
                ? [
                    { id: 'left', text: vi ? 'Sang trái trên bàn' : 'Move left on the desk', keep: true, run: () => stepOnStand(device.id, -1) },
                    { id: 'right', text: vi ? 'Sang phải trên bàn' : 'Move right on the desk', keep: true, run: () => stepOnStand(device.id, 1) },
                    { id: 'stand', text: vi ? 'Sang bàn khác…' : 'To another desk…', keep: true, run: () => setAsk('stand') },
                  ]
                : []),
            ...pileItems,
            ...(cablesOf(ids).length ? [{ id: 'unplug-all', text: (vi ? 'Rút hết cáp' : 'Unplug every cable') + ` (${cablesOf(ids).length})`, run: () => unplug(cablesOf(ids)) }] : []),
            '-' as const,
            { id: 'rename', text: vi ? 'Đổi tên…' : 'Rename…', keep: true, run: () => { setText(device.hostname); setAsk('name'); } },
            { id: 'duplicate', text: vi ? 'Nhân bản (chưa cấu hình)' : 'Duplicate (unconfigured)', run: () => duplicate(device.id) },
            ...(device.engineKind ? [{ id: 'duplicate-config', text: vi ? 'Nhân bản kèm cấu hình' : 'Duplicate with configuration', run: () => duplicate(device.id, true) }] : []),
            { id: 'remove', text: (vi ? 'Xóa…' : 'Delete…') + many, keep: true, danger: true, run: () => setAsk('remove') },
          ]
        : rack
          ? [
              { id: 'rack-rename', text: vi ? 'Đổi tên tủ…' : 'Rename the rack…', keep: true, run: () => { setText(rack.label); setAsk('rack'); } },
              { id: 'rack-add', text: vi ? 'Thêm tủ bên cạnh' : 'Add a rack beside it', run: () => addRack(rack.units) },
              { id: 'rack-remove', text: vi ? 'Bỏ tủ này…' : 'Remove this rack…', keep: true, danger: true, run: () => setAsk('remove') },
            ]
          : [];
  const inRack = rack ? projection.devices.filter((d) => d.placement?.rackId === rack.id && !RACK_ONLY.includes(d.category)).length : 0;
  const choices: { id: string; text: string; on?: boolean; run: () => boolean }[] =
    ask === 'optic' && socket && port
      ? [
          { id: 'none', text: vi ? 'Khe trống' : 'Empty cage', optic: undefined as Optic | undefined },
          ...opticsFor((socket.cage ?? 'sfp') as Cage).map(({ optic, module }) => ({ id: optic as string, text: opticLabel(module, vi), optic })),
        ].map(({ id, text: label, optic }) => ({ id, text: label, on: socket.optic === optic, run: () => dispatch({ type: 'device.optic', ...port, fiber: optic ?? null }).ok }))
      : ask === 'module' && device
        ? [
            ...room.map((m) => ({ id: m, text: `+ ${moduleName(m, vi)}`, run: () => addModule(device.id, m) })),
            ...(fitted.length ? [{ id: 'out', text: vi ? `Tháo module cuối (${moduleName(fitted.at(-1)!, vi)})` : `Take out the last module (${moduleName(fitted.at(-1)!, vi)})`, run: () => removeModule(device.id) }] : []),
          ]
        : ask === 'stand' && device
          ? [
              ...standsOf(runtime.currentPhysical)
                .filter((s) => (s.kind === 'pole') === Boolean(device.aim) && !s.items.includes(pileOf(runtime.currentPhysical, device.id)[0]!) && s.items.length < roomOn(s))
                .map((s) => ({ id: s.id, text: standName(runtime.currentPhysical, s.id, vi), run: () => putOnStand(device.id, s.id, s.items.length) })),
              { id: 'new', text: device.aim ? (vi ? '+ Cột mới' : '+ A new pole') : vi ? '+ Bàn mới' : '+ A new desk', run: () => toNewStand(device.id) !== undefined },
            ]
          : ask === 'pile' && device
            ? piles.onto.map((id) => {
                const row = pileOf(runtime.currentPhysical, id);
                const name = projection.devices.find((d) => d.id === id)?.hostname ?? id;
                return { id, text: row.length > 1 ? `${name} (${vi ? `chồng ${row.length}` : `pile of ${row.length}`})` : name, run: () => pileOn([device.id], id) };
              })
            : [];
  /** A list to choose from, instead of a question. */
  const listing = ask === 'optic' || ask === 'module' || ask === 'stand' || ask === 'pile';

  const move = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      return onClose();
    }
    if ((ask && !listing) || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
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
      role={ask && !listing ? 'dialog' : 'menu'}
      aria-label={rack?.label ?? device?.hostname ?? cable?.label}
      data-testid="rack-menu"
      style={pos}
      onKeyDown={move}
      onContextMenu={(e) => e.preventDefault()}
    >
      <header>{rack ? rack.label : cable && !port ? `${nameOf(cable.a)} ↔ ${nameOf(cable.b)}` : port ? nameOf(port) : ids.length > 1 ? `${ids.length} ${vi ? 'thiết bị' : 'devices'}` : device?.hostname}</header>
      {listing ? (
        <>
          {ask === 'module' && fitted.length > 0 && (
            <p className="rack-menu-note">
              {vi ? 'Đã lắp: ' : 'Fitted: '}
              {fitted.map((m) => moduleName(m, vi)).join(', ')}
            </p>
          )}
          {choices.map((c) => (
            <button key={c.id} type="button" role="menuitem" data-testid={`rack-menu-${ask}-${c.id}`} aria-current={c.on || undefined} onClick={() => { c.run(); onClose(); }}>
              {c.text}
              {c.on && <kbd>✓</kbd>}
            </button>
          ))}
        </>
      ) : ask === 'remove' && rack ? (
        <div className="rack-menu-form">
          <p>
            {inRack
              ? vi
                ? `Bỏ ${rack.label}? ${inRack} thiết bị sẽ được kê lên bàn, dây và cấu hình giữ nguyên. Có thể hoàn tác.`
                : `Remove ${rack.label}? Its ${inRack} devices go on the desk with their cables and configuration. This can be undone.`
              : vi
                ? 'Bỏ tủ trống này?'
                : 'Remove this empty rack?'}
          </p>
          <button type="button" className="btn-danger" data-testid="rack-menu-confirm" onClick={() => { removeRacks([rack.id]); onClose(); }}>
            {vi ? 'Bỏ tủ' : 'Remove'}
          </button>
          <button type="button" onClick={onClose}>{vi ? 'Hủy' : 'Cancel'}</button>
        </div>
      ) : ask === 'remove' ? (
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
            if (ask === 'label' ? value === cable?.label : !value || value === (rack ? rack.label : device?.hostname)) return onClose();
            const res = dispatch(
              rack
                ? { type: 'rack.rename', rackId: rack.id, label: value }
                : ask === 'name'
                ? { type: 'device.rename', deviceId: device!.id, hostname: value }
                : { type: 'cable.update', cableId: cable!.id, label: value },
            );
            if (res.ok) onClose();
          }}
        >
          <input aria-label={rack ? (vi ? 'Tên tủ' : 'Rack name') : ask === 'name' ? 'Hostname' : vi ? 'Nhãn cáp' : 'Cable label'} maxLength={64} spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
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
