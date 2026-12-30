import type { ProjectedDevice, Rack } from '@ccna-sim/contracts';
import { useStudio, type Quality } from '../../state/studio';
import { t, useUiPrefs } from '../../i18n/locale';
import { stackLine } from './messages';
import { Glyph } from '../../components/Glyph';
import { openConsole, turnCamera } from './actions';
import { useHand } from './room3d/state';

/** Where the camera can stand. `rack` shows the equipment of the picked rack, `cabinet` all of it. */
export interface RoomView {
  kind: 'room' | 'wall' | 'rack' | 'cabinet' | 'bench' | 'poles' | 'device' | 'screen';
  id?: string;
}

/** More racks than this go into a list instead of a button each. */
const MAX_BUTTONS = 4;

/** Getting around the room: one click to any rack or the desk, front or rear, and zoom. */
export function RoomBar({
  view,
  racks,
  activeRackId,
  desks,
  hasPoles,
  plan,
  onPlan,
  go,
  onRemoveRack,
  onZoom,
}: {
  view: RoomView;
  racks: Rack[];
  activeRackId?: string;
  desks: readonly { id: string; name: string }[];
  hasPoles: boolean;
  /** The floor plan is open. */
  plan: boolean;
  onPlan: () => void;
  go: (view: RoomView) => void;
  /** Asks whether the rack looked at may go. */
  onRemoveRack: (x: number, y: number) => void;
  onZoom: (factor: number) => void;
}) {
  const locale = useUiPrefs((s) => s.locale);
  const vi = locale === 'vi';
  const { rackFace, setRackFace, selectRack, hideCables, setHideCables, selectedCablesOnly, setSelectedCablesOnly, quality, setQuality } = useStudio();
  const pace = useHand((s) => s.pace);
  const atRack = view.kind === 'rack' || view.kind === 'cabinet';
  const toRack = (id: string) => {
    selectRack(id);
    go({ kind: 'rack' });
  };
  return (
    <div className="r3d-overlay-bar" role="toolbar" aria-label={vi ? 'Điều khiển góc nhìn 3D' : '3D view controls'}>
      <button type="button" data-testid="r3d-room" className={view.kind === 'room' ? 'active' : ''} aria-pressed={view.kind === 'room'} title="Esc" onClick={() => go({ kind: 'room' })}>
        {racks.length || desks.length > 1 ? (vi ? 'Toàn phòng' : 'Whole room') : vi ? 'Bàn máy' : 'Desk'}
      </button>
      {racks.length <= MAX_BUTTONS ? (
        racks.map((r) => {
          const on = atRack && r.id === activeRackId;
          return (
            <button key={r.id} type="button" data-testid={`r3d-rack-${r.id}`} className={on ? 'active' : ''} aria-pressed={on} onClick={() => toRack(r.id)}>
              {r.label}
            </button>
          );
        })
      ) : (
        <select data-testid="r3d-rack-select" aria-label={vi ? 'Tới tủ' : 'Go to rack'} value={atRack ? activeRackId : ''} onChange={(e) => toRack(e.target.value)}>
          <option value="" disabled>
            {vi ? `Tới tủ… (${racks.length})` : `Go to rack… (${racks.length})`}
          </option>
          {racks.map((r) => (
            <option key={r.id} value={r.id}>
              {r.label}
            </option>
          ))}
        </select>
      )}
      {desks.length === 1 && racks.length > 0 && (
        <button type="button" data-testid="r3d-bench" className={view.kind === 'bench' ? 'active' : ''} aria-pressed={view.kind === 'bench'} onClick={() => go({ kind: 'bench' })}>
          {vi ? 'Bàn máy' : 'Desk'}
        </button>
      )}
      {desks.length > 1 &&
        (desks.length + racks.length <= MAX_BUTTONS ? (
          desks.map((d) => {
            const on = view.kind === 'bench' && view.id === d.id;
            return (
              <button key={d.id} type="button" data-testid={`r3d-bench-${d.id}`} className={on ? 'active' : ''} aria-pressed={on} onClick={() => go({ kind: 'bench', id: d.id })}>
                {d.name}
              </button>
            );
          })
        ) : (
          <select data-testid="r3d-bench-select" aria-label={vi ? 'Tới bàn' : 'Go to desk'} value={view.kind === 'bench' ? (view.id ?? '') : ''} onChange={(e) => go({ kind: 'bench', id: e.target.value })}>
            <option value="" disabled>
              {vi ? `Tới bàn… (${desks.length})` : `Go to desk… (${desks.length})`}
            </option>
            {desks.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        ))}
      {hasPoles && (
        <button type="button" data-testid="r3d-poles" className={view.kind === 'poles' ? 'active' : ''} aria-pressed={view.kind === 'poles'} onClick={() => go({ kind: 'poles' })}>
          Camera
        </button>
      )}
      <button type="button" data-testid="r3d-wall" className={view.kind === 'wall' ? 'active' : ''} aria-pressed={view.kind === 'wall'} title={vi ? 'Màn giám sát trên tường' : 'The monitoring screens on the wall'} onClick={() => {
          setRackFace('front');
          go({ kind: 'wall' });
        }}>
        NOC
      </button>
      <button type="button" data-testid="r3d-plan-btn" className={plan ? 'active' : ''} aria-pressed={plan} title={vi ? 'Thêm và xếp bàn, cột camera' : 'Add and arrange desks and camera poles'} onClick={onPlan}>
        <Glyph name="move" size={15} /> {vi ? 'Sắp xếp' : 'Arrange'}
      </button>
      <button
        type="button"
        data-testid="r3d-face"
        aria-pressed={rackFace === 'rear'}
        className={rackFace === 'rear' ? 'active' : ''}
        title={racks.length ? (vi ? 'Xem mặt kia của tủ' : 'See the other side of the racks') : vi ? 'Xem từ phía sau' : 'See it from behind'}
        onClick={() => setRackFace(rackFace === 'front' ? 'rear' : 'front')}
      >
        <Glyph name="flip" size={15} /> {t(locale, rackFace === 'front' ? 'rearView' : 'frontView')}
      </button>
      {atRack && racks.length > 0 && (
        <button
          type="button"
          data-testid="r3d-remove-rack"
          aria-haspopup="dialog"
          title={vi ? 'Bỏ tủ, kê thiết bị lên bàn' : 'Remove the rack, its devices go on the desk'}
          onClick={(e) => {
            const at = e.currentTarget.getBoundingClientRect();
            onRemoveRack(at.left, at.top - 168);
          }}
        >
          <Glyph name="trash" size={15} /> {vi ? 'Bỏ tủ' : 'Remove rack'}
        </button>
      )}
      <span className="r3d-bar-sep" aria-hidden="true" />
      <button type="button" className="btn-icon" aria-label={vi ? 'Thu nhỏ' : 'Zoom out'} title="−" onClick={() => onZoom(1.4)}>
        <Glyph name="minus" size={15} />
      </button>
      <button type="button" className="btn-icon" aria-label={vi ? 'Phóng to' : 'Zoom in'} title="+" onClick={() => onZoom(0.7)}>
        <Glyph name="plus" size={15} />
      </button>
      <details className="rack-filters">
        <summary aria-label={vi ? 'Hiển thị' : 'Display'} title={vi ? 'Hiển thị' : 'Display'}>
          <Glyph name="sliders" size={16} />
        </summary>
        <div>
          <label className="r3d-toggle">
            <input type="checkbox" checked={hideCables} onChange={(e) => setHideCables(e.target.checked)} />
            {t(locale, 'hideCables')}
          </label>
          <label className="r3d-toggle">
            <input type="checkbox" checked={selectedCablesOnly} onChange={(e) => setSelectedCablesOnly(e.target.checked)} />
            {t(locale, 'selectedCablesOnly')}
          </label>
          <label className="r3d-quality">
            {vi ? 'Đồ họa' : 'Graphics'}
            <select data-testid="r3d-quality" value={quality} onChange={(e) => setQuality(e.target.value as Quality, true)}>
              {([['low', 'Nhẹ', 'Light'], ['high', 'Cao', 'High'], ['ultra', 'Rất cao', 'Ultra']] as const).map(([value, a, b]) => (
                <option key={value} value={value}>
                  {vi ? a : b}
                </option>
              ))}
            </select>
          </label>
          <label className="r3d-toggle">
            <input type="checkbox" data-testid="r3d-show-pace" checked={pace} onChange={(e) => useHand.setState({ pace: e.target.checked })} />
            {vi ? 'Hiện FPS' : 'Show FPS'}
          </label>
        </div>
      </details>
    </div>
  );
}

/** The room from above: one click to any rack. Shown when there is more than one. */
export function FloorMap({ racks, activeRackId, view, benches, onRack, onBench }: { racks: Rack[]; activeRackId?: string; view: RoomView; /** In metres. */ benches: readonly { id: string; name: string; left: number; right: number; back: number; front: number }[]; onRack: (id: string) => void; onBench: (id: string) => void }) {
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  const spots = [
    ...racks.map((r) => ({
      id: r.id,
      name: r.label,
      left: r.positionMm[0] - r.widthMm / 2,
      right: r.positionMm[0] + r.widthMm / 2,
      back: r.positionMm[2] - r.depthMm / 2,
      front: r.positionMm[2] + r.depthMm / 2,
      on: r.id === activeRackId && view.kind !== 'bench',
      go: () => onRack(r.id),
    })),
    ...benches.map((d) => ({ id: d.id, name: d.name, left: d.left * 1000, right: d.right * 1000, back: d.back * 1000, front: d.front * 1000, on: view.kind === 'bench' && (view.id ?? benches[0]!.id) === d.id, go: () => onBench(d.id) })),
  ];
  if (racks.length < 2) return null;
  const x0 = Math.min(...spots.map((s) => s.left));
  const z0 = Math.min(...spots.map((s) => s.back));
  const wide = Math.max(...spots.map((s) => s.right)) - x0;
  const deep = Math.max(...spots.map((s) => s.front)) - z0;
  const scale = Math.min(168 / wide, 84 / deep);
  return (
    <div className="r3d-map" role="group" aria-label={vi ? 'Sơ đồ mặt sàn' : 'Floor plan'} data-testid="r3d-map" style={{ width: wide * scale, height: deep * scale }}>
      {spots.map((s) => (
        <button
          key={s.id}
          type="button"
          data-testid={`r3d-map-${s.id}`}
          className={s.on ? 'active' : ''}
          aria-pressed={s.on}
          aria-label={s.name}
          title={s.name}
          style={{ left: (s.left - x0) * scale, top: (s.back - z0) * scale, width: (s.right - s.left) * scale - 2, height: (s.front - s.back) * scale - 2 }}
          onClick={s.go}
        >
          {(s.right - s.left) * scale > 22 && (s.front - s.back) * scale > 13 && <span>{s.name.replace(/^RACK /, '')}</span>}
        </button>
      ))}
    </div>
  );
}

/** Its name, address and whether it runs, in one line. */
export function DeviceLine({ device, vi }: { device: ProjectedDevice; vi: boolean }) {
  return (
    <small className="r3d-device-line">
      <span className={`led-dot ${device.powered ? 'led-green' : 'led-off'}`} aria-hidden="true" />
      {[device.powered ? (vi ? 'Đang chạy' : 'Running') : vi ? 'Tắt nguồn' : 'Powered off', device.placement && `U${device.placement.startU}`, device.stack && stackLine(device.stack, vi), device.subtitle?.replace(/^(\d+) up$/, vi ? '$1 cổng up' : '$1 ports up')].filter(Boolean).join(' · ')}
    </small>
  );
}

/** What can be done with the picked device: a card that stands next to it. */
export function RoomActions({
  device,
  moving,
  card,
  near,
  onNear,
  onScreen,
  onMenu,
  onUnplace,
}: {
  device?: ProjectedDevice;
  moving: boolean;
  card: React.RefObject<HTMLDivElement | null>;
  /** The camera is at its ports already. */
  near: boolean;
  onNear: () => void;
  onScreen: () => void;
  onMenu: (x: number, y: number) => void;
  onUnplace: () => void;
}) {
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  const { projection, openGuiConfig, startCableTool, startMove, setInspectorOpen } = useStudio();
  if (!device) return null;
  if (moving)
    return (
      <div className="r3d-moving" role="status" data-testid="r3d-moving">
        <span>{vi ? <>Bấm vào ô U trong tủ để đặt <b>{device.hostname}</b></> : <>Click a rack unit to put <b>{device.hostname}</b> there</>}</span>
        <button type="button" data-testid="r3d-to-desk" onClick={onUnplace}>
          {device.placement ? (vi ? 'Đặt lên bàn' : 'Put on the desk') : vi ? 'Để trên bàn' : 'Leave on the desk'}
        </button>
        <button type="button" onClick={() => startMove(undefined)}>
          {vi ? 'Hủy' : 'Cancel'} <kbd>Esc</kbd>
        </button>
      </div>
    );
  const computer = device.category === 'pc' || device.category === 'laptop';
  const con = device.ports.find((p) => p.role === 'console');
  const peer = projection.devices.find((d) => d.id === device.consolePeerId);
  return (
    <div className="r3d-actions" role="toolbar" aria-label={device.hostname} data-testid="r3d-actions" ref={card}>
      <strong>{device.hostname}</strong>
      <DeviceLine device={device} vi={vi} />
      <div>
        {device.rackMountable ? (
          <>
            {device.engineKind && (
              <button type="button" className="btn-primary" onClick={() => openConsole(device.id)}>
                CLI
              </button>
            )}
            {device.engineKind && (
              <button type="button" onClick={() => openGuiConfig(device.id)}>
                GUI
              </button>
            )}
          </>
        ) : (
          <button type="button" className="btn-primary" data-testid="r3d-open" disabled={!device.powered} onClick={onScreen}>
            {computer ? (vi ? 'Mở màn hình' : 'Open screen') : device.aim ? (vi ? 'Xem hình' : 'Live view') : vi ? 'Mở thiết bị' : 'Open device'}
          </button>
        )}
        {computer &&
          con &&
          (peer ? (
            <button type="button" data-testid="r3d-putty" disabled={!device.powered} onClick={() => openGuiConfig(device.id, true, 'putty')}>
              <Glyph name="putty" size={15} /> PuTTY · {peer.hostname}
            </button>
          ) : (
            <button type="button" data-testid="r3d-console" onClick={() => startCableTool('console', false, { deviceId: device.id, portId: con.id })}>
              <Glyph name="cable" size={15} /> {vi ? 'Cáp console' : 'Console cable'}
            </button>
          ))}
        {device.aim && (
          <span className="r3d-aim" role="group" aria-label={vi ? 'Xoay camera' : 'Turn the camera'}>
            {([['left', vi ? 'Quay trái' : 'Turn left', -10, 0], ['up', vi ? 'Ngẩng lên' : 'Tilt up', 0, -6], ['down', vi ? 'Cúi xuống' : 'Tilt down', 0, 6], ['right', vi ? 'Quay phải' : 'Turn right', 10, 0]] as const).map(([way, label, pan, tilt]) => (
              <button key={way} type="button" className={`cam-${way}`} data-testid={`r3d-aim-${way}`} aria-label={label} title={label} disabled={!device.powered} onClick={() => turnCamera(device.id, pan, tilt)}>
                <Glyph name="chevron" size={15} />
              </button>
            ))}
          </span>
        )}
        <span className="r3d-tools">
          {!near && (
            <button type="button" className="btn-icon" data-testid="r3d-near" aria-label={vi ? 'Lại sát các cổng' : 'Go close to its ports'} title={vi ? 'Lại sát các cổng (bấm đúp)' : 'Go close to its ports (double-click)'} onClick={onNear}>
              <Glyph name="scan" size={15} />
            </button>
          )}
          {device.rackMountable && projection.racks.length > 0 && (
            <button
              type="button"
              className="btn-icon"
              data-testid="r3d-move"
              disabled={device.placement?.locked}
              aria-label={device.placement ? (vi ? 'Chuyển chỗ' : 'Move') : vi ? 'Lắp vào tủ' : 'Mount in a rack'}
              title={device.placement ? (vi ? 'Chuyển chỗ' : 'Move') : vi ? 'Lắp vào tủ' : 'Mount in a rack'}
              onClick={() => startMove(device.id)}
            >
              <Glyph name="move" size={15} />
            </button>
          )}
          <button type="button" className="btn-icon" data-testid="r3d-details" aria-label={vi ? 'Chi tiết' : 'Details'} title={vi ? 'Chi tiết' : 'Details'} onClick={() => setInspectorOpen(true)}>
            <Glyph name="sliders" size={15} />
          </button>
          <button
            type="button"
            className="btn-icon"
            aria-label={vi ? 'Thao tác khác' : 'More actions'}
            title={vi ? 'Thao tác khác' : 'More actions'}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              onMenu(r.left, r.bottom + 6);
            }}
          >
            <Glyph name="more" size={15} />
          </button>
        </span>
      </div>
    </div>
  );
}
