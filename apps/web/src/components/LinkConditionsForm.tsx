import { useEffect, useState } from 'react';
import { LINK_LIMITS, linkConditions, signalOf, type Link, type LinkConditions } from '@ccna-sim/engine';
import { useUiPrefs } from '../i18n/locale';
import { PATCH_M, SignalBudget, metres } from './SignalBudget';

type Key = keyof LinkConditions;
interface Field { key: Key; vi: string; en: string; unit: string; step: number; fiber?: boolean }

/** A cable of one's own, laid from end to end: the signal weakens on the way. */
const LAID: Field[] = [
  { key: 'cableM', vi: 'Chiều dài cáp', en: 'Cable length', unit: 'm', step: 1 },
  { key: 'couplers', vi: 'Đầu nối thêm', en: 'Extra connectors', unit: '', step: 1 },
  { key: 'splices', vi: 'Mối hàn', en: 'Splices', unit: '', step: 1, fiber: true },
  { key: 'attenuatorDb', vi: 'Bộ suy hao', en: 'Attenuator', unit: 'dB', step: 1, fiber: true },
];
/** A circuit of a carrier, who regenerates the signal: only time and lost packets are left to notice. */
const CARRIER: Field[] = [
  { key: 'distanceKm', vi: 'Khoảng cách', en: 'Distance', unit: 'km', step: 1 },
  { key: 'extraDelayMs', vi: 'Trễ thêm', en: 'Extra delay', unit: 'ms', step: 1 },
  { key: 'jitterMs', vi: 'Dao động', en: 'Jitter', unit: 'ms', step: 1 },
  { key: 'lossPct', vi: 'Mất gói', en: 'Loss', unit: '%', step: 0.1 },
];
const FIELDS = [...LAID, ...CARRIER];

type Medium = 'fiber' | 'copper' | 'dac';
/** Starting points; every number can be changed afterwards. `for` keeps those that make no sense for a cable away. */
const PRESETS: { vi: string; en: string; value: LinkConditions | undefined; for?: Medium[] }[] = [
  { vi: 'Dây nhảy tại chỗ', en: 'Patch cord', value: undefined },
  { vi: 'Đi trong tòa nhà 60 m', en: 'Through the building, 60 m', value: { cableM: 60, couplers: 2 }, for: ['copper', 'fiber'] },
  { vi: 'Hết tầm RJ45 90 m', en: 'As far as RJ45 goes, 90 m', value: { cableM: 90, couplers: 2 }, for: ['copper'] },
  { vi: 'Trục tòa nhà 250 m', en: 'Riser, 250 m', value: { cableM: 250, couplers: 2 }, for: ['fiber'] },
  { vi: 'Khuôn viên 2 km', en: 'Campus, 2 km', value: { cableM: 2_000, couplers: 2, splices: 2 }, for: ['fiber'] },
  { vi: 'Cáp quang 10 km', en: 'Fiber, 10 km', value: { cableM: 10_000, couplers: 2, splices: 4 }, for: ['fiber'] },
  { vi: 'Cáp quang 40 km', en: 'Fiber, 40 km', value: { cableM: 40_000, couplers: 2, splices: 10 }, for: ['fiber'] },
  { vi: 'Cáp quang 70 km', en: 'Fiber, 70 km', value: { cableM: 70_000, couplers: 2, splices: 18 }, for: ['fiber'] },
  { vi: 'Kênh thuê: nội thành 20 km', en: 'Leased: metro 20 km', value: { distanceKm: 20 } },
  { vi: 'Kênh thuê: Hà Nội – TP.HCM', en: 'Leased: Hanoi – HCMC', value: { distanceKm: 1700, jitterMs: 1 } },
  { vi: 'Kênh thuê: quốc tế', en: 'Leased: international', value: { distanceKm: 10_000, extraDelayMs: 10, jitterMs: 5, lossPct: 0.1 } },
  { vi: '4G/5G', en: '4G/5G', value: { extraDelayMs: 25, jitterMs: 15, lossPct: 0.5 } },
  { vi: 'Vệ tinh GEO', en: 'GEO satellite', value: { extraDelayMs: 270, jitterMs: 5, lossPct: 0.5 } },
];

const text = (c: LinkConditions | undefined) => Object.fromEntries(FIELDS.map((f) => [f.key, String(c?.[f.key] ?? 0)])) as Record<Key, string>;
const read = (draft: Record<Key, string>): LinkConditions => Object.fromEntries(FIELDS.map((f) => [f.key, draft[f.key].trim() === '' ? 0 : Number(draft[f.key])]));

