import { useState } from 'react';
import { type HostProps } from '../shared';

export function WirelessPanel({ pc, isVi, notify }: HostProps) {
  // Laptop Wi-Fi state
  const [scannedSsids, setScannedSsids] = useState<{ ssid: string; security: string; apName: string; channel: number }[]>([]);
  const [wifiSsid, setWifiSsid] = useState(() => pc?.wifi?.bss?.wlan.ssid ?? '');
  const [wifiKey, setWifiKey] = useState('');
  const [wifiUser, setWifiUser] = useState('');
  const [wifiPass, setWifiPass] = useState('');
  const [wifiAuthMode, setWifiAuthMode] = useState<'psk' | 'enterprise' | 'open'>(() => {
    const security = pc.wifi?.bss?.wlan.security;
    return security === 'open' ? 'open' : security === 'wpa2-enterprise' ? 'enterprise' : 'psk';
  });

  const scanWifi = () => {
    if (!pc?.wifi) return;
    const found = pc.wifi.scanAll().map((b) => ({
      // A hidden network is seen, but not by name: that has to be typed.
      ssid: b.wlan.hidden ? '' : b.wlan.ssid,
      security: b.wlan.security,
      apName: b.apName,
      channel: b.channel,
    }));
    setScannedSsids(found);
    notify(
      found.length > 0
        ? isVi
          ? `Quét thấy ${found.length} mạng Wi-Fi.`
          : `Found ${found.length} wireless network(s).`
        : isVi
          ? 'Chưa có AP nào đang phát sóng WLAN.'
          : 'No active AP beacons detected.',
      'netsh wlan show networks',
    );
  };

  const connectWifi = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pc?.wifi || !wifiSsid.trim()) return;
    const ssid = wifiSsid.trim();
    pc.wifi.connect({
      ssid,
      key: wifiAuthMode === 'psk' ? wifiKey : undefined,
      username: wifiAuthMode === 'enterprise' ? wifiUser : undefined,
      password: wifiAuthMode === 'enterprise' ? wifiPass : undefined,
    });
    pc.network?.run();
    pc.network?.converge();
    if (pc.wifi.connected) {
      if(pc.dhcp)pc.renew();
      notify(
        isVi ? `Đã kết nối Wi-Fi "${ssid}"!` : `Connected to "${ssid}"!`,
        `netsh wlan connect ssid=${ssid}${wifiAuthMode === 'psk' ? ' key=****' : ''}`,
      );
    } else {
      const reason = pc.wifi.reason ?? (isVi ? 'AP không phản hồi.' : 'AP did not answer.');
      if (pc.wifi.state !== 'disconnected') pc.wifi.disconnect();
      notify(isVi ? `Kết nối thất bại: ${reason}` : `Connection failed: ${reason}`);
    }
  };

  const disconnectWifi = () => {
    if (!pc?.wifi) return;
    pc.wifi.leave();
    pc.network?.run();
    notify(isVi ? 'Đã ngắt kết nối Wi-Fi.' : 'Disconnected from Wi-Fi.', 'netsh wlan disconnect');
  };

  if (!pc.wifi) return null;
  const wifi = pc.wifi;
  const signal = (ch: number) => (ch <= 14 ? '2.4' : '5') + ' GHz · Ch ' + ch + ' · RSSI ≈ ' + wifi.signal(ch) + ' dBm';
  const forget = () => {
    wifi.disconnect();
    setWifiKey('');
    setWifiUser('');
    setWifiPass('');
    setWifiSsid('');
    pc.network?.run();
    notify(isVi ? 'Đã quên mạng' : 'Network forgotten');
  };
  return (
    <>
      <div className="devcfg-section">
        <div className="devcfg-section-head">
          <h3>{isVi ? 'Trạng thái Wi-Fi (802.11)' : 'Wireless Status (802.11)'}</h3>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" onClick={scanWifi} data-testid="wifi-scan-btn">
              {isVi ? 'Quét sóng Wi-Fi' : 'Scan Networks'}
            </button>
            {pc.wifi.connected && (
              <button type="button" onClick={disconnectWifi}>
                {isVi ? 'Ngắt kết nối' : 'Disconnect'}
              </button>
            )}
            {wifi.saved && (
              <button
                onClick={() => {
                  wifi.connect(wifi.saved!);
                  pc.network?.converge();
                  if(wifi.connected&&pc.dhcp)pc.renew();
                  notify(wifi.state);
                }}
              >
                {isVi ? 'Kết nối lại' : 'Reconnect'}
              </button>
            )}
            {(wifi.profile || wifi.saved) && <button onClick={forget}>{isVi ? 'Quên mạng' : 'Forget'}</button>}
          </div>
        </div>
        <label className="devcfg-field">
          {isVi ? 'Khoảng cách giả định đến AP (m)' : 'Assumed AP distance (m)'}
          <input
            type="number"
            min={1}
            max={1000}
            defaultValue={wifi.distanceMeters}
            onChange={(e) => {
              const m = e.target.valueAsNumber;
              if (m >= 1 && m <= 1000) {
                wifi.distanceMeters = m;
                notify('RSSI · ' + m + ' m');
              }
            }}
          />
        </label>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 'var(--fs-sm)' }}>
          <span>
            {isVi ? 'Trạng thái:' : 'State:'} <strong>{pc.wifi.connected ? `Connected (${pc.wifi.bss?.wlan.ssid})` : 'Disconnected'}</strong>
          </span>
          {pc.wifi.bss && (
            <span>
              AP: <strong>{pc.wifi.bss.apName}</strong> · {signal(pc.wifi.bss.channel)} · {pc.wifi.bss.wlan.security}
            </span>
          )}
        </div>

        {scannedSsids.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {scannedSsids.map((n, idx) => (
              <button
                key={`${n.ssid}-${idx}`}
                type="button"
                data-testid="wifi-network"
                style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
                onClick={() => {
                  setWifiSsid(n.ssid);
                  setWifiAuthMode(n.security === 'open' ? 'open' : n.security === 'wpa2-enterprise' ? 'enterprise' : 'psk');
                }}
              >
                <strong>{n.ssid || (isVi ? 'Mạng ẩn' : 'Hidden network')}</strong>
                <span className="muted small">
                  {n.apName} · {signal(n.channel)} · {n.security}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      <form className="devcfg-section" onSubmit={connectWifi}>
        <h3>{isVi ? 'Kết nối mạng không dây' : 'Connect to Wireless Network'}</h3>
        <div className="devcfg-grid-2">
          <label className="devcfg-field">
            SSID
            <input type="text" data-testid="wifi-ssid-input" value={wifiSsid} onChange={(e) => setWifiSsid(e.target.value)} placeholder="Corp-WiFi" />
          </label>
          <label className="devcfg-field">
            {isVi ? 'Bảo mật' : 'Security'}
            <select value={wifiAuthMode} onChange={(e) => setWifiAuthMode(e.target.value as 'psk' | 'enterprise' | 'open')}>
              <option value="psk">WPA2 / WPA3 Personal (PSK)</option>
              <option value="enterprise">WPA2 Enterprise (802.1X)</option>
              <option value="open">Open (No Password)</option>
            </select>
          </label>
        </div>
        {wifiAuthMode === 'psk' && (
          <label className="devcfg-field">
            Pre-Shared Key (Password)
            <input type="password" data-testid="cfg-wifi-key" value={wifiKey} onChange={(e) => setWifiKey(e.target.value)} placeholder="••••••••" />
          </label>
        )}
        {wifiAuthMode === 'enterprise' && (
          <div className="devcfg-grid-2">
            <label className="devcfg-field">
              802.1X Username
              <input type="text" value={wifiUser} onChange={(e) => setWifiUser(e.target.value)} />
            </label>
            <label className="devcfg-field">
              802.1X Password
              <input type="password" value={wifiPass} onChange={(e) => setWifiPass(e.target.value)} />
            </label>
          </div>
        )}
        <div>
          <button type="submit" className="btn-primary" data-testid="cfg-wifi-connect">
            {isVi ? 'Kết nối Wi-Fi' : 'Connect'}
          </button>
        </div>
      </form>
    </>
  );
}
