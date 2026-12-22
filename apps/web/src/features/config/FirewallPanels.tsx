/**
 * What a firewall has beyond plain forms: the table of access rules with their hit counts, a helper
 * that writes a site-to-site VPN, and packet tracer, which asks the engine what would happen to a packet.
 */
import { useState } from 'react';
import { DROP_TEXT, formatAce, networkAddress, parsePrefix, prefixToMask, isValidIp, type Firewall, type IpPacket, type TracePhase, type Verdict } from '@ccna-sim/engine';
import { ParamInput } from './ParamInput';
import { applyCommands, formatLine, invalidParams, RAW, type ApplyError, type ItemValue, type Label, type ListItem, type Values } from './model';

type Rows = { item: ListItem; rows: Values[]; name: string; device: Firewall; isVi: boolean; testid: string; onChange: (v: ItemValue) => void };

/** The access rules of one list, in the order they are checked. */
export function RuleTable({ item, rows, name, device, isVi, testid, onChange }: Rows) {
  const t = (l: Label) => (isVi ? l[0] : l[1]);
  const usesSource = rows.some((r) => r.sport);
  const [showSource, setShowSource] = useState(false);
  const source = showSource || usesSource;
  const params = item.params.filter((p) => p.key !== 'sport' || source);
  const live = new Map(device.engine.policy.acls.get(name)?.entries.map((e) => [formatAce({ ...e, log: undefined, inactive: undefined }), e.hits]));
  const hits = (r: Values) => {
    const line = formatLine(item.line, { ...r, log: '', inactive: '' });
    return line === undefined ? undefined : live.get(line.replace(/^extended /, ''));
  };
  const put = (k: number, next: Values) => onChange(rows.map((x, j) => (j === k ? next : x)));
  const move = (k: number, to: number) => {
    const next = [...rows];
    next.splice(to, 0, ...next.splice(k, 1));
    onChange(next);
  };
  const blank = (): Values => ({ action: 'permit', proto: 'tcp', src: 'any', sport: '', dst: 'any', dport: '', log: '', inactive: '' });
  /** New rules go above a closing "deny everything", where they still count. */
  const add = () => {
    const last = rows.at(-1);
    const closing = last?.action === 'deny' && last.proto === 'ip' && last.src === 'any' && last.dst === 'any';
    onChange(closing ? [...rows.slice(0, -1), blank(), last] : [...rows, blank()]);
  };
  const attached = [...device.engine.groups.in, ...device.engine.groups.out].filter(([, a]) => a === name).map(([z]) => z);
  const used = attached.length || device.engine.groups.global === name || device.vpn.maps.some((m) => m.acl === name);
  return (
    <div className="ioscfg-item list fw-rules">
      {!used && rows.length > 0 && <p className="ioscfg-note" data-testid="fw-unattached">{isVi ? 'Danh sách này chưa gắn vào vùng nào nên chưa có tác dụng.' : 'This list is not attached to a zone, so it has no effect yet.'}</p>}
      {rows.length > 0 && (
        <div className="ioscfg-scroll">
          <table className="ioscfg-table fw-table" data-testid={testid}>
            <thead><tr><th>#</th>{params.map((p) => <th key={p.key}>{t(p.label)}</th>)}<th>{isVi ? 'Số lần khớp' : 'Hits'}</th><th /></tr></thead>
            <tbody>
              {rows.map((r, k) => {
                const wrong = invalidParams(item, r);
                const n = hits(r);
                return (
                  <tr key={k} data-action={r.action} data-off={r.inactive ? true : undefined}>
                    <td>{k + 1}</td>
                    {r[RAW] !== undefined ? (
                      <td colSpan={params.length}><input type="text" className="fw-remark" value={r[RAW].replace(/^remark ?/, '')} aria-label={isVi ? 'Ghi chú' : 'Remark'} onChange={(e) => put(k, { [RAW]: `remark ${e.target.value}` })} /></td>
                    ) : (
                      params.map((p) => (
                        <td key={p.key}><ParamInput param={p} bare value={r[p.key] ?? ''} isVi={isVi} device={device} bad={wrong.includes(p.key)} testid={`${testid}-${k}-${p.key}`} onChange={(v) => put(k, { ...r, [p.key]: v })} /></td>
                      ))
                    )}
                    <td data-testid={`${testid}-${k}-hits`}>{r[RAW] !== undefined ? '' : n ?? (isVi ? 'chưa áp dụng' : 'not applied')}</td>
                    <td className="fw-tools">
                      <button type="button" disabled={k === 0} aria-label={isVi ? `Đưa quy tắc ${k + 1} lên` : `Move rule ${k + 1} up`} data-testid={`${testid}-${k}-up`} onClick={() => move(k, k - 1)}>↑</button>
                      <button type="button" disabled={k === rows.length - 1} aria-label={isVi ? `Đưa quy tắc ${k + 1} xuống` : `Move rule ${k + 1} down`} data-testid={`${testid}-${k}-down`} onClick={() => move(k, k + 1)}>↓</button>
                      <button type="button" aria-label={isVi ? `Xóa quy tắc ${k + 1}` : `Remove rule ${k + 1}`} data-testid={`${testid}-${k}-remove`} onClick={() => onChange(rows.filter((_, j) => j !== k))}>×</button>
                    </td>
                  </tr>
                );
              })}
              <tr className="fw-implicit"><td /><td colSpan={params.length + 2}>{isVi ? 'Không khớp dòng nào: chặn' : 'Nothing matched: deny'}</td></tr>
            </tbody>
          </table>
        </div>
      )}
      <div className="ioscfg-actions">
        <button type="button" className="ioscfg-add" data-testid={`${testid}-add`} onClick={add}>+ {isVi ? 'Thêm quy tắc' : 'Add rule'}</button>
        <button type="button" className="ioscfg-add" data-testid={`${testid}-remark`} onClick={() => onChange([...rows, { [RAW]: 'remark ' }])}>+ {isVi ? 'Thêm ghi chú' : 'Add remark'}</button>
        {!usesSource && <label className="ioscfg-present"><input type="checkbox" checked={showSource} onChange={(e) => setShowSource(e.target.checked)} /> {isVi ? 'Hiện cổng nguồn' : 'Show source port'}</label>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- site-to-site VPN

interface VpnPlan {
  name: string;
  zone: string;
  inside: string;
  peer: string;
  key: string;
  local: string;
  localMask: string;
  remote: string;
  remoteMask: string;
  encryption: string;
}

/** The commands of a complete tunnel. Names come from the tunnel's own, so tunnels do not touch each other. */
export function vpnCommands(d: Firewall, v: VpnPlan): string[] {
  const net = (a: string, m: string) => `${networkAddress(a, parsePrefix(m))} ${m}`;
  const map = d.vpn.mapOn.get(v.zone) ?? 'VPN-MAP';
  const seqs = d.vpn.maps.filter((m) => m.map === map);
  const seq = seqs.find((m) => m.peer === v.peer)?.seq ?? Math.max(0, ...seqs.map((m) => m.seq)) + 10;
  return [
    `object network ${v.name}-LOCAL`, `subnet ${net(v.local, v.localMask)}`, 'exit',
    `object network ${v.name}-REMOTE`, `subnet ${net(v.remote, v.remoteMask)}`, 'exit',
    `nat (${v.inside},${v.zone}) source static ${v.name}-LOCAL ${v.name}-LOCAL destination static ${v.name}-REMOTE ${v.name}-REMOTE`,
    `access-list ${v.name}-VPN extended permit ip object ${v.name}-LOCAL object ${v.name}-REMOTE`,
    'crypto ikev2 policy 10', `encryption ${v.encryption}`, 'integrity sha256', 'group 14', 'exit',
    `crypto ipsec ikev2 ipsec-proposal ${v.encryption.toUpperCase()}`, `protocol esp encryption ${v.encryption}`, 'protocol esp integrity sha256', 'exit',
    `crypto map ${map} ${seq} match address ${v.name}-VPN`, `crypto map ${map} ${seq} set peer ${v.peer}`, `crypto map ${map} ${seq} set ikev2 ipsec-proposal ${v.encryption.toUpperCase()}`,
    `crypto map ${map} interface ${v.zone}`, `crypto ikev2 enable ${v.zone}`,
    `tunnel-group ${v.peer} type ipsec-l2l`, `tunnel-group ${v.peer} ipsec-attributes`, `ikev2 pre-shared-key ${v.key}`, 'exit',
  ];
}

export function VpnWizard({ device, isVi, onDone }: { device: Firewall; isVi: boolean; onDone: (message: string) => void }) {
  const named = device.interfaces.filter((i) => i.nameif);
  const byTrust = [...named].sort((a, b) => (a.securityLevel ?? 0) - (b.securityLevel ?? 0));
  const inside = byTrust.at(-1);
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<VpnPlan>(() => ({
    name: 'BRANCH', zone: byTrust[0]?.nameif ?? '', inside: inside?.nameif ?? '', peer: '', key: '', encryption: 'aes-256',
    local: inside?.ip ? networkAddress(inside.ip.address, inside.ip.prefix) : '', localMask: inside?.ip ? prefixToMask(inside.ip.prefix) : '255.255.255.0', remote: '', remoteMask: '255.255.255.0',
  }));
  const [errors, setErrors] = useState<ApplyError[]>([]);
  if (named.length < 2) return <p className="ioscfg-note">{isVi ? 'Đặt tên cho ít nhất hai cổng (ví dụ inside và outside) trước khi tạo VPN.' : 'Name at least two ports (inside and outside, for example) before adding a VPN.'}</p>;
  if (!open) return <button type="button" className="btn-sm btn-primary fw-wizard-open" data-testid="fw-vpn-open" onClick={() => setOpen(true)}>+ {isVi ? 'Tạo VPN tới chi nhánh' : 'Add a VPN to a branch'}</button>;
  const mask = (m: string) => { try { return isValidIp(m) && parsePrefix(m) > 0; } catch { return false; } };
  const ready = /^[A-Za-z][\w-]{0,30}$/.test(v.name) && isValidIp(v.peer) && isValidIp(v.local) && isValidIp(v.remote) && mask(v.localMask) && mask(v.remoteMask) && /^\S{4,}$/.test(v.key) && v.zone !== v.inside;
  const field = (key: keyof VpnPlan, label: Label, example: string, secret = false) => (
    <label className="ioscfg-param"><span>{isVi ? label[0] : label[1]}</span><input type={secret ? 'password' : 'text'} autoComplete={secret ? 'new-password' : 'off'} spellCheck={false} placeholder={example} value={v[key]} data-testid={`fw-vpn-${key}`} onChange={(e) => setV({ ...v, [key]: e.target.value.trim() })} /></label>
  );
  const choice = (key: keyof VpnPlan, label: Label, options: string[]) => (
    <label className="ioscfg-param"><span>{isVi ? label[0] : label[1]}</span><select value={v[key]} data-testid={`fw-vpn-${key}`} onChange={(e) => setV({ ...v, [key]: e.target.value })}>{options.map((o) => <option key={o}>{o}</option>)}</select></label>
  );
  const zones = named.map((i) => i.nameif!);
  return (
    <form
      className="ioscfg-new fw-wizard"
      onSubmit={(e) => {
        e.preventDefault();
        const failed = applyCommands(device, vpnCommands(device, v).map((text) => ({ text })));
        setErrors(failed);
        onDone(failed.length ? (isVi ? `Tường lửa từ chối ${failed.length} lệnh.` : `The firewall refused ${failed.length} command(s).`) : isVi ? 'Đã tạo VPN. Đường hầm lên khi có gói đầu tiên đi qua.' : 'VPN added. The tunnel comes up with the first packet.');
        if (!failed.length) setOpen(false);
      }}
    >
      {field('name', ['Tên', 'Name'], 'BRANCH')}
      {field('peer', ['IP ngoài của tường lửa bên kia', 'Outside address of the far firewall'], '198.51.100.9')}
      {field('key', ['Khóa chung (từ 4 ký tự)', 'Pre-shared key (4 or more characters)'], '', true)}
      {choice('zone', ['Vùng ra Internet', 'Internet zone'], zones)}
      {choice('inside', ['Vùng cần bảo vệ', 'Protected zone'], zones)}
      {field('local', ['Mạng ở đây', 'Network here'], '10.0.0.0')}
      {field('localMask', ['Mask', 'Mask'], '255.255.255.0')}
      {field('remote', ['Mạng bên kia', 'Network over there'], '10.2.0.0')}
      {field('remoteMask', ['Mask bên kia', 'Mask over there'], '255.255.255.0')}
      {choice('encryption', ['Mã hóa', 'Encryption'], ['aes-256', 'aes-192', 'aes'])}
      <button type="submit" className="btn-sm btn-primary" data-testid="fw-vpn-create" disabled={!ready}>{isVi ? 'Tạo VPN' : 'Create VPN'}</button>
      <button type="button" className="btn-sm" onClick={() => setOpen(false)}>{isVi ? 'Đóng' : 'Close'}</button>
      {errors.map((e) => <p key={e.command} className="ioscfg-error" role="alert">{e.command}: {e.message}</p>)}
    </form>
  );
}

// ---------------------------------------------------------------- packet tracer

const PHASE: Record<TracePhase['type'], Label> = {
  'FLOW-LOOKUP': ['Tìm kết nối có sẵn', 'Existing connection'],
  SHUN: ['Danh sách chặn khẩn cấp', 'Shunned hosts'],
  'UN-NAT': ['Đổi địa chỉ đích', 'Destination translation'],
  'ROUTE-LOOKUP': ['Tra bảng định tuyến', 'Route lookup'],
  'ACCESS-LIST': ['Chính sách truy cập', 'Access policy'],
  'SECURITY-LEVEL': ['Mức tin cậy', 'Trust levels'],
  NAT: ['Đổi địa chỉ nguồn', 'Source translation'],
  INSPECT: ['Kiểm tra giao thức', 'Protocol inspection'],
  VPN: ['VPN', 'VPN'],
  'CONN-LIMIT': ['Giới hạn kết nối', 'Connection limits'],
  'FLOW-CREATION': ['Tạo kết nối', 'Connection'],
  'TO-THE-BOX': ['Gói gửi cho chính tường lửa', 'Traffic to the firewall'],
};

export function PacketTracer({ device, isVi }: { device: Firewall; isVi: boolean }) {
  const t = (l: Label) => (isVi ? l[0] : l[1]);
  const zones = device.interfaces.filter((i) => i.nameif);
  const [q, setQ] = useState(() => ({ zone: zones.find((i) => (i.securityLevel ?? 0) === 100)?.nameif ?? zones[0]?.nameif ?? '', protocol: 'tcp', src: '', sport: '40000', dst: '', dport: '443' }));
  const [result, setResult] = useState<{ zone: string; v: Verdict } | undefined>();
  if (!zones.length) return <><h3>Packet tracer</h3><p className="ioscfg-empty">{isVi ? 'Chưa có cổng nào thuộc vùng.' : 'No port belongs to a zone yet.'}</p></>;
  const ports = q.protocol !== 'icmp';
  const port = (x: string) => /^\d+$/.test(x) && Number(x) > 0 && Number(x) < 65536;
  const ready = isValidIp(q.src) && isValidIp(q.dst) && (!ports || (port(q.sport) && port(q.dport)));
  const trace = () => {
    const i = device.interfaceNamed(q.zone);
    if (!i) return;
    const base = { src: q.src, dst: q.dst, ttl: 64 };
    const p: IpPacket = q.protocol === 'icmp' ? { kind: 'icmp', type: 'echo-request', id: 1, seq: 0, ...base }
      : q.protocol === 'tcp' ? { kind: 'tcp', flags: 'syn', srcPort: Number(q.sport), dstPort: Number(q.dport), ...base }
        : { kind: 'udp', srcPort: Number(q.sport), dstPort: Number(q.dport), ...base };
    setResult({ zone: q.zone, v: i.isUp ? device.engine.process(i, p, { dry: true }) : { phases: [], drop: 'interface-down' } });
  };
  const input = (key: 'src' | 'sport' | 'dst' | 'dport', label: Label, example: string) => (
    <label className="ioscfg-param"><span>{t(label)}</span><input type="text" value={q[key]} placeholder={example} data-testid={`fw-trace-${key}`} spellCheck={false} onChange={(e) => setQ({ ...q, [key]: e.target.value.trim() })} /></label>
  );
  const drop = result?.v.drop;
  return (
    <>
      <h3>Packet tracer</h3>
      <p className="ioscfg-intro">{isVi ? 'Hỏi tường lửa sẽ làm gì với một gói, từng bước một. Không có gói thật nào được gửi và không bộ đếm nào thay đổi.' : 'Asks the firewall what it would do with a packet, step by step. Nothing is sent and no counter changes.'}</p>
      <form className="ioscfg-new" onSubmit={(e) => { e.preventDefault(); trace(); }}>
        <label className="ioscfg-param"><span>{isVi ? 'Vào từ vùng' : 'Enters from'}</span><select value={q.zone} data-testid="fw-trace-zone" onChange={(e) => setQ({ ...q, zone: e.target.value })}>{zones.map((i) => <option key={i.name}>{i.nameif}</option>)}</select></label>
        <label className="ioscfg-param"><span>{isVi ? 'Giao thức' : 'Protocol'}</span><select value={q.protocol} data-testid="fw-trace-protocol" onChange={(e) => setQ({ ...q, protocol: e.target.value })}><option value="tcp">TCP</option><option value="udp">UDP</option><option value="icmp">ICMP (ping)</option></select></label>
        {input('src', ['IP nguồn', 'Source'], '10.0.0.10')}
        {ports && input('sport', ['Cổng nguồn', 'Source port'], '40000')}
        {input('dst', ['IP đích', 'Destination'], '203.0.113.10')}
        {ports && input('dport', ['Cổng đích', 'Port'], '443')}
        <button type="submit" className="btn-sm btn-primary" data-testid="fw-trace-run" disabled={!ready}>{isVi ? 'Kiểm tra' : 'Trace'}</button>
      </form>
      {result && (
        <>
          <p className={`fw-verdict ${drop ? 'drop' : 'allow'}`} role="status" data-testid="fw-trace-result">
            {drop ? `${isVi ? 'Bị chặn' : 'Dropped'}: ${DROP_TEXT[drop]}` : `${isVi ? 'Được đi qua' : 'Allowed'}${result.v.egress ? `: ${result.zone} → ${result.v.egress.nameif}` : ''}`}
          </p>
          <ol className="fw-phases">
            {result.v.phases.map((p, k) => (
              <li key={k} data-result={p.result}>
                <strong>{t(PHASE[p.type])}</strong> <span>{p.result === 'DROP' ? (isVi ? 'chặn' : 'drop') : (isVi ? 'qua' : 'pass')}</span>
                {p.config.length > 0 && <code>{p.config.join('\n')}</code>}
                {p.info && <small>{p.info}</small>}
              </li>
            ))}
          </ol>
        </>
      )}
    </>
  );
}
