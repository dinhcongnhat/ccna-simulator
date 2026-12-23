import { useState } from 'react';
import type { Device, Shell } from '@ccna-sim/engine';
import { DeviceTerminal } from '../../../components/DeviceTerminal';
import { Glyph } from '../../../components/Glyph';

/** What the serial port of a computer is plugged into, from the physical cabling. */
export interface SerialLine {
  /** Name of the port on the computer: COM1, USB-CON. */
  port: string;
  peer?: { hostname: string; powered: boolean; device: Device; shell: Shell };
  /** Devices whose console port is still free. */
  free: { id: string; hostname: string }[];
  plug: (deviceId: string) => void;
  onCommand: () => void;
  onProgress: () => void;
}

const FACTORY = { speed: '9600', data: '8', stop: '1', parity: 'None', flow: 'XON/XOFF' };
type Settings = typeof FACTORY;
const CHOICES = {
  data: ['7', '8'],
  stop: ['1', '1.5', '2'],
  parity: ['None', 'Odd', 'Even', 'Mark', 'Space'],
  flow: ['XON/XOFF', 'RTS/CTS', 'DSR/DTR', 'None'],
} as const;

/** `speed` under `line console 0`, 9600 from the factory. */
function lineSpeed(device: Device): string {
  const kept = (device as { kept?: { get(section: string, key: string): string | undefined } }).kept;
  return kept?.get('line con', 'speed')?.split(' ').at(-1) ?? FACTORY.speed;
}

/** What a terminal shows when the two ends do not agree on the line settings. */
const NOISE = 'x\u00fe\u00f8\u00e6\u00be\u25a1\u00fe\u00e0\u00f8~\u00fc\u25a1\u00e6x\u00fe\u00be\u00f8\u00e6\u25a1\u25a1\u00fex\u00f8\u00fc\u00e6\u00fe\u00e0\u25a1\u00be\u00f8';

/** A terminal program on the computer's serial port. It reaches a device only through a console cable. */
export function Putty({ line, vi }: { line: SerialLine; vi: boolean }) {
  const [set, change] = useState<Settings>(FACTORY);
  const [open, setOpen] = useState(false);
  const { peer } = line;
  const speedOk = !peer || set.speed.trim() === lineSpeed(peer.device);
  const clear = speedOk && set.data === FACTORY.data && set.parity === FACTORY.parity;

  if (open)
    return (
      <div className="putty-session" data-testid="putty-session">
        <header>
          <strong>{line.port} - PuTTY</strong>
          <button type="button" data-testid="putty-restart" onClick={() => setOpen(false)}>
            {vi ? 'Đổi cài đặt' : 'Change settings'}
          </button>
        </header>
        {peer?.powered && clear ? (
          <DeviceTerminal key={peer.device.id} device={peer.device} shell={peer.shell} onCommand={line.onCommand} onProgress={line.onProgress} />
        ) : (
          <div className="putty-blank" role="status">
            {peer?.powered && <span aria-hidden="true">{NOISE}</span>}
            <i aria-hidden="true" />
            <p>
              {!peer
                ? vi ? `Chưa có cáp console nào cắm vào ${line.port}.` : `No console cable is plugged into ${line.port}.`
                : !peer.powered
                  ? vi ? `${peer.hostname} đang tắt nguồn.` : `${peer.hostname} is powered off.`
                  : vi ? `Cài đặt không khớp với cổng console của ${peer.hostname}. Kiểm tra tốc độ, data bits và parity.` : `The settings do not match the console port of ${peer.hostname}. Check speed, data bits and parity.`}
            </p>
          </div>
        )}
      </div>
    );

  return (
    <form
      className="putty"
      data-testid="putty-config"
      onSubmit={(e) => {
        e.preventDefault();
        setOpen(true);
      }}
    >
      <div className={`putty-cable${peer ? ' on' : ''}`} role="status" data-testid="putty-cable">
        <Glyph name="cable" size={18} />
        {peer ? (
          <span>
            {line.port} ↔ <b>{peer.hostname}</b> · {vi ? 'cáp console đã cắm' : 'console cable plugged in'}
          </span>
        ) : (
          <>
            <span>{vi ? `${line.port} chưa cắm cáp console.` : `${line.port} has no console cable.`}</span>
            {line.free.length > 0 && (
              <select data-testid="putty-plug" aria-label={vi ? 'Cắm cáp console vào' : 'Plug a console cable into'} value="" onChange={(e) => line.plug(e.target.value)}>
                <option value="" disabled>
                  {vi ? 'Cắm vào…' : 'Plug into…'}
                </option>
                {line.free.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.hostname}
                  </option>
                ))}
              </select>
            )}
          </>
        )}
      </div>
      <fieldset>
        <legend>{vi ? 'Kết nối Serial' : 'Serial connection'}</legend>
        <label>
          Serial line
          <input value={line.port} readOnly />
        </label>
        <label>
          Speed (baud)
          <input data-testid="putty-speed" inputMode="numeric" value={set.speed} onChange={(e) => change({ ...set, speed: e.target.value })} />
        </label>
        {(Object.keys(CHOICES) as (keyof typeof CHOICES)[]).map((k) => (
          <label key={k}>
            {{ data: 'Data bits', stop: 'Stop bits', parity: 'Parity', flow: 'Flow control' }[k]}
            <select value={set[k]} onChange={(e) => change({ ...set, [k]: e.target.value })}>
              {CHOICES[k].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
        ))}
      </fieldset>
      <p className="muted small">{vi ? 'Cổng console của router và switch mặc định dùng 9600, 8 data bits, không parity, 1 stop bit.' : 'Router and switch console ports use 9600, 8 data bits, no parity, 1 stop bit by default.'}</p>
      <footer>
        <button type="button" onClick={() => change(FACTORY)}>
          {vi ? 'Mặc định' : 'Defaults'}
        </button>
        <button type="submit" className="btn-primary" data-testid="putty-open">
          Open
        </button>
      </footer>
    </form>
  );
}
