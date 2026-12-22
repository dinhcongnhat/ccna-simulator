import { useState } from 'react';
import { Firewall, isValidIp, suggestObjectives, type Check, type Objective, type ObjectiveSuggestion, type SuggestionTopic, type Topology } from '@ccna-sim/engine';
import { useUiPrefs } from '../../i18n/locale';

type Kind = 'ping' | 'no-ping' | 'port' | 'policy' | 'config' | 'hostname';

const KINDS: [Kind, string, string][] = [
  ['ping', 'Ping được', 'Ping works'],
  ['no-ping', 'Ping phải bị chặn', 'Ping must fail'],
  ['port', 'Mở được cổng TCP', 'TCP port opens'],
  ['policy', 'Chính sách firewall', 'Firewall policy'],
  ['config', 'Cấu hình có dòng lệnh', 'Configuration contains'],
  ['hostname', 'Hostname', 'Hostname'],
];
const TOPICS: [SuggestionTopic, string, string][] = [
  ['routing', 'Định tuyến', 'Routing'],
  ['switching', 'Chuyển mạch', 'Switching'],
  ['redundancy', 'Dự phòng', 'Redundancy'],
  ['services', 'Dịch vụ', 'Services'],
  ['firewall', 'Bảo mật', 'Security'],
  ['wireless', 'Wi-Fi', 'Wi-Fi'],
];
const key = (c: Check) => JSON.stringify(c);
const validPort = (text: string) => /^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= 65535;

/**
 * Adds objectives to a lab: facts read from the running network, or a check written by hand.
 * The caller owns the list; objectives name devices by hostname.
 */
