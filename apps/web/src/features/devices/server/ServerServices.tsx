import { useState } from 'react';
import { isValidIp, prefixToMask, networkAddress, type Server } from '@ccna-sim/engine';
import { maskToPrefixSafe, type HostProps } from '../shared';
import { SiteManager } from './SiteManager';
import { DnsEditor } from './DnsEditor';

export function ServerServices({ srv, isVi, notify }: Omit<HostProps, 'pc'> & { srv: Server }) {
  // Server Services sub-tab & DHCP/DNS/HTTP state
  const [srvSubTab, setSrvSubTab] = useState<'dhcp' | 'dns' | 'http' | 'aaa' | 'ftp' | 'syslog'>('dhcp');
  const [srvPoolName, setSrvPoolName] = useState('LAN_POOL');
  const [srvPoolNet, setSrvPoolNet] = useState('192.168.10.0');
  const [srvPoolMask, setSrvPoolMask] = useState('255.255.255.0');
  const [srvPoolGw, setSrvPoolGw] = useState('192.168.10.1');
  const [srvPoolDns, setSrvPoolDns] = useState(srv.nic.ip?.address ?? '192.168.10.50');
  const [srvPoolLease, setSrvPoolLease] = useState('1');
  const [srvExclLow, setSrvExclLow] = useState('');
  const [srvExclHigh, setSrvExclHigh] = useState('');
  const [aaaClientIp, setAaaClientIp] = useState('');
  const [aaaSecret, setAaaSecret] = useState('cisco123');
  const [aaaUser, setAaaUser] = useState('');
  const [aaaPass, setAaaPass] = useState('');
  const [ftpUser, setFtpUser] = useState('');
  const [ftpPass, setFtpPass] = useState('');
  // Server service handlers (DHCP / DNS / HTTP / AAA / FTP / Syslog)
  const addServerDhcpPool = (e: React.FormEvent) => {
    e.preventDefault();
    if (!srv) return;
    const pfx = maskToPrefixSafe(srvPoolMask);
    if (!srvPoolName.trim() || !isValidIp(srvPoolNet.trim()) || pfx === null) {
      notify(isVi ? 'Network hoặc Subnet Mask DHCP không hợp lệ.' : 'Invalid DHCP network or mask.');
      return;
    }
    const net = networkAddress(srvPoolNet.trim(), pfx);
    srv.dhcpServer.pools.set(srvPoolName.trim(), {
      name: srvPoolName.trim(),
      network: net,
      prefix: pfx,
      defaultRouter: isValidIp(srvPoolGw.trim()) ? srvPoolGw.trim() : undefined,
      dns: isValidIp(srvPoolDns.trim()) ? srvPoolDns.trim() : undefined,
      leaseDays: Math.max(1, Number(srvPoolLease) || 1),
    });
    srv.dhcpEnabled = true;
    srv.network?.converge();
    notify(
      isVi ? `Đã bật DHCP Server & lưu pool ${srvPoolName.trim()} (${net}/${pfx})` : `Saved DHCP pool ${srvPoolName.trim()} (${net}/${pfx})`,
      `dhcp pool ${srvPoolName.trim()} ${net} ${prefixToMask(pfx)} ${srvPoolGw.trim()} ${srvPoolDns.trim()}`,
    );
  };

  const addServerDhcpExcluded = (e: React.FormEvent) => {
    e.preventDefault();
    if (!srv || !isValidIp(srvExclLow.trim())) return;
    const hi = srvExclHigh.trim() && isValidIp(srvExclHigh.trim()) ? srvExclHigh.trim() : srvExclLow.trim();
    srv.dhcpServer.excluded.push([srvExclLow.trim(), hi]);
    notify(isVi ? `Đã loại trừ IP ${srvExclLow.trim()} – ${hi}` : `Excluded ${srvExclLow.trim()} – ${hi}`);
    setSrvExclLow('');
    setSrvExclHigh('');
  };

  const addAaaClient = (e: React.FormEvent) => {
    e.preventDefault();
    if (!srv || !isValidIp(aaaClientIp.trim()) || !aaaSecret.trim()) return;
    srv.aaa.clients.set(aaaClientIp.trim(), { address: aaaClientIp.trim(), key: aaaSecret.trim() });
    notify(isVi ? `Đã thêm AAA client ${aaaClientIp}` : `Added AAA client ${aaaClientIp}`, `aaa client add ${aaaClientIp} ****`);
    setAaaClientIp('');
  };

  const addAaaUser = (e: React.FormEvent) => {
    e.preventDefault();
    if (!srv || !aaaUser.trim() || !aaaPass.trim()) return;
    srv.aaa.users.set(aaaUser.trim(), { name: aaaUser.trim(), password: aaaPass.trim(), privilege: 15 });
    notify(isVi ? `Đã thêm AAA user ${aaaUser}` : `Added AAA user ${aaaUser}`, `aaa user add ${aaaUser} **** privilege 15`);
    setAaaUser('');
    setAaaPass('');
  };

  const addFtpAccount = (e: React.FormEvent) => {
    e.preventDefault();
    if (!srv || !ftpUser.trim() || !ftpPass.trim()) return;
    srv.fileUsers.set(ftpUser.trim(), ftpPass.trim());
    notify(isVi ? `Đã mở tài khoản FTP/SCP ${ftpUser}` : `Added FTP/SCP user ${ftpUser}`, `adduser ${ftpUser} ****`);
    setFtpUser('');
    setFtpPass('');
  };

  return (
    <>
      <div className="segmented-control" role="tablist" aria-label="Server Services" style={{ flexWrap: 'wrap' }}>
        {(
          [
            ['dhcp', `DHCP ${srv.dhcpEnabled ? '●' : ''}`],
            ['dns', `DNS ${srv.dnsEnabled ? '●' : ''}`],
            ['http', `HTTP ${srv.httpEnabled ? '●' : ''}`],
            ['aaa', 'AAA'],
            ['ftp', 'FTP/TFTP'],
            ['syslog', 'Syslog/SNMP'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            data-testid={`srv-svc-${id}`}
            aria-selected={srvSubTab === id}
            className={srvSubTab === id ? 'active' : ''}
            onClick={() => setSrvSubTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {srvSubTab === 'dhcp' && (
        <div className="devcfg-section">
          <div className="devcfg-section-head">
            <h3>DHCP Server (UDP/67)</h3>
            <div className="devcfg-mode-switch">
              <button
                type="button"
                data-testid="srv-dhcp-on"
                className={srv.dhcpEnabled ? 'active' : ''}
                onClick={() => {
                  srv.dhcpEnabled = true;
                  srv.network?.converge();
                  notify(isVi ? 'Đã BẬT dịch vụ DHCP Server.' : 'DHCP Server enabled.', 'dhcp on');
                }}
              >
                ON
              </button>
              <button
                type="button"
                data-testid="srv-dhcp-off"
                className={!srv.dhcpEnabled ? 'active' : ''}
                onClick={() => {
                  srv.dhcpEnabled = false;
                  notify(isVi ? 'Đã TẮT dịch vụ DHCP Server.' : 'DHCP Server disabled.', 'dhcp off');
                }}
              >
                OFF
              </button>
            </div>
          </div>

          <form onSubmit={addServerDhcpPool} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="devcfg-grid-2">
              <label className="devcfg-field">
                Pool Name
                <input type="text" data-testid="srv-dhcp-pool-name" value={srvPoolName} onChange={(e) => setSrvPoolName(e.target.value)} />
              </label>
              <label className="devcfg-field">
                Network
                <input
                  type="text"
                  data-testid="srv-dhcp-net"
                  value={srvPoolNet}
                  onChange={(e) => setSrvPoolNet(e.target.value)}
                  placeholder="192.168.10.0"
                />
              </label>
              <label className="devcfg-field">
                Subnet Mask
                <input
                  type="text"
                  data-testid="srv-dhcp-mask"
                  value={srvPoolMask}
                  onChange={(e) => setSrvPoolMask(e.target.value)}
                  placeholder="255.255.255.0"
                />
              </label>
              <label className="devcfg-field">
                Default Gateway
                <input type="text" data-testid="srv-dhcp-gw" value={srvPoolGw} onChange={(e) => setSrvPoolGw(e.target.value)} placeholder="192.168.10.1" />
              </label>
              <label className="devcfg-field">
                DNS Server
                <input
                  type="text"
                  data-testid="srv-dhcp-dns"
                  value={srvPoolDns}
                  onChange={(e) => setSrvPoolDns(e.target.value)}
                  placeholder="192.168.10.50"
                />
              </label>
              <label className="devcfg-field">
                Lease (days)
                <input type="number" value={srvPoolLease} onChange={(e) => setSrvPoolLease(e.target.value)} />
              </label>
            </div>
            <button type="submit" className="btn-primary btn-sm" data-testid="srv-dhcp-save-pool">
              {isVi ? '+ Lưu DHCP Pool' : '+ Save DHCP Pool'}
            </button>
          </form>

          <form onSubmit={addServerDhcpExcluded} style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <label className="devcfg-field" style={{ flex: 1 }}>
              Excluded Low IP
              <input type="text" value={srvExclLow} onChange={(e) => setSrvExclLow(e.target.value)} placeholder="192.168.10.1" />
            </label>
            <label className="devcfg-field" style={{ flex: 1 }}>
              Excluded High IP
              <input type="text" value={srvExclHigh} onChange={(e) => setSrvExclHigh(e.target.value)} placeholder="192.168.10.20" />
            </label>
            <button type="submit" className="btn-sm">
              + Exclude
            </button>
          </form>

          {srv.dhcpServer.pools.size > 0 && (
            <table className="academy-table">
              <thead>
                <tr>
                  <th>Pool</th>
                  <th>Subnet</th>
                  <th>Gateway / DNS</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {[...srv.dhcpServer.pools.values()].map((p) => (
                  <tr key={p.name}>
                    <td>
                      <strong>{p.name}</strong>
                    </td>
                    <td>
                      {p.network}/{p.prefix}
                    </td>
                    <td>
                      {p.defaultRouter ?? '-'} / {p.dns ?? '-'}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn-xs"
                        onClick={() => {
                          srv.dhcpServer.pools.delete(p.name);
                          notify(`Deleted DHCP pool ${p.name}`);
                        }}
                      >
                        ✕
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong className="small">
              {isVi ? 'Danh sách IP đã cấp (Leases)' : 'Active DHCP Leases'} ({srv.dhcpServer.bindings.size})
            </strong>
            {srv.dhcpServer.bindings.size > 0 && (
              <button
                type="button"
                className="btn-xs"
                onClick={() => {
                  srv.dhcpServer.bindings.clear();
                  notify(isVi ? 'Đã xóa toàn bộ DHCP leases.' : 'Cleared DHCP bindings.');
                }}
              >
                Clear Leases
              </button>
            )}
          </div>
          {srv.dhcpServer.bindings.size > 0 && (
            <table className="academy-table">
              <thead>
                <tr>
                  <th>IP Address</th>
                  <th>Client MAC</th>
                  <th>Pool</th>
                </tr>
              </thead>
              <tbody>
                {[...srv.dhcpServer.bindings.values()].map((b) => (
                  <tr key={b.address}>
                    <td>{b.address}</td>
                    <td>{b.mac}</td>
                    <td>{b.pool}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {srvSubTab === 'dns' && <DnsEditor srv={srv} isVi={isVi} notify={notify} />}
      {srvSubTab === 'http' && <SiteManager pc={srv} isVi={isVi} notify={notify} />}
      {srvSubTab === 'aaa' && (
        <div className="devcfg-section">
          <div className="devcfg-section-head">
            <h3>AAA (RADIUS 1812 / TACACS+ 49)</h3>
            <span className="muted small">
              {srv.aaa.clients.size} clients · {srv.aaa.users.size} users
            </span>
          </div>
          <form className="devcfg-grid-3" onSubmit={addAaaClient}>
            <label className="devcfg-field">
              Client IP
              <input type="text" value={aaaClientIp} onChange={(e) => setAaaClientIp(e.target.value)} placeholder="10.0.0.1" />
            </label>
            <label className="devcfg-field">
              Shared Secret
              <input type="text" value={aaaSecret} onChange={(e) => setAaaSecret(e.target.value)} />
            </label>
            <div style={{ display: 'flex', alignItems: 'flex-end' }}>
              <button type="submit" style={{ width: '100%' }}>
                + Client
              </button>
            </div>
          </form>
          <form className="devcfg-grid-3" onSubmit={addAaaUser}>
            <label className="devcfg-field">
              Username
              <input type="text" value={aaaUser} onChange={(e) => setAaaUser(e.target.value)} placeholder="netadmin" />
            </label>
            <label className="devcfg-field">
              Password
              <input type="password" value={aaaPass} onChange={(e) => setAaaPass(e.target.value)} placeholder="••••••" />
            </label>
            <div style={{ display: 'flex', alignItems: 'flex-end' }}>
              <button type="submit" style={{ width: '100%' }}>
                + User
              </button>
            </div>
          </form>
        </div>
      )}

      {srvSubTab === 'ftp' && (
        <form className="devcfg-section" onSubmit={addFtpAccount}>
          <div className="devcfg-section-head">
            <h3>FTP (21) / SCP (22) / TFTP (69)</h3>
            <span className="muted small">
              {srv.fileUsers.size} accounts · {srv.files.size} files
            </span>
          </div>
          <div className="devcfg-grid-3">
            <label className="devcfg-field">
              Username
              <input type="text" value={ftpUser} onChange={(e) => setFtpUser(e.target.value)} placeholder="backup" />
            </label>
            <label className="devcfg-field">
              Password
              <input type="password" value={ftpPass} onChange={(e) => setFtpPass(e.target.value)} />
            </label>
            <div style={{ display: 'flex', alignItems: 'flex-end' }}>
              <button type="submit" style={{ width: '100%' }}>
                + Account
              </button>
            </div>
          </div>
          {srv.transferLog.length > 0 && <pre className="devcfg-terminal-out">{srv.transferLog.slice(-10).join('\n')}</pre>}
        </form>
      )}

      {srvSubTab === 'syslog' && (
        <div className="devcfg-section">
          <div className="devcfg-section-head">
            <h3>Syslog (UDP 514), NTP & SNMP Traps</h3>
            <span className="muted small">
              DNS: {srv.queryLog.length} · Traps: {srv.trapLog.length} · Syslog: {srv.syslogLog.length}
            </span>
          </div>
          <div style={{ display: 'flex', gap: 14 }}>
            <label className="toolbar-check">
              <input
                type="checkbox"
                checked={srv.syslogEnabled}
                onChange={(e) => {
                  srv.syslogEnabled = e.target.checked;
                  notify(`Syslog ${e.target.checked ? 'ON' : 'OFF'}`);
                }}
              />
              Syslog Receiver (514)
            </label>
            <label className="toolbar-check">
              <input
                type="checkbox"
                checked={srv.ntpEnabled}
                onChange={(e) => {
                  srv.ntpEnabled = e.target.checked;
                  notify(`NTP ${e.target.checked ? 'ON' : 'OFF'}`);
                }}
              />
              NTP Time Server
            </label>
          </div>
          <pre className="devcfg-terminal-out">
            {[...srv.syslogLog.slice(-8), ...srv.trapLog.slice(-8), ...srv.queryLog.slice(-8)].join('\n') ||
              (isVi ? 'Chưa có log Syslog / SNMP / DNS.' : 'No Syslog / SNMP / DNS events yet.')}
          </pre>
        </div>
      )}
    </>
  );
}
