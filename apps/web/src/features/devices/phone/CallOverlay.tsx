import { useEffect, useState, useRef } from 'react';
import { Pc, type Topology } from '@ccna-sim/engine';
import { useUiPrefs } from '../../../i18n/locale';

function playKey(digit: string) {
  const index = '123456789*0#'.indexOf(digit);
  if (index < 0 || !window.AudioContext) return;
  const ctx = new AudioContext();
  const gain = ctx.createGain();
  gain.connect(ctx.destination);
  gain.gain.value = 0.035;
  gain.gain.setTargetAtTime(0, ctx.currentTime + 0.14, 0.01);
  const frequencies = [[697, 770, 852, 941][Math.floor(index / 3)]!, [1209, 1336, 1477][index % 3]!];
  for (const freq of frequencies) {
    const osc = ctx.createOscillator();
    osc.frequency.value = freq;
    osc.connect(gain);
    osc.start();
    osc.stop(ctx.currentTime + 0.2);
  }
  const timer = setTimeout(() => void ctx.close(), 320);
  return () => {
    clearTimeout(timer);
    if (ctx.state !== 'closed') void ctx.close();
  };
}
function ring() {
  if (!window.AudioContext) return;
  const ctx = new AudioContext();
  const gain = ctx.createGain();
  gain.connect(ctx.destination);
  gain.gain.value = 0;
  const tone = ctx.createOscillator();
  tone.connect(gain);
  tone.frequency.value = 480;
  tone.start();
  for (let i = 0; i < 30; i += 3) {
    const t = ctx.currentTime + i;
    gain.gain.setTargetAtTime(0.035, t, 0.02);
    gain.gain.setTargetAtTime(0, t + 0.55, 0.02);
    gain.gain.setTargetAtTime(0.035, t + 0.7, 0.02);
    gain.gain.setTargetAtTime(0, t + 1.2, 0.02);
  }
  return () => {
    tone.stop();
    void ctx.close();
  };
}
function Call({ pc, change }: { pc: Pc; change: () => void }) {
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  const phone = pc.phone!;
  const incoming = phone.state === 'ringing';
  const last = phone.lastTone;
  const played = useRef(last);
  useEffect(() => {
    if (last && last !== played.current) {
      played.current = last;
      return playKey(last.digit);
    }
  }, [last]);
  const [silent, mute] = useState(false);
  useEffect(() => {
    if (incoming && !silent) return ring();
  }, [incoming, silent]);
  function signal(text: 'Answer' | 'OnHook') {
    phone.signal(text);
    change();
  }
  return (
    <section className="office-call" role="dialog" aria-label={vi ? 'Cuộc gọi nội bộ' : 'Internal call'} data-testid="incoming-call">
      <div className="call-head">
        <span className="call-light" />
        <strong>{incoming ? (vi ? 'Cuộc gọi đến' : 'Incoming call') : vi ? 'Đang đàm thoại' : 'Connected'}</strong>
        {incoming && (
          <button onClick={() => mute(!silent)} aria-pressed={silent}>
            {silent ? (vi ? 'Bật chuông' : 'Unmute') : vi ? 'Tắt chuông' : 'Mute'}
          </button>
        )}
      </div>
      <div className="call-number">{phone.peer}</div>
      <small>
        {pc.hostname} · {phone.config.extension} {phone.media ? ' · RTP / ' + phone.media.port : ''}
      </small>
      {!incoming && (
        <small aria-live="polite">
          RX {phone.received} {last && '· DTMF ' + last.digit}
        </small>
      )}
      <div className="web-actions">
        {incoming && (
          <button className="phone-answer" data-testid="call-accept" onClick={() => signal('Answer')}>
            {vi ? 'Nghe máy' : 'Pick up'}
          </button>
        )}
        <button className="phone-end" data-testid="call-end" onClick={() => signal('OnHook')}>
          {incoming ? (vi ? 'Từ chối' : 'Decline') : vi ? 'Kết thúc' : 'End call'}
        </button>
      </div>
    </section>
  );
}
export function CallOverlay({ topology, change }: { topology: Topology; change: () => void }) {
  const phones = Array.from(topology.devices.values()).filter(
    (d): d is Pc => d instanceof Pc && !!d.phone?.poe && d.phone.config.registered,
  );
  const target = phones.find((p) => p.phone!.state === 'ringing') ?? phones.find((p) => p.phone!.state === 'active' && p.phone!.answered);
  return target ? <Call key={target.id} pc={target} change={change} /> : null;
}
