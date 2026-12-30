import { WebBrowser } from '../features/devices/browser/WebBrowser';
import { SiteManager } from '../features/devices/server/SiteManager';
import { maskToPrefixSafe } from '../features/devices/shared';
import { CameraPanel } from '../features/devices/camera/CameraPanel';
import { PrinterPanel } from '../features/devices/printer/PrinterPanel';
import { PhonePanel } from '../features/devices/phone/PhonePanel';
import { ServerServices } from '../features/devices/server/ServerServices';
import { NetworkCards } from '../features/devices/server/NetworkCards';
import { HostTools } from '../features/devices/pc/HostTools';
import { WirelessPanel } from '../features/devices/pc/WirelessPanel';
import { DialPanel, VpnPanel } from '../features/devices/pc/RemotePanels';
import { useEffect, useMemo, useState } from 'react';
import {
  LightweightAp,
  Pc,
  Router,
  Server,
  Switch,
  WirelessController,
  isValidIp,
  isValidIpv6,
  prefixToMask,
  type Device,
  type Shell,
} from '@ccna-sim/engine';
import { IosConfig } from '../features/config/IosConfig';
import { HostStatus } from '../features/config/Tables';
import { DeviceTerminal } from './DeviceTerminal';
import { WlcPanel } from './WlcPanel';
import { useUiPrefs } from '../i18n/locale';
import { useNetwork } from '../state/network';
import { useStudio } from '../state/studio';

export interface DeviceConfigViewProps {
  device: Device;
  shell?: Shell;
  variant?: 'modal' | 'panel';
  desktopApp?: ConfigTab;
  /** Optional physical rename callback (keeps rack/physical state synced). */
  onRename?: (nextHostname: string) => void;
  /** Notify store that live engine state changed. */
  onChanged: () => void;
}

type ConfigTab =
  | 'ip'
  | 'wifi'
  | 'vpn'
  | 'dial'
  | 'camera'
  | 'printer'
  | 'voip'
  | 'services'
  | 'ap'
  | 'wlc'
  | 'browser' | 'site'
  | 'tools'
  | 'status'
  | 'cli';

/** Routers and switches have their own window; every other device uses the panels below. */
export function DeviceConfigView(props: DeviceConfigViewProps) {
  const { device } = props;
  return device instanceof Router || device instanceof Switch ? <IosConfigView {...props} device={device} /> : <HostConfigView {...props} />;
}

function IosConfigView({ device, shell, variant = 'panel', onRename, onChanged }: DeviceConfigViewProps & { device: Router | Switch }) {
  const isVi = useUiPrefs((s) => s.locale) === 'vi';
  const [cli, setCli] = useState(false);
  return (
    <div className={variant === 'panel' ? 'devcfg-inline' : 'devcfg-modal-inner'} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {variant === 'modal' && (
        <div className="devcfg-tabs" role="tablist">
          <button type="button" role="tab" data-testid="devcfg-tab-gui" aria-selected={!cli} className={cli ? '' : 'active'} onClick={() => setCli(false)}>{isVi ? 'Cấu hình' : 'Configuration'}</button>
          <button type="button" role="tab" data-testid="devcfg-tab-cli" aria-selected={cli} className={cli ? 'active' : ''} onClick={() => setCli(true)}>CLI</button>
        </div>
      )}
      {cli ? (
        <div className="devcfg-body cli-mode"><div style={{ height: '100%', padding: 8 }}><DeviceTerminal key={`cfg-cli-${device.id}`} device={device} shell={shell} onCommand={onChanged} /></div></div>
      ) : (
        <IosConfig key={device.id} device={device} isVi={isVi} onChanged={onChanged} onRename={onRename} />
      )}
    </div>
  );
}

