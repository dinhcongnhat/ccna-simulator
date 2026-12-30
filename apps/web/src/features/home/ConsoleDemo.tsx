import { Glyph } from '../../components/Glyph';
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
  const [cursor, setCursor] = useState(39);
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setCursor(c => c >= length + 46 ? 0 : c + 1), 72);
    return () => window.clearInterval(timer);
  }, [running]);
  let remaining = running ? cursor : length;
  const done = remaining >= length;
  return (
    <section className="cli-demo" aria-label={vi ? 'Minh họa cấu hình mạng' : 'Network configuration demo'} data-play={running}>
      <div className="cli-title">
        <Glyph name="ip" size={19} />
        LAN · 192.168.1.0/24
        <span>{vi ? 'Minh họa' : 'Demo'}</span>
      </div>
      <NetworkDemo/>
      <div className="cli-prompt-title">
        <Glyph name="cli" size={17} /> R1 <span>Console</span>
      </div>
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
