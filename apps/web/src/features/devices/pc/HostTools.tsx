import { useState } from 'react';
import { formatWindowsPing, formatWindowsTracert } from '@ccna-sim/engine';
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
