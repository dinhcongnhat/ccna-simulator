/**
 * The configuration forms, as data. A form does not keep its own copy of the device's settings: it
 * reads the running-config, lets a person change a draft, and types the difference as IOS commands.
 * The CLI and the forms therefore always show the same thing, whichever one made the change.
 */
import { CliSession, isCliComplaint, parseConfig, runningConfig, type ConfigNode, type IosDevice } from '@ccna-sim/engine';

/** Vietnamese, then English. */
export type Label = readonly [vi: string, en: string];

export type ParamKind = 'text' | 'number' | 'ip' | 'mask' | 'wildcard' | 'interface' | 'select' | 'secret' | 'rest';

export interface Param {
  key: string;
  label: Label;
  kind?: ParamKind;
  options?: readonly (string | readonly [value: string, label: Label])[];
  /** What it looks like in the configuration, when the kind's own pattern does not fit. */
  pattern?: string;
  /** An example shown in the empty field. It must be a value the device accepts. */
  example: string;
}

interface ItemBase {
  id: string;
  label: Label;
  hint?: Label;
}

/**
 * Templates look like the configuration line: `{key}` is a parameter and `[ ... ]` an optional part,
 * left out when the parameters in it are empty.
 */
export interface ValueItem extends ItemBase {
  type: 'value';
  line: string;
  params: Param[];
  /** The command that removes the line, when `no <line>` is not it. */
  clear?: string;
}

/** A line that is either there or not. `invert`: the switch is on when the line is absent (`shutdown`). */
export interface FlagItem extends ItemBase {
  type: 'flag';
  line: string;
  invert?: boolean;
}

export interface ListItem extends ItemBase {
  type: 'list';
  line: string;
  params: Param[];
  clear?: string;
}

/** Blocks inside a block, such as the classes of a policy map. */
export interface NestedItem extends ItemBase {
  type: 'nested';
  block: BlockSpec;
}

export type Item = ValueItem | FlagItem | ListItem | NestedItem;

export interface BlockSpec {
  id: string;
  label: Label;
  /** The line that opens the block. Without one, the items are global configuration lines. */
  header?: string;
  keys?: Param[];
  items: Item[];
  /** Whether a person may add and delete blocks of this kind. */
  editable?: boolean;
  /** Entries whose order matters (access lists): any change types the whole list again. */
  ordered?: boolean;
  /** Several blocks may be selected and changed together (switch ports). */
  multi?: boolean;
  /** Restricts which blocks of the running-config belong here. */
  match?: (keys: Values) => boolean;
  /** The order headers are listed in is the configuration's; this names one for the picker. */
  title?: (keys: Values) => string;
}

export type Values = Record<string, string>;
export type ItemValue = Values | boolean | Values[] | BlockDraft[] | undefined;

export interface BlockDraft {
  /** The header as it stands on the device; absent for a block that is still to be created. */
  origin?: string;
  keys: Values;
  values: Record<string, ItemValue>;
}

export type Draft = Record<string, BlockDraft[]>;

/** One command to type, with the field it came from so an error can be shown there. */
export interface Command {
  text: string;
  /** `block/index/item`. Navigation such as `exit` has none. */
  field?: string;
}

// ---------------------------------------------------------------- line templates

const PATTERNS: Record<ParamKind, string> = {
  text: '\\S+',
  number: '\\d+',
  ip: '\\d+\\.\\d+\\.\\d+\\.\\d+',
  mask: '\\d+\\.\\d+\\.\\d+\\.\\d+',
  wildcard: '\\d+\\.\\d+\\.\\d+\\.\\d+',
  interface: '[A-Za-z][A-Za-z-]*\\s?[\\d/.]+',
  select: '\\S+',
  secret: '.+',
  rest: '.+',
};

const compiled = new Map<string, { regex: RegExp; keys: string[] }>();
const escape = (s: string) => s.replace(/[.*+?^${}()|\\/]/g, '\\$&');

function compile(line: string, params: readonly Param[]): { regex: RegExp; keys: string[] } {
  const id = `${line}\u0000${params.map((p) => `${p.key}:${p.pattern ?? p.kind ?? ''}:${p.options?.map((o) => (typeof o === 'string' ? o : o[0])).join('/') ?? ''}`).join()}`;
  const hit = compiled.get(id);
  if (hit) return hit;
  const keys: string[] = [];
  let source = '';
  for (const part of line.split(/(\{\w+\}|\[|\])/)) {
    if (part === '[') source += '(?:';
    else if (part === ']') source += ')?';
    else if (part.startsWith('{')) {
      const key = part.slice(1, -1);
      const p = params.find((x) => x.key === key)!;
      keys.push(key);
      const choices = p.options?.map((o) => (typeof o === 'string' ? o : o[0])).filter(Boolean);
      source += `(${p.pattern ?? (choices ? [...choices].sort((a, b) => b.length - a.length).map(escape).join('|') : PATTERNS[p.kind ?? 'text'])})`;
    } else source += escape(part);
  }
  const out = { regex: new RegExp(`^${source}$`, 'i'), keys };
  compiled.set(id, out);
  return out;
}

