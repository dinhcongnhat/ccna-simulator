/** Who may type what: `privilege exec level`, `parser view`, and `alias`. */

/** The names IOS gives the modes in `privilege` and `alias`. */
export const MODE_NAMES = ['exec', 'configure', 'interface', 'line', 'router'] as const;
export type ModeName = (typeof MODE_NAMES)[number];

export interface PrivilegeRule {
  mode: ModeName;
  level: number;
  /** The command and everything that begins with it. */
  command: string;
  all: boolean;
}

export interface ParserView {
  name: string;
  secret?: string;
  rules: { mode: ModeName; include: boolean; command: string; all: boolean }[];
}

/** `show ip` covers `show ip route`; `show ip route` also lets the words before it through. */
const covers = (rule: string, typed: string): boolean => typed === rule || typed.startsWith(`${rule} `);

export class Privileges {
  readonly rules: PrivilegeRule[] = [];
  readonly views = new Map<string, ParserView>();
  readonly aliases = new Map<ModeName, Map<string, string>>([['exec', new Map([['h', 'help'], ['lo', 'logout'], ['p', 'ping'], ['r', 'resume'], ['s', 'show'], ['u', 'undebug'], ['un', 'undebug'], ['w', 'where']])]]);
  /** `enable secret level <n>` and `enable password level <n>`. */
  readonly enableLevels = new Map<number, string>();

  set(rule: PrivilegeRule): void {
    this.unset(rule.mode, rule.command);
    this.rules.push(rule);
  }
  unset(mode: ModeName, command: string): void {
    const k = this.rules.findIndex((r) => r.mode === mode && r.command === command);
    if (k >= 0) this.rules.splice(k, 1);
  }

  /** The level a command needs: the longest rule for it, else what it needs from the factory. */
  levelFor(mode: ModeName, command: string, factory: number): number {
    const hit = this.rules.filter((r) => r.mode === mode && covers(r.command, command)).sort((a, b) => b.command.length - a.command.length)[0];
    return hit?.level ?? factory;
  }

  viewAllows(view: string, mode: ModeName, command: string): boolean {
    const v = this.views.get(view);
    if (!v) return false;
    const hit = v.rules.filter((r) => r.mode === mode && covers(r.command, command)).sort((a, b) => b.command.length - a.command.length)[0];
    return hit?.include ?? false;
  }

  alias(mode: ModeName, name: string): string | undefined {
    return this.aliases.get(mode)?.get(name.toLowerCase());
  }

  config(hash: (pw: string) => string): string[] {
    const out: string[] = [];
    for (const [mode, map] of this.aliases) for (const [name, line] of map) if (mode !== 'exec' || !FACTORY.has(name)) out.push(`alias ${mode} ${name} ${line}`);
    for (const [n, pw] of this.enableLevels) out.push(`enable secret level ${n} 5 ${hash(pw)}`);
    for (const r of this.rules) out.push(`privilege ${r.mode} ${r.all ? 'all ' : ''}level ${r.level} ${r.command}`);
    return out;
  }

  /** Views come after `aaa new-model`, which they need. */
  viewConfig(hash: (pw: string) => string): string[] {
    const out: string[] = [];
    for (const v of this.views.values()) {
      out.push(`parser view ${v.name}`, ...(v.secret !== undefined ? [` secret 5 ${hash(v.secret)}`] : []), ...v.rules.map((r) => ` commands ${r.mode} ${r.include ? 'include' : 'exclude'} ${r.all ? 'all ' : ''}${r.command}`), '!');
    }
    return out;
  }
}

/** Aliases every device has from the factory. */
const FACTORY = new Set(['h', 'lo', 'p', 'r', 's', 'u', 'un', 'w']);
