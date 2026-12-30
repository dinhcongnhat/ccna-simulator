/**
 * The configuration window of routers and switches: sections on the left, one form on the right, and
 * a bar that shows the IOS commands a change means before they are typed into the device.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { CliSession, Firewall, L3Device, Router, Switch, shortName, type Interface } from '@ccna-sim/engine';
import { useNetwork } from '../../state/network';
import { useStudio } from '../../state/studio';
import { applyCommands, draftCommands, emptyBlock, formatLine, hasRequired, incomplete, invalidParams, RAW, readConfig, readDraft, type ApplyError, type BlockDraft, type BlockSpec, type Command, type Draft, type Item, type ItemValue, type Label, type ListItem, type ValueItem, type Values } from './model';
import { GROUPS, sectionsFor, type Section } from './schema';
import { NatTable, PacketTracer, RuleTable } from './FirewallPanels';
import { StackPanel } from './StackPanel';
import { WizardForm } from './Wizards';
import { ParamInput } from './ParamInput';
import { LiveTable, ShowOutput } from './Tables';
import { SHOW_COMMANDS, viewsFor, runShow, type VIEWS } from './views';

type IosNode = Router | Switch;
const lastSection = new WeakMap<IosNode,string>();

interface Props {
  device: IosNode;
  isVi: boolean;
  onChanged: () => void;
  onRename?: (hostname: string) => void;
}

const OVERVIEW = 'overview';
const SHOW = 'show';
const TRACER = 'packet-tracer';
const STACK = 'stack';

export const classOf = (d: IosNode) => (d instanceof Firewall ? 'firewall' : d instanceof Router ? 'router' : 'switch');

export function IosConfig({ device, isVi, onChanged, onRename }: Props) {
  const t = (l: Label) => (isVi ? l[0] : l[1]);
  const kind = classOf(device);
  const sections = useMemo(() => sectionsFor(kind), [kind]);
  const [sectionId, setSectionId] = useState<string>(()=>lastSection.get(device)??sections[0]!.id);
  const [filter, setFilter] = useState('');
  const section = sections.find((s) => s.id === sectionId);
  // Any change on the device, from the CLI or from another window, arrives through these two stores.
  const netVersion = useNetwork((s) => s.version);
  const studioRev = useStudio((s) => s.projection.revision);
  const [rev, setRev] = useState(0);

  const live = useMemo(() => (section ? readDraft(section.blocks, readConfig(device)) : {}), [section, device, netVersion, studioRev, rev]);
  /** What the device had when editing began. Only the difference from it is typed. */
  const [edit, setEdit] = useState<{ base: Draft; draft: Draft } | undefined>();
  const [errors, setErrors] = useState<ApplyError[]>([]);
  const [message, setMessage] = useState('');
  const [preview, setPreview] = useState(false);
  const draft = edit?.draft ?? live;
  const commands = useMemo(() => (section && edit ? draftCommands(section.blocks, edit.base, edit.draft) : []), [section, edit]);
  const problems = section && edit ? countProblems(section, edit.draft) : 0;
  const moved = edit !== undefined && JSON.stringify(edit.base) !== JSON.stringify(live);
  const unsaved = useMemo(() => isUnsaved(device), [device, netVersion, studioRev, rev]);

  const drop = () => {
    setEdit(undefined);
    setErrors([]);
  };
  const go = (id: string) => {
    if (commands.length && !window.confirm(isVi ? 'Bỏ các thay đổi chưa áp dụng ở mục này?' : 'Discard the changes you have not applied here?')) return;
    drop();
    setMessage('');
    lastSection.set(device,id);
    setSectionId(id);
  };
  const refresh = () => {
    device.network?.converge();
    setRev((r) => r + 1);
    onChanged();
  };
  const change = (next: Draft) => {
    setMessage('');
    setEdit({ base: edit?.base ?? live, draft: next });
  };
  const apply = () => {
    const before = device.hostname;
    const failed = applyCommands(device, commands);
    refresh();
    if (device.hostname !== before) onRename?.(device.hostname);
    setErrors(failed);
    if (failed.length) {
      setMessage(isVi ? `Thiết bị từ chối ${failed.length} lệnh. Các lệnh còn lại đã có hiệu lực.` : `The device refused ${failed.length} command(s). The others took effect.`);
      // What went through is now on the device; what was refused stays in the form to be corrected.
      if (section) setEdit((e) => e && { base: readDraft(section.blocks, readConfig(device)), draft: adopt(e.draft, section) });
    } else {
      setEdit(undefined);
      setPreview(false);
      const n = commands.filter((c) => c.field).length;
      setMessage(isVi ? `Đã áp dụng ${n} lệnh.` : `Applied ${n} command(s).`);
    }
  };
  /** What a table row takes away goes at once: it is on the device, not in the form. */
  const removeRule = (lines: string[]) => {
    const failed = applyCommands(device, lines.map((text) => ({ text })));
    drop();
    refresh();
    setMessage(failed.length ? failed[0]!.message : isVi ? 'Đã xóa quy tắc.' : 'Rule removed.');
  };
  const save = () => {
    run(device, 'write memory');
    refresh();
    setMessage(isVi ? 'Đã lưu running-config vào startup-config.' : 'Saved running-config to startup-config.');
  };

  const needle = filter.trim().toLowerCase();
  const shown = sections.filter((s) => !needle || [...s.label, ...s.blocks.flatMap((b) => [...b.label, ...b.items.flatMap((i) => [...i.label])])].some((x) => x.toLowerCase().includes(needle)));
  const views = viewsFor(kind);
  const stack = device instanceof Switch ? device.stack : undefined;
  const stackLabel: Label = ['Cụm stack', 'Switch stack'];
  const tracer: Label = ['Packet tracer', 'Packet tracer'];
  const navItem = (id: string, label: Label) => (
    <button key={id} type="button" data-testid={`cfg-nav-${id}`} aria-current={sectionId === id ? 'page' : undefined} className={sectionId === id ? 'active' : ''} onClick={() => go(id)}>
      {t(label)}
    </button>
  );

  return (
    <div className="ioscfg" data-testid="ios-config">
      <div className="ioscfg-main">
        <nav className="ioscfg-nav" aria-label={isVi ? 'Mục cấu hình' : 'Configuration sections'}>
          <input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={isVi ? 'Tìm mục, ví dụ: trunk' : 'Find, e.g. trunk'} aria-label={isVi ? 'Tìm mục cấu hình' : 'Find a section'} />
          {!needle && navItem(OVERVIEW, ['Tổng quan', 'Overview'])}
          {(Object.keys(GROUPS) as Section['group'][]).map((g) => {
            const own = shown.filter((s) => s.group === g);
            return own.length ? (
              <div key={g} role="group" aria-label={t(GROUPS[g])}>
                <h4>{t(GROUPS[g])}</h4>
                {own.map((s) => navItem(s.id, s.label))}
              </div>
            ) : null;
          })}
          {!needle && (
            <div role="group">
              <h4>{isVi ? 'Theo dõi' : 'Monitor'}</h4>
              {views.map((v) => navItem(`view:${v.id}`, v.label))}
              {stack && navItem(STACK, stackLabel)}
              {kind === 'firewall' && navItem(TRACER, tracer)}
              {navItem(SHOW, ['Lệnh show', 'Show commands'])}
            </div>
          )}
        </nav>
        <select className="ioscfg-jump" aria-label={isVi ? 'Mục cấu hình' : 'Section'} value={sectionId} onChange={(e) => go(e.target.value)}>
          <option value={OVERVIEW}>{isVi ? 'Tổng quan' : 'Overview'}</option>
          {(Object.keys(GROUPS) as Section['group'][]).map((g) => (
            <optgroup key={g} label={t(GROUPS[g])}>
              {sections.filter((s) => s.group === g).map((s) => <option key={s.id} value={s.id}>{t(s.label)}</option>)}
            </optgroup>
          ))}
          <optgroup label={isVi ? 'Theo dõi' : 'Monitor'}>
            {views.map((v) => <option key={v.id} value={`view:${v.id}`}>{t(v.label)}</option>)}
            {stack && <option value={STACK}>{t(stackLabel)}</option>}
            {kind === 'firewall' && <option value={TRACER}>{t(tracer)}</option>}
            <option value={SHOW}>{isVi ? 'Lệnh show' : 'Show commands'}</option>
          </optgroup>
        </select>
        <div className="ioscfg-content" key={sectionId}>
          {sectionId === OVERVIEW && <Overview device={device} isVi={isVi} go={go} onDone={(m) => { refresh(); setMessage(m); }} />}
          {sectionId.startsWith('view:') && <LiveView device={device} isVi={isVi} view={views.find((v) => `view:${v.id}` === sectionId)!} />}
          {sectionId === TRACER && device instanceof Firewall && <PacketTracer device={device} isVi={isVi} />}
          {sectionId === STACK && stack && <StackPanel device={device as Switch} stack={stack} isVi={isVi} onDone={(m) => { refresh(); setMessage(m); }} />}
          {sectionId === SHOW && <ShowOutput isVi={isVi} title={isVi ? 'Lệnh show' : 'Show commands'} commands={SHOW_COMMANDS[kind]} read={(c) => runShow(device, c)} />}
          {section && (
            <>
              <h3>{t(section.label)}</h3>
              {section.intro && <p className="ioscfg-intro">{t(section.intro)}</p>}
              {section.id === 'fw-nat' && device instanceof Firewall && <NatTable device={device} isVi={isVi} onRemove={removeRule} />}
              {section.wizard && (
                <div className="fw-wizards">
                  {[section.wizard].flat().map((id) => <WizardForm key={id} id={id} device={device} isVi={isVi} onDone={(m) => { drop(); refresh(); setMessage(m); }} />)}
                </div>
              )}
              {moved && !errors.length && (
                <p className="ioscfg-note" role="status">
                  {isVi ? 'Cấu hình vừa được đổi từ CLI. Khi áp dụng, chỉ những ô bạn sửa được gửi đi.' : 'The configuration was just changed from the CLI. Only the fields you edited will be sent.'}
                </p>
              )}
              {section.blocks.map((b) => (
                <BlockEditor key={b.id} spec={b} blocks={draft[b.id] ?? []} prefix="" errors={errors} device={device} isVi={isVi} titled={section.blocks.length > 1} onChange={(next) => change({ ...draft, [b.id]: next })} />
              ))}
            </>
          )}
          <datalist id={`ifs-${device.id}`}>{device.interfaces.map((i) => <option key={i.name} value={i.name} />)}</datalist>
        </div>
      </div>
      {preview && commands.length > 0 && <pre className="ioscfg-preview" data-testid="cfg-preview-text">{previewText(commands)}</pre>}
      <div className="ioscfg-bar">
        <span className="ioscfg-status" role="status" data-testid="devcfg-feedback">
          {message || (commands.length ? (problems ? (isVi ? `Còn ${problems} ô chưa đúng` : `${problems} field(s) need attention`) : isVi ? 'Có thay đổi chưa áp dụng' : 'Changes not applied yet') : isVi ? 'Khớp với thiết bị' : 'In sync with the device')}
        </span>
        {section && (
          <>
            <button type="button" className="btn-sm" data-testid="cfg-preview" disabled={!commands.length} aria-pressed={preview} onClick={() => setPreview(!preview)}>
              {isVi ? 'Xem trước lệnh' : 'Preview commands'}
            </button>
            <button type="button" className="btn-sm" data-testid="cfg-cancel" disabled={!edit} onClick={() => { drop(); setMessage(''); }}>
              {isVi ? 'Hủy' : 'Cancel'}
            </button>
            <button type="button" className="btn-primary btn-sm" data-testid="cfg-apply" disabled={!commands.length || problems > 0} onClick={apply}>
              {isVi ? 'Áp dụng' : 'Apply'}
            </button>
          </>
        )}
        <button type="button" className="btn-sm" data-testid="cfg-save" disabled={!unsaved} title={unsaved ? undefined : isVi ? 'startup-config đã giống running-config' : 'startup-config already matches'} onClick={save}>
          {isVi ? 'Lưu vào startup-config' : 'Save to startup-config'}
        </button>
      </div>
    </div>
  );
}

