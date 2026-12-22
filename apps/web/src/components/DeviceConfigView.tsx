import { WebBrowser } from '../features/devices/browser/WebBrowser';
import { SiteManager } from '../features/devices/server/SiteManager';
import { maskToPrefixSafe } from '../features/devices/shared';
import { CameraPanel } from '../features/devices/camera/CameraPanel';
import { PrinterPanel } from '../features/devices/printer/PrinterPanel';
import { PhonePanel } from '../features/devices/phone/PhonePanel';
import { ServerServices } from '../features/devices/server/ServerServices';
import { HostTools } from '../features/devices/pc/HostTools';
import { WirelessPanel } from '../features/devices/pc/WirelessPanel';
import { useEffect, useMemo, useState } from 'react';
import {
  CliSession,
  IosDevice,
  LightweightAp,
  Pc,
  Router,
  Server,
  Switch,
  WirelessController,
  isValidIp,
  isValidIpv6,
  prefixToMask,
  runningConfig,
  shortName,
  type ChannelMode,
  type Device,
  type Interface,
  type Shell,
  type ViolationMode,
} from '@ccna-sim/engine';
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
  | 'camera'
  | 'printer'
  | 'voip'
  | 'services'
  | 'interfaces'
  | 'routing'
  | 'natacl'
  | 'ports'
  | 'vlans'
  | 'stp'
  | 'ap'
  | 'wlc'
  | 'browser' | 'site'
  | 'tools'
  | 'config'
  | 'cli';

function runIosCommands(dev: IosDevice, cmds: string[]): string[] {
  const cli = new CliSession(dev, { loggedIn: true, internal: true });
  cli.execute('enable');
  const errors: string[] = [];
  for (const line of cmds) {
    const out = cli.execute(line);
    if (out && out.includes('%') && !out.startsWith('% The key modulus') && !out.startsWith('% Generating') && !out.startsWith('%Warning')) {
      errors.push(out);
    }
  }
  dev.network?.converge();
  return errors;
}

const STP_PRIORITIES = Array.from({ length: 16 }, (_, k) => k * 4096);

