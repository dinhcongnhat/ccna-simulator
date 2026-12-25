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
  const [cursor, setCursor] = useState(16);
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
      <svg aria-hidden="true" viewBox="0 0 500 114" className="cli-map" fill="none" strokeWidth="2">
        <path stroke="#347eac" d="M84 48H416"/>
        <path className="cli-packet" stroke="#62f5ff" strokeWidth="3" strokeLinecap="round" strokeDasharray="12 154" d="M84 48H416"/>
        <g stroke="#67d5ff" fill="#0d3155" strokeLinejoin="round">
          <path d="M56 37v21a28 10 0 0 0 56 0V37"/><ellipse cx="84" cy="37" rx="28" ry="10"/>
          <rect x="219" y="32" width="62" height="32" rx="5"/>
          <rect x="392" y="27" width="48" height="32" rx="3"/>
          <path d="M416 59v9m-16 0h32M73 34l22 6m-22 0 22-6M229 42h42m-6-5 6 5-6 5m6 7h-42l6-5m-6 5 6 5"/>
        </g>
        <g fill="#58f2c0"><circle cx="67" cy="55" r="2"/><circle cx="74" cy="57" r="2"/></g>
        <g textAnchor="middle" fontSize="13" fill="#c2e5ff"><text x="84" y="94">R1</text><text x="250" y="94">SW1</text><text x="416" y="94">PC1</text></g>
      </svg>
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