function run(device: IosNode, ...lines: string[]): string {
  const cli = new CliSession(device, { loggedIn: true, privilege: 15 });
  return lines.map((l) => cli.execute(l)).at(-1) ?? '';
}

/** Ignores the header, which counts bytes. */
const configBody = (text: string) => text.split('\n').filter((l) => !/^(Building|Current|$)/.test(l)).join('\n');
function isUnsaved(device: IosNode): boolean {
  return device.startupConfig === undefined || configBody(runShow(device, 'show running-config')) !== configBody(device.startupConfig);
}

/** After a partly refused apply, blocks that now exist on the device are edited rather than created again. */
function adopt(draft: Draft, section: Section): Draft {
  return Object.fromEntries(section.blocks.map((b) => [b.id, (draft[b.id] ?? []).map((d) => (b.header && d.origin === undefined ? { ...d, origin: formatLine(b.header, d.keys) } : d))]));
}

function previewText(commands: Command[]): string {
  let depth = 1;
  const out = ['configure terminal'];
  commands.forEach((c, k) => {
    if (c.text === 'exit') {
      depth--;
      out.push(`${' '.repeat(depth)}exit`);
      return;
    }
    out.push(`${' '.repeat(depth)}${c.text}`);
    // A block opens where a later `exit` closes it.
    if (opensBlock(commands, k)) depth++;
  });
  return [...out, 'end'].join('\n');
}