export function ObjectiveBuilder({ topology, objectives, onAdd }: { topology: Topology; objectives: Objective[]; onAdd: (added: Objective[]) => void }) {
  const isVi = useUiPrefs((s) => s.locale) === 'vi';
  const devices = [...topology.devices.values()];
  const firewalls = devices.filter((d): d is Firewall => d instanceof Firewall);
  const [kind, setKind] = useState<Kind>('ping');
  const [chosen, setChosen] = useState('');
  const [value, setValue] = useState('');
  const [port, setPort] = useState('443');
  const [zone, setZone] = useState('');
  const [source, setSource] = useState('');
  const [protocol, setProtocol] = useState<'tcp' | 'udp' | 'icmp'>('tcp');
  const [expect, setExpect] = useState<'allow' | 'drop'>('allow');
  const [text, setText] = useState('');
  const [found, setFound] = useState<ObjectiveSuggestion[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const names = (kind === 'policy' ? firewalls : devices).map((d) => d.hostname);
  const device = names.includes(chosen) ? chosen : (names[0] ?? '');
  const zones = firewalls.find((f) => f.hostname === device)?.interfaces.flatMap((i) => i.nameif ?? []) ?? [];
  const from = zones.includes(zone) ? zone : (zones[0] ?? '');
  const to = value.trim();

  const built = ((): Objective | undefined => {
    if (!device || !to) return undefined;
    const make = (label: string, check: Check): Objective => ({ text: text.trim() || label, check });
    switch (kind) {
      case 'ping':
      case 'no-ping':
        if (!isValidIp(to)) return undefined;
        return make(kind === 'ping' ? `${device} → ${to}` : isVi ? `${device} không tới được ${to}` : `${device} cannot reach ${to}`, { type: 'ping', from: device, to, expect: kind === 'ping' ? 'success' : 'fail' });
      case 'port':
        if (!isValidIp(to) || !validPort(port)) return undefined;
        return make(`${device} → ${to}:${port}`, { type: 'connect', from: device, to, port: Number(port), expect: 'open' });
      case 'policy': {
        if (!from || !isValidIp(to) || !isValidIp(source.trim()) || (protocol !== 'icmp' && !validPort(port))) return undefined;
        const target = protocol === 'icmp' ? to : `${to}:${port}`;
        return make(`${device} · ${from} · ${protocol} ${source.trim()} → ${target}: ${expect}`, {
          type: 'firewallPolicy', device, zone: from, protocol, from: source.trim(), to, ...(protocol === 'icmp' ? {} : { port: Number(port) }), expect,
        });
      }
      case 'config':
        return make(`${device}: ${to}`, { type: 'runningConfig', device, contains: to });
      case 'hostname':
        return make(`${device} hostname = ${to}`, { type: 'hostname', device, name: to });
    }
  })();

  const add = () => {
    if (!built) return;
    onAdd([built]);
    setValue('');
    setText('');
  };
  const have = new Set(objectives.map((o) => key(o.check)));
  const fresh = found?.filter((s) => !have.has(key(s.check))) ?? [];
  const toggle = (k: string) =>
    setPicked((was) => {
      const next = new Set(was);
      if (!next.delete(k)) next.add(k);
      return next;
    });
  const addPicked = () => {
    onAdd(fresh.filter((s) => picked.has(key(s.check))).map(({ text: label, check }) => ({ text: label, check })));
    setPicked(new Set());
  };

  return (
    <div className="objb">
      <div className="objb-row">
        <select value={kind} onChange={(e) => setKind(e.target.value as Kind)} aria-label={isVi ? 'Loại kiểm tra' : 'Check type'} data-testid="objb-kind">
          {KINDS.filter(([k]) => k !== 'policy' || firewalls.length).map(([k, vi, en]) => (
            <option key={k} value={k}>
              {isVi ? vi : en}
            </option>
          ))}
        </select>
        <select value={device} onChange={(e) => setChosen(e.target.value)} aria-label={isVi ? 'Thiết bị' : 'Device'} data-testid="objb-device">
          {names.map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
        {kind === 'policy' && (
          <>
            <select value={from} onChange={(e) => setZone(e.target.value)} aria-label={isVi ? 'Zone vào' : 'Ingress zone'}>
              {zones.map((z) => (
                <option key={z}>{z}</option>
              ))}
            </select>
            <select value={protocol} onChange={(e) => setProtocol(e.target.value as typeof protocol)} aria-label={isVi ? 'Giao thức' : 'Protocol'}>
              <option>tcp</option>
              <option>udp</option>
              <option>icmp</option>
            </select>
            <input type="text" value={source} onChange={(e) => setSource(e.target.value)} placeholder={isVi ? 'IP nguồn' : 'Source IP'} aria-label={isVi ? 'IP nguồn' : 'Source IP'} />
          </>
        )}
        <input type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={kind === 'config' ? 'ip routing' : kind === 'hostname' ? 'R1-HQ' : '192.168.1.1'}
          aria-label={kind === 'config' ? (isVi ? 'Dòng lệnh' : 'Command') : kind === 'hostname' ? 'Hostname' : isVi ? 'IP đích' : 'Destination IP'}
          data-testid="objb-value"
        />
        {(kind === 'port' || (kind === 'policy' && protocol !== 'icmp')) && (
          <input type="text" className="objb-port" value={port} onChange={(e) => setPort(e.target.value)} inputMode="numeric" aria-label={isVi ? 'Cổng' : 'Port'} />
        )}
        {kind === 'policy' && (
          <select value={expect} onChange={(e) => setExpect(e.target.value as typeof expect)} aria-label={isVi ? 'Kết quả đúng' : 'Expected'}>
            <option value="allow">{isVi ? 'Cho qua' : 'Allow'}</option>
            <option value="drop">{isVi ? 'Chặn' : 'Drop'}</option>
          </select>
        )}
      </div>
      <div className="objb-row">
        <input type="text" value={text} onChange={(e) => setText(e.target.value)} placeholder={isVi ? 'Mô tả (không bắt buộc)' : 'Description (optional)'} aria-label={isVi ? 'Mô tả mục tiêu' : 'Objective description'} />
        <button type="button" className="btn-sm" onClick={add} disabled={!built} data-testid="objb-add">
          {isVi ? 'Thêm' : 'Add'}
        </button>
        <button type="button" className="btn-sm" onClick={() => setFound(found ? null : suggestObjectives(topology))} aria-expanded={found !== null} data-testid="objb-suggest">
          {isVi ? 'Lấy từ mạng đang chạy' : 'From the running network'}
        </button>
      </div>
      {found && (
        <div className="objb-found" data-testid="objb-found">
          {fresh.length === 0 && <p className="muted small">{isVi ? 'Chưa có gì mới để thêm. Hãy cấu hình mạng trước.' : 'Nothing new to add. Configure the network first.'}</p>}
          {TOPICS.map(([topic, vi, en]) => {
            const rows = fresh.filter((s) => s.topic === topic);
            return rows.length ? (
              <fieldset key={topic}>
                <legend>
                  {isVi ? vi : en} ({rows.length})
                </legend>
                {rows.map((s) => (
                  <label key={key(s.check)}>
                    <input type="checkbox" checked={picked.has(key(s.check))} onChange={() => toggle(key(s.check))} />
                    {s.text}
                  </label>
                ))}
              </fieldset>
            ) : null;
          })}
          {fresh.length > 0 && (
            <button type="button" className="btn-sm btn-primary" disabled={!picked.size} onClick={addPicked} data-testid="objb-add-picked">
              {isVi ? `Thêm ${picked.size} mục tiêu` : `Add ${picked.size} objectives`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
