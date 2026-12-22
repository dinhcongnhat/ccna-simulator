import { useEffect, useState } from 'react';
import type { HostProps } from '../shared';

function Receiver({ down = false }: { down?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="currentColor"
      style={{ transform: down ? 'rotate(135deg)' : undefined }}
    >
      <path d="M6 2h2l2 6-3 2c1.7 3.3 3.7 5.3 7 7l2-3 6 2v2c0 3-2 4-5 4C10 21 3 14 2 7c0-3 1-5 4-5Z" />
    </svg>
  );
}

export function PhonePanel({ pc, isVi, notify }: HostProps) {
  const [digits, setDigits] = useState('');
  const [, refresh] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => refresh((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  const phone = pc.phone!;
  const line = phone.config;
  const active = phone.state === 'active';
  const clock = new Date(pc.network?.scheduler.now ?? 0).toISOString().slice(11, 19);
  const ready = line.registered && phone.poe;
  function update(action: () => void) {
    action();
    pc.network?.run();
    notify(phone.state);
  }
  return (
    <section className="devcfg-section">
      <div className="phone-display" data-line={ready ? line.lineStatus : 'off'} data-testid="voip-status-card" aria-live="polite">
        <div className="devcfg-section-head">
          <strong>{ready ? 'Ext ' + line.extension + ' · ' + line.displayName : pc.hostname}</strong>
          <span>{clock}</span>
        </div>
        <span>
          <i className="line-lamp" aria-hidden="true" />
          {ready ? 'REGISTERED' : isVi ? 'Chưa đăng ký (cần CME)' : 'Unregistered (requires CME)'} · {phone.poe ? phone.state : 'No PoE'}{' '}
          {phone.peer}
        </span>
        <span>
          Voice VLAN {phone.vlan ?? '—'} · IP {pc.nic.ip?.address ?? '—'}
        </span>
        <span>
          SCCP · {line.callManagerIp || '—'} · MAC {pc.nic.mac}
        </span>
        {phone.media && (
          <span>
            RTP · UDP {phone.media.port} · EF 46 · RX {phone.received}
          </span>
        )}
      </div>
      <label className="devcfg-field">
        {active ? 'DTMF' : isVi ? 'Số cần gọi' : 'Dial number'}
        <input
          inputMode="numeric"
          maxLength={16}
          data-testid="voip-ext-input"
          value={active ? phone.peer : digits}
          readOnly={active}
          onKeyDown={(e) => {
            if (active && /^[0-9*#]$/.test(e.key)) update(() => phone.sendTone(e.key));
          }}
          onChange={(e) => setDigits(e.target.value.replace(/\D/g, ''))}
        />
      </label>
      <div className="phone-keys">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', active ? '*' : '⌫', '0', active ? '#' : 'C'].map((k) => (
          <button
            key={k}
            onClick={() =>
              active
                ? update(() => phone.sendTone(k))
                : setDigits((d) => (k === 'C' ? '' : k === '⌫' ? d.slice(0, -1) : (d + k).slice(0, 16)))
            }
          >
            {k}
          </button>
        ))}
      </div>
      <div className="web-actions">
        <button
          className="phone-answer"
          disabled={!ready || (!digits && phone.state !== 'ringing') || ['active', 'calling'].includes(phone.state)}
          onClick={() => update(() => (phone.state === 'ringing' ? phone.signal('Answer') : phone.dial(digits)))}
        >
          <Receiver />
          {phone.state === 'ringing' ? (isVi ? 'Trả lời' : 'Answer') : isVi ? 'Gọi' : 'Call'}
        </button>
        <button className="phone-end" disabled={!ready} onClick={() => update(() => phone.signal('OnHook'))}>
          <Receiver down />
          {isVi ? 'Gác máy' : 'Hang up'}
        </button>
        <button
          disabled={!phone.poe}
          onClick={() =>
            update(() => {
              phone.reset();
              pc.network?.converge();
            })
          }
        >
          {isVi ? 'Khởi động lại' : 'Restart'}
        </button>
      </div>
      {!ready && (
        <p className="muted small">
          {isVi
            ? 'Cần PoE, CDP, voice VLAN, DHCP option 150 và CME. Số máy do router cấp.'
            : 'Requires PoE, CDP, voice VLAN, DHCP option 150 and CME. The router assigns the extension.'}
        </p>
      )}
    </section>
  );
}
