import { useEffect, useState } from 'react';
import type { Device } from '@ccna-sim/engine';
import { Server } from '@ccna-sim/engine';
import { useNetwork } from '../../state/network';
import { useStudio } from '../../state/studio';
import type { Label } from './model';
import { hostStatusCommands, runHostStatus, syslogTable, type Table } from './views';

const SEVERITY: Label[] = [['Khẩn cấp', 'Emergency'], ['Báo động', 'Alert'], ['Nghiêm trọng', 'Critical'], ['Lỗi', 'Error'], ['Cảnh báo', 'Warning'], ['Thông báo', 'Notice'], ['Thông tin', 'Info'], ['Gỡ lỗi', 'Debug']];

export function LiveTable({ id, title, empty, isVi, read, action }: { id: string; title: Label; empty: Label; isVi: boolean; read: () => Table; action?: { label: Label; run: (key: string) => void } }) {
  const t = (l: Label) => (isVi ? l[0] : l[1]);
  const [find, setFind] = useState('');
  useTicker();
  const table = read();
  const rows = table.rows.map((r, k) => ({ r, severity: table.severity?.[k], key: table.keys?.[k] })).filter(({ r }) => !find || r.join(' ').toLowerCase().includes(find.toLowerCase()));
  return (
    <>
      <div className="ioscfg-head"><h3>{t(title)}</h3><input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder={isVi ? 'Lọc' : 'Filter'} aria-label={isVi ? 'Lọc bảng' : 'Filter the table'} /></div>
      {rows.length ? (
        <div className="ioscfg-scroll">
          <table className="ioscfg-table" data-testid={`cfg-table-${id}`}>
            <thead><tr>{table.columns.map((c) => <th key={c[1]}>{t(c)}</th>)}{action && <th />}</tr></thead>
            <tbody>{rows.map(({ r, severity, key }, k) => <tr key={k} data-severity={severity}>{r.map((c, j) => <td key={j}>{severity !== undefined && j === 1 ? `${severity} ${t(SEVERITY[severity]!)}` : c}</td>)}{action && <td>{key !== undefined && <button type="button" className="btn-sm" data-testid={`cfg-act-${id}-${key}`} onClick={() => action.run(key)}>{t(action.label)}</button>}</td>}</tr>)}</tbody>
          </table>
        </div>
      ) : <p className="ioscfg-empty">{find ? (isVi ? 'Không có dòng nào khớp.' : 'No matching rows.') : t(empty)}</p>}
    </>
  );
}

export function ShowOutput({ title, isVi, commands, read }: { title: string; isVi: boolean; commands: string[]; read: (command: string) => string }) {
  const [command, setCommand] = useState(commands[0]!);
  useTicker();
  return (
    <>
      <h3>{title}</h3>
      <select value={command} data-testid="cfg-show-command" aria-label={isVi ? 'Chọn lệnh' : 'Command'} onChange={(e) => setCommand(e.target.value)}>{commands.map((c) => <option key={c}>{c}</option>)}</select>
      <pre className="devcfg-terminal-out ioscfg-show" data-testid="cfg-running-config">{read(command) || (isVi ? '(không có dữ liệu)' : '(no output)')}</pre>
    </>
  );
}

/** The Status tab of hosts, servers, access points and controllers. */
export function HostStatus({ device, isVi }: { device: Device; isVi: boolean }) {
  return (
    <>
      {device instanceof Server && (
        <div className="devcfg-section"><LiveTable id="syslog" title={['Syslog nhận được (UDP 514)', 'Syslog received (UDP 514)']} empty={['Chưa nhận thông điệp nào. Trên router hoặc switch: logging host <IP của server này>.', 'Nothing received yet. On a router or switch: logging host <this server>.']} isVi={isVi} read={() => syslogTable(device)} /></div>
      )}
      <div className="devcfg-section"><ShowOutput isVi={isVi} title={isVi ? 'Trạng thái thiết bị' : 'Device status'} commands={hostStatusCommands(device)} read={(c) => runHostStatus(device, c)} /></div>
    </>
  );
}

/** Tables follow the device while they are open: on every engine change, and once a second for ages and counters. */
function useTicker(): void {
  useNetwork((s) => s.version);
  useStudio((s) => s.projection.revision);
  const [, tick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, []);
}
