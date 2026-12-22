import { useEffect, useState } from 'react';
import { LINK_LIMITS, linkConditions, type LinkConditions } from '@ccna-sim/engine';
import { useUiPrefs } from '../i18n/locale';

type Key = keyof LinkConditions;

const FIELDS: { key: Key; vi: string; en: string; unit: string; step: number }[] = [
  { key: 'distanceKm', vi: 'Khoảng cách', en: 'Distance', unit: 'km', step: 1 },
  { key: 'extraDelayMs', vi: 'Trễ thêm (một chiều)', en: 'Extra delay (one way)', unit: 'ms', step: 1 },
  { key: 'jitterMs', vi: 'Dao động trễ', en: 'Jitter', unit: 'ms', step: 1 },
  { key: 'lossPct', vi: 'Mất gói', en: 'Loss', unit: '%', step: 0.1 },
];

/** Starting points; every number can be changed afterwards. */
const PRESETS: { vi: string; en: string; value: LinkConditions | undefined }[] = [
  { vi: 'Cáp LAN', en: 'LAN cable', value: undefined },
  { vi: 'Nội thành 20 km', en: 'Metro 20 km', value: { distanceKm: 20 } },
  { vi: 'Hà Nội – TP.HCM', en: 'Hanoi – HCMC', value: { distanceKm: 1700, jitterMs: 1 } },
  { vi: 'Quốc tế', en: 'International', value: { distanceKm: 10_000, extraDelayMs: 10, jitterMs: 5, lossPct: 0.1 } },
  { vi: '4G/5G', en: '4G/5G', value: { extraDelayMs: 25, jitterMs: 15, lossPct: 0.5 } },
  { vi: 'Vệ tinh GEO', en: 'GEO satellite', value: { extraDelayMs: 270, jitterMs: 5, lossPct: 0.5 } },
];

const text = (c: LinkConditions | undefined): Record<Key, string> => ({
  distanceKm: String(c?.distanceKm ?? 0),
  extraDelayMs: String(c?.extraDelayMs ?? 0),
  jitterMs: String(c?.jitterMs ?? 0),
  lossPct: String(c?.lossPct ?? 0),
});

/** What a circuit adds, in a few characters for a cable label. */
export function conditionsLabel(c: LinkConditions | undefined): string | undefined {
  if (!c) return undefined;
  return [c.distanceKm && `${c.distanceKm} km`, c.extraDelayMs && `+${c.extraDelayMs} ms`, c.jitterMs && `±${c.jitterMs} ms`, c.lossPct && `${c.lossPct}% loss`].filter(Boolean).join(', ');
}

/** Distance, delay, jitter and loss of one cable. `onApply` changes the live network at once. */
export function LinkConditionsForm({ value, onApply, disabled = false }: { value: LinkConditions | undefined; onApply: (c: LinkConditions | undefined) => void; disabled?: boolean }) {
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
      const bad = FIELDS.find((f) => !(Number(next?.[f.key] ?? 0) >= 0 && Number(next?.[f.key] ?? 0) <= LINK_LIMITS[f.key]))!;
      setError(vi ? `${bad.vi}: nhập từ 0 đến ${LINK_LIMITS[bad.key]} ${bad.unit}.` : `${bad.en}: enter 0 to ${LINK_LIMITS[bad.key]} ${bad.unit}.`);
    }
  };

  return (
    <form
      className="link-conditions"
      aria-label={vi ? 'Đặc tính đường truyền' : 'Link conditions'}
      onSubmit={(e) => {
        e.preventDefault();
        apply(Object.fromEntries(FIELDS.map((f) => [f.key, draft[f.key].trim() === '' ? 0 : Number(draft[f.key])])));
      }}
    >
      <label className="lc-field">
        <span>{vi ? 'Mẫu' : 'Preset'}</span>
        <select
          disabled={disabled}
          value={PRESETS.findIndex((p) => JSON.stringify(linkConditions(p.value) ?? {}) === saved)}
          onChange={(e) => apply(PRESETS[Number(e.target.value)]?.value)}
        >
          <option value={-1} disabled>
            {vi ? 'Tùy chỉnh' : 'Custom'}
          </option>
          {PRESETS.map((p, i) => (
            <option key={p.en} value={i}>
              {vi ? p.vi : p.en}
            </option>
          ))}
        </select>
      </label>
      {FIELDS.map((f) => (
        <label key={f.key} className="lc-field">
          <span>
            {vi ? f.vi : f.en} ({f.unit})
          </span>
          <input type="number" min={0} max={LINK_LIMITS[f.key]} step={f.step} disabled={disabled} value={draft[f.key]} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })} />
        </label>
      ))}
      <button type="submit" disabled={disabled || JSON.stringify(draft) === JSON.stringify(text(value))}>
        {vi ? 'Áp dụng' : 'Apply'}
      </button>
      {error && (
        <p role="alert" className="lc-error">
          {error}
        </p>
      )}
    </form>
  );
}