function HostConfigView({
  device,
  shell,
  variant = 'panel',
  desktopApp,
  onRename,
  onChanged,
}: DeviceConfigViewProps) {
  const locale = useUiPrefs((s) => s.locale);
  const isVi = locale === 'vi';
  // Subscribe to BOTH stores so any CLI command in Sandbox, Lab, or Data Center syncs GUI instantly!
  useNetwork((s) => s.version);
  useStudio((s) => s.projection.revision);

  const isCamera = device instanceof Pc && device.isCamera;
  const isPrinter = device instanceof Pc && device.isPrinter;
  const isVoip = device instanceof Pc && device.isVoip;
  const isLaptop = device instanceof Pc && device.isLaptop;
  const isServer = device instanceof Server;
  const isAp = device instanceof LightweightAp;
  const isWlc = device instanceof WirelessController;
  const isEndHost = device instanceof Pc && !isAp;

  const pc = isEndHost ? (device as Pc) : null;
  const srv = isServer ? (device as Server) : null;
  const ap = isAp ? (device as LightweightAp) : null;
  const wlc = isWlc ? (device as WirelessController) : null;

  const tabs = useMemo<{ id: ConfigTab; label: string }[]>(() => {
    const list: { id: ConfigTab; label: string }[] = [];
    if (isCamera) {
      list.push({ id: 'camera', label: 'Camera & IP' }, { id: 'tools', label: isVi ? 'Kiểm tra' : 'Tools' });
    } else if (isPrinter) {
      list.push({ id: 'printer', label: pc?.scannerOnly?(isVi?'Máy quét & IP':'Scanner & IP'):isVi ? 'Máy in & IP' : 'Printer & IP' }, { id: 'tools', label: isVi ? 'Kiểm tra' : 'Tools' });
    } else if (isVoip) {
      list.push({ id: 'voip', label: 'VoIP & IP' }, { id: 'tools', label: isVi ? 'Kiểm tra' : 'Tools' });
    } else if (isLaptop) {
      list.push({ id: 'wifi', label: 'Wi-Fi' }, { id: 'ip', label: 'IP Config' }, { id: 'tools', label: isVi ? 'Công cụ' : 'Tools' });
    } else if (isServer) {
      list.push({ id: 'services', label: isVi ? 'Dịch vụ Server' : 'Services' }, { id: 'ip', label: 'IP Config' }, { id: 'tools', label: isVi ? 'Công cụ' : 'Tools' });
    } else if (isAp) {
      list.push({ id: 'ap', label: 'IP & CAPWAP' }, { id: 'tools', label: isVi ? 'Kiểm tra' : 'Tools' });
    } else if (isWlc) {
      list.push({ id: 'wlc', label: 'WLC GUI' });
    } else {
      list.push({ id: 'ip', label: 'IP Config' }, { id: 'tools', label: isVi ? 'Công cụ' : 'Tools' });
    }
    if (isEndHost && !isPrinter && !isCamera && !isVoip) {
      list.push({id:'browser', label:'Web Browser'});
      if (!isServer) list.push({id:'site',label:'HTTP'},{id:'vpn',label:'VPN'},{id:'dial',label:'PPPoE'});
    }
    list.push({ id: 'status', label: isVi ? 'Trạng thái' : 'Status' });
    if (variant === 'modal') {
      list.push({ id: 'cli', label: 'CLI' });
    }
    return list;
  }, [isCamera, isPrinter, isVoip, isLaptop, isServer, isAp, isWlc, isVi, variant]);

  const [tab, setTab] = useState<ConfigTab>(desktopApp ?? tabs[0]!.id);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [lastCliPreview, setLastCliPreview] = useState<string>('');
  const [, setRev] = useState(0);

  // Reset active tab when switching to a different device type
  useEffect(() => {
    if (!tabs.some((t) => t.id === tab)) {
      setTab(tabs[0]!.id);
    }
  }, [device.id, tabs, tab]);

  const notify = (msg: string, cli?: string) => {
    setFeedback(msg);
    if (cli !== undefined) setLastCliPreview(cli);
    setRev((r) => r + 1);
    onChanged();
  };

  const [hostnameDraft, setHostnameDraft] = useState(device.hostname);
  useEffect(() => setHostnameDraft(device.hostname), [device, device.hostname]);

  // ---------------- Host (PC/Laptop/Camera/Server) state ----------------
  const [ipMode, setIpMode] = useState<'static' | 'dhcp'>(() => (pc?.dhcp ? 'dhcp' : 'static'));
  const [ipv4, setIpv4] = useState(() => pc?.nic.ip?.address ?? '');
  const [mask, setMask] = useState(() => (pc?.nic.ip ? prefixToMask(pc.nic.ip.prefix) : '255.255.255.0'));
  const [gateway, setGateway] = useState(() => pc?.defaultGateway ?? '');
  const [dns, setDns] = useState(() => pc?.dnsServer ?? '');
  const [v6Mode, setV6Mode] = useState<'static' | 'slaac'>(() => (pc?.nic.ipv6?.autoconfig ? 'slaac' : 'static'));
  const [ipv6Addr, setIpv6Addr] = useState('');
  const [ipv6Gw, setIpv6Gw] = useState('');





  // AP & WLC fields
  const [apMode, setApMode] = useState<'dhcp' | 'static'>(() => (ap?.dhcp ? 'dhcp' : 'static'));
  const [apIp, setApIp] = useState(() => ap?.nic.ip?.address ?? '');
  const [apMask, setApMask] = useState(() => (ap?.nic.ip ? prefixToMask(ap.nic.ip.prefix) : '255.255.255.0'));
  const [apGw, setApGw] = useState(() => ap?.defaultGateway ?? '');
  const [apWlcName, setApWlcName] = useState(() => ap?.primaryBase?.name ?? 'WLC1');
  const [apWlcIp, setApWlcIp] = useState(() => ap?.primaryBase?.address ?? '');

  const [wlcIp, setWlcIp] = useState(() => wlc?.management.ip?.address ?? '');
  const [wlcMask, setWlcMask] = useState(() => (wlc?.management.ip ? prefixToMask(wlc.management.ip.prefix) : '255.255.255.0'));
  const [wlcGw, setWlcGw] = useState(() => wlc?.defaultGateway ?? '');

  // =========================================================================
  // REAL-TIME BIDIRECTIONAL CLI -> GUI SYNC (signature-based: never clobbers typing!)
  // =========================================================================
  const hostSig = pc
    ? JSON.stringify([
        pc.id,
        pc.hostname,
        pc.dhcp,
        pc.nic.ip,
        pc.defaultGateway,
        pc.dnsServer,
        pc.nic.ipv6?.autoconfig,
        pc.nic.ipv6?.addresses[0],
        pc.gateway6,
        pc.wifi?.bss?.wlan.ssid,
        pc.cameraConfig,
        pc.printerConfig,
        pc.voipConfig,
      ])
    : '';

  useEffect(() => {
    if (!pc) return;
    setIpMode(pc.dhcp ? 'dhcp' : 'static');
    setIpv4(pc.nic.ip?.address ?? '');
    setMask(pc.nic.ip ? prefixToMask(pc.nic.ip.prefix) : '255.255.255.0');
    setGateway(pc.defaultGateway ?? '');
    setDns(pc.dnsServer ?? '');
    setV6Mode(pc.nic.ipv6?.autoconfig ? 'slaac' : 'static');
    const g = pc.nic.ipv6?.addresses[0];
    setIpv6Addr(g ? `${g.address}/${g.prefix}` : '');
    setIpv6Gw(pc.gateway6 ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostSig]);

  const apWlcSig = ap
    ? JSON.stringify([ap.id, ap.hostname, ap.dhcp, ap.nic.ip, ap.defaultGateway, ap.primaryBase])
    : wlc
      ? JSON.stringify([wlc.id, wlc.hostname, wlc.management.ip, wlc.defaultGateway])
      : '';

  useEffect(() => {
    if (ap) {
      setApMode(ap.dhcp ? 'dhcp' : 'static');
      setApIp(ap.nic.ip?.address ?? '');
      setApMask(ap.nic.ip ? prefixToMask(ap.nic.ip.prefix) : '255.255.255.0');
      setApGw(ap.defaultGateway ?? '');
      setApWlcName(ap.primaryBase?.name ?? 'WLC1');
      setApWlcIp(ap.primaryBase?.address ?? '');
    } else if (wlc) {
      setWlcIp(wlc.management.ip?.address ?? '');
      setWlcMask(wlc.management.ip ? prefixToMask(wlc.management.ip.prefix) : '255.255.255.0');
      setWlcGw(wlc.defaultGateway ?? '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apWlcSig]);

  // =========================================================================
  // HANDLERS — EVERY GUI ACTION RUNS REAL ENGINE COMMANDS!
  // =========================================================================

  const applyHostname = () => {
    const next = hostnameDraft.trim();
    if (!next || next === device.hostname) return;
    if (onRename) {
      onRename(next);
    } else {
      device.hostname = next;
    }
    notify(isVi ? `Đã đổi tên thành ${next}` : `Renamed to ${next}`, `hostname ${next}`);
  };

  const applyHostIp = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pc) return;
    if (ipMode === 'dhcp') {
      pc.renew();
      pc.network?.run();
      pc.network?.converge();
      notify(
        pc.dhcpState === 'bound'
          ? isVi
            ? `Đã nhận IP từ DHCP: ${pc.nic.ip?.address}`
            : `DHCP lease acquired: ${pc.nic.ip?.address}`
          : isVi
            ? 'Không tìm thấy DHCP Server (APIPA 169.254.x.x).'
            : 'No DHCP server responded (APIPA fallback).',
        'ipconfig /renew',
      );
      return;
    }
    const cleanIp = ipv4.trim();
    const prefix = maskToPrefixSafe(mask);
    const cleanGw = gateway.trim();
    const cleanDns = dns.trim();
    if (!isValidIp(cleanIp)) {
      setFeedback(isVi ? 'Địa chỉ IPv4 không hợp lệ.' : 'Invalid IPv4 address.');
      return;
    }
    if (prefix === null) {
      setFeedback(isVi ? 'Subnet Mask không hợp lệ (VD: 255.255.255.0 hoặc /24).' : 'Invalid subnet mask.');
      return;
    }
    if (cleanGw && !isValidIp(cleanGw)) {
      setFeedback(isVi ? 'Default Gateway không hợp lệ.' : 'Invalid default gateway.');
      return;
    }
    if (cleanDns && !isValidIp(cleanDns)) {
      setFeedback(isVi ? 'DNS Server không hợp lệ.' : 'Invalid DNS server.');
      return;
    }
    pc.configure(cleanIp, prefix, cleanGw || undefined);
    pc.dnsServer = cleanDns || undefined;
    pc.network?.converge();
    notify(
      isVi ? `Đã áp dụng IP ${cleanIp}/${prefix}` : `Applied IP ${cleanIp}/${prefix}`,
      `ipconfig ${cleanIp} ${prefixToMask(prefix)}${cleanGw ? ` ${cleanGw}` : ''}${cleanDns ? ` ${cleanDns}` : ''}`,
    );
  };

  const applyHostIpv6 = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pc) return;
    if (v6Mode === 'slaac') {
      pc.autoconfigureIpv6();
      pc.network?.run();
      pc.network?.converge();
      const first = pc.ipv6.globals(pc.nic)[0];
      notify(
        first
          ? isVi
            ? `Đã nhận IPv6 (${first.dhcp ? 'DHCPv6' : 'SLAAC'}): ${first.address}/${first.prefix}`
            : `IPv6 received (${first.dhcp ? 'DHCPv6' : 'SLAAC'}): ${first.address}/${first.prefix}`
          : isVi
            ? 'Chưa nhận được Router Advertisement (SLAAC).'
            : 'No Router Advertisement received.',
        'ipv6config autoconfig',
      );
      return;
    }
    const [addrPart = '', prefixPart = '64'] = ipv6Addr.trim().split('/');
    const pfx = Number(prefixPart);
    if (!isValidIpv6(addrPart) || !Number.isInteger(pfx) || pfx < 1 || pfx > 128) {
      setFeedback(isVi ? 'IPv6 không hợp lệ (VD: 2001:db8:1::10/64).' : 'Invalid IPv6 address/prefix.');
      return;
    }
    if (ipv6Gw.trim() && !isValidIpv6(ipv6Gw.trim())) {
      setFeedback(isVi ? 'IPv6 Gateway không hợp lệ.' : 'Invalid IPv6 gateway.');
      return;
    }
    pc.configureIpv6(addrPart, pfx, ipv6Gw.trim() || undefined);
    pc.network?.converge();
    notify(
      isVi ? `Đã cấu hình IPv6 ${addrPart}/${pfx}` : `Applied IPv6 ${addrPart}/${pfx}`,
      `ipv6config ${addrPart}/${pfx}${ipv6Gw.trim() ? ` ${ipv6Gw.trim()}` : ''}`,
    );
  };


  const ipForm = pc && (
    <form className="devcfg-section" onSubmit={applyHostIp}>
      <div className="devcfg-section-head">
        <h3>IPv4</h3>
        <div className="devcfg-mode-switch">
          <button type="button" data-testid="cfg-ip-static" className={ipMode === 'static' ? 'active' : ''} onClick={() => setIpMode('static')}>
            {isVi?'IP tĩnh':'Static'}
          </button>
          <button type="button" data-testid="cfg-ip-dhcp" className={ipMode === 'dhcp' ? 'active' : ''} onClick={() => setIpMode('dhcp')}>
            DHCP
          </button>
        </div>
      </div>
      <div className="devcfg-grid-2">
        <label className="devcfg-field">
          {isVi ? 'Địa chỉ IP' : 'IPv4 Address'}
          <input type="text" data-testid="gui-ipv4-input" value={ipv4} disabled={ipMode === 'dhcp'} onChange={(e) => setIpv4(e.target.value)} placeholder="192.168.10.10" />
        </label>
        <label className="devcfg-field">
          {isVi ? 'Mặt nạ mạng' : 'Subnet Mask'}
          <input type="text" data-testid="gui-mask-input" value={mask} disabled={ipMode === 'dhcp'} onChange={(e) => setMask(e.target.value)} placeholder="255.255.255.0" />
        </label>
        <label className="devcfg-field">
          {isVi ? 'Cổng mặc định' : 'Default Gateway'}
          <input type="text" data-testid="gui-gateway-input" value={gateway} disabled={ipMode === 'dhcp'} onChange={(e) => setGateway(e.target.value)} placeholder="192.168.10.1" />
        </label>
        <label className="devcfg-field">
          {isVi ? 'Máy chủ DNS' : 'DNS Server'}
          <input type="text" data-testid="gui-dns-input" value={dns} disabled={ipMode === 'dhcp'} onChange={(e) => setDns(e.target.value)} placeholder="8.8.8.8" />
        </label>
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <button type="submit" className="btn-primary" data-testid="gui-apply-ip-btn">
          {ipMode === 'dhcp' ? (isVi ? 'Xin IP từ DHCP' : 'Renew DHCP') : isVi ? 'Áp dụng IPv4' : 'Apply IPv4'}
        </button>
        {pc.dhcp && (
          <span className="muted small">
            DHCP: <strong>{pc.dhcpState}</strong>
          </span>
        )}
      </div>
    </form>
  );
  const identity = (
    <div className="devcfg-section">
      <div className="devcfg-section-head">
        <h3>{isVi ? 'Định danh thiết bị' : 'Device Identity'}</h3>
        <span className="muted small">MAC: {pc?.nic.mac ?? ap?.nic.mac ?? wlc?.interfaces[0]?.mac}</span>
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <input
          type="text"
          data-testid="cfg-hostname-input"
          value={hostnameDraft}
          onChange={(e) => setHostnameDraft(e.target.value)}
          style={{ flex: 1 }}
        />
        <button type="button" data-testid="cfg-hostname-apply" onClick={applyHostname}>
          {isVi ? 'Đổi tên' : 'Rename'}
        </button>
      </div>
    </div>
  );

  // AP & WLC handlers
  const applyApConfig = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ap) return;
    if((apWlcIp.trim()&&!isValidIp(apWlcIp.trim()))||(apMode==='static'&&apGw.trim()&&!isValidIp(apGw.trim()))){
      setFeedback(isVi?'Kiểm tra IP của WLC hoặc gateway.':'Check WLC or gateway address.');
      return;
    }
    if (apMode === 'dhcp') {
      ap.useDhcp();
    } else {
      const pfx = maskToPrefixSafe(apMask);
      if (!isValidIp(apIp.trim()) || pfx === null) {
        setFeedback(isVi ? 'IP hoặc Mask của AP không hợp lệ.' : 'Invalid AP IP/mask.');
        return;
      }
      ap.setStaticIp(apIp.trim(), pfx, isValidIp(apGw.trim()) ? apGw.trim() : undefined);
    }
    ap.primaryBase=undefined;
    if (apWlcIp.trim() && isValidIp(apWlcIp.trim())) {
      ap.primaryBase = { name: apWlcName.trim() || 'WLC1', address: apWlcIp.trim() };
    }
    ap.network?.converge();
    notify(
      isVi ? 'Đã cập nhật cấu hình Access Point.' : 'Updated Access Point configuration.',
      apMode === 'dhcp' ? 'clear capwap ap ip address' : `capwap ap ip address ${apIp.trim()} ${apMask}`,
    );
  };

  const applyWlcMgmt = (e: React.FormEvent) => {
    e.preventDefault();
    if (!wlc) return;
    const pfx = maskToPrefixSafe(wlcMask);
    if (!isValidIp(wlcIp.trim()) || pfx === null || !isValidIp(wlcGw.trim())) {
      setFeedback(isVi ? 'Nhập IP, Mask và Gateway hợp lệ cho WLC.' : 'Invalid WLC management IP/mask/gateway.');
      return;
    }
    wlc.setInterfaceAddress('management', wlcIp.trim(), pfx, wlcGw.trim());
    wlc.network?.converge();
    notify(
      isVi ? `Đã cập nhật WLC Management IP ${wlcIp.trim()}` : `Updated WLC management IP ${wlcIp.trim()}`,
      `config interface address management ${wlcIp.trim()} ${prefixToMask(pfx)} ${wlcGw.trim()}`,
    );
  };

  return (
    <div className={variant === 'panel' ? 'devcfg-inline' : 'devcfg-modal-inner'} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {/* Clean Tab Bar */}
      {!desktopApp && <div className="devcfg-tabs" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            data-testid={`devcfg-tab-${t.id}`}
            aria-selected={tab === t.id}
            className={tab === t.id ? 'active' : ''}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>}

      {/* Body */}
      <div className={`devcfg-body${tab === 'cli' ? ' cli-mode' : ''}`}>
        {feedback && tab !== 'cli' && (
          <div className="devcfg-feedback" role="status" data-testid="devcfg-feedback">
            {feedback}
          </div>
        )}

        {/* ==================== CAMERA & IP TAB ==================== */}
        {tab === 'camera' && pc && <CameraPanel key={pc.id} pc={pc} isVi={isVi} notify={notify} live={variant === 'modal'} onChanged={onChanged} ipForm={<>{identity}{ipForm}</>} />}

        {/* ==================== LAPTOP WI-FI TAB ==================== */}
        {tab === 'vpn' && pc && <VpnPanel key={pc.id} pc={pc} isVi={isVi} notify={notify} />}
        {tab === 'dial' && pc && <DialPanel key={pc.id} pc={pc} isVi={isVi} notify={notify} />}
        {tab === 'wifi' && pc && <WirelessPanel key={pc.id} pc={pc} isVi={isVi} notify={notify} />}

        {/* ==================== HOST IP CONFIG TAB (PC / Laptop / Server) ==================== */}
        {tab === 'ip' && pc && (
          <>
            {identity}

            {ipForm}
            {srv && <NetworkCards key={`${srv.id}:${srv.cards.length}`} srv={srv} isVi={isVi} notify={notify} />}

            <form className="devcfg-section" onSubmit={applyHostIpv6}>
              <div className="devcfg-section-head">
                <h3>IPv6</h3>
                <div className="devcfg-mode-switch">
                  <button type="button" className={v6Mode === 'static' ? 'active' : ''} onClick={() => setV6Mode('static')}>
                    Static
                  </button>
                  <button type="button" className={v6Mode === 'slaac' ? 'active' : ''} onClick={() => setV6Mode('slaac')}>
                    SLAAC
                  </button>
                </div>
              </div>
              <div className="devcfg-grid-2">
                <label className="devcfg-field">
                  IPv6 Address / Prefix
                  <input type="text" value={ipv6Addr} disabled={v6Mode === 'slaac'} onChange={(e) => setIpv6Addr(e.target.value)} placeholder="2001:db8:1::10/64" />
                </label>
                <label className="devcfg-field">
                  IPv6 Default Gateway
                  <input type="text" value={ipv6Gw} disabled={v6Mode === 'slaac'} onChange={(e) => setIpv6Gw(e.target.value)} placeholder="2001:db8:1::1" />
                </label>
              </div>
              <div>
                <button type="submit" className="btn-primary">
                  {v6Mode === 'slaac' ? 'Auto Config (SLAAC / DHCPv6)' : isVi ? 'Áp dụng IPv6' : 'Apply IPv6'}
                </button>
              </div>
            </form>
          </>
        )}

        {/* ==================== PRINTER & IP TAB ==================== */}
        {tab === 'printer' && pc && <PrinterPanel key={pc.id} pc={pc} isVi={isVi} notify={notify} ipForm={<>{identity}{ipForm}</>} />}

        {/* ==================== VOIP IP PHONE TAB ==================== */}
        {tab === 'voip' && pc && (
          <>
            <PhonePanel key={pc.id} pc={pc} isVi={isVi} notify={notify} />
            {identity}
            {ipForm}
          </>
        )}

        {/* ==================== SERVER SERVICES SUITE (Packet Tracer Style) ==================== */}
        {tab === 'services' && srv && <ServerServices key={srv.id} srv={srv} isVi={isVi} notify={notify} />}

        {/* ==================== HOST TOOLS TAB ==================== */}
        {tab === 'browser' && pc && <WebBrowser key={pc.id} pc={pc} isVi={isVi} notify={notify}/>}
        {tab === 'site' && pc && <SiteManager key={pc.id} pc={pc} isVi={isVi} notify={notify}/>}
        {tab === 'status' && <HostStatus key={device.id} device={device} isVi={isVi} />}
        {tab === 'tools' && pc && <HostTools key={pc.id} pc={pc} isVi={isVi} notify={notify} />}

        {/* ==================== AP CAPWAP TAB ==================== */}
        {tab === 'tools' && ap && <HostTools key={ap.id} pc={ap} isVi={isVi} notify={notify} />}
        {tab === 'ap' && ap && identity}
        {tab === 'ap' && ap && (
          <form className="devcfg-section" onSubmit={applyApConfig}>
            <div className="devcfg-section-head">
              <h3>{ap.hostname} · CAPWAP</h3>
              <span className="muted small">
                {!ap.nic.isUp?'NO LINK':ap.controller ? `Joined: ${ap.controller.name} (${ap.controller.address})` : 'Searching for WLC'}
              </span>
            </div>
            <div className="office-status">
              <strong>{ap.wlans.map(w=>w.ssid).join(' · ')||'—'}</strong>
              <span>2.4 GHz · CH {ap.channels[0]} &nbsp; / &nbsp; 5 GHz · CH {ap.channels[1]}</span>
              <small>{ap.stations.size} {isVi?'thiết bị':'stations'} · {ap.nic.mac}</small>
              {Array.from(ap.stations).map(([mac,s])=><span key={mac}>{s.peer.device.hostname} · {mac} · {s.radio.name}</span>)}
            </div>
            <div className="devcfg-mode-switch">
              <button type="button" className={apMode === 'dhcp' ? 'active' : ''} onClick={() => setApMode('dhcp')}>
                DHCP
              </button>
              <button type="button" className={apMode === 'static' ? 'active' : ''} onClick={() => setApMode('static')}>
                Static IP
              </button>
            </div>
            <div className="devcfg-grid-2">
              <label className="devcfg-field">
                AP IPv4
                <input type="text" value={apIp} disabled={apMode === 'dhcp'} onChange={(e) => setApIp(e.target.value)} />
              </label>
              <label className="devcfg-field">
                Mask
                <input type="text" value={apMask} disabled={apMode === 'dhcp'} onChange={(e) => setApMask(e.target.value)} />
              </label>
              <label className="devcfg-field">
                Gateway
                <input type="text" value={apGw} disabled={apMode === 'dhcp'} onChange={(e) => setApGw(e.target.value)} />
              </label>
              <label className="devcfg-field">
                Primary WLC IP
                <input type="text" value={apWlcIp} onChange={(e) => setApWlcIp(e.target.value)} placeholder="192.168.10.5" />
              </label>
            </div>
            <label className="devcfg-field">
              Primary WLC Name
              <input type="text" maxLength={64} value={apWlcName} onChange={(e) => setApWlcName(e.target.value)} />
            </label>
            <div>
              <button type="submit" className="btn-primary">
                {isVi ? 'Lưu cấu hình AP' : 'Save AP Config'}
              </button>
            </div>
          </form>
        )}

        {/* ==================== WLC GUI TAB ==================== */}
        {tab === 'wlc' && wlc && (
          <>
            {identity}
            <form className="devcfg-section" onSubmit={applyWlcMgmt}>
              <h3>WLC Management Interface</h3>
              <div className="devcfg-grid-3">
                <label className="devcfg-field">
                  Management IP
                  <input type="text" value={wlcIp} onChange={(e) => setWlcIp(e.target.value)} />
                </label>
                <label className="devcfg-field">
                  Mask
                  <input type="text" value={wlcMask} onChange={(e) => setWlcMask(e.target.value)} />
                </label>
                <label className="devcfg-field">
                  Gateway
                  <input type="text" value={wlcGw} onChange={(e) => setWlcGw(e.target.value)} />
                </label>
              </div>
              <div>
                <button type="submit" className="btn-primary btn-sm">
                  {isVi ? 'Lưu IP quản trị WLC' : 'Apply Management IP'}
                </button>
              </div>
            </form>
            <div className="devcfg-section" style={{ padding: 0, overflow: 'hidden' }}>
              <WlcPanel wlc={wlc} />
            </div>
          </>
        )}

        {/* ==================== EMBEDDED CLI TAB (modal only) ==================== */}
        {tab === 'cli' && (
          <div style={{ height: '100%', padding: 8 }}>
            <DeviceTerminal key={`cfg-cli-${device.id}`} device={device} shell={shell} onCommand={onChanged} />
          </div>
        )}
      </div>

      {/* Live CLI Command Sync Footer */}
      {!desktopApp && tab !== 'cli' && (
        <div className="devcfg-cli-strip">
          <code data-testid="devcfg-cli-preview">
            {lastCliPreview ? `CLI: ${lastCliPreview}` : isVi ? 'Đồng bộ với CLI' : 'Synced with CLI'}
          </code>
          {variant === 'modal' && (
            <button type="button" className="btn-xs" onClick={() => setTab('cli')}>
              {isVi ? 'Mở CLI' : 'Open CLI'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
