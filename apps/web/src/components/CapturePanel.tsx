import { useMemo, useState } from 'react';
import { compileFilter, dissect, isKeepalive, shortName, summarize, type FramePredicate, type Link, type TraceEntry } from '@ccna-sim/engine';
import { LinkConditionsForm } from './LinkConditionsForm';
import { useUiPrefs } from '../i18n/locale';
import { useNetwork } from '../state/network';

/** Rows drawn at most; older matches scroll off the top, like a live Wireshark capture. */
const MAX_ROWS = 400;

function linkName(l: Link): string {
  return `${l.a.device.hostname} ${shortName(l.a.name)} ↔ ${l.b.device.hostname} ${shortName(l.b.name)}`;
}

/**
 * A Wireshark-style view of the frames crossing one cable (or every cable): a list with
 * protocol, addresses and info, a display filter, and a layer-by-layer detail pane.
 */
export function CapturePanel({ canEdit }: { canEdit: boolean }) {
  const { topology, version, capture, openCapture, closeCapture, disconnect } = useNetwork();
  const isVi = useUiPrefs((s) => s.locale) === 'vi';
  const [filterText, setFilterText] = useState('');
  const [hideKeepalives, setHideKeepalives] = useState(true);
  /** Frames numbered at or below this were cleared from view. */
  const [clearedAt, setClearedAt] = useState(0);
  const [selectedNo, setSelectedNo] = useState<number>();

  const { predicate, filterError } = useMemo(() => {
    try {
      return { predicate: compileFilter(filterText), filterError: undefined };
    } catch (err) {
      return { predicate: (() => true) as FramePredicate, filterError: (err as Error).message };
    }
  }, [filterText]);

  const rows = useMemo(() => {
    const out: TraceEntry[] = [];
    for (const e of topology.trace) {
      if (e.no <= clearedAt) continue;
      if (capture.link && e.link !== capture.link) continue;
      if (hideKeepalives && isKeepalive(e.frame)) continue;
      if (!predicate(e.frame)) continue;
      out.push(e);
    }
    return out.slice(-MAX_ROWS);
    // `version` signals new frames in the same trace array.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topology, version, capture.link, hideKeepalives, predicate, clearedAt]);

  const selected = rows.find((e) => e.no === selectedNo);
  const t0 = rows[0]?.at ?? 0;
  const link = topology.links.find((l) => l.id === capture.link);

  return (
    <section className="capture" aria-label={isVi ? 'Bắt gói tin' : 'Packet capture'}>
      <div className="capture-bar">
        <strong>{isVi ? 'Gói tin' : 'Capture'}</strong>
        <select aria-label={isVi ? 'Cáp' : 'Cable'} value={capture.link ?? ''} onChange={(e) => openCapture(e.target.value || undefined)}>
          <option value="">{isVi ? 'Mọi cáp' : 'All cables'}</option>
          {topology.links.map((l) => (
            <option key={l.id} value={l.id}>
              {linkName(l)}
            </option>
          ))}
          {[...topology.devices.values()]
            .filter((d) => d.kind === 'ap')
            .map((ap) => (
              <option key={ap.id} value={`air:${ap.id}`}>
                {ap.hostname} radio (Wi-Fi)
              </option>
            ))}
        </select>
        <input
          aria-label={isVi ? 'Bộ lọc hiển thị' : 'Display filter'}
          className={filterError ? 'filter invalid' : 'filter'}
          placeholder={`${isVi ? 'Lọc' : 'Filter'}: icmp, arp, dhcp, ip.addr == 10.0.0.1, vlan == 10, !stp`}
          title={filterError}
          value={filterText}
          onChange={(e) => setFilterText(e.target.value)}
        />
        <label className="small">
          <input type="checkbox" checked={hideKeepalives} onChange={(e) => setHideKeepalives(e.target.checked)} /> {isVi ? 'Ẩn gói duy trì' : 'Hide keepalives'}
        </label>
        <button onClick={() => setClearedAt(topology.trace.at(-1)?.no ?? 0)}>{isVi ? 'Xóa' : 'Clear'}</button>
        {canEdit && link && <button onClick={() => window.confirm(isVi ? `Tháo cáp ${linkName(link)}?` : `Remove the cable ${linkName(link)}?`) && disconnect(link.id)}>{isVi ? 'Tháo cáp' : 'Remove cable'}</button>}
        <button aria-label={isVi ? 'Đóng bảng gói tin' : 'Close capture'} onClick={closeCapture}>
          ✕
        </button>
      </div>
      {link && <LinkConditionsForm key={link.id} link={link} value={link.conditions} disabled={!canEdit} onApply={(c) => useNetwork.getState().setLinkConditions(link.id, c)} />}
      <div className="capture-body">
        <div className="capture-list">
          <table>
            <thead>
              <tr>
                <th>No.</th>
                <th>{isVi ? 'Thời gian' : 'Time'}</th>
                <th>{isVi ? 'Từ → Đến' : 'From → To'}</th>
                <th>{isVi ? 'Nguồn' : 'Source'}</th>
                <th>{isVi ? 'Đích' : 'Destination'}</th>
                <th>{isVi ? 'Giao thức' : 'Protocol'}</th>
                <th>{isVi ? 'Nội dung' : 'Info'}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => {
                const s = summarize(e.frame);
                return (
                  <tr key={e.no} className={`proto-${s.protocol.toLowerCase().replace(/[^a-z0-9]+/g, '-')}${e.no === selectedNo ? ' selected' : ''}`} onClick={() => setSelectedNo(e.no)}>
                    <td>{e.no}</td>
                    <td>{((e.at - t0) / 1000).toFixed(3)}</td>
                    <td>
                      {e.from} → {e.to}
                    </td>
                    <td>{s.source}</td>
                    <td>{s.destination}</td>
                    <td>{s.protocol}</td>
                    <td>{s.info}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && <p className="muted small capture-empty">{isVi ? 'Chưa có gói nào. Hãy tạo lưu lượng, ví dụ ping hoặc xin lại DHCP.' : 'No frames yet. Send some traffic (a ping, a DHCP renew) and it shows up here.'}</p>}
        </div>
        <div className="capture-detail">
          {selected ? (
            dissect(selected.frame).map((layer) => (
              <details key={layer.title} open>
                <summary>{layer.title}</summary>
                <dl>
                  {layer.fields.map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}:</dt> <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            ))
          ) : (
            <p className="muted small">{isVi ? 'Bấm một gói để xem phần đầu của từng lớp.' : 'Click a frame to see its headers, layer by layer.'}</p>
          )}
        </div>
      </div>
    </section>
  );
}
