import { NetworkDemo } from './NetworkDemo';
import { useEffect, useState } from 'react';

const commands: [string, string][] = [
  ['R1(config)#', 'interface g0/0'],
  ['R1(config-if)#', 'ip address 192.168.1.1 255.255.255.0'],
  ['R1(config-if)#', 'no shutdown'],
  ['R1(config-if)#', 'end'],
  ['R1#', 'ping 192.168.1.10'],
];
const length = commands.reduce((sum, [, command]) => sum + command.length, 0);

export function ConsoleDemo({ running, vi }: { running: boolean; vi: boolean }) {
  const [paused, setPaused] = useState(false);
  const [cursor, setCursor] = useState(39);
  useEffect(() => {
    if (!running || paused) return;
    const timer = window.setInterval(() => setCursor(c => c >= length + 46 ? 0 : c + 1), 72);
    return () => window.clearInterval(timer);
  }, [running, paused]);
  let remaining = running ? cursor : length;
  const done = remaining >= length;
  return (
    <section className="cli-demo" aria-label={vi ? 'Minh họa cấu hình mạng' : 'Network configuration demo'} data-play={running && !paused}>
      <div className="cli-title">
        <svg width="19" height="19" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none" aria-hidden="true"><path d="m4 5 7 7-7 7m9-1h8"/></svg>
        R1 · Console
        <span>{vi ? 'Minh họa' : 'Demo'}</span>
        {running && <button type="button" onClick={() => setPaused(!paused)}
          aria-label={paused ? (vi ? 'Tiếp tục gõ lệnh' : 'Resume typing') : (vi ? 'Tạm dừng gõ lệnh' : 'Pause typing')}>
          <svg width="17" height="17" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true"><path d={paused ? 'M4 2l12 7-12 7z' : 'M4 3h3v12H4zm7 0h3v12h-3z'} /></svg>
        </button>}
      </div>
      <NetworkDemo/>
      <div className="cli-lines" aria-hidden="true">
        {commands.map(([prompt, command]) => {
          const count = remaining;
          remaining -= command.length;
          return count < 0 ? null : <div key={command}><b>{prompt}</b> {command.slice(0, count)}</div>;
        })}
        {done && <><div className="cli-ok">!!!!!</div><div className="cli-ok">Success rate is 100 percent (5/5)</div><div><b>R1#</b> </div></>}
      </div>
      <span className="sr-only">{commands.map(row => row.join(' ')).join('\n')}</span>
    </section>
  );
}