function opensBlock(commands: Command[], at: number): boolean {
  const field = commands[at]!.field;
  if (!field || !/\/\d+$/.test(field) || commands[at]!.text.startsWith('no ')) return false;
  for (let k = at + 1; k < commands.length; k++) {
    if (commands[k]!.text === 'exit') return true;
    if (!commands[k]!.field?.startsWith(`${field}/`)) return false;
  }
  return false;
}

function countProblems(section: Section, draft: Draft): number {
  const inBlock = (spec: BlockSpec, blocks: BlockDraft[]): number =>
    blocks.reduce((n, b) => n + (spec.header && !formatLine(spec.header, b.keys) ? 1 : 0) + spec.items.reduce((m, i) => m + (i.type === 'nested' ? inBlock(i.block, (b.values[i.id] ?? []) as BlockDraft[]) : incomplete(i, b.values[i.id]) ? 1 : 0), 0), 0);
  return section.blocks.reduce((n, b) => n + inBlock(b, draft[b.id] ?? []), 0);
}

// ---------------------------------------------------------------- blocks

interface EditorProps {
  spec: BlockSpec;
  blocks: BlockDraft[];
  prefix: string;
  errors: ApplyError[];
  device: IosNode;
  isVi: boolean;
  titled?: boolean;
  onChange: (next: BlockDraft[]) => void;
}

