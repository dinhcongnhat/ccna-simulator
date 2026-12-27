import { opticSpecs, opticsFor, type Cage, type Optic, type Transceiver } from '@ccna-sim/engine';
import { useUiPrefs } from '../i18n/locale';
import { metres } from './SignalBudget';

/** The module, what goes into it and how far it reaches: `10GBASE-ER · SM · 40 km`. */
export function opticLabel(module: Transceiver, vi: boolean): string {
  const reach = module.fiber === 't' ? 100 : opticSpecs(module.type)?.reachM;
  return [module.type, module.fiber === 't' ? 'RJ45' : module.fiber.toUpperCase(), reach && metres(reach, vi)].filter(Boolean).join(' · ');
}

/** Which module sits in a cage: every one that fits, or none. */
export function OpticSelect({ cage, value, name, onChange }: { cage: Cage; value?: Optic; name: string; onChange: (optic?: Optic) => void }) {
  const isVi = useUiPrefs((s) => s.locale) === 'vi';
  return (
    <select aria-label={`SFP ${name}`} value={value ?? ''} onChange={(e) => onChange((e.target.value || undefined) as Optic | undefined)}>
      <option value="">{isVi ? 'Khe trống' : 'Empty cage'}</option>
      {opticsFor(cage).map(({ optic, module }) => (
        <option key={optic} value={optic}>
          {opticLabel(module, isVi)}
        </option>
      ))}
    </select>
  );
}
