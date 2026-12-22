import { opticsFor, type Cage, type Optic } from '@ccna-sim/engine';
import { useUiPrefs } from '../i18n/locale';

/** Which module sits in a cage: every one that fits, or none. */
export function OpticSelect({ cage, value, name, onChange }: { cage: Cage; value?: Optic; name: string; onChange: (optic?: Optic) => void }) {
  const isVi = useUiPrefs((s) => s.locale) === 'vi';
  return (
    <select aria-label={`SFP ${name}`} value={value ?? ''} onChange={(e) => onChange((e.target.value || undefined) as Optic | undefined)}>
      <option value="">{isVi ? 'Khe trống' : 'Empty cage'}</option>
      {opticsFor(cage).map(({ optic, module }) => (
        <option key={optic} value={optic}>
          {module.type} · {module.fiber === 't' ? 'RJ45' : module.fiber.toUpperCase()}
        </option>
      ))}
    </select>
  );
}
