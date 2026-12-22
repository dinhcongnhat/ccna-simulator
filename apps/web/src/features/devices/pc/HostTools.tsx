import { useState } from 'react';
import { createShell, formatWindowsPing, formatWindowsTracert, Pc } from '@ccna-sim/engine';
import { type HostProps } from '../shared';

export function HostTools({ pc, isVi, notify }: HostProps) {
  // Tools state
  const [toolTarget, setToolTarget] = useState('');
  const [toolOutput, setToolOutput] = useState('');

  const runTool = (action: 'ping' | 'tracert' | 'http') => {
    if (!pc || !toolTarget.trim()) return;
    const target = toolTarget.trim();
    if (action === 'ping') {
      const resolved = pc.resolveName(target);
      if (!resolved.address) {
        setToolOutput(`Ping request could not find host ${target}.`);
        return;
      }
      const res = pc.pingAny(resolved.address, 4);
      pc.network?.run();
      setToolOutput(formatWindowsPing(resolved.address, res, resolved.fqdn !== resolved.address ? resolved.fqdn : undefined));
      notify(isVi ? `Đã ping ${target}` : `Pinged ${target}`, `ping ${target}`);
    } else if (action === 'tracert') {
      const resolved = pc.resolveName(target);
      if (!resolved.address) {
        setToolOutput(`Unable to resolve ${target}.`);
        return;
      }
      const res = pc.tracerouteAny(resolved.address);
      pc.network?.run();
      setToolOutput(formatWindowsTracert(res, resolved.fqdn));
      notify(isVi ? `Đã tracert ${target}` : `Traced ${target}`, `tracert ${target}`);
    } else {
      const result = pc.web.fetch(target);
      setToolOutput(result.response ? result.response.headers + '\n\n' + result.response.body : (result.error ?? ''));
      notify(isVi ? `Kiểm tra HTTP ${target}` : `Tested HTTP ${target}`, `curl ${target}`);
    }
  };

  return (
    <>
      <div className="devcfg-section">
        <h3>{isVi ? 'Kiểm tra kết nối' : 'Network Diagnostics'}</h3>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input
            type="text"
            data-testid="gui-tool-target"
            value={toolTarget}
            onChange={(e) => setToolTarget(e.target.value)}
            placeholder="192.168.10.1 or www.ccna.lab"
            style={{ flex: 1, minWidth: 160 }}
          />
          <button type="button" className="btn-primary" data-testid="gui-tool-ping-btn" onClick={() => runTool('ping')}>
            Ping
          </button>
          <button type="button" onClick={() => runTool('tracert')}>
            Tracert
          </button>
          <button type="button" onClick={() => runTool('http')}>
            HTTP
          </button>
        </div>
        {toolOutput && (
          <pre className="devcfg-terminal-out" data-testid="gui-tool-output">
            {toolOutput}
          </pre>
        )}
      </div>

      {pc instanceof Pc && <MulticastTool pc={pc} isVi={isVi} notify={notify} />}

      <div className="devcfg-section">
        <h3>{isVi ? 'Bảng ARP cục bộ' : 'Local ARP Table'}</h3>
        {pc.arpTable.size === 0 ? (
          <p className="muted small">{isVi ? 'Bảng ARP đang trống.' : 'ARP cache is empty.'}</p>
        ) : (
          <table className="academy-table">
            <thead>
              <tr>
                <th>IPv4</th>
                <th>MAC Address</th>
              </tr>
            </thead>
            <tbody>
              {[...pc.arpTable.entries()].map(([ipAddr, entry]) => (
                <tr key={ipAddr}>
                  <td>{ipAddr}</td>
                  <td>{entry.mac}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

/** Joins groups and sends test streams, with the same `mcast` command the prompt has. */
function MulticastTool({ pc, isVi, notify }: HostProps & { pc: Pc }) {
  const [group, setGroup] = useState('239.1.1.1');
  const [source, setSource] = useState('');
  const [output, setOutput] = useState('');
  const run = (line: string) => {
    const said = createShell(pc).execute(line);
    pc.network?.run();
    setOutput(said);
    notify(said.split('\n')[0]!, line);
  };
  const joins = pc.igmp.joins(pc.nic);
  const streams = [...pc.igmp.received.values()];
  return (
    <div className="devcfg-section" data-testid="gui-mcast">
      <h3>Multicast</h3>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input type="text" aria-label={isVi ? 'Nhóm multicast' : 'Multicast group'} data-testid="gui-mcast-group" value={group} onChange={(e) => setGroup(e.target.value)} placeholder="239.1.1.1" style={{ flex: 1, minWidth: 130 }} />
        <input type="text" aria-label={isVi ? 'Chỉ nhận từ nguồn (có thể bỏ trống)' : 'Only from this sender (optional)'} value={source} onChange={(e) => setSource(e.target.value)} placeholder={isVi ? 'Nguồn (tùy chọn)' : 'Sender (optional)'} style={{ flex: 1, minWidth: 130 }} />
        <button type="button" className="btn-primary" data-testid="gui-mcast-join" disabled={!group.trim()} onClick={() => run(`mcast join ${group.trim()} ${source.trim()}`.trim())}>{isVi ? 'Tham gia nhóm' : 'Join'}</button>
        <button type="button" data-testid="gui-mcast-send" disabled={!group.trim()} onClick={() => run(`mcast send ${group.trim()}`)}>{isVi ? 'Phát thử 10 gói' : 'Send 10 packets'}</button>
      </div>
      {output && <pre className="devcfg-terminal-out" data-testid="gui-mcast-output">{output}</pre>}
      {joins.length > 0 && (
        <table className="academy-table">
          <thead><tr><th>{isVi ? 'Nhóm đang nghe' : 'Listening to'}</th><th>{isVi ? 'Nguồn' : 'Sender'}</th><th /></tr></thead>
          <tbody>
            {joins.map((j) => (
              <tr key={`${j.group}|${j.source ?? ''}`}>
                <td>{j.group}</td>
                <td>{j.source ?? (isVi ? 'bất kỳ' : 'any')}</td>
                <td><button type="button" onClick={() => run(`mcast leave ${j.group}`)}>{isVi ? 'Rời nhóm' : 'Leave'}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {streams.length > 0 && (
        <table className="academy-table">
          <thead><tr><th>{isVi ? 'Luồng đã nhận' : 'Received'}</th><th>{isVi ? 'Từ' : 'From'}</th><th>{isVi ? 'Gói' : 'Packets'}</th><th>{isVi ? 'Mất' : 'Lost'}</th></tr></thead>
          <tbody>{streams.map((x) => <tr key={`${x.group}|${x.source}`}><td>{x.group}</td><td>{x.source}</td><td>{x.packets}</td><td>{x.expected - x.packets}</td></tr>)}</tbody>
        </table>
      )}
    </div>
  );
}
