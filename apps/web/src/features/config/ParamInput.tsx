/** One field of a configuration form. */
import type { IosDevice } from '@ccna-sim/engine';
import type { Label, Param } from './model';

export function ParamInput({ param: p, value, unset, bare, isVi, device, bad, testid, disabled, onChange }: { param: Param; value: string; unset?: boolean; /** In a table: the column says what it is. */ bare?: boolean; isVi: boolean; device: IosDevice; bad?: boolean; testid: string; disabled?: boolean; onChange: (v: string) => void }) {
  const t = (l: Label) => (isVi ? l[0] : l[1]);
  const options = p.options?.map((o) => (typeof o === 'string' ? ([o, [o, o]] as const) : o));
  // A stored password is shown as what it is on the device: a hash, or hidden. Typing replaces it.
  const stored = p.kind === 'secret' && /^[57] \S+$/.test(value);
  const names = p.suggest?.(device) ?? [];
  const listId = `${testid}-names`;
  return (
    <label className={`ioscfg-param ${p.kind ?? 'text'}`}>
      {!bare && <span>{t(p.label)}</span>}
      {options ? (
        <select value={value} data-testid={testid} aria-label={bare ? t(p.label) : undefined} disabled={disabled} aria-invalid={bad || undefined} onChange={(e) => onChange(e.target.value)}>
          {(unset || (value === '' && !options.some(([v]) => v === ''))) && <option value="">{isVi ? '(mặc định)' : '(default)'}</option>}
          {value && !options.some(([v]) => v === value) && <option value={value}>{value}</option>}
          {options.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
        </select>
      ) : (
        <>
        <input
          type={p.kind === 'secret' && !stored ? 'password' : 'text'}
          inputMode={p.kind === 'number' ? 'numeric' : undefined}
          autoComplete={p.kind === 'secret' ? 'new-password' : 'off'}
          spellCheck={false}
          list={p.kind === 'interface' ? `ifs-${device.id}` : names.length ? listId : undefined}
          aria-label={bare ? t(p.label) : undefined}
          value={stored ? '' : value}
          title={bare && value && p.kind !== 'secret' ? value : undefined}
          placeholder={stored ? (isVi ? '(đã đặt)' : '(set)') : p.example}
          data-testid={testid}
          disabled={disabled}
          aria-invalid={bad || undefined}
          onChange={(e) => onChange(e.target.value)}
        />
        {names.length > 0 && <datalist id={listId}>{names.map((n) => <option key={n} value={n} />)}</datalist>}
        </>
      )}
    </label>
  );
}