export function DeviceConfigView({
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
  const netVersion = useNetwork((s) => s.version);
  const studioRev = useStudio((s) => s.projection.revision);

  const isCamera = device instanceof Pc && device.isCamera;
  const isPrinter = device instanceof Pc && device.isPrinter;
  const isVoip = device instanceof Pc && device.isVoip;
  const isLaptop = device instanceof Pc && Boolean(device.wifi);
  const isServer = device instanceof Server;
  const isAp = device instanceof LightweightAp;
  const isWlc = device instanceof WirelessController;
  const isRouter = device instanceof Router;
  const isSwitch = device instanceof Switch;
  const isEndHost = device instanceof Pc && !isAp;
  const isIos = device instanceof IosDevice;

  const pc = isEndHost ? (device as Pc) : null;
  const srv = isServer ? (device as Server) : null;
  const router = isRouter ? (device as Router) : null;
  const sw = isSwitch ? (device as Switch) : null;
  const ap = isAp ? (device as LightweightAp) : null;
  const wlc = isWlc ? (device as WirelessController) : null;
  const ios = isIos ? (device as IosDevice) : null;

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
      list.push({ id: 'ap', label: 'IP & CAPWAP' });
    } else if (isWlc) {
      list.push({ id: 'wlc', label: 'WLC GUI' });
    } else if (isRouter) {
      list.push(
        { id: 'interfaces', label: isVi ? 'Cổng & IP' : 'Interfaces' },
        { id: 'routing', label: isVi ? 'Định tuyến & DHCP' : 'Routing & DHCP' },
        { id: 'natacl', label: 'NAT & ACL' },
        { id: 'config', label: isVi ? 'Hệ thống' : 'System' },
      );
    } else if (isSwitch) {
      list.push(
        { id: 'ports', label: isVi ? 'Cổng' : 'Ports' },
        { id: 'vlans', label: 'VLAN & L3' },
        { id: 'stp', label: isVi ? 'STP & Bảo mật' : 'STP & Sec' },
        { id: 'config', label: isVi ? 'Hệ thống' : 'System' },
      );
    } else {
      list.push({ id: 'ip', label: 'IP Config' }, { id: 'tools', label: isVi ? 'Công cụ' : 'Tools' });
    }
    if (isEndHost && !isPrinter && !isCamera && !isVoip) {
      list.push({id:'browser', label:'Web Browser'});
      if (!isServer) list.push({id:'site',label:'HTTP'});
    }
    if (variant === 'modal') {
      list.push({ id: 'cli', label: 'CLI' });
    }
    return list;
  }, [isCamera, isPrinter, isVoip, isLaptop, isServer, isAp, isWlc, isRouter, isSwitch, isVi, variant]);

  const [tab, setTab] = useState<ConfigTab>(desktopApp ?? tabs[0]!.id);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [lastCliPreview, setLastCliPreview] = useState<string>('');
  const [rev, setRev] = useState(0);

  // Reset active tab when switching to a different device type
  useEffect(() => {
    if (!tabs.some((t) => t.id === tab)) {
      setTab(tabs[0]!.id);
    }
  }, [device.id, tabs, tab]);

  // Ports can be added only to devices on the 2D canvas; in the rack studio the chassis model owns them.
  const canAddPorts = useNetwork.getState().topology.devices.get(device.id) === device;

  const notify = (msg: string, cli?: string) => {
    setFeedback(msg);
    if (cli !== undefined) setLastCliPreview(cli);
    setRev((r) => r + 1);
    onChanged();
  };

  // ---------------- Shared Hostname & Management state ----------------
  const [hostnameDraft, setHostnameDraft] = useState(device.hostname);
  const [domainDraft, setDomainDraft] = useState(() => ios?.mgmt.domainName ?? '');
  const [enableSecretDraft, setEnableSecretDraft] = useState('');
  const [localUserName, setLocalUserName] = useState('admin');
  const [localUserPriv, setLocalUserPriv] = useState('15');
  const [localUserPass, setLocalUserPass] = useState('');
  const [vtyTransport, setVtyTransport] = useState<'ssh' | 'telnet' | 'all' | 'none'>('all');
  const [vtyLogin, setVtyLogin] = useState<'local' | 'line' | 'none'>('none');

  // ---------------- Host (PC/Laptop/Camera/Server) state ----------------
  const [ipMode, setIpMode] = useState<'static' | 'dhcp'>(() => (pc?.dhcp ? 'dhcp' : 'static'));
  const [ipv4, setIpv4] = useState(() => pc?.nic.ip?.address ?? '');
  const [mask, setMask] = useState(() => (pc?.nic.ip ? prefixToMask(pc.nic.ip.prefix) : '255.255.255.0'));
  const [gateway, setGateway] = useState(() => pc?.defaultGateway ?? '');
  const [dns, setDns] = useState(() => pc?.dnsServer ?? '');
  const [v6Mode, setV6Mode] = useState<'static' | 'slaac'>(() => (pc?.nic.ipv6?.autoconfig ? 'slaac' : 'static'));
  const [ipv6Addr, setIpv6Addr] = useState('');
  const [ipv6Gw, setIpv6Gw] = useState('');





  // ---------------- Router / Switch Interface selection ----------------
  const [selectedIfName, setSelectedIfName] = useState<string>(() => device.interfaces[0]?.name ?? '');
  useEffect(() => {
    setSelectedIfName(device.interfaces[0]?.name ?? '');
    setFeedback(null);
  }, [device.id]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const activeIface: Interface | undefined = useMemo(
    () => device.interfaces.find((i) => i.name === selectedIfName) ?? device.interfaces[0],
    [device, selectedIfName, netVersion, studioRev, rev],
  );

  // Router interface fields
  const [ifAdminUp, setIfAdminUp] = useState(true);
  const [ifIp, setIfIp] = useState('');
  const [ifMask, setIfMask] = useState('255.255.255.0');
  const [ifIpv6, setIfIpv6] = useState('');
  const [ifDesc, setIfDesc] = useState('');
  const [ifNat, setIfNat] = useState<'' | 'inside' | 'outside'>('');
  const [ifDhcp, setIfDhcp] = useState(false);
  const [ifAclIn, setIfAclIn] = useState('');
  const [ifAclOut, setIfAclOut] = useState('');
  const [ifHelper, setIfHelper] = useState('');
  const [hsrpGroup, setHsrpGroup] = useState('10');
  const [hsrpVip, setHsrpVip] = useState('');
  const [hsrpPrio, setHsrpPrio] = useState('100');
  const [hsrpPreempt, setHsrpPreempt] = useState(true);

  // Router sub-if, loopback, static routes, DHCP, OSPF, ACL, NAT forms
  const [subParent, setSubParent] = useState('GigabitEthernet0/0');
  const [subVlan, setSubVlan] = useState('10');
  const [subIp, setSubIp] = useState('');
  const [subMask, setSubMask] = useState('255.255.255.0');
  const [loNum, setLoNum] = useState('0');
  const [loIp, setLoIp] = useState('');
  const [loMask, setLoMask] = useState('255.255.255.255');
  const [routeNet, setRouteNet] = useState('');
  const [routeMask, setRouteMask] = useState('255.255.255.0');
  const [routeHop, setRouteHop] = useState('');
  const [v6RoutePrefix, setV6RoutePrefix] = useState('');
  const [v6RouteHop, setV6RouteHop] = useState('');
  const [dhcpPoolName, setDhcpPoolName] = useState('LAN_POOL');
  const [dhcpNet, setDhcpNet] = useState('192.168.10.0');
  const [dhcpMask, setDhcpMask] = useState('255.255.255.0');
  const [dhcpGw, setDhcpGw] = useState('192.168.10.1');
  const [dhcpDns, setDhcpDns] = useState('8.8.8.8');
  const [dhcpExclLow, setDhcpExclLow] = useState('');
  const [dhcpExclHigh, setDhcpExclHigh] = useState('');
  const [ospfPid, setOspfPid] = useState('1');
  const [ospfRouterId, setOspfRouterId] = useState('');
  const [ospfNet, setOspfNet] = useState('');
  const [ospfWild, setOspfWild] = useState('0.0.0.255');
  const [ospfArea, setOspfArea] = useState('0');
  const [ospfPassiveIf, setOspfPassiveIf] = useState('');

  // ACL & NAT forms
  const [aclName, setAclName] = useState('10');
  const [aclType, setAclType] = useState<'standard' | 'extended'>('standard');
  const [aclAction, setAclAction] = useState<'permit' | 'deny'>('permit');
  const [aclProto, setAclProto] = useState<'ip' | 'tcp' | 'udp' | 'icmp'>('ip');
  const [aclSrc, setAclSrc] = useState('192.168.10.0 0.0.0.255');
  const [aclDst, setAclDst] = useState('any');
  const [aclPortExpr, setAclPortExpr] = useState('');
  const [natLocal, setNatLocal] = useState('');
  const [natGlobal, setNatGlobal] = useState('');
  const [patAcl, setPatAcl] = useState('10');
  const [patOutIf, setPatOutIf] = useState('GigabitEthernet0/1');

  // ---------------- Switch fields ----------------
  const [swMode, setSwMode] = useState<'access' | 'trunk'>('access');
  const [swAccessVlan, setSwAccessVlan] = useState('1');
  const [swNativeVlan, setSwNativeVlan] = useState('1');
  const [swAllowedVlans, setSwAllowedVlans] = useState('all');
  const [swPortfast, setSwPortfast] = useState(false);
  const [swBpduGuard, setSwBpduGuard] = useState(false);
  const [swRootGuard, setSwRootGuard] = useState(false);
  const [swChannelGroup, setSwChannelGroup] = useState('');
  const [swChannelMode, setSwChannelMode] = useState<ChannelMode>('active');
  const [swPsEnabled, setSwPsEnabled] = useState(false);
  const [swPsMax, setSwPsMax] = useState('1');
  const [swPsViolation, setSwPsViolation] = useState<ViolationMode>('shutdown');
  const [swPsSticky, setSwPsSticky] = useState(false);
  const [swSnoopTrust, setSwSnoopTrust] = useState(false);

  const [newVlanId, setNewVlanId] = useState('10');
  const [newVlanName, setNewVlanName] = useState('VLAN10');
  const [sviVlan, setSviVlan] = useState('1');
  const [sviHelpers, setSviHelpers] = useState('');
  const selectedSvi = sw?.svi(Number(sviVlan));
  const sviAddress = selectedSvi?.ip?.address;
  const sviPrefix = selectedSvi?.ip?.prefix;
  const configuredHelpers = selectedSvi?.helpers?.join(', ') ?? '';
  useEffect(() => {
    setSviIp(sviAddress ?? '');
    setSviMask(prefixToMask(sviPrefix ?? 24));
    setSviHelpers(configuredHelpers);
  }, [sw, sviVlan, sviAddress, sviPrefix, configuredHelpers]);
  const [sviIp, setSviIp] = useState('');
  const [sviMask, setSviMask] = useState('255.255.255.0');
  const [swDefGw, setSwDefGw] = useState(() => sw?.defaultGateway ?? '');
  const [stpCustomVlan, setStpCustomVlan] = useState('1');
  const [stpCustomPrio, setStpCustomPrio] = useState('24576');
  const [snoopVlansDraft, setSnoopVlansDraft] = useState('');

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
    setHostnameDraft(pc.hostname);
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

  const iosGlobalSig = ios
    ? JSON.stringify([
        ios.id,
        ios.hostname,
        ios.mgmt.domainName,
        ios.mgmt.vty.login,
        [...ios.mgmt.vty.transport].sort(),
        sw?.defaultGateway,
        sw ? [...sw.snooping.vlans].sort((a, b) => a - b) : null,
      ])
    : '';

  useEffect(() => {
    if (!ios) return;
    setHostnameDraft(ios.hostname);
    setDomainDraft(ios.mgmt.domainName ?? '');
    const tr = ios.mgmt.vty.transport;
    if (tr.has('ssh') && tr.has('telnet')) setVtyTransport('all');
    else if (tr.has('ssh')) setVtyTransport('ssh');
    else if (tr.has('telnet')) setVtyTransport('telnet');
    else setVtyTransport('none');
    setVtyLogin(ios.mgmt.vty.login);
    if (sw) {
      setSwDefGw(sw.defaultGateway ?? '');
      setSnoopVlansDraft([...sw.snooping.vlans].sort((a, b) => a - b).join(','));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [iosGlobalSig]);

  const ifaceSig = activeIface
    ? JSON.stringify([
        device.id,
        activeIface.name,
        activeIface.adminUp,
        activeIface.ip,
        activeIface.ipv6?.addresses[0],
        activeIface.description,
        activeIface.nat,
        activeIface.dhcpClient,
        activeIface.accessGroup,
        activeIface.helpers,
        activeIface.hsrp?.groups[0],
        activeIface.mode,
        activeIface.accessVlan,
        activeIface.nativeVlan,
        activeIface.allowedVlans === 'all' ? 'all' : [...activeIface.allowedVlans].sort((a, b) => a - b),
        activeIface.stp,
        activeIface.channelGroup,
        activeIface.portSecurity?.enabled,
        activeIface.portSecurity?.maximum,
        activeIface.portSecurity?.violation,
        activeIface.portSecurity?.sticky,
        activeIface.dhcpSnooping?.trust,
      ])
    : '';

  useEffect(() => {
    if (!activeIface) return;
    setIfAdminUp(activeIface.adminUp);
    setIfIp(activeIface.ip?.address ?? '');
    setIfMask(activeIface.ip ? prefixToMask(activeIface.ip.prefix) : '255.255.255.0');
    const v6First = activeIface.ipv6?.addresses[0];
    setIfIpv6(v6First ? `${v6First.address}/${v6First.prefix}` : '');
    setIfDesc(activeIface.description ?? '');
    setIfNat(activeIface.nat ?? '');
    setIfDhcp(Boolean(activeIface.dhcpClient));
    setIfAclIn(activeIface.accessGroup?.in ?? '');
    setIfAclOut(activeIface.accessGroup?.out ?? '');
    setIfHelper(activeIface.helpers?.[0] ?? '');
    const hg = activeIface.hsrp?.groups[0];
    if (hg) {
      setHsrpGroup(String(hg.group));
      setHsrpVip(hg.vip ?? '');
      setHsrpPrio(String(hg.priority));
      setHsrpPreempt(hg.preempt);
    } else {
      setHsrpVip('');
    }
    setSwMode(activeIface.mode);
    setSwAccessVlan(String(activeIface.accessVlan));
    setSwNativeVlan(String(activeIface.nativeVlan));
    setSwAllowedVlans(
      activeIface.allowedVlans === 'all' ? 'all' : [...activeIface.allowedVlans].sort((a, b) => a - b).join(','),
    );
    setSwPortfast(Boolean(activeIface.stp?.portfast));
    setSwBpduGuard(Boolean(activeIface.stp?.bpduGuard));
    setSwRootGuard(Boolean(activeIface.stp?.guardRoot));
    setSwChannelGroup(activeIface.channelGroup ? String(activeIface.channelGroup.id) : '');
    setSwChannelMode(activeIface.channelGroup?.mode ?? 'active');
    setSwPsEnabled(Boolean(activeIface.portSecurity?.enabled));
    setSwPsMax(String(activeIface.portSecurity?.maximum ?? 1));
    setSwPsViolation(activeIface.portSecurity?.violation ?? 'shutdown');
    setSwPsSticky(Boolean(activeIface.portSecurity?.sticky));
    setSwSnoopTrust(Boolean(activeIface.dhcpSnooping?.trust));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ifaceSig]);

  const apWlcSig = ap
    ? JSON.stringify([ap.id, ap.hostname, ap.dhcp, ap.nic.ip, ap.defaultGateway, ap.primaryBase])
    : wlc
      ? JSON.stringify([wlc.id, wlc.hostname, wlc.management.ip, wlc.defaultGateway])
      : '';

  useEffect(() => {
    if (ap) {
      setHostnameDraft(ap.hostname);
      setApMode(ap.dhcp ? 'dhcp' : 'static');
      setApIp(ap.nic.ip?.address ?? '');
      setApMask(ap.nic.ip ? prefixToMask(ap.nic.ip.prefix) : '255.255.255.0');
      setApGw(ap.defaultGateway ?? '');
      setApWlcName(ap.primaryBase?.name ?? 'WLC1');
      setApWlcIp(ap.primaryBase?.address ?? '');
    } else if (wlc) {
      setHostnameDraft(wlc.hostname);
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
    } else if (ios) {
      runIosCommands(ios, ['conf t', `hostname ${next}`, 'end']);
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
            ? `SLAAC thành công: ${first.address}/${first.prefix}`
            : `SLAAC bound: ${first.address}/${first.prefix}`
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
  // ---------------- Router handlers ----------------
  const applyRouterInterface = (e: React.FormEvent) => {
    e.preventDefault();
    if (!router || !activeIface) return;
    const cmds = ['conf t', `interface ${activeIface.name}`];
    if (ifDesc.trim()) cmds.push(`description ${ifDesc.trim()}`);
    else if (activeIface.description) cmds.push('no description');

    if (ifDhcp) {
      cmds.push('ip address dhcp');
    } else if (ifIp.trim()) {
      const pfx = maskToPrefixSafe(ifMask);
      if (!isValidIp(ifIp.trim()) || pfx === null) {
        setFeedback(isVi ? 'IP hoặc Subnet Mask không hợp lệ.' : 'Invalid IP or mask.');
        return;
      }
      cmds.push(`ip address ${ifIp.trim()} ${prefixToMask(pfx)}`);
    } else if (activeIface.ip) {
      cmds.push('no ip address');
    }

    if (ifIpv6.trim()) {
      cmds.push(`ipv6 address ${ifIpv6.trim()}`);
    } else if (activeIface.ipv6?.addresses.length) {
      cmds.push('no ipv6 address');
    }

    if (ifNat === 'inside') cmds.push('ip nat inside');
    else if (ifNat === 'outside') cmds.push('ip nat outside');
    else if (activeIface.nat) cmds.push(`no ip nat ${activeIface.nat}`);

    if (ifAclIn.trim()) cmds.push(`ip access-group ${ifAclIn.trim()} in`);
    else if (activeIface.accessGroup?.in) cmds.push(`no ip access-group ${activeIface.accessGroup.in} in`);

    if (ifAclOut.trim()) cmds.push(`ip access-group ${ifAclOut.trim()} out`);
    else if (activeIface.accessGroup?.out) cmds.push(`no ip access-group ${activeIface.accessGroup.out} out`);

    if (ifHelper.trim()) {
      if (!isValidIp(ifHelper.trim())) {
        setFeedback(isVi ? 'DHCP Helper IP không hợp lệ.' : 'Invalid DHCP Helper IP.');
        return;
      }
      cmds.push(`ip helper-address ${ifHelper.trim()}`);
    } else if (activeIface.helpers?.length) {
      cmds.push('no ip helper-address');
    }

    cmds.push(ifAdminUp ? 'no shutdown' : 'shutdown', 'end');
    const errs = runIosCommands(router, cmds);
    notify(
      errs.length ? errs[0]! : isVi ? `Đã cập nhật ${shortName(activeIface.name)}` : `Updated ${shortName(activeIface.name)}`,
      cmds.slice(1, -1).join(' ; '),
    );
  };

  const applyHsrp = (e: React.FormEvent) => {
    e.preventDefault();
    if (!router || !activeIface) return;
    const g = Number(hsrpGroup);
    const pr = Number(hsrpPrio);
    if (!Number.isInteger(g) || g < 0 || g > 255 || !isValidIp(hsrpVip.trim())) {
      setFeedback(isVi ? 'Kiểm tra HSRP Group (0–255) và Virtual IP cùng subnet.' : 'Check HSRP group and Virtual IP.');
      return;
    }
    const cmds = [
      'conf t',
      `interface ${activeIface.name}`,
      `standby ${g} ip ${hsrpVip.trim()}`,
      `standby ${g} priority ${Number.isInteger(pr) ? pr : 100}`,
      hsrpPreempt ? `standby ${g} preempt` : `no standby ${g} preempt`,
      'end',
    ];
    const errs = runIosCommands(router, cmds);
    notify(
      errs.length ? errs[0]! : `HSRP group ${g} → VIP ${hsrpVip.trim()}`,
      cmds.slice(1, -1).join(' ; '),
    );
  };

  const addRouterSubinterface = (e: React.FormEvent) => {
    e.preventDefault();
    if (!router) return;
    const vid = Number(subVlan);
    const pfx = maskToPrefixSafe(subMask);
    if (!Number.isInteger(vid) || vid < 1 || vid > 4094 || !isValidIp(subIp.trim()) || pfx === null) {
      setFeedback(isVi ? 'Kiểm tra VLAN ID, IPv4 và Mask.' : 'Check VLAN ID, IPv4, and mask.');
      return;
    }
    const name = `${subParent}.${vid}`;
    const cmds = [
      'conf t',
      `interface ${subParent}`,
      'no shutdown',
      `interface ${name}`,
      `encapsulation dot1q ${vid}`,
      `ip address ${subIp.trim()} ${prefixToMask(pfx)}`,
      'end',
    ];
    const errs = runIosCommands(router, cmds);
    setSelectedIfName(name);
    notify(
      errs.length ? errs[0]! : isVi ? `Đã tạo sub-interface ${shortName(name)}` : `Created ${shortName(name)}`,
      `int ${shortName(name)} ; encap dot1q ${vid} ; ip addr ${subIp.trim()} ${prefixToMask(pfx)}`,
    );
  };

  const addRouterLoopback = (e: React.FormEvent) => {
    e.preventDefault();
    if (!router) return;
    const num = Number(loNum);
    const pfx = maskToPrefixSafe(loMask);
    if (!Number.isInteger(num) || num < 0 || !isValidIp(loIp.trim()) || pfx === null) {
      setFeedback(isVi ? 'Kiểm tra số Loopback và IP/Mask.' : 'Invalid Loopback number or IP.');
      return;
    }
    const name = `Loopback${num}`;
    const cmds = ['conf t', `interface ${name}`, `ip address ${loIp.trim()} ${prefixToMask(pfx)}`, 'end'];
    const errs = runIosCommands(router, cmds);
    setSelectedIfName(name);
    notify(errs.length ? errs[0]! : `Created ${name}`, cmds.slice(1, -1).join(' ; '));
  };

  const addStaticRoute = (e: React.FormEvent) => {
    e.preventDefault();
    if (!router) return;
    const pfx = maskToPrefixSafe(routeMask);
    if (!isValidIp(routeNet.trim()) || pfx === null || !isValidIp(routeHop.trim())) {
      setFeedback(isVi ? 'Network, Mask hoặc Next-Hop không hợp lệ.' : 'Invalid route parameters.');
      return;
    }
    const cmd = `ip route ${routeNet.trim()} ${prefixToMask(pfx)} ${routeHop.trim()}`;
    const errs = runIosCommands(router, ['conf t', cmd, 'end']);
    notify(errs.length ? errs[0]! : isVi ? 'Đã thêm static route.' : 'Static route added.', cmd);
    setRouteNet('');
    setRouteHop('');
  };

  const addStaticIpv6Route = (e: React.FormEvent) => {
    e.preventDefault();
    if (!router || !v6RoutePrefix.trim() || !v6RouteHop.trim()) return;
    const cmd = `ipv6 route ${v6RoutePrefix.trim()} ${v6RouteHop.trim()}`;
    const errs = runIosCommands(router, ['conf t', 'ipv6 unicast-routing', cmd, 'end']);
    notify(errs.length ? errs[0]! : isVi ? 'Đã thêm IPv6 static route.' : 'Added IPv6 static route.', cmd);
    setV6RoutePrefix('');
    setV6RouteHop('');
  };

  const addDhcpPool = (e: React.FormEvent) => {
    e.preventDefault();
    if (!router) return;
    const pfx = maskToPrefixSafe(dhcpMask);
    if (!dhcpPoolName.trim() || !isValidIp(dhcpNet.trim()) || pfx === null) {
      setFeedback(isVi ? 'Thông số DHCP Pool không hợp lệ.' : 'Invalid DHCP pool settings.');
      return;
    }
    const cmds = ['conf t', `ip dhcp pool ${dhcpPoolName.trim()}`, `network ${dhcpNet.trim()} ${prefixToMask(pfx)}`];
    if (isValidIp(dhcpGw.trim())) cmds.push(`default-router ${dhcpGw.trim()}`);
    if (isValidIp(dhcpDns.trim())) cmds.push(`dns-server ${dhcpDns.trim()}`);
    cmds.push('end');
    const errs = runIosCommands(router, cmds);
    notify(errs.length ? errs[0]! : isVi ? `Đã tạo DHCP pool ${dhcpPoolName}` : `Created DHCP pool ${dhcpPoolName}`, cmds.slice(1, -1).join(' ; '));
  };

  const addDhcpExcluded = (e: React.FormEvent) => {
    e.preventDefault();
    if (!router || !isValidIp(dhcpExclLow.trim())) return;
    const cmd = dhcpExclHigh.trim() && isValidIp(dhcpExclHigh.trim())
      ? `ip dhcp excluded-address ${dhcpExclLow.trim()} ${dhcpExclHigh.trim()}`
      : `ip dhcp excluded-address ${dhcpExclLow.trim()}`;
    const errs = runIosCommands(router, ['conf t', cmd, 'end']);
    notify(errs.length ? errs[0]! : isVi ? 'Đã thêm dải loại trừ DHCP.' : 'Added DHCP excluded range.', cmd);
    setDhcpExclLow('');
    setDhcpExclHigh('');
  };

  const addOspfNetwork = (e: React.FormEvent) => {
    e.preventDefault();
    if (!router) return;
    const pid = Number(ospfPid) || 1;
    const cmds = ['conf t', `router ospf ${pid}`];
    if (ospfRouterId.trim() && isValidIp(ospfRouterId.trim())) {
      cmds.push(`router-id ${ospfRouterId.trim()}`);
    }
    if (ospfNet.trim() && ospfWild.trim()) {
      if (!isValidIp(ospfNet.trim()) || !isValidIp(ospfWild.trim())) {
        setFeedback(isVi ? 'Nhập OSPF Network & Wildcard hợp lệ.' : 'Invalid OSPF network/wildcard.');
        return;
      }
      cmds.push(`network ${ospfNet.trim()} ${ospfWild.trim()} area ${Number(ospfArea) || 0}`);
    }
    if (ospfPassiveIf) {
      cmds.push(`passive-interface ${ospfPassiveIf}`);
    }
    if (cmds.length <= 2) {
      setFeedback(isVi ? 'Nhập Network hoặc Router-ID hoặc Passive-Interface.' : 'Specify Network, Router-ID, or Passive-Interface.');
      return;
    }
    cmds.push('end');
    const errs = runIosCommands(router, cmds);
    notify(errs.length ? errs[0]! : isVi ? 'Đã cập nhật OSPF.' : 'Updated OSPF.', cmds.slice(1, -1).join(' ; '));
    setOspfNet('');
    setOspfPassiveIf('');
  };

  const addAclRule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!router || !aclName.trim() || !aclSrc.trim()) return;
    const isNum = /^\d+$/.test(aclName.trim());
    const cmds = ['conf t'];
    if (aclType === 'standard') {
      if (isNum) {
        cmds.push(`access-list ${aclName.trim()} ${aclAction} ${aclSrc.trim()}`);
      } else {
        cmds.push(`ip access-list standard ${aclName.trim()}`, `${aclAction} ${aclSrc.trim()}`);
      }
    } else {
      const ruleBody = `${aclAction} ${aclProto} ${aclSrc.trim()} ${aclDst.trim() || 'any'}${aclPortExpr.trim() ? ` ${aclPortExpr.trim()}` : ''}`;
      if (isNum) {
        cmds.push(`access-list ${aclName.trim()} ${ruleBody}`);
      } else {
        cmds.push(`ip access-list extended ${aclName.trim()}`, ruleBody);
      }
    }
    cmds.push('end');
    const errs = runIosCommands(router, cmds);
    notify(errs.length ? errs[0]! : `ACL ${aclName.trim()} updated`, cmds.slice(1, -1).join(' ; '));
  };

  const addStaticNat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!router || !isValidIp(natLocal.trim()) || !isValidIp(natGlobal.trim())) {
      setFeedback(isVi ? 'Nhập Inside Local & Inside Global hợp lệ.' : 'Enter valid local and global IPs.');
      return;
    }
    const cmd = `ip nat inside source static ${natLocal.trim()} ${natGlobal.trim()}`;
    const errs = runIosCommands(router, ['conf t', cmd, 'end']);
    notify(errs.length ? errs[0]! : 'Static NAT added', cmd);
    setNatLocal('');
    setNatGlobal('');
  };

  const addPatOverload = (e: React.FormEvent) => {
    e.preventDefault();
    if (!router || !patAcl.trim() || !patOutIf.trim()) return;
    const cmd = `ip nat inside source list ${patAcl.trim()} interface ${patOutIf.trim()} overload`;
    const errs = runIosCommands(router, ['conf t', cmd, 'end']);
    notify(errs.length ? errs[0]! : 'PAT Overload added', cmd);
  };

  // ---------------- Switch handlers ----------------
  const applySwitchPort = (e: React.FormEvent) => {
    e.preventDefault();
    if (!sw || !activeIface) return;
    const cmds = ['conf t', `interface ${activeIface.name}`];
    if (ifDesc.trim()) cmds.push(`description ${ifDesc.trim()}`);
    else if (activeIface.description) cmds.push('no description');

    if (swMode === 'access') {
      const vid = Number(swAccessVlan) || 1;
      cmds.push('switchport mode access', `switchport access vlan ${vid}`);
      cmds.push(swPortfast ? 'spanning-tree portfast' : 'no spanning-tree portfast');
      cmds.push(swBpduGuard ? 'spanning-tree bpduguard enable' : 'no spanning-tree bpduguard');
      if (swPsEnabled) {
        cmds.push('switchport port-security');
        cmds.push(`switchport port-security maximum ${Math.max(1, Number(swPsMax) || 1)}`);
        cmds.push(`switchport port-security violation ${swPsViolation}`);
        cmds.push(swPsSticky ? 'switchport port-security mac-address sticky' : 'no switchport port-security mac-address sticky');
      } else if (activeIface.portSecurity?.enabled) {
        cmds.push('no switchport port-security');
      }
    } else {
      cmds.push('switchport mode trunk');
      const nat = Number(swNativeVlan) || 1;
      cmds.push(`switchport trunk native vlan ${nat}`);
      const allowed = swAllowedVlans.trim() || 'all';
      cmds.push(`switchport trunk allowed vlan ${allowed}`);
    }

    cmds.push(swRootGuard ? 'spanning-tree guard root' : 'no spanning-tree guard');
    cmds.push(swSnoopTrust ? 'ip dhcp snooping trust' : 'no ip dhcp snooping trust');

    const cg = Number(swChannelGroup);
    if (swChannelGroup.trim() && Number.isInteger(cg) && cg >= 1 && cg <= 48) {
      cmds.push(`channel-group ${cg} mode ${swChannelMode}`);
    } else if (activeIface.channelGroup) {
      cmds.push('no channel-group');
    }

    cmds.push(ifAdminUp ? 'no shutdown' : 'shutdown', 'end');
    const errs = runIosCommands(sw, cmds);
    notify(
      errs.length ? errs[0]! : isVi ? `Đã cấu hình cổng ${shortName(activeIface.name)}` : `Updated ${shortName(activeIface.name)}`,
      cmds.slice(1, -1).join(' ; '),
    );
  };

  const createVlan = (e: React.FormEvent) => {
    e.preventDefault();
    if (!sw) return;
    const id = Number(newVlanId);
    if (!Number.isInteger(id) || id < 2 || id > 4094) {
      setFeedback(isVi ? 'VLAN ID phải từ 2 đến 4094.' : 'VLAN ID must be 2–4094.');
      return;
    }
    const cmds = ['conf t', `vlan ${id}`, ...(newVlanName.trim() ? [`name ${newVlanName.trim()}`] : []), 'end'];
    runIosCommands(sw, cmds);
    notify(isVi ? `Đã tạo VLAN ${id}` : `Created VLAN ${id}`, `vlan ${id} ; name ${newVlanName.trim() || `VLAN${id}`}`);
  };

  const applySwitchSvi = (e: React.FormEvent) => {
    e.preventDefault();
    if (!sw) return;
    const id = Number(sviVlan);
    const pfx = maskToPrefixSafe(sviMask);
    if (!Number.isInteger(id) || id < 1 || id > 4094 || !isValidIp(sviIp.trim()) || pfx === null) {
      setFeedback(isVi ? 'Thông số SVI không hợp lệ.' : 'Invalid SVI settings.');
      return;
    }
    const helpers = [...new Set(sviHelpers.split(/[,\s]+/).filter(Boolean))];
    if (helpers.some((address) => !isValidIp(address))) {
      setFeedback(isVi ? 'Kiểm tra địa chỉ máy chủ DHCP.' : 'Check the DHCP server address.');
      return;
    }
    const previous = selectedSvi?.helpers ?? [];
    const cmds = [
      'conf t', `interface vlan ${id}`, `ip address ${sviIp.trim()} ${prefixToMask(pfx)}`,
      ...previous.filter((address) => !helpers.includes(address)).map((address) => 'no ip helper-address ' + address),
      ...helpers.filter((address) => !previous.includes(address)).map((address) => 'ip helper-address ' + address),
      'no shutdown', 'end',
    ];
    const errs = runIosCommands(sw, cmds);
    notify(errs.length ? errs[0]! : isVi ? `Đã cấu hình Vlan${id} (${sviIp.trim()})` : `Configured Vlan${id}`, cmds.slice(1, -1).join(' ; '));
  };

  // ---------------- IOS Management / SSH handlers ----------------
  const applySshSetup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ios) return;
    const cmds = ['conf t'];
    if (domainDraft.trim()) cmds.push(`ip domain-name ${domainDraft.trim()}`);
    if (enableSecretDraft.trim()) cmds.push(`enable secret ${enableSecretDraft.trim()}`);
    if (ios.hostname === 'Router' || ios.hostname === 'Switch') {
      const safeName = `${ios.hostname}1`;
      cmds.push(`hostname ${safeName}`);
    }
    if (domainDraft.trim() && !ios.mgmt.sshEnabled) {
      cmds.push('crypto key generate rsa modulus 1024', 'ip ssh version 2');
    }
    cmds.push('line vty 0 4', `transport input ${vtyTransport}`);
    if (vtyLogin === 'local') cmds.push('login local');
    else if (vtyLogin === 'line') cmds.push('login');
    else cmds.push('no login');
    cmds.push('end');
    const errs = runIosCommands(ios, cmds);
    setEnableSecretDraft('');
    notify(errs.length ? errs[0]! : isVi ? 'Đã cập nhật SSH & VTY.' : 'Updated SSH & VTY settings.', cmds.slice(1, -1).join(' ; '));
  };

  const addLocalUser = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ios || !localUserName.trim() || !localUserPass.trim()) return;
    const cmd = `username ${localUserName.trim()} privilege ${Math.max(0, Math.min(15, Number(localUserPriv) || 15))} secret ${localUserPass.trim()}`;
    const errs = runIosCommands(ios, ['conf t', cmd, 'end']);
    notify(errs.length ? errs[0]! : `User ${localUserName.trim()} saved`, `username ${localUserName.trim()} privilege ${localUserPriv} secret ****`);
    setLocalUserPass('');
  };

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
        {tab === 'camera' && pc && <CameraPanel key={pc.id} pc={pc} isVi={isVi} notify={notify} ipForm={ipForm} />}

        {/* ==================== LAPTOP WI-FI TAB ==================== */}
        {tab === 'wifi' && pc && <WirelessPanel key={pc.id} pc={pc} isVi={isVi} notify={notify} />}

        {/* ==================== HOST IP CONFIG TAB (PC / Laptop / Server) ==================== */}
        {tab === 'ip' && pc && (
          <>
            <div className="devcfg-section">
              <div className="devcfg-section-head">
                <h3>{isVi ? 'Định danh thiết bị' : 'Device Identity'}</h3>
                <span className="muted small">MAC: {pc.nic.mac}</span>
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

            {ipForm}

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
                  {v6Mode === 'slaac' ? 'Auto Config (SLAAC)' : isVi ? 'Áp dụng IPv6' : 'Apply IPv6'}
                </button>
              </div>
            </form>
          </>
        )}

        {/* ==================== PRINTER & IP TAB ==================== */}
        {tab === 'printer' && pc && <PrinterPanel key={pc.id} pc={pc} isVi={isVi} notify={notify} ipForm={ipForm} />}

        {/* ==================== VOIP IP PHONE TAB ==================== */}
        {tab === 'voip' && pc && <PhonePanel key={pc.id} pc={pc} isVi={isVi} notify={notify} />}

        {/* ==================== SERVER SERVICES SUITE (Packet Tracer Style) ==================== */}
        {tab === 'services' && srv && <ServerServices key={srv.id} srv={srv} isVi={isVi} notify={notify} />}

        {/* ==================== HOST TOOLS TAB ==================== */}
        {tab === 'browser' && pc && <WebBrowser key={pc.id} pc={pc} isVi={isVi} notify={notify}/>}
        {tab === 'site' && pc && <SiteManager key={pc.id} pc={pc} isVi={isVi} notify={notify}/>}
        {tab === 'tools' && pc && <HostTools key={pc.id} pc={pc} isVi={isVi} notify={notify} />}

        {/* ==================== ROUTER INTERFACES TAB ==================== */}
        {tab === 'interfaces' && router && (
          <>
            <div className="devcfg-section">
              <div className="devcfg-section-head">
                <h3>{isVi ? 'Danh sách cổng Router' : 'Router Interfaces'}</h3>
                {canAddPorts && <button
                  type="button"
                  className="btn-xs"
                  data-testid="cfg-add-router-port"
                  disabled={router.interfaces.filter((i) => i.kind === 'physical').length >= 8}
                  title={isVi ? 'Gắn thêm module 1 cổng GigabitEthernet (tối đa 8)' : 'Add a GigabitEthernet module port (max 8)'}
                  onClick={() => {
                    const [p] = router.addPorts(1);
                    notify(isVi ? `Đã thêm cổng ${p?.name}` : `Added ${p?.name}`);
                  }}
                >
                  + {isVi ? 'Thêm cổng' : 'Add port'}
                </button>}
                <label className="toolbar-check">
                  <input
                    type="checkbox"
                    data-testid="cfg-ipv6-routing"
                    checked={router.ipv6Routing}
                    onChange={(e) => {
                      const cmd = e.target.checked ? 'ipv6 unicast-routing' : 'no ipv6 unicast-routing';
                      runIosCommands(router, ['conf t', cmd, 'end']);
                      notify(e.target.checked ? 'IPv6 unicast-routing ON' : 'IPv6 unicast-routing OFF', cmd);
                    }}
                  />
                  ipv6 unicast-routing
                </label>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {router.interfaces.map((iface) => (
                  <button
                    key={iface.name}
                    type="button"
                    data-testid={`cfg-if-${shortName(iface.name)}`}
                    className={activeIface?.name === iface.name ? 'btn-primary btn-xs' : 'btn-xs'}
                    onClick={() => setSelectedIfName(iface.name)}
                  >
                    {shortName(iface.name)} {iface.ip ? `(${iface.ip.address})` : iface.adminUp ? '(up)' : '(shut)'}
                  </button>
                ))}
              </div>

              {activeIface && (
                <form onSubmit={applyRouterInterface} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div className="devcfg-grid-2">
                    <label className="devcfg-field">
                      IPv4 Address
                      <input type="text" data-testid="cfg-if-ip" value={ifIp} disabled={ifDhcp} onChange={(e) => setIfIp(e.target.value)} placeholder="192.168.10.1" />
                    </label>
                    <label className="devcfg-field">
                      Subnet Mask
                      <input type="text" data-testid="cfg-if-mask" value={ifMask} disabled={ifDhcp} onChange={(e) => setIfMask(e.target.value)} placeholder="255.255.255.0" />
                    </label>
                    <label className="devcfg-field">
                      IPv6 Address / Prefix
                      <input type="text" data-testid="cfg-if-ipv6" value={ifIpv6} onChange={(e) => setIfIpv6(e.target.value)} placeholder="2001:db8:1::1/64" />
                    </label>
                    <label className="devcfg-field">
                      Description
                      <input type="text" value={ifDesc} onChange={(e) => setIfDesc(e.target.value)} placeholder="LAN Gateway" />
                    </label>
                    <label className="devcfg-field">
                      NAT Role
                      <select value={ifNat} onChange={(e) => setIfNat(e.target.value as '' | 'inside' | 'outside')}>
                        <option value="">None</option>
                        <option value="inside">ip nat inside</option>
                        <option value="outside">ip nat outside</option>
                      </select>
                    </label>
                    <label className="devcfg-field">
                      DHCP Helper Address
                      <input type="text" value={ifHelper} onChange={(e) => setIfHelper(e.target.value)} placeholder="10.0.0.50" />
                    </label>
                    <label className="devcfg-field">
                      ACL Inbound (in)
                      <input type="text" value={ifAclIn} onChange={(e) => setIfAclIn(e.target.value)} placeholder="10 / BLOCK_WEB" />
                    </label>
                    <label className="devcfg-field">
                      ACL Outbound (out)
                      <input type="text" value={ifAclOut} onChange={(e) => setIfAclOut(e.target.value)} placeholder="100" />
                    </label>
                  </div>
                  <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
                    <label className="toolbar-check">
                      <input type="checkbox" data-testid="cfg-if-adminup" checked={ifAdminUp} onChange={(e) => setIfAdminUp(e.target.checked)} />
                      {isVi ? 'Bật cổng (no shutdown)' : 'Port Up (no shutdown)'}
                    </label>
                    <label className="toolbar-check">
                      <input type="checkbox" checked={ifDhcp} onChange={(e) => setIfDhcp(e.target.checked)} />
                      DHCP Client
                    </label>
                    <button type="submit" className="btn-primary" data-testid="cfg-apply-if">
                      {isVi ? `Lưu ${shortName(activeIface.name)}` : `Apply ${shortName(activeIface.name)}`}
                    </button>
                  </div>
                </form>
              )}
            </div>

            {activeIface && (activeIface.kind === 'physical' || activeIface.kind === 'subinterface') && (
              <form className="devcfg-section" onSubmit={applyHsrp}>
                <div className="devcfg-section-head">
                  <h3>HSRP ({shortName(activeIface.name)})</h3>
                  <span className="muted small">
                    {activeIface.hsrp?.groups.length ? `${activeIface.hsrp.groups.length} group(s)` : 'standby'}
                  </span>
                </div>
                <div className="devcfg-grid-3">
                  <label className="devcfg-field">
                    Group #
                    <input type="number" value={hsrpGroup} onChange={(e) => setHsrpGroup(e.target.value)} />
                  </label>
                  <label className="devcfg-field">
                    Virtual IP (VIP)
                    <input type="text" value={hsrpVip} onChange={(e) => setHsrpVip(e.target.value)} placeholder="192.168.10.1" />
                  </label>
                  <label className="devcfg-field">
                    Priority
                    <input type="number" value={hsrpPrio} onChange={(e) => setHsrpPrio(e.target.value)} />
                  </label>
                </div>
                <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                  <label className="toolbar-check">
                    <input type="checkbox" checked={hsrpPreempt} onChange={(e) => setHsrpPreempt(e.target.checked)} />
                    Preempt
                  </label>
                  <button type="submit" className="btn-primary btn-sm">
                    {isVi ? 'Áp dụng HSRP' : 'Apply HSRP'}
                  </button>
                </div>
              </form>
            )}

            <div className="devcfg-grid-2">
              <form className="devcfg-section" onSubmit={addRouterSubinterface}>
                <h3>+ Sub-interface (dot1Q)</h3>
                <label className="devcfg-field">
                  Parent Port
                  <select value={subParent} onChange={(e) => setSubParent(e.target.value)}>
                    {router.interfaces
                      .filter((i) => i.kind === 'physical')
                      .map((i) => (
                        <option key={i.name} value={i.name}>
                          {shortName(i.name)}
                        </option>
                      ))}
                  </select>
                </label>
                <div className="devcfg-grid-2">
                  <label className="devcfg-field">
                    VLAN ID
                    <input type="number" value={subVlan} onChange={(e) => setSubVlan(e.target.value)} />
                  </label>
                  <label className="devcfg-field">
                    Mask
                    <input type="text" value={subMask} onChange={(e) => setSubMask(e.target.value)} />
                  </label>
                </div>
                <label className="devcfg-field">
                  IPv4 Address
                  <input type="text" value={subIp} onChange={(e) => setSubIp(e.target.value)} placeholder="192.168.10.1" />
                </label>
                <button type="submit" className="btn-primary btn-sm">
                  + Sub-interface
                </button>
              </form>

              <form className="devcfg-section" onSubmit={addRouterLoopback}>
                <h3>+ Loopback Interface</h3>
                <label className="devcfg-field">
                  Loopback #
                  <input type="number" value={loNum} onChange={(e) => setLoNum(e.target.value)} />
                </label>
                <label className="devcfg-field">
                  IPv4 Address
                  <input type="text" value={loIp} onChange={(e) => setLoIp(e.target.value)} placeholder="1.1.1.1" />
                </label>
                <label className="devcfg-field">
                  Mask
                  <input type="text" value={loMask} onChange={(e) => setLoMask(e.target.value)} placeholder="255.255.255.255" />
                </label>
                <button type="submit" className="btn-primary btn-sm">
                  + Loopback
                </button>
              </form>
            </div>
          </>
        )}

        {/* ==================== ROUTER ROUTING & DHCP TAB ==================== */}
        {tab === 'routing' && router && (
          <>
            <form className="devcfg-section" onSubmit={addStaticRoute}>
              <h3>{isVi ? 'Định tuyến tĩnh (Static IPv4 Route)' : 'Static IPv4 Routes'}</h3>
              <div className="devcfg-grid-3">
                <label className="devcfg-field">
                  Network
                  <input type="text" value={routeNet} onChange={(e) => setRouteNet(e.target.value)} placeholder="0.0.0.0" />
                </label>
                <label className="devcfg-field">
                  Mask
                  <input type="text" value={routeMask} onChange={(e) => setRouteMask(e.target.value)} placeholder="0.0.0.0" />
                </label>
                <label className="devcfg-field">
                  Next-Hop IP
                  <input type="text" value={routeHop} onChange={(e) => setRouteHop(e.target.value)} placeholder="10.0.0.2" />
                </label>
              </div>
              <div>
                <button type="submit" className="btn-primary btn-sm">
                  + Static Route
                </button>
              </div>
              {router.staticRoutes.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {router.staticRoutes.map((sr, idx) => (
                    <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 'var(--fs-sm)' }}>
                      <code>
                        {sr.network}/{sr.prefix} via {sr.nextHop ?? sr.exitInterface}
                      </code>
                      <button
                        type="button"
                        className="btn-xs"
                        onClick={() => {
                          const cmd = `no ip route ${sr.network} ${prefixToMask(sr.prefix)} ${sr.nextHop ?? sr.exitInterface}`;
                          runIosCommands(router, ['conf t', cmd, 'end']);
                          notify('Static route removed', cmd);
                        }}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {router.routingTable().length > 0 && (
                <table className="academy-table">
                  <thead>
                    <tr>
                      <th>Code</th>
                      <th>Prefix</th>
                      <th>Via / Interface</th>
                    </tr>
                  </thead>
                  <tbody>
                    {router.routingTable().slice(0, 12).map((rt, idx) => (
                      <tr key={idx}>
                        <td>{rt.code}</td>
                        <td>
                          {rt.network}/{rt.prefix}
                        </td>
                        <td>
                          {rt.nextHop
                            ? `${rt.nextHop}${rt.iface ? ` (${shortName(rt.iface.name)})` : ''}`
                            : rt.iface
                              ? shortName(rt.iface.name)
                              : 'Null0'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </form>

            <form className="devcfg-section" onSubmit={addStaticIpv6Route}>
              <h3>Static IPv6 Route</h3>
              <div className="devcfg-grid-2">
                <label className="devcfg-field">
                  IPv6 Prefix
                  <input type="text" value={v6RoutePrefix} onChange={(e) => setV6RoutePrefix(e.target.value)} placeholder="::/0 or 2001:db8:2::/64" />
                </label>
                <label className="devcfg-field">
                  Next-Hop / Exit If
                  <input type="text" value={v6RouteHop} onChange={(e) => setV6RouteHop(e.target.value)} placeholder="2001:db8:12::2" />
                </label>
              </div>
              <div>
                <button type="submit" className="btn-primary btn-sm">
                  + IPv6 Route
                </button>
              </div>
            </form>

            <form className="devcfg-section" onSubmit={addOspfNetwork}>
              <div className="devcfg-section-head">
                <h3>OSPFv2</h3>
                <span className="muted small">{router.ospf.size} process(es)</span>
              </div>
              <div className="devcfg-grid-2">
                <label className="devcfg-field">
                  Process ID
                  <input type="number" value={ospfPid} onChange={(e) => setOspfPid(e.target.value)} />
                </label>
                <label className="devcfg-field">
                  Router-ID (optional)
                  <input type="text" value={ospfRouterId} onChange={(e) => setOspfRouterId(e.target.value)} placeholder="1.1.1.1" />
                </label>
                <label className="devcfg-field">
                  Network
                  <input type="text" value={ospfNet} onChange={(e) => setOspfNet(e.target.value)} placeholder="192.168.10.0" />
                </label>
                <label className="devcfg-field">
                  Wildcard
                  <input type="text" value={ospfWild} onChange={(e) => setOspfWild(e.target.value)} placeholder="0.0.0.255" />
                </label>
                <label className="devcfg-field">
                  Area
                  <input type="number" value={ospfArea} onChange={(e) => setOspfArea(e.target.value)} />
                </label>
                <label className="devcfg-field">
                  Passive Interface (optional)
                  <select value={ospfPassiveIf} onChange={(e) => setOspfPassiveIf(e.target.value)}>
                    <option value="">-- None --</option>
                    {router.interfaces.map((i) => (
                      <option key={i.name} value={i.name}>
                        {shortName(i.name)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div>
                <button type="submit" className="btn-primary btn-sm">
                  {isVi ? 'Cập nhật OSPF' : 'Apply OSPF'}
                </button>
              </div>
            </form>

            <div className="devcfg-section">
              <div className="devcfg-section-head">
                <h3>DHCP Server</h3>
                <span className="muted small">
                  {router.dhcpServer.pools.size} pools · {router.dhcpServer.bindings.size} leases
                </span>
              </div>
              <form onSubmit={addDhcpPool} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="devcfg-grid-2">
                  <label className="devcfg-field">
                    Pool Name
                    <input type="text" value={dhcpPoolName} onChange={(e) => setDhcpPoolName(e.target.value)} />
                  </label>
                  <label className="devcfg-field">
                    Network
                    <input type="text" value={dhcpNet} onChange={(e) => setDhcpNet(e.target.value)} />
                  </label>
                  <label className="devcfg-field">
                    Subnet Mask
                    <input type="text" value={dhcpMask} onChange={(e) => setDhcpMask(e.target.value)} />
                  </label>
                  <label className="devcfg-field">
                    Default Router
                    <input type="text" value={dhcpGw} onChange={(e) => setDhcpGw(e.target.value)} />
                  </label>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
                  <label className="devcfg-field" style={{ flex: 1 }}>
                    DNS Server
                    <input type="text" value={dhcpDns} onChange={(e) => setDhcpDns(e.target.value)} />
                  </label>
                  <button type="submit" className="btn-primary btn-sm">
                    + Pool
                  </button>
                </div>
              </form>

              <form onSubmit={addDhcpExcluded} style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                <label className="devcfg-field" style={{ flex: 1 }}>
                  Excluded Low IP
                  <input type="text" value={dhcpExclLow} onChange={(e) => setDhcpExclLow(e.target.value)} placeholder="192.168.10.1" />
                </label>
                <label className="devcfg-field" style={{ flex: 1 }}>
                  Excluded High IP (opt)
                  <input type="text" value={dhcpExclHigh} onChange={(e) => setDhcpExclHigh(e.target.value)} placeholder="192.168.10.10" />
                </label>
                <button type="submit" className="btn-sm">
                  + Exclude
                </button>
              </form>

              {router.dhcpServer.pools.size > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {[...router.dhcpServer.pools.values()].map((p) => (
                    <div key={p.name} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 'var(--fs-sm)' }}>
                      <span>
                        <strong>{p.name}</strong> · {p.network}/{p.prefix} · GW {p.defaultRouter ?? '-'}
                      </span>
                      <button
                        type="button"
                        className="btn-xs"
                        onClick={() => {
                          runIosCommands(router, ['conf t', `no ip dhcp pool ${p.name}`, 'end']);
                          notify(`Deleted pool ${p.name}`, `no ip dhcp pool ${p.name}`);
                        }}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {/* ==================== ROUTER NAT & ACL TAB ==================== */}
        {tab === 'natacl' && router && (
          <>
            <form className="devcfg-section" onSubmit={addAclRule}>
              <div className="devcfg-section-head">
                <h3>Access Control Lists (ACL)</h3>
                <span className="muted small">{router.acls.size} ACL(s)</span>
              </div>
              <div className="devcfg-grid-3">
                <label className="devcfg-field">
                  ACL # / Name
                  <input type="text" value={aclName} onChange={(e) => setAclName(e.target.value)} placeholder="10 or BLOCK_SSH" />
                </label>
                <label className="devcfg-field">
                  Type
                  <select value={aclType} onChange={(e) => setAclType(e.target.value as 'standard' | 'extended')}>
                    <option value="standard">Standard (1–99)</option>
                    <option value="extended">Extended (100–199)</option>
                  </select>
                </label>
                <label className="devcfg-field">
                  Action
                  <select value={aclAction} onChange={(e) => setAclAction(e.target.value as 'permit' | 'deny')}>
                    <option value="permit">permit</option>
                    <option value="deny">deny</option>
                  </select>
                </label>
              </div>
              <div className="devcfg-grid-2">
                {aclType === 'extended' && (
                  <label className="devcfg-field">
                    Protocol
                    <select value={aclProto} onChange={(e) => setAclProto(e.target.value as 'ip' | 'tcp' | 'udp' | 'icmp')}>
                      <option value="ip">ip</option>
                      <option value="tcp">tcp</option>
                      <option value="udp">udp</option>
                      <option value="icmp">icmp</option>
                    </select>
                  </label>
                )}
                <label className="devcfg-field">
                  Source (any / host X / net wildcard)
                  <input type="text" value={aclSrc} onChange={(e) => setAclSrc(e.target.value)} placeholder="192.168.10.0 0.0.0.255" />
                </label>
                {aclType === 'extended' && (
                  <>
                    <label className="devcfg-field">
                      Destination
                      <input type="text" value={aclDst} onChange={(e) => setAclDst(e.target.value)} placeholder="any" />
                    </label>
                    <label className="devcfg-field">
                      Port (optional, e.g. eq 80)
                      <input type="text" value={aclPortExpr} onChange={(e) => setAclPortExpr(e.target.value)} placeholder="eq www" />
                    </label>
                  </>
                )}
              </div>
              <div>
                <button type="submit" className="btn-primary btn-sm">
                  + ACL Rule
                </button>
              </div>
              {router.acls.size > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {[...router.acls.values()].map((acl) => (
                    <div key={acl.name} style={{ padding: 8, background: 'var(--panel)', border: '1px solid var(--border)', borderRadius: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                        <strong>
                          ACL {acl.name} ({acl.type})
                        </strong>
                        <button
                          type="button"
                          className="btn-xs"
                          onClick={() => {
                            const cmd = /^\d+$/.test(acl.name) ? `no access-list ${acl.name}` : `no ip access-list ${acl.type} ${acl.name}`;
                            runIosCommands(router, ['conf t', cmd, 'end']);
                            notify(`Deleted ACL ${acl.name}`, cmd);
                          }}
                        >
                          {isVi ? 'Xóa ACL' : 'Delete'}
                        </button>
                      </div>
                      {acl.entries.map((ent) => (
                        <div key={ent.seq} className="small" style={{ fontFamily: 'var(--font-mono)' }}>
                          {ent.seq} {ent.action} {acl.type === 'extended' ? `${ent.protocol} ` : ''}
                          {ent.src.address} {ent.src.wildcard} ({ent.matches} hits)
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </form>

            <div className="devcfg-section">
              <div className="devcfg-section-head">
                <h3>NAT / PAT Overload</h3>
                <span className="muted small">{router.nat.table().length} translations</span>
              </div>
              <form onSubmit={addPatOverload} className="devcfg-grid-3">
                <label className="devcfg-field">
                  PAT ACL
                  <input type="text" value={patAcl} onChange={(e) => setPatAcl(e.target.value)} placeholder="10" />
                </label>
                <label className="devcfg-field">
                  Outside Interface
                  <select value={patOutIf} onChange={(e) => setPatOutIf(e.target.value)}>
                    {router.interfaces.map((i) => (
                      <option key={i.name} value={i.name}>
                        {shortName(i.name)}
                      </option>
                    ))}
                  </select>
                </label>
                <div style={{ display: 'flex', alignItems: 'flex-end' }}>
                  <button type="submit" className="btn-primary btn-sm" style={{ width: '100%' }}>
                    + PAT Overload
                  </button>
                </div>
              </form>

              <form onSubmit={addStaticNat} className="devcfg-grid-3">
                <label className="devcfg-field">
                  Inside Local
                  <input type="text" value={natLocal} onChange={(e) => setNatLocal(e.target.value)} placeholder="192.168.10.50" />
                </label>
                <label className="devcfg-field">
                  Inside Global
                  <input type="text" value={natGlobal} onChange={(e) => setNatGlobal(e.target.value)} placeholder="203.0.113.50" />
                </label>
                <div style={{ display: 'flex', alignItems: 'flex-end' }}>
                  <button type="submit" className="btn-sm" style={{ width: '100%' }}>
                    + Static NAT
                  </button>
                </div>
              </form>

              {(router.nat.statics.length > 0 || router.nat.rules.length > 0) && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--fs-sm)' }}>
                  {router.nat.rules.map((rl, i) => (
                    <div key={`r-${i}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <code>
                        PAT: ACL {rl.acl} → {rl.iface ? shortName(rl.iface) : rl.pool} {rl.overload ? 'overload' : ''}
                      </code>
                      <button
                        type="button"
                        className="btn-xs"
                        onClick={() => {
                          const cmd = `no ip nat inside source list ${rl.acl} ${rl.iface ? `interface ${rl.iface}` : `pool ${rl.pool}`}${rl.overload ? ' overload' : ''}`;
                          runIosCommands(router, ['conf t', cmd, 'end']);
                          notify('NAT rule removed', cmd);
                        }}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                  {router.nat.statics.map((st, i) => (
                    <div key={`s-${i}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <code>
                        Static: {st.local} ↔ {st.global}
                      </code>
                      <button
                        type="button"
                        className="btn-xs"
                        onClick={() => {
                          const cmd = `no ip nat inside source static ${st.local} ${st.global}`;
                          runIosCommands(router, ['conf t', cmd, 'end']);
                          notify('Static NAT removed', cmd);
                        }}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {/* ==================== SWITCH PORTS TAB ==================== */}
        {tab === 'ports' && sw && (
          <div className="devcfg-section">
            <div className="devcfg-section-head">
              <h3>{isVi ? 'Cấu hình cổng Switch' : 'Switchport Configuration'}</h3>
              <span className="muted small">
                {sw.ports.length} {isVi ? 'cổng vật lý' : 'physical ports'}
              </span>
              {canAddPorts && <button
                type="button"
                className="btn-xs"
                data-testid="cfg-add-switch-ports"
                disabled={sw.ports.length >= 48}
                title={isVi ? 'Gắn thêm 8 cổng (tối đa 48)' : 'Add 8 ports (max 48)'}
                onClick={() => {
                  const added = Math.min(8, 48 - sw.ports.length);
                  sw.addPorts(added);
                  notify(isVi ? `Đã thêm ${added} cổng (${sw.ports.length} cổng)` : `Added ${added} ports (${sw.ports.length} total)`);
                }}
              >
                + {isVi ? 'Thêm 8 cổng' : 'Add 8 ports'}
              </button>}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {sw.interfaces
                .filter((i) => i.kind === 'physical' || i.kind === 'port-channel')
                .map((iface) => (
                  <button
                    key={iface.name}
                    type="button"
                    data-testid={`cfg-sw-port-${shortName(iface.name)}`}
                    className={activeIface?.name === iface.name ? 'btn-primary btn-xs' : 'btn-xs'}
                    onClick={() => setSelectedIfName(iface.name)}
                  >
                    {shortName(iface.name)} · {iface.errDisabled ? 'ERR' : iface.mode === 'trunk' ? 'Trunk' : `V${iface.accessVlan}`}
                    {iface.channelGroup ? ` Po${iface.channelGroup.id}` : ''}
                  </button>
                ))}
            </div>

            {activeIface && (
              <form onSubmit={applySwitchPort} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {activeIface.errDisabled && (
                  <div className="devcfg-feedback" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span>
                      err-disabled ({activeIface.errDisabled})
                    </span>
                    <button
                      type="button"
                      className="btn-xs btn-primary"
                      onClick={() => {
                        runIosCommands(sw, ['conf t', `interface ${activeIface.name}`, 'shutdown', 'no shutdown', 'end']);
                        notify(`Recovered ${shortName(activeIface.name)}`, `int ${shortName(activeIface.name)} ; shut ; no shut`);
                      }}
                    >
                      {isVi ? 'Khôi phục cổng' : 'Recover Port'}
                    </button>
                  </div>
                )}

                <div className="devcfg-grid-2">
                  <label className="devcfg-field">
                    Mode
                    <select value={swMode} onChange={(e) => setSwMode(e.target.value as 'access' | 'trunk')}>
                      <option value="access">Access</option>
                      <option value="trunk">Trunk (802.1Q)</option>
                    </select>
                  </label>
                  <label className="devcfg-field">
                    Description
                    <input type="text" value={ifDesc} onChange={(e) => setIfDesc(e.target.value)} placeholder="Uplink / Workstation" />
                  </label>
                </div>

                {swMode === 'access' ? (
                  <div className="devcfg-grid-2">
                    <label className="devcfg-field">
                      Access VLAN
                      <input type="number" data-testid="cfg-sw-access-vlan" value={swAccessVlan} onChange={(e) => setSwAccessVlan(e.target.value)} />
                    </label>
                    <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 6 }}>
                      <label className="toolbar-check">
                        <input type="checkbox" checked={swPortfast} onChange={(e) => setSwPortfast(e.target.checked)} />
                        PortFast
                      </label>
                      <label className="toolbar-check">
                        <input type="checkbox" checked={swBpduGuard} onChange={(e) => setSwBpduGuard(e.target.checked)} />
                        BPDU Guard
                      </label>
                    </div>
                  </div>
                ) : (
                  <div className="devcfg-grid-2">
                    <label className="devcfg-field">
                      Native VLAN
                      <input type="number" value={swNativeVlan} onChange={(e) => setSwNativeVlan(e.target.value)} />
                    </label>
                    <label className="devcfg-field">
                      Allowed VLANs
                      <input type="text" value={swAllowedVlans} onChange={(e) => setSwAllowedVlans(e.target.value)} placeholder="all or 10,20" />
                    </label>
                  </div>
                )}

                {/* EtherChannel */}
                <div className="devcfg-grid-2">
                  <label className="devcfg-field">
                    EtherChannel Group (1–48)
                    <input type="number" value={swChannelGroup} onChange={(e) => setSwChannelGroup(e.target.value)} placeholder="None" />
                  </label>
                  <label className="devcfg-field">
                    Channel Mode
                    <select value={swChannelMode} onChange={(e) => setSwChannelMode(e.target.value as ChannelMode)}>
                      <option value="active">active (LACP)</option>
                      <option value="passive">passive (LACP)</option>
                      <option value="desirable">desirable (PAgP)</option>
                      <option value="auto">auto (PAgP)</option>
                      <option value="on">on (Static)</option>
                    </select>
                  </label>
                </div>

                {/* Port Security (Access ports only) */}
                {swMode === 'access' && activeIface.kind === 'physical' && (
                  <div style={{ padding: 10, borderRadius: 6, border: '1px solid var(--border)', background: 'var(--panel)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <label className="toolbar-check">
                        <input type="checkbox" checked={swPsEnabled} onChange={(e) => setSwPsEnabled(e.target.checked)} />
                        <strong>Port Security</strong>
                      </label>
                      <label className="toolbar-check">
                        <input type="checkbox" checked={swPsSticky} disabled={!swPsEnabled} onChange={(e) => setSwPsSticky(e.target.checked)} />
                        Sticky MAC
                      </label>
                    </div>
                    {swPsEnabled && (
                      <div className="devcfg-grid-2">
                        <label className="devcfg-field">
                          Max MACs
                          <input type="number" value={swPsMax} onChange={(e) => setSwPsMax(e.target.value)} />
                        </label>
                        <label className="devcfg-field">
                          Violation
                          <select value={swPsViolation} onChange={(e) => setSwPsViolation(e.target.value as ViolationMode)}>
                            <option value="shutdown">shutdown</option>
                            <option value="restrict">restrict</option>
                            <option value="protect">protect</option>
                          </select>
                        </label>
                      </div>
                    )}
                  </div>
                )}

                <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
                  <label className="toolbar-check">
                    <input type="checkbox" checked={ifAdminUp} onChange={(e) => setIfAdminUp(e.target.checked)} />
                    no shutdown
                  </label>
                  <label className="toolbar-check">
                    <input type="checkbox" checked={swRootGuard} onChange={(e) => setSwRootGuard(e.target.checked)} />
                    Root Guard
                  </label>
                  <label className="toolbar-check">
                    <input type="checkbox" checked={swSnoopTrust} onChange={(e) => setSwSnoopTrust(e.target.checked)} />
                    DHCP Snooping Trust
                  </label>
                  <button type="submit" className="btn-primary" data-testid="cfg-sw-apply-port">
                    {isVi ? `Lưu ${shortName(activeIface.name)}` : `Apply ${shortName(activeIface.name)}`}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* ==================== SWITCH VLAN & L3 TAB ==================== */}
        {tab === 'vlans' && sw && (
          <>
            <form className="devcfg-section" onSubmit={createVlan}>
              <h3>{isVi ? 'Danh sách VLAN' : 'VLAN database'}</h3>
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                <label className="devcfg-field" style={{ width: 90 }}>
                  VLAN ID
                  <input type="number" data-testid="cfg-vlan-id" value={newVlanId} onChange={(e) => setNewVlanId(e.target.value)} />
                </label>
                <label className="devcfg-field" style={{ flex: 1 }}>
                  {isVi ? 'Tên VLAN' : 'VLAN name'}
                  <input type="text" data-testid="cfg-vlan-name" value={newVlanName} onChange={(e) => setNewVlanName(e.target.value)} />
                </label>
                <button type="submit" className="btn-primary" data-testid="cfg-vlan-create">
                  + VLAN
                </button>
              </div>
              <table className="academy-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>VLAN</th>
                    <th>{isVi ? 'Thao tác' : 'Action'}</th>
                  </tr>
                </thead>
                <tbody>
                  {[...sw.vlans.entries()].map(([vid, vname]) => (
                    <tr key={vid}>
                      <td>{vid}</td>
                      <td>
                        <button type="button" className="btn-xs" data-testid={'svi-select-' + vid}
                          aria-pressed={sviVlan === String(vid)}
                          onClick={(e) => {
                            setSviVlan(String(vid));
                            e.currentTarget.closest('.devcfg-body')?.querySelector<HTMLInputElement>('[data-testid="svi-ip"]')?.focus();
                          }}>{vname}</button>
                        {sw.svi(vid)?.ip && <div className="muted small">{sw.svi(vid)?.ip?.address}/{sw.svi(vid)?.ip?.prefix}</div>}
                      </td>
                      <td>
                        {vid > 1 ? (
                          <button
                            type="button"
                            className="btn-xs"
                            onClick={() => {
                              runIosCommands(sw, ['conf t', `no vlan ${vid}`, 'end']);
                              notify(`Deleted VLAN ${vid}`, `no vlan ${vid}`);
                            }}
                          >
                            ✕
                          </button>
                        ) : (
                          <span className="muted small">default</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </form>

            <form className="devcfg-section" onSubmit={applySwitchSvi}>
              <div className="devcfg-section-head">
                <h3>SVI & Layer 3</h3>
                <label className="toolbar-check">
                  <input
                    type="checkbox"
                    checked={sw.ipRouting}
                    onChange={(e) => {
                      const cmd = e.target.checked ? 'ip routing' : 'no ip routing';
                      runIosCommands(sw, ['conf t', cmd, 'end']);
                      notify(e.target.checked ? 'Layer 3 ip routing ON' : 'ip routing OFF', cmd);
                    }}
                  />
                  ip routing
                </label>
              </div>
              <div className="devcfg-grid-3">
                <label className="devcfg-field">
                  VLAN #
                  <input type="number" value={sviVlan} onChange={(e) => setSviVlan(e.target.value)} />
                </label>
                <label className="devcfg-field">
                  SVI IPv4
                  <input type="text" data-testid="svi-ip" value={sviIp} onChange={(e) => setSviIp(e.target.value)} placeholder="192.168.10.2" />
                </label>
                <label className="devcfg-field">
                  {isVi ? 'Mặt nạ mạng' : 'Mask'}
                  <input type="text" value={sviMask} onChange={(e) => setSviMask(e.target.value)} />
                </label>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <label className="devcfg-field" style={{ flex: 1, minWidth: 150 }}>
                  {isVi ? 'Chuyển tiếp DHCP đến' : 'DHCP relay servers'}
                  <input data-testid="svi-helpers" value={sviHelpers} onChange={(e) => setSviHelpers(e.target.value)}
                    placeholder={isVi ? 'Để trống để tắt' : 'Leave empty to disable'} />
                </label>
                <button type="submit" data-testid="svi-save" className="btn-primary btn-sm" style={{alignSelf:'flex-end'}}>
                  {isVi ? 'Lưu SVI' : 'Apply SVI'}
                </button>
              </div>
              <div className="web-actions">
                <input
                  type="text"
                  value={swDefGw}
                  onChange={(e) => setSwDefGw(e.target.value)}
                  placeholder="Default GW (192.168.10.1)"
                  style={{ flex: 1, minWidth: 140 }}
                />
                <button
                  type="button"
                  className="btn-sm"
                  onClick={() => {
                    if (!isValidIp(swDefGw.trim())) return;
                    const cmd = `ip default-gateway ${swDefGw.trim()}`;
                    runIosCommands(sw, ['conf t', cmd, 'end']);
                    notify(`Default GW → ${swDefGw.trim()}`, cmd);
                  }}
                >
                  {isVi ? "Đặt gateway" : "Set GW"}
                </button>
              </div>
            </form>
          </>
        )}

        {/* ==================== SWITCH STP & SECURITY TAB ==================== */}
        {tab === 'stp' && sw && (
          <>
            <div className="devcfg-section">
              <div className="devcfg-section-head">
                <h3>Spanning Tree Protocol (STP)</h3>
                <div className="devcfg-mode-switch">
                  <button
                    type="button"
                    data-testid="cfg-stp-mode-pvst"
                    className={sw.stp.mode === 'pvst' ? 'active' : ''}
                    onClick={() => {
                      runIosCommands(sw, ['conf t', 'spanning-tree mode pvst', 'end']);
                      notify('STP Mode → PVST+', 'spanning-tree mode pvst');
                    }}
                  >
                    PVST+
                  </button>
                  <button
                    type="button"
                    data-testid="cfg-stp-mode-rapid"
                    className={sw.stp.mode === 'rapid-pvst' ? 'active' : ''}
                    onClick={() => {
                      runIosCommands(sw, ['conf t', 'spanning-tree mode rapid-pvst', 'end']);
                      notify('STP Mode → Rapid PVST+', 'spanning-tree mode rapid-pvst');
                    }}
                  >
                    Rapid PVST+
                  </button>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                <label className="toolbar-check">
                  <input
                    type="checkbox"
                    checked={sw.stp.portfastDefault}
                    onChange={(e) => {
                      const cmd = e.target.checked ? 'spanning-tree portfast default' : 'no spanning-tree portfast default';
                      runIosCommands(sw, ['conf t', cmd, 'end']);
                      notify(e.target.checked ? 'PortFast Default ON' : 'PortFast Default OFF', cmd);
                    }}
                  />
                  PortFast Default
                </label>
                <label className="toolbar-check">
                  <input
                    type="checkbox"
                    checked={sw.stp.bpduGuardDefault}
                    onChange={(e) => {
                      const cmd = e.target.checked ? 'spanning-tree portfast bpduguard default' : 'no spanning-tree portfast bpduguard default';
                      runIosCommands(sw, ['conf t', cmd, 'end']);
                      notify(e.target.checked ? 'BPDU Guard Default ON' : 'BPDU Guard Default OFF', cmd);
                    }}
                  />
                  BPDU Guard Default
                </label>
              </div>

              {/* Per-VLAN Root Bridge Election Controls */}
              <table className="academy-table">
                <thead>
                  <tr>
                    <th>VLAN</th>
                    <th>Priority</th>
                    <th>Role</th>
                    <th>Quick Root</th>
                  </tr>
                </thead>
                <tbody>
                  {[...sw.vlans.keys()].sort((a, b) => a - b).map((vid) => {
                    const basePrio = sw.stp.priorities.get(vid) ?? 32768;
                    const isRoot = sw.stp.isRoot(vid);
                    const st = sw.stp.vlans.get(vid);
                    return (
                      <tr key={vid}>
                        <td>
                          <strong>{vid}</strong>
                        </td>
                        <td className="num">{basePrio}</td>
                        <td>
                          {isRoot ? (
                            <span className="ok-text">ROOT</span>
                          ) : (
                            <span className="muted small">
                              Cost {st?.rootCost ?? 0}
                            </span>
                          )}
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              className="btn-xs btn-primary"
                              data-testid={`cfg-stp-v${vid}-primary`}
                              onClick={() => {
                                const cmd = `spanning-tree vlan ${vid} root primary`;
                                const errs = runIosCommands(sw, ['conf t', cmd, 'end']);
                                notify(errs.length ? errs[0]! : `VLAN ${vid} → Root Primary`, cmd);
                              }}
                            >
                              Primary
                            </button>
                            <button
                              type="button"
                              className="btn-xs"
                              data-testid={`cfg-stp-v${vid}-secondary`}
                              onClick={() => {
                                const cmd = `spanning-tree vlan ${vid} root secondary`;
                                runIosCommands(sw, ['conf t', cmd, 'end']);
                                notify(`VLAN ${vid} → Root Secondary`, cmd);
                              }}
                            >
                              Backup
                            </button>
                            <button
                              type="button"
                              className="btn-xs"
                              title="Reset priority to 32768"
                              onClick={() => {
                                const cmd = `no spanning-tree vlan ${vid} priority`;
                                runIosCommands(sw, ['conf t', cmd, 'end']);
                                notify(`VLAN ${vid} priority reset`, cmd);
                              }}
                            >
                              32768
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {/* Custom Bridge Priority */}
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                <label className="devcfg-field" style={{ width: 90 }}>
                  VLAN(s)
                  <input type="text" value={stpCustomVlan} onChange={(e) => setStpCustomVlan(e.target.value)} placeholder="10" />
                </label>
                <label className="devcfg-field" style={{ flex: 1 }}>
                  Custom Priority
                  <select value={stpCustomPrio} onChange={(e) => setStpCustomPrio(e.target.value)}>
                    {STP_PRIORITIES.map((p) => (
                      <option key={p} value={String(p)}>
                        {p}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="btn-sm"
                  onClick={() => {
                    if (!stpCustomVlan.trim()) return;
                    const cmd = `spanning-tree vlan ${stpCustomVlan.trim()} priority ${stpCustomPrio}`;
                    const errs = runIosCommands(sw, ['conf t', cmd, 'end']);
                    notify(errs.length ? errs[0]! : `VLAN ${stpCustomVlan} priority ${stpCustomPrio}`, cmd);
                  }}
                >
                  {isVi ? 'Đặt Priority' : 'Set Priority'}
                </button>
              </div>
            </div>

            <div className="devcfg-section">
              <div className="devcfg-section-head">
                <h3>DHCP Snooping</h3>
                <span className="muted small">{sw.snooping.bindings.length} bindings</span>
              </div>
              <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                <label className="toolbar-check">
                  <input
                    type="checkbox"
                    checked={sw.snooping.enabled}
                    onChange={(e) => {
                      const cmd = e.target.checked ? 'ip dhcp snooping' : 'no ip dhcp snooping';
                      runIosCommands(sw, ['conf t', cmd, 'end']);
                      notify(e.target.checked ? 'DHCP Snooping ON' : 'DHCP Snooping OFF', cmd);
                    }}
                  />
                  ip dhcp snooping
                </label>
                <label className="toolbar-check">
                  <input
                    type="checkbox"
                    checked={sw.snooping.option82}
                    onChange={(e) => {
                      const cmd = e.target.checked ? 'ip dhcp snooping information option' : 'no ip dhcp snooping information option';
                      runIosCommands(sw, ['conf t', cmd, 'end']);
                      notify(e.target.checked ? 'Option 82 ON' : 'Option 82 OFF', cmd);
                    }}
                  />
                  Option 82
                </label>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
                <label className="devcfg-field" style={{ flex: 1 }}>
                  Snooped VLANs
                  <input type="text" value={snoopVlansDraft} onChange={(e) => setSnoopVlansDraft(e.target.value)} placeholder="10,20" />
                </label>
                <button
                  type="button"
                  className="btn-sm"
                  onClick={() => {
                    if (!snoopVlansDraft.trim()) return;
                    const cmd = `ip dhcp snooping vlan ${snoopVlansDraft.trim()}`;
                    const errs = runIosCommands(sw, ['conf t', cmd, 'end']);
                    notify(errs.length ? errs[0]! : `DHCP Snooping VLAN ${snoopVlansDraft}`, cmd);
                  }}
                >
                  {isVi ? 'Áp dụng VLAN' : 'Apply VLANs'}
                </button>
              </div>
            </div>
          </>
        )}

        {/* ==================== IOS SYSTEM & SSH TAB ==================== */}
        {tab === 'config' && ios && (
          <>
            <div className="devcfg-section">
              <div className="devcfg-section-head">
                <h3>{isVi ? 'Tên thiết bị & Lưu cấu hình' : 'Hostname & Save Config'}</h3>
                <button
                  type="button"
                  className="btn-primary btn-xs"
                  onClick={() => {
                    runIosCommands(ios, ['write memory']);
                    notify(isVi ? 'Đã lưu running-config → startup-config.' : 'Saved running-config to startup-config.', 'write memory');
                  }}
                >
                  Save (wr mem)
                </button>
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
                  {isVi ? 'Đổi Hostname' : 'Set Hostname'}
                </button>
              </div>
            </div>

            <form className="devcfg-section" onSubmit={applySshSetup}>
              <div className="devcfg-section-head">
                <h3>SSH & VTY Management</h3>
                <span className="muted small">
                  {ios.mgmt.sshEnabled ? `SSH v${ios.mgmt.sshVersionLabel} (${ios.mgmt.rsaModulus}b)` : 'SSH Disabled'}
                </span>
              </div>
              <div className="devcfg-grid-2">
                <label className="devcfg-field">
                  Domain Name
                  <input type="text" value={domainDraft} onChange={(e) => setDomainDraft(e.target.value)} placeholder="ccna.lab" />
                </label>
                <label className="devcfg-field">
                  Enable Secret (leave empty to keep)
                  <input type="password" value={enableSecretDraft} onChange={(e) => setEnableSecretDraft(e.target.value)} placeholder="••••••" />
                </label>
                <label className="devcfg-field">
                  VTY Transport Input
                  <select value={vtyTransport} onChange={(e) => setVtyTransport(e.target.value as 'ssh' | 'telnet' | 'all' | 'none')}>
                    <option value="ssh">ssh only</option>
                    <option value="telnet">telnet only</option>
                    <option value="all">all (ssh + telnet)</option>
                    <option value="none">none</option>
                  </select>
                </label>
                <label className="devcfg-field">
                  VTY Login Method
                  <select value={vtyLogin} onChange={(e) => setVtyLogin(e.target.value as 'local' | 'line' | 'none')}>
                    <option value="local">login local</option>
                    <option value="line">login (line password)</option>
                    <option value="none">no login</option>
                  </select>
                </label>
              </div>
              <div>
                <button type="submit" className="btn-primary btn-sm">
                  {isVi ? 'Lưu SSH / VTY & Tạo RSA Key' : 'Apply SSH / VTY & Gen RSA Key'}
                </button>
              </div>
            </form>

            <form className="devcfg-section" onSubmit={addLocalUser}>
              <div className="devcfg-section-head">
                <h3>{isVi ? 'Tài khoản cục bộ (Local Users)' : 'Local Users'}</h3>
                <span className="muted small">{ios.mgmt.users.size} user(s)</span>
              </div>
              <div className="devcfg-grid-3">
                <label className="devcfg-field">
                  Username
                  <input type="text" value={localUserName} onChange={(e) => setLocalUserName(e.target.value)} />
                </label>
                <label className="devcfg-field">
                  Privilege (0–15)
                  <input type="number" value={localUserPriv} onChange={(e) => setLocalUserPriv(e.target.value)} />
                </label>
                <label className="devcfg-field">
                  Secret Password
                  <input type="password" value={localUserPass} onChange={(e) => setLocalUserPass(e.target.value)} placeholder="cisco123" />
                </label>
              </div>
              <div>
                <button type="submit" className="btn-sm">
                  + Local User
                </button>
              </div>
              {ios.mgmt.users.size > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {[...ios.mgmt.users.values()].map((u) => (
                    <span key={u.name} className="pill-meta" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      {u.name} (priv {u.privilege})
                      <button
                        type="button"
                        className="link"
                        onClick={() => {
                          runIosCommands(ios, ['conf t', `no username ${u.name}`, 'end']);
                          notify(`Deleted user ${u.name}`, `no username ${u.name}`);
                        }}
                      >
                        ✕
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </form>

            <details className="lab-collapsible">
              <summary>Running Configuration (show running-config)</summary>
              <pre className="devcfg-terminal-out" data-testid="cfg-running-config" style={{ marginTop: 8, maxHeight: 240 }}>
                {runningConfig(ios)}
              </pre>
            </details>
          </>
        )}

        {/* ==================== AP CAPWAP TAB ==================== */}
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