function BlockEditor({ spec, blocks, prefix, errors, device, isVi, titled, onChange }: EditorProps) {
  const t = (l: Label) => (isVi ? l[0] : l[1]);
  const [picked, setPicked] = useState<number[]>([0]);
  const [adding, setAdding] = useState<Values | undefined>();
  const chosen = picked.filter((k) => k < blocks.length);
  const at = chosen[0] ?? 0;
  const block = blocks[at];
  const path = `${prefix}${spec.id}`;
  const heading = titled && <h4 className="ioscfg-block-title">{t(spec.label)}</h4>;

  // Values edited in one of several selected ports go to all of them; what was not touched stays.
  const set = (item: Item, value: ItemValue) => {
    const targets = new Set(spec.multi && chosen.length > 1 ? chosen : [at]);
    onChange(blocks.map((b, k) => (targets.has(k) ? { ...b, values: { ...b.values, [item.id]: structuredClone(value) } } : b)));
  };
  const add = (keys: Values) => {
    const header = formatLine(spec.header!, keys);
    if (!header) return;
    const same = blocks.findIndex((b) => formatLine(spec.header!, b.keys)?.toLowerCase() === header.toLowerCase());
    if (same < 0) onChange([...blocks, emptyBlock(spec, keys)]);
    setPicked([same < 0 ? blocks.length : same]);
    setAdding(undefined);
  };

  if (!spec.header) {
    return (
      <section className="ioscfg-block">
        {heading}
        {block && <Items spec={spec} block={block} path={`${path}/0`} errors={errors} device={device} isVi={isVi} onChange={set} />}
      </section>
    );
  }
  const keyed = (spec.keys ?? []).length > 0;
  const blockErrors = errors.filter((e) => e.field === path || e.field === `${path}/${at}`);
  return (
    <section className="ioscfg-block">
      {heading}
      <div className="ioscfg-chips" role="listbox" aria-label={t(spec.label)} aria-multiselectable={spec.multi || undefined}>
        {blocks.map((b, k) => {
          const iface = b.keys.name ? device.interfaces.find((i) => i.name === b.keys.name) : undefined;
          const on = chosen.includes(k) || (!chosen.length && k === 0);
          return (
            <button
              key={b.origin ?? `new-${k}`}
              type="button"
              role="option"
              aria-selected={on}
              className={on ? 'active' : ''}
              data-testid={`cfg-pick-${title(spec, b)}`}
              onClick={(e) => setPicked(spec.multi && (e.ctrlKey || e.metaKey || e.shiftKey) ? (chosen.includes(k) && chosen.length > 1 ? chosen.filter((x) => x !== k) : [...chosen, k]) : [k])}
            >
              {iface && <i className={`led ${led(iface)}`} aria-label={led(iface)} />}
              {title(spec, b)}
              {b.origin === undefined && <em>{isVi ? 'mới' : 'new'}</em>}
            </button>
          );
        })}
        {spec.multi && blocks.length > 1 && (
          <button type="button" className="ioscfg-all" onClick={() => setPicked(chosen.length === blocks.length ? [0] : blocks.map((_, k) => k))}>
            {chosen.length === blocks.length ? (isVi ? 'Bỏ chọn' : 'Clear') : isVi ? 'Chọn tất cả' : 'Select all'}
          </button>
        )}
        {spec.editable && !(blocks.length && !keyed) && (
          <button type="button" className="ioscfg-add" data-testid={`cfg-add-${spec.id}`} onClick={() => (keyed ? setAdding(adding ? undefined : Object.fromEntries((spec.keys ?? []).map((p) => [p.key, p.kind === 'select' ? p.example : '']))) : add({}))}>
            + {isVi ? 'Thêm' : 'Add'} {t(spec.label)}
          </button>
        )}
      </div>
      {spec.multi && chosen.length > 1 && <p className="ioscfg-note">{isVi ? `Đang sửa ${chosen.length} cổng cùng lúc. Giá trị hiển thị là của ${title(spec, block!)}.` : `Editing ${chosen.length} ports together. The values shown are those of ${title(spec, block!)}.`}</p>}
      {spec.multi && chosen.length === 1 && <p className="ioscfg-tip">{isVi ? 'Giữ Ctrl để chọn nhiều cổng.' : 'Hold Ctrl to select several ports.'}</p>}
      {adding && (
        <form
          className="ioscfg-new"
          onSubmit={(e) => {
            e.preventDefault();
            add(adding);
          }}
        >
          {(spec.keys ?? []).map((p) => <ParamInput key={p.key} param={p} value={adding[p.key] ?? ''} isVi={isVi} device={device} testid={`cfg-new-${spec.id}-${p.key}`} onChange={(v) => setAdding({ ...adding, [p.key]: v })} />)}
          <button type="submit" className="btn-sm btn-primary" data-testid={`cfg-create-${spec.id}`} disabled={!formatLine(spec.header, adding) || invalidParams({ type: 'value', id: '', label: spec.label, line: spec.header, params: spec.keys ?? [] }, adding).length > 0}>{isVi ? 'Tạo' : 'Create'}</button>
        </form>
      )}
      {!blocks.length && !adding && <p className="ioscfg-empty">{isVi ? 'Chưa cấu hình.' : 'Nothing configured.'}</p>}
      {blockErrors.map((e) => <p key={e.command} className="ioscfg-error" role="alert">{e.command}: {e.message}</p>)}
      {block && (
        <>
          {spec.flat && device instanceof Firewall ? (
            <>
              <RuleTable key={title(spec, block)} item={spec.items[0] as ListItem} rows={(block.values[spec.items[0]!.id] ?? []) as Values[]} name={block.keys.name ?? ''} device={device} isVi={isVi} testid={`cfg-${spec.id}-${spec.items[0]!.id}`} onChange={(v) => set(spec.items[0]!, v)} />
              {errors.filter((e) => e.field?.startsWith(`${path}/${at}/`)).map((e) => <p key={e.command} className="ioscfg-error" role="alert">{e.command}: {e.message}</p>)}
            </>
          ) : <Items spec={spec} block={block} path={`${path}/${at}`} errors={errors} device={device} isVi={isVi} onChange={set} />}
          {spec.editable && (
            <button type="button" className="btn-sm ioscfg-delete" data-testid={`cfg-delete-${spec.id}`} onClick={() => { onChange(blocks.filter((_, k) => k !== at)); setPicked([0]); }}>
              {isVi ? 'Xóa' : 'Delete'} {title(spec, block)}
            </button>
          )}
        </>
      )}
    </section>
  );
}