export function parseLine(line: string, template: string, params: readonly Param[]): Values | undefined {
  const { regex, keys } = compile(template, params);
  const m = regex.exec(line);
  return m ? Object.fromEntries(keys.map((k, i) => [k, m[i + 1] ?? ''])) : undefined;
}

/** The line for these values, or undefined while a required one is empty. */
export function formatLine(template: string, values: Values): string | undefined {
  let missing = false;
  const fill = (text: string, optional: boolean): string => {
    let empty = false;
    const out = text.replace(/\{(\w+)\}/g, (_m, key: string) => {
      const v = values[key]?.trim() ?? '';
      if (!v) empty = true;
      return v;
    });
    if (empty && !optional) missing = true;
    return empty && optional ? '' : out;
  };
  const line = template
    .split(/(\[[^\]]*\])/)
    .map((part) => (part.startsWith('[') ? fill(part.slice(1, -1), true) : fill(part, false)))
    .join('');
  return missing ? undefined : line.trim();
}

/** The command that takes a line back. */
const negate = (line: string): string => (line.startsWith('no ') ? line.slice(3) : `no ${line}`);

// ---------------------------------------------------------------- running-config -> draft

export function readConfig(device: IosDevice): ConfigNode[] {
  return parseConfig(runningConfig(device));
}

/** Numbered access lists come grouped by the parser (`access-list 10` with full lines inside). */
const childLine = (parent: string | undefined, line: string): string => (parent && line.startsWith(`${parent} `) ? line.slice(parent.length + 1) : line);

/** Lines of an ordered block no template describes (remarks) are kept as they are under this key. */
export const RAW = '_raw';

function readItems(spec: BlockSpec, lines: ConfigNode[], header?: string): Record<string, ItemValue> {
  const values: Record<string, ItemValue> = {};
  const texts = lines.map((n) => childLine(header, n.line));
  for (const item of spec.items) {
    if (item.type === 'flag') values[item.id] = texts.includes(item.line) !== Boolean(item.invert);
    else if (item.type === 'nested') values[item.id] = readBlocks(item.block, lines);
    else {
      const found: Values[] = [];
      for (const t of texts) {
        const v = parseLine(t, item.line, item.params);
        if (v) found.push(v);
        else if (spec.ordered) found.push({ [RAW]: t });
      }
      values[item.id] = item.type === 'list' ? found : found[0];
    }
  }
  return values;
}

export function readBlocks(spec: BlockSpec, nodes: ConfigNode[]): BlockDraft[] {
  if (!spec.header) return [{ keys: {}, origin: '', values: readItems(spec, nodes) }];
  const out: BlockDraft[] = [];
  for (const n of nodes) {
    const keys = parseLine(n.line, spec.header, spec.keys ?? []);
    if (!keys || (spec.match && !spec.match(keys))) continue;
    out.push({ origin: n.line, keys, values: readItems(spec, n.children, n.line) });
  }
  return out;
}

export function readDraft(blocks: readonly BlockSpec[], nodes: ConfigNode[]): Draft {
  return Object.fromEntries(blocks.map((b) => [b.id, readBlocks(b, nodes)]));
}

export function emptyBlock(spec: BlockSpec, keys: Values = {}): BlockDraft {
  return { keys, values: readItems(spec, []) };
}

// ---------------------------------------------------------------- draft -> commands

const rowLine = (item: ValueItem | ListItem, row: Values): string | undefined => row[RAW] ?? formatLine(item.line, row);
const clearLine = (item: ValueItem | ListItem, row: Values): string => (item.clear && formatLine(item.clear, row)) || negate(rowLine(item, row)!);

/** Parameters whose text does not have the right form (a mask in an address field, letters in a number). */
export function invalidParams(item: ValueItem | ListItem, row: Values): string[] {
  if (row[RAW] !== undefined) return [];
  return item.params.filter((p) => {
    const v = row[p.key]?.trim();
    if (!v) return false;
    if (!parseLine(v, `{${p.key}}`, [p])) return true;
    return (p.kind === 'ip' || p.kind === 'mask' || p.kind === 'wildcard') && v.split('.').some((o) => Number(o) > 255);
  }).map((p) => p.key);
}

/** Whether the line needs any value typed. If not, being there is all there is to say about it. */
export const hasRequired = (item: ValueItem | ListItem): boolean => /\{\w+\}/.test(item.line.replace(/\[[^\]]*\]/g, ''));

