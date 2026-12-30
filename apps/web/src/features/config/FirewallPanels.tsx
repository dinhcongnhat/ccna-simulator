/**
 * What a firewall has beyond plain forms: the table of access rules with their hit counts, a helper
 * and packet tracer, which asks the engine what would happen to a packet.
 */
import { useState } from 'react';
import { DROP_TEXT, formatAce, formatNat, networkAddress, parsePrefix, prefixToMask, isValidIp, isValidIpv6, normaliseIpv6, type Firewall, type FwNatRule, type IpPacket, type TracePhase, type Verdict } from '@ccna-sim/engine';
import { ParamInput } from './ParamInput';
import { applyCommands, formatLine, invalidParams, RAW, type ApplyError, type ItemValue, type Label, type ListItem, type Values } from './model';

type Rows = { item: ListItem; rows: Values[]; name: string; device: Firewall; isVi: boolean; testid: string; onChange: (v: ItemValue) => void };

/** The access rules of one list, in the order they are checked. */
export function RuleTable({ item, rows, name, device, isVi, testid, onChange }: Rows) {
  const t = (l: Label) => (isVi ? l[0] : l[1]);
  const usesSource = rows.some((r) => r.sport);
  const [showSource, setShowSource] = useState(false);
  const source = showSource || usesSource;
  const hours = device.timeRanges.size > 0 || rows.some((r) => r.range);
  const params = item.params.filter((p) => (p.key !== 'sport' || source) && (p.key !== 'range' || hours));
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
  const blank = (): Values => ({ action: 'permit', proto: 'tcp', src: 'any', sport: '', dst: 'any', dport: '', log: '', range: '', inactive: '' });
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
          <table className="ioscfg-table fw-table" data-wide={hours || source || undefined} data-testid={testid}>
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

// ---------------------------------------------------------------- NAT

const NAT_KIND = (r: FwNatRule): Label =>
  r.object || !r.destination
    ? r.service
      ? ['Mở cổng', 'Port forward']
      : r.kind === 'static'
        ? ['Tĩnh 1-1', 'Static 1-1']
        : ['Ra Internet (PAT)', 'Outgoing (PAT)']
    : ['Giữ nguyên', 'Exempt'];

/** Every translation rule in the order the firewall tries them, with how often each was used. */
export function NatTable({ device, isVi, onRemove }: { device: Firewall; isVi: boolean; onRemove: (commands: string[]) => void }) {
  const t = (l: Label) => (isVi ? l[0] : l[1]);
  const rules = device.engine.nat.rules();
  if (!rules.length) return <p className="ioscfg-empty" data-testid="fw-nat-empty">{isVi ? 'Chưa có quy tắc NAT nào. Máy nội bộ chưa ra Internet được bằng địa chỉ công khai.' : 'No NAT rules yet. Hosts inside have no public address to go out with.'}</p>;
  return (
    <div className="ioscfg-scroll">
      <table className="ioscfg-table fw-table" data-testid="fw-nat-table">
        <thead><tr><th>#</th><th>{isVi ? 'Loại' : 'Kind'}</th><th>{isVi ? 'Từ' : 'From'}</th><th>{isVi ? 'Ra' : 'To'}</th><th>{isVi ? 'Quy tắc' : 'Rule'}</th><th>{isVi ? 'Lượt đi / về' : 'Hits out / in'}</th><th /></tr></thead>
        <tbody>
          {rules.map((r, k) => (
            <tr key={`${r.object ?? ''}${formatNat(r)}`}>
              <td>{k + 1}</td>
              <td>{t(NAT_KIND(r))}</td>
              <td>{r.real}</td>
              <td>{r.mapped}</td>
              <td><code>{r.object ? `${r.object}: ` : ''}{formatNat(r)}</code></td>
              <td data-testid={`fw-nat-${k}-hits`}>{r.translated} / {r.untranslated}</td>
              <td className="fw-tools"><button type="button" aria-label={isVi ? `Xóa quy tắc NAT ${k + 1}` : `Remove NAT rule ${k + 1}`} data-testid={`fw-nat-${k}-remove`} onClick={() => onRemove(r.object ? [`object network ${r.object}`, 'no nat', 'exit'] : [`no ${formatNat(r)}`])}>×</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------- packet tracer

const PHASE: Record<TracePhase['type'], Label> = {
  'FLOW-LOOKUP': ['Tìm kết nối có sẵn', 'Existing connection'],
  SHUN: ['Danh sách chặn khẩn cấp', 'Shunned hosts'],
  'UN-NAT': ['Đổi địa chỉ đích', 'Destination translation'],
  'ROUTE-LOOKUP': ['Tra bảng định tuyến', 'Route lookup'],
  'PBR-LOOKUP': ['Định tuyến theo chính sách', 'Policy routing'],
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
  const six = isValidIpv6(q.src) && isValidIpv6(q.dst);
  const ready = ((isValidIp(q.src) && isValidIp(q.dst)) || six) && (!ports || (port(q.sport) && port(q.dport)));
  const trace = () => {
    const i = device.interfaceNamed(q.zone);
    if (!i) return;
    const base = { src: six ? normaliseIpv6(q.src) : q.src, dst: six ? normaliseIpv6(q.dst) : q.dst, ttl: 64 };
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