/** What a circuit adds, in a few characters for a cable label. */
export function conditionsLabel(c: LinkConditions | undefined): string | undefined {
  if (!c) return undefined;
  return [c.cableM && metres(c.cableM, false), c.attenuatorDb && `−${c.attenuatorDb} dB`, c.distanceKm && `${c.distanceKm} km`, c.extraDelayMs && `+${c.extraDelayMs} ms`, c.jitterMs && `±${c.jitterMs} ms`, c.lossPct && `${c.lossPct}% loss`].filter(Boolean).join(', ') || undefined;
}

/** How long a cable is and what it does to the signal, or what a carrier's circuit does to traffic. `onApply` changes the live network at once. */
export function LinkConditionsForm({ value, link, onApply, disabled = false }: { value: LinkConditions | undefined; /** The live cable, for working out the loss. */ link?: Link; onApply: (c: LinkConditions | undefined) => void; disabled?: boolean }) {
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  const [draft, setDraft] = useState(() => text(value));
  const [error, setError] = useState('');
  const saved = JSON.stringify(value ?? {});
  useEffect(() => {
    setDraft(text(JSON.parse(saved) as LinkConditions));
    setError('');
  }, [saved]);

  const apply = (next: LinkConditions | undefined) => {
    try {
      onApply(linkConditions(next));
      setError('');
    } catch {
      const wrong = (f: Field) => {
        const v = Number(next?.[f.key] ?? 0);
        return !(v >= 0 && v <= LINK_LIMITS[f.key]) || (['couplers', 'splices'].includes(f.key) && !Number.isInteger(v));
      };
      const bad = FIELDS.find(wrong) ?? FIELDS[0]!;
      const to = `${LINK_LIMITS[bad.key].toLocaleString(vi ? 'vi-VN' : 'en-US')} ${bad.unit}`.trim();
      setError(vi ? `${bad.vi}: nhập từ 0 đến ${to}.` : `${bad.en}: enter 0 to ${to}.`);
    }
  };
  /** What is typed in, when it makes sense: the loss is worked out before anything is applied. */
  const typed = (() => {
    try {
      return { ok: true, value: linkConditions(read(draft)) } as const;
    } catch {
      return { ok: false } as const;
    }
  })();
  const report = link && signalOf({ a: link.a, b: link.b, cable: link.cable });
  const medium: Medium | undefined = report?.medium ?? (link && (link.cable.startsWith('fiber') ? 'fiber' : link.cable === 'sfp-dac' ? 'dac' : 'copper'));
  const presets = PRESETS.filter((p) => !p.for || !medium || p.for.includes(medium));
  const field = (f: Field) => (
    <label key={f.key} className="lc-field">
      <span>
        {vi ? f.vi : f.en}
        {f.unit && ` (${f.unit})`}
      </span>
      <input type="number" min={0} max={LINK_LIMITS[f.key]} step={f.step} disabled={disabled} placeholder={f.key === 'cableM' ? String(PATCH_M) : '0'} value={draft[f.key] === '0' ? '' : draft[f.key]} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value || '0' })} />
    </label>
  );

  return (
    <form
      className="link-conditions"
      aria-label={vi ? 'Đặc tính đường truyền' : 'Link conditions'}
      onSubmit={(e) => {
        e.preventDefault();
        apply(read(draft));
      }}
    >
      <label className="lc-field lc-preset">
        <span>{vi ? 'Mẫu' : 'Preset'}</span>
        <select disabled={disabled} value={presets.findIndex((p) => JSON.stringify(linkConditions(p.value) ?? {}) === saved)} onChange={(e) => apply(presets[Number(e.target.value)]?.value)}>
          <option value={-1} disabled>
            {vi ? 'Tùy chỉnh' : 'Custom'}
          </option>
          {presets.map((p, i) => (
            <option key={p.en} value={i}>
              {vi ? p.vi : p.en}
            </option>
          ))}
        </select>
      </label>
      <fieldset>
        <legend>{vi ? 'Cáp kéo thẳng' : 'Cable of your own'}</legend>
        {LAID.filter((f) => medium === undefined || (f.fiber ? medium === 'fiber' : f.key === 'cableM' || medium !== 'dac')).map(field)}
      </fieldset>
      <fieldset>
        <legend title={vi ? 'Nhà mạng khuếch đại lại tín hiệu nên không tính suy hao' : 'The carrier regenerates the signal, so there is no loss to work out'}>{vi ? 'Kênh thuê nhà mạng' : 'Leased circuit'}</legend>
        {CARRIER.map(field)}
      </fieldset>
      <button type="submit" className="btn-primary" disabled={disabled || JSON.stringify(draft) === JSON.stringify(text(value))}>
        {vi ? 'Áp dụng' : 'Apply'}
      </button>
      {error && (
        <p role="alert" className="lc-error">
          {error}
        </p>
      )}
      {link && typed.ok && <SignalBudget link={link} conditions={typed.value} vi={vi} />}
    </form>
  );
}
