/**
 * Settings a real device has that change nothing a simulated network can show: buffer sizes, load
 * averaging, legacy services. They are checked, kept, shown in the running-config and survive a
 * reload like any other line. The command reference marks every one of them, so nobody expects an effect.
 */
export class KeptConfig {
  /** Lines by the section they belong to ('' is global configuration), each under the words that name the setting. */
  private readonly sections = new Map<string, Map<string, string>>();

  set(section: string, key: string, line: string): void {
    let s = this.sections.get(section);
    if (!s) this.sections.set(section, (s = new Map()));
    s.set(key, line);
  }

  unset(section: string, key: string): void {
    this.sections.get(section)?.delete(key);
  }

  get(section: string, key: string): string | undefined {
    return this.sections.get(section)?.get(key);
  }

  clear(section: string): void {
    this.sections.delete(section);
  }

  lines(section: string): string[] {
    return [...(this.sections.get(section)?.values() ?? [])];
  }

  /** Puts the lines into a configuration: at the end of the section they belong to, global ones before the first interface. */
  weave(config: string[]): string[] {
    const waiting = new Map([...this.sections].filter(([k, v]) => k !== '' && v.size > 0).map(([k, v]) => [k, [...v.values()]]));
    const global = this.lines('');
    if (!waiting.size && !global.length) return config;
    const out: string[] = [];
    let pending: string[] = [];
    let placed = !global.length;
    const flush = () => {
      out.push(...pending.map((l) => ` ${l}`));
      pending = [];
    };
    for (const line of config) {
      if (!line.startsWith(' ')) flush();
      if (!placed && line.startsWith('interface ')) {
        out.push(...global, '!');
        placed = true;
      }
      out.push(line);
      if (line.startsWith(' ') || line === '!') continue;
      for (const [section, lines] of waiting) {
        if (line !== section && !line.startsWith(`${section} `)) continue;
        pending = lines;
        waiting.delete(section);
        break;
      }
    }
    flush();
    return out;
  }
}
