import { PATCH_M, SPARE_DB, signalOf, type Link, type LinkConditions, type SignalReport } from '@ccna-sim/engine';

const num = (v: number, vi: boolean, digits = 2) => v.toLocaleString(vi ? 'vi-VN' : 'en-US', { maximumFractionDigits: digits });
export const metres = (m: number, vi: boolean) => (m >= 1000 ? `${num(m / 1000, vi, 1)} km` : `${num(m, vi, 1)} m`);

/** What the numbers mean, and what to do about it. */
export function verdict(s: SignalReport, vi: boolean): string {
  if (s.state === 'ok') return vi ? 'Tín hiệu tốt' : 'Good signal';
  if (s.state === 'thin') {
    if (s.why === 'strong') return vi ? 'Chạy được, nhưng có thể quá mạnh với module khác: nên thêm suy hao' : 'Works, but could be too strong for another module: add an attenuator';
    return s.why === 'long' ? (vi ? `Xa hơn mức hãng bảo đảm (${metres(s.reachM, vi)})` : `Farther than the data sheet promises (${metres(s.reachM, vi)})`) : vi ? `Chạy được, dự phòng dưới ${SPARE_DB} dB` : `Works, with less than ${SPARE_DB} dB to spare`;
  }
  if (s.state === 'errors') return vi ? `Lỗi khung khoảng ${num(s.errorPct, vi, 1)}% (CRC)` : `About ${num(s.errorPct, vi, 1)}% of the frames arrive broken (CRC)`;
  if (s.why === 'strong') return vi ? 'Mất link: ánh sáng quá mạnh, lắp thêm bộ suy hao' : 'Down: too much light, fit an attenuator';
  if (s.why === 'weak') return vi ? 'Mất link: ánh sáng quá yếu, dùng module tầm xa hơn (ER, ZR)' : 'Down: too little light, use modules for longer reach (ER, ZR)';
  return vi ? `Mất link: dài quá ${metres(s.reachM, vi)}` : `Down: longer than ${metres(s.reachM, vi)}`;
}

/** The loss of a cable, part by part, against what the two ends can bear. */
export function SignalBudget({ link, conditions, vi }: { link: Link; conditions: LinkConditions | undefined; vi: boolean }) {
  const s = signalOf({ a: link.a, b: link.b, cable: link.cable, conditions });
  if (!s) return null;
  const db = (v: number) => `${num(v, vi)} dB`;
  const { loss } = s;
  const budget = s.budget ?? 0;
  const whole = Math.max(budget, loss.total, 0.1);
  const parts = [
    { id: 'cable', name: vi ? 'Cáp' : 'Cable', value: loss.cable, sum: s.medium === 'copper' ? `${metres(s.lengthM, vi)} × ${num(s.perKm / 1000, vi)} dB/m` : `${metres(s.lengthM, vi)} × ${num(s.perKm, vi)} dB/km` },
    { id: 'joint', name: vi ? 'Đầu nối' : 'Connectors', value: loss.connectors, sum: `${s.connectors} × ${db(s.connectors ? loss.connectors / s.connectors : 0)}` },
    { id: 'splice', name: vi ? 'Mối hàn' : 'Splices', value: loss.splices, sum: `${s.splices} × ${db(s.splices ? loss.splices / s.splices : 0)}` },
    { id: 'pad', name: vi ? 'Bộ suy hao' : 'Attenuator', value: loss.attenuator, sum: '' },
  ].filter((p) => p.value > 0);
  const [an, bn] = [link.a.device.hostname, link.b.device.hostname];
  const type = link.a.transceiver?.type;
  return (
    <div className={`signal signal-${s.state}`} data-testid="signal-budget" data-state={s.state}>
      <p className="signal-verdict" role="status">
        <i aria-hidden="true" />
        <b>{verdict(s, vi)}</b>
        {s.margin !== undefined && <span>{s.margin >= 0 ? (vi ? `dư ${db(s.margin)}` : `${db(s.margin)} to spare`) : vi ? `thiếu ${db(-s.margin)}` : `${db(-s.margin)} short`}</span>}
      </p>
      {s.medium === 'dac' ? (
        <p className="signal-note">{vi ? `Cáp DAC ${metres(s.lengthM, vi)}, tối đa ${metres(s.reachM, vi)}. Không tính suy hao.` : `DAC of ${metres(s.lengthM, vi)}, ${metres(s.reachM, vi)} at most. No loss to work out.`}</p>
      ) : (
        <>
          <div className="signal-bar" aria-hidden="true">
            {parts.map((p) => (
              <span key={p.id} className={p.id} style={{ width: `${(p.value / whole) * 100}%` }} />
            ))}
            {loss.total > budget && <em style={{ left: `${(budget / whole) * 100}%` }} />}
            {s.medium === 'fiber' && budget > SPARE_DB && loss.total <= budget && <u style={{ left: `${((budget - SPARE_DB) / whole) * 100}%` }} />}
          </div>
          <dl>
            {parts.map((p) => (
              <div key={p.id} className={p.id}>
                <dt>{p.name}</dt>
                <dd className="sum">{p.sum}</dd>
                <dd>{db(p.value)}</dd>
              </div>
            ))}
            <div className="total">
              <dt>{vi ? 'Tổng suy hao' : 'Total loss'}</dt>
              <dd className="sum">{vi ? 'cho phép' : 'of'} {db(budget)}</dd>
              <dd>{db(loss.total)}</dd>
            </div>
            {s.tx && s.rx && s.reads && (
              <>
                <div>
                  <dt>{vi ? 'Phát (Tx)' : 'Sent (Tx)'}</dt>
                  <dd className="sum">{an} · {bn}</dd>
                  <dd>{num(s.tx[0], vi, 1)} · {num(s.tx[1], vi, 1)} dBm</dd>
                </div>
                <div>
                  <dt>{vi ? 'Thu (Rx)' : 'Received (Rx)'}</dt>
                  <dd className="sum">{vi ? 'đọc được' : 'reads'} {num(s.reads[0], vi, 1)} … {num(s.reads[1], vi, 1)}</dd>
                  <dd>{num(s.rx[0], vi, 1)} · {num(s.rx[1], vi, 1)} dBm</dd>
                </div>
              </>
            )}
          </dl>
          {type && <p className="signal-note">{type} · {vi ? 'tầm' : 'reach'} {metres(s.reachM, vi)} · <code>show interfaces transceiver detail</code></p>}
        </>
      )}
    </div>
  );
}

export { PATCH_M };