const title = (spec: BlockSpec, b: BlockDraft): string => (b.keys.name && /^(?!Vlan)\D+\d/.test(b.keys.name) && spec.header?.startsWith('interface') ? shortName(b.keys.name) : Object.values(b.keys).filter(Boolean).join(' ') || spec.label[1]);
const led = (i: Interface): string => (!i.adminUp ? 'off' : i.isUp ? 'up' : 'down');

/** Fields whose label starts with a protocol name (`OSPF: cost`) fold away together under that name. */
function Items({ spec, block, path, errors, device, isVi, onChange }: { spec: BlockSpec; block: BlockDraft; path: string; errors: ApplyError[]; device: IosNode; isVi: boolean; onChange: (item: Item, value: ItemValue) => void }) {
  const groups = new Map<string, Item[]>();
  for (const i of spec.items) {
    const g = /^([^:]+): /.exec(i.label[1])?.[1] ?? '';
    groups.set(g, [...(groups.get(g) ?? []), i]);
  }
  const none = emptyBlock(spec).values;
  const isSet = (i: Item) => JSON.stringify(block.values[i.id]) !== JSON.stringify(none[i.id]);
  const row = (i: Item) => <ItemEditor key={i.id} item={i} value={block.values[i.id]} path={`${path}/${i.id}`} testid={`cfg-${spec.id}-${i.id}`} errors={errors} device={device} isVi={isVi} onChange={(v) => onChange(i, v)} />;
  return (
    <div className="ioscfg-items">
      {(groups.get('') ?? []).map(row)}
      {[...groups].filter(([g]) => g).map(([g, items]) => {
        const n = items.filter(isSet).length;
        return (
          <details key={g} className="ioscfg-group" open={n > 0 || errors.some((e) => items.some((i) => e.field?.startsWith(`${path}/${i.id}`))) || undefined}>
            <summary data-testid={`cfg-group-${g}`}>{g}{n > 0 && <span>{n}</span>}</summary>
            {items.map(row)}
          </details>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- fields

function ItemEditor({ item, value, path, testid, errors, device, isVi, onChange }: { item: Item; value: ItemValue; path: string; testid: string; errors: ApplyError[]; device: IosNode; isVi: boolean; onChange: (v: ItemValue) => void }) {
  const t = (l: Label) => (isVi ? l[0] : l[1]);
  const label = t(item.label).replace(/^[^:]+: /, '');
  const own = errors.filter((e) => e.field === path || e.field?.startsWith(`${path}/`));
  const notes = (
    <>
      {item.hint && <small className="ioscfg-hint">{t(item.hint)}</small>}
      {own.map((e) => <small key={e.command} className="ioscfg-error" role="alert" data-testid={`${testid}-error`}>{e.command}: {e.message}</small>)}
    </>
  );
  if (item.type === 'flag') {
    return (
      <div className="ioscfg-item flag">
        <label><input type="checkbox" role="switch" data-testid={testid} checked={Boolean(value)} onChange={(e) => onChange(e.target.checked)} /> {label}</label>
        {notes}
      </div>
    );
  }
  if (item.type === 'nested') {
    return (
      <div className="ioscfg-item nested">
        <BlockEditor spec={item.block} blocks={(value ?? []) as BlockDraft[]} prefix={`${path}/`} errors={errors} device={device} isVi={isVi} titled onChange={onChange} />
      </div>
    );
  }
  if (item.type === 'value') return <ValueEditor {...{ item, label, notes, testid, device, isVi, onChange }} value={value as Values | undefined} bad={own.length > 0} />;
  return <ListEditor {...{ item, label, notes, testid, device, isVi, onChange }} rows={(value ?? []) as Values[]} />;
}

interface FieldProps<I> {
  item: I;
  label: string;
  notes: ReactNode;
  testid: string;
  device: IosNode;
  isVi: boolean;
  onChange: (v: ItemValue) => void;
}

function ValueEditor({ item, value, label, notes, testid, device, isVi, bad, onChange }: FieldProps<ValueItem> & { value: Values | undefined; bad: boolean }) {
  const single = item.params.length === 1;
  const wrong = value ? invalidParams(item, value) : [];
  const set = (key: string, v: string) => {
    const next = { ...Object.fromEntries(item.params.map((p) => [p.key, ''])), ...value, [key]: v };
    onChange(Object.values(next).every((x) => !x) && hasRequired(item) ? undefined : next);
  };
  const fields = item.params.map((p) => (
    <ParamInput key={p.key} param={single ? { ...p, label: [label, label] } : p} value={value?.[p.key] ?? ''} unset={hasRequired(item)} isVi={isVi} device={device} bad={bad || wrong.includes(p.key)} testid={single ? testid : `${testid}-${p.key}`} disabled={!hasRequired(item) && !value} onChange={(v) => set(p.key, v)} />
  ));
  if (!hasRequired(item)) {
    return (
      <div className="ioscfg-item">
        <label className="ioscfg-present"><input type="checkbox" role="switch" data-testid={`${testid}-on`} checked={Boolean(value)} onChange={(e) => onChange(e.target.checked ? Object.fromEntries(item.params.map((p) => [p.key, ''])) : undefined)} /> {label}</label>
        {value && <div className="ioscfg-params">{fields}</div>}
        {notes}
      </div>
    );
  }
  return (
    <div className="ioscfg-item">
      {!single && <span className="ioscfg-label">{label}</span>}
      <div className="ioscfg-params">{fields}</div>
      {notes}
    </div>
  );
}

function ListEditor({ item, rows, label, notes, testid, device, isVi, onChange }: FieldProps<ListItem> & { rows: Values[] }) {
  const blank = () => Object.fromEntries(item.params.map((p) => [p.key, p.kind === 'select' ? (p.options!.some((o) => o[0] === '') ? '' : p.example) : '']));
  return (
    <div className="ioscfg-item list">
      <span className="ioscfg-label">{label}</span>
      {rows.map((r, k) => {
        const wrong = invalidParams(item, r);
        const put = (next: Values) => onChange(rows.map((x, j) => (j === k ? next : x)));
        return (
          <div key={k} className="ioscfg-row">
            {r[RAW] !== undefined ? (
              <label className="ioscfg-param wide"><span>{isVi ? 'Dòng lệnh' : 'Line'}</span><input type="text" value={r[RAW]} onChange={(e) => put({ [RAW]: e.target.value })} /></label>
            ) : (
              item.params.map((p) => <ParamInput key={p.key} param={p} value={r[p.key] ?? ''} isVi={isVi} device={device} bad={wrong.includes(p.key)} testid={`${testid}-${k}-${p.key}`} onChange={(v) => put({ ...r, [p.key]: v })} />)
            )}
            <button type="button" className="ioscfg-remove" aria-label={isVi ? `Xóa dòng ${k + 1}` : `Remove row ${k + 1}`} data-testid={`${testid}-${k}-remove`} onClick={() => onChange(rows.filter((_, j) => j !== k))}>×</button>
          </div>
        );
      })}
      <button type="button" className="ioscfg-add" data-testid={`${testid}-add`} onClick={() => onChange([...rows, blank()])}>+ {isVi ? 'Thêm dòng' : 'Add row'}</button>
      {notes}
    </div>
  );
}

// ---------------------------------------------------------------- overview and live views

function Overview({ device, isVi, go, onDone }: { device: IosNode; isVi: boolean; go: (id: string) => void; onDone: (message: string) => void }) {
  const ports = device.interfaces.filter((i) => i.kind === 'physical');
  const up = ports.filter((i) => i.isUp).length;
  // Ports can be added only to devices on the 2D canvas; in the rack studio the chassis model owns them.
  const canAddPorts = useNetwork.getState().topology.devices.get(device.id) === device;
  const facts: [string, string][] = [
    ['Hostname', device.hostname],
    [isVi ? 'Cổng đang hoạt động' : 'Ports up', `${up}/${ports.length}`],
    [isVi ? 'Địa chỉ IP' : 'IP addresses', device.interfaces.filter((i) => i.ip).map((i) => `${shortName(i.name)} ${i.ip!.address}/${i.ip!.prefix}`).join(', ') || (isVi ? 'chưa có' : 'none')],
    ...(device instanceof Firewall ? firewallFacts(device, isVi) : []),
    ...(device instanceof Router || device.ipRouting
      ? ([[isVi ? 'Số route' : 'Routes', String(device.routingTable().length)], [isVi ? 'Giao thức định tuyến' : 'Routing protocols', [...[...device.ospf.keys()].map((p) => `OSPF ${p}`), ...[...device.eigrp.keys()].map((a) => `EIGRP ${a}`), ...(device.rip ? ['RIP'] : []), ...(device.bgp ? [`BGP ${device.bgp.as}`] : [])].join(', ') || (isVi ? 'không có' : 'none')]] as [string, string][])
      : []),
    ...(device instanceof Switch
      ? ([['VLAN', [...device.vlans.keys()].sort((a, b) => a - b).join(', ')], [isVi ? 'MAC đã học' : 'MACs learned', String(device.macTable.length)]] as [string, string][])
      : []),
    ['SSH', device.mgmt.sshEnabled ? `v${device.mgmt.sshVersionLabel}, RSA ${device.mgmt.rsaModulus} bit` : isVi ? 'chưa bật' : 'off'],
  ];
  const makeKeys = () => {
    const out = run(device, 'configure terminal', 'crypto key generate rsa modulus 2048');
    onDone(/^%(?! ?(The key|Generating))/m.test(out) && !device.mgmt.sshEnabled ? out.replace(/^% ?/, '') : isVi ? 'Đã tạo khóa RSA 2048 bit. SSH đã bật.' : 'Generated 2048-bit RSA keys. SSH is on.');
  };
  return (
    <>
      <h3>{isVi ? 'Tổng quan' : 'Overview'}</h3>
      <dl className="ioscfg-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <div className="ioscfg-faceplate" aria-label={isVi ? 'Trạng thái cổng' : 'Port status'}>
        {ports.map((i) => <button key={i.name} type="button" title={`${i.name}: ${led(i)}${i.description ? `, ${i.description}` : ''}`} onClick={() => go({ router: 'interfaces', switch: 'ports', firewall: 'fw-zones' }[classOf(device)])}><i className={`led ${led(i)}`} />{shortName(i.name)}</button>)}
      </div>
      <div className="ioscfg-actions">
        <button type="button" className="btn-sm" data-testid="cfg-rsa" onClick={makeKeys}>{isVi ? 'Tạo khóa RSA (bật SSH)' : 'Generate RSA keys (SSH)'}</button>
        <button type="button" className="btn-sm" onClick={() => { for (const i of device.interfaces) run(device, `clear counters ${i.name}`); onDone(isVi ? 'Đã xóa bộ đếm.' : 'Counters cleared.'); }}>{isVi ? 'Xóa bộ đếm cổng' : 'Clear port counters'}</button>
        <button type="button" className="btn-sm" onClick={() => { run(device, 'clear logging'); onDone(isVi ? 'Đã xóa log.' : 'Log cleared.'); }}>{isVi ? 'Xóa log' : 'Clear log'}</button>
        {canAddPorts && device instanceof Router && !(device instanceof Firewall) && (
          <button type="button" className="btn-sm" data-testid="cfg-add-router-port" disabled={ports.length >= 8} onClick={() => { const [p] = device.addPorts(1); onDone(isVi ? `Đã thêm cổng ${p?.name}` : `Added ${p?.name}`); }}>+ {isVi ? 'Thêm 1 cổng (tối đa 8)' : 'Add a port (max 8)'}</button>
        )}
        {canAddPorts && device instanceof Switch && !device.stack && (
          <button type="button" className="btn-sm" data-testid="cfg-add-switch-ports" disabled={ports.length >= 48} onClick={() => { const n = Math.min(8, 48 - ports.length); device.addPorts(n); onDone(isVi ? `Đã thêm ${n} cổng` : `Added ${n} ports`); }}>+ {isVi ? 'Thêm 8 cổng (tối đa 48)' : 'Add 8 ports (max 48)'}</button>
        )}
      </div>
    </>
  );
}

function firewallFacts(d: Firewall, isVi: boolean): [string, string][] {
  const zones = d.interfaces.filter((i) => i.nameif).sort((a, b) => (b.securityLevel ?? 0) - (a.securityLevel ?? 0));
  const e = d.engine;
  const role = { active: isVi ? 'đang chạy' : 'active', standby: isVi ? 'dự phòng' : 'standby', negotiation: isVi ? 'đang tìm máy kia' : 'negotiating' } as Record<string, string>;
  return [
    [isVi ? 'Vùng (mức tin cậy)' : 'Zones (trust)', zones.map((i) => `${i.nameif} (${i.securityLevel ?? 0})`).join(', ') || (isVi ? 'chưa có' : 'none')],
    [isVi ? 'Quy tắc truy cập' : 'Access rules', String([...e.policy.acls.values()].reduce((n, a) => n + a.entries.filter((x) => x.action !== 'remark').length, 0))],
    [isVi ? 'Kết nối đang mở' : 'Connections', `${e.conns.size} (${isVi ? 'cao nhất' : 'peak'} ${e.peak})`],
    [isVi ? 'Gói bị chặn' : 'Packets dropped', String([...e.drops.values()].reduce((a, b) => a + b, 0))],
    ['VPN', `${[...d.vpn.tunnels.values()].filter((t) => t.state === 'up').length}/${d.vpn.maps.filter((m) => m.peers.length).length}`],
    [isVi ? 'Dự phòng' : 'Failover', d.failover.enabled ? role[d.failover.role] ?? d.failover.role : isVi ? 'tắt' : 'off'],
  ];
}

function LiveView({ device, isVi, view }: { device: IosNode; isVi: boolean; view: (typeof VIEWS)[number] }) {
  const more = view.details?.commands(device) ?? [];
  return (
    <>
      <LiveTable id={view.id} title={view.label} empty={view.empty} isVi={isVi} read={() => view.read(device)} action={view.action && { label: view.action.label, run: (key) => view.action!.run(device, key) }} />
      {more.length > 0 && <ShowOutput key={more[0]} isVi={isVi} title={isVi ? view.details!.label[0] : view.details!.label[1]} commands={more} read={(c) => runShow(device, c)} />}
    </>
  );
}