/** What a person still has to fill in: a started row or value with an empty required part. */
export function incomplete(item: Item, value: ItemValue): boolean {
  if (item.type === 'flag' || item.type === 'nested' || value === undefined) return false;
  const rows = (item.type === 'list' ? value : [value]) as Values[];
  return rows.some((r) => invalidParams(item, r).length > 0 || (rowLine(item, r) === undefined && (item.type === 'list' || Object.values(r).some((v) => v.trim()))));
}

function itemCommands(item: Item, before: ItemValue, after: ItemValue, field: string): { remove: Command[]; add: Command[] } {
  const remove: Command[] = [];
  const add: Command[] = [];
  if (item.type === 'flag') {
    if (Boolean(before) !== Boolean(after)) (Boolean(after) !== Boolean(item.invert) ? add : remove).push({ text: Boolean(after) !== Boolean(item.invert) ? item.line : negate(item.line), field });
  } else if (item.type === 'nested') {
    add.push(...blockCommands(item.block, (before ?? []) as BlockDraft[], (after ?? []) as BlockDraft[], `${field}/`));
  } else if (item.type === 'value') {
    const old = before && rowLine(item, before as Values);
    const now = after && rowLine(item, after as Values);
    if (old !== now) {
      if (now) add.push({ text: now, field });
      else if (old) remove.push({ text: clearLine(item, before as Values), field });
    }
  } else {
    const rows = (after ?? []) as Values[];
    const old = (before ?? []) as Values[];
    const now = new Set(rows.map((r) => rowLine(item, r)));
    const had = new Set(old.map((r) => rowLine(item, r)));
    for (const r of old) if (!now.has(rowLine(item, r))) remove.push({ text: clearLine(item, r), field });
    rows.forEach((r, k) => {
      const line = rowLine(item, r);
      if (line && !had.has(line)) add.push({ text: line, field: `${field}/${k}` });
    });
  }
  return { remove, add };
}

function bodyCommands(spec: BlockSpec, before: Record<string, ItemValue>, after: Record<string, ItemValue>, field: string): Command[] {
  const parts = spec.items.map((i) => itemCommands(i, before[i.id], after[i.id], `${field}/${i.id}`));
  return [...parts.flatMap((p) => p.remove), ...parts.flatMap((p) => p.add)];
}

export function blockCommands(spec: BlockSpec, before: BlockDraft[], after: BlockDraft[], prefix = ''): Command[] {
  const out: Command[] = [];
  const name = `${prefix}${spec.id}`;
  for (const b of before) if (b.origin && !after.some((a) => a.origin === b.origin)) out.push({ text: `no ${b.origin}`, field: name });
  const none = readItems(spec, []);
  after.forEach((a, index) => {
    const field = `${name}/${index}`;
    if (!spec.header) return void out.push(...bodyCommands(spec, before[0]?.values ?? none, a.values, field));
    const old = a.origin === undefined ? undefined : before.find((b) => b.origin === a.origin);
    const header = formatLine(spec.header, a.keys);
    if (!header) return;
    let body = bodyCommands(spec, old?.values ?? none, a.values, field);
    if (old && !body.length) return;
    if (spec.ordered && old) {
      out.push({ text: `no ${header}`, field });
      body = bodyCommands(spec, none, a.values, field);
    }
    if (/^access-list \d+$/.test(header)) out.push(...body.map((c) => ({ ...c, text: `${header} ${c.text}` })));
    else out.push({ text: header, field }, ...body, { text: 'exit' });
  });
  return out;
}

export function draftCommands(blocks: readonly BlockSpec[], before: Draft, after: Draft): Command[] {
  return blocks.flatMap((b) => blockCommands(b, before[b.id] ?? [], after[b.id] ?? []));
}

// ---------------------------------------------------------------- applying

export interface ApplyError {
  command: string;
  message: string;
  field?: string;
}

/** Remarks the device prints after accepting a command, as opposed to refusing it. */
const NOTICE = /^% ?(?:Warning|Access VLAN does not exist|Voice VLAN does not exist|Login disabled on line|OSPF: Reference bandwidth|Generating|The key modulus)/;

/** Types the commands into a privileged session, as a person at the console would, and collects what was refused. */
export function applyCommands(device: IosDevice, commands: readonly Command[]): ApplyError[] {
  const cli = new CliSession(device, { loggedIn: true, privilege: 15 });
  cli.execute('configure terminal');
  const errors: ApplyError[] = [];
  for (const c of commands) {
    const out = cli.execute(c.text);
    if (isCliComplaint(out) && !NOTICE.test(out)) errors.push({ command: c.text, message: out.split('\n').map((l) => l.trim()).filter((l) => l && l !== '^').join(' '), field: c.field });
  }
  cli.execute('end');
  return errors;
}
