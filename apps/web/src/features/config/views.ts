/** Live tables beside the forms: what the device knows right now, straight from the engine. */
import { SIGNATURES, fingerprint, serialText, Router, CliSession, DROP_TEXT, Firewall, L3Device, connections, createShell, formatAce, formatNat, IosDevice, LightweightAp, Pc, Server, Switch, WirelessController, prefixToMask, shortName, type Device, type IpDevice, type PppSession, type SlaProbe, type TrackObject } from '@ccna-sim/engine';
import type { Label } from './model';

export interface Table {
  columns: Label[];
  rows: string[][];
  /** For log rows: 0 (emergencies) to 7 (debugging). */
  severity?: (number | undefined)[];
  /** What the row's button acts on; rows without a key have none. */
  keys?: (string | undefined)[];
}

type Kind = 'router' | 'switch' | 'firewall';

export interface View {
  id: string;
  label: Label;
  only?: Kind | Kind[];
  empty: Label;
  read: (d: IosDevice & IpDevice) => Table;
  action?: { label: Label; run: (d: IosDevice & IpDevice, key: string) => void };
  /** Show commands with more about the rows. */
  details?: { label: Label; commands: (d: IosDevice & IpDevice) => string[] };
}

const age = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, '0')).join(':');
};
const clock = (d: IosDevice) => d.network?.scheduler.now ?? 0;

const ROUTE_SOURCE: Record<string, string> = { C: 'Connected', L: 'Local', S: 'Static', O: 'OSPF', R: 'RIP', D: 'EIGRP', B: 'BGP', I: 'IS-IS', V: 'VPN' };

/** `*Mar  1 00:00:05.123: %LINK-3-UPDOWN: Interface ...` in its parts. */
export function parseLog(line: string): { time: string; tag: string; severity?: number; text: string } {
  const m = /^(.*?)(%[A-Z0-9_]+(?:-[A-Z0-9_]+)*?-([0-7])-[A-Z0-9_]+):\s*(.*)$/.exec(line);
  return m ? { time: m[1]!.replace(/:\s*$/, '').trim(), tag: m[2]!, severity: Number(m[3]), text: m[4]! } : { time: '', tag: '', text: line };
}

/** The interface multicast from an address must come in by. */
const comesInBy = (d: L3Device, from: string | undefined): string => {
  const back = from === undefined || d.answersTo(from) ? undefined : d.multicast.rpf(from);
  return back ? shortName(back.iface.name) : '';
};

const exec = (d: IosDevice, line: string): void => void new CliSession(d, { loggedIn: true, privilege: 15 }).execute(line);

const CHANNEL_FLAG: Record<string, string> = { P: '✓', D: 'down', I: 'stand-alone', s: 'suspended' };

export const viewsFor = (kind: Kind): View[] => VIEWS.filter((v) => !v.only || v.only === kind || v.only.includes(kind));

export const VIEWS: View[] = [
  {
    id: 'log', label: ['Nhật ký (log)', 'Log'], empty: ['Chưa có thông điệp nào.', 'No messages yet.'],
    read: (d) => {
      const entries = d.log.map(parseLog).reverse();
      return { columns: [['Thời gian', 'Time'], ['Mức', 'Severity'], ['Mã', 'Code'], ['Nội dung', 'Message']], rows: entries.map((e) => [e.time, e.severity === undefined ? '' : String(e.severity), e.tag, e.text]), severity: entries.map((e) => e.severity) };
    },
  },
  {
    id: 'routes', label: ['Bảng định tuyến', 'Routing table'], empty: ['Chưa có route nào.', 'No routes yet.'],
    read: (d) => ({
      columns: [['Nguồn', 'Source'], ['Mạng', 'Network'], ['Next hop', 'Next hop'], ['Cổng', 'Interface'], ['AD/Metric', 'AD/Metric'], ['Tuổi', 'Age']],
      rows: [...d.routingTable(), ...(d.ipv6.activeInterfaces().length ? d.ipv6.routingTable() : [])].map((r) => [`${r.code} ${ROUTE_SOURCE[r.code] ?? ''}`.trim(), `${r.network}/${r.prefix}`, r.nextHop ?? '', r.discard ? 'Null0' : r.iface ? r.iface.nameif ?? shortName(r.iface.name) : '', `${r.ad}/${r.metric}`, r.learnedAt === undefined ? '' : age(clock(d) - r.learnedAt)]),
    }),
  },
  {
    id: 'arp', label: ['Bảng ARP', 'ARP table'], empty: ['Bảng ARP đang trống.', 'The ARP table is empty.'],
    read: (d) => ({
      columns: [['Địa chỉ', 'Address'], ['MAC', 'MAC'], ['Cổng', 'Interface'], ['Tuổi', 'Age']],
      rows: [...d.interfaces.filter((i) => i.ip && i.isUp).map((i) => [i.ip!.address, i.mac, shortName(i.name), '-']), ...[...d.arpTable].map(([ip, e]) => [ip, e.mac, shortName(e.iface.name), age(clock(d) - e.learnedAt)])],
    }),
  },
  {
    id: 'mac', only: 'switch', label: ['Bảng MAC', 'MAC table'], empty: ['Switch chưa học MAC nào.', 'The switch has not learned any address yet.'],
    read: (d) => ({
      columns: [['VLAN', 'VLAN'], ['MAC', 'MAC'], ['Loại', 'Type'], ['Cổng', 'Port']],
      rows: d instanceof Switch ? [...d.extras.staticMacs.map((m) => [String(m.vlan), m.mac, 'STATIC', m.port === undefined ? 'drop' : shortName(m.port)]), ...d.macTable.filter((e) => d.macLookup(e.vlan, e.mac) === e).map((e) => [String(e.vlan), e.mac, 'DYNAMIC', shortName(e.port.name)])] : [],
    }),
  },
  {
    id: 'neighbors', label: ['Láng giềng', 'Neighbors'], empty: ['Chưa thấy láng giềng nào.', 'No neighbors yet.'],
    read: (d) => {
      const rows: string[][] = [];
      if (d instanceof L3Device) {
        for (const p of [...d.ospf.values(), ...d.ospf6.values()]) for (const { oi, n } of p.neighbors()) rows.push([`${p.v6 ? 'OSPFv3' : 'OSPF'} ${p.pid}`, n.routerId, n.address, shortName(oi.iface.name), n.state]);
        for (const p of [...d.eigrp.values(), ...d.eigrp6.values()]) for (const n of p.neighborTable.values()) rows.push([`EIGRP${p.v6 ? ' IPv6' : ''} ${p.as}`, '', n.address, shortName(n.iface.name), n.up ? 'Up' : 'Pending']);
        for (const p of d.isis.values()) for (const a of p.adjacencies.values()) rows.push([`IS-IS L${a.level}`, p.nameOf(a.system), a.ip ?? a.ip6 ?? '', shortName(a.iface.name), a.state]);
        for (const n of d.bgp?.neighbors.values() ?? []) rows.push([`BGP AS ${n.remoteAs}`, '', n.address, '', n.state]);
      }
      for (const kind of ['cdp', 'lldp'] as const) for (const n of d.discovery.neighbors(kind)) rows.push([kind.toUpperCase(), n.pdu.deviceId, '', shortName(n.local.name), shortName(n.pdu.portId)]);
      return { columns: [['Giao thức', 'Protocol'], ['Tên / Router ID', 'Name / router ID'], ['Địa chỉ', 'Address'], ['Cổng', 'Interface'], ['Trạng thái / cổng bên kia', 'State / far port']], rows };
    },
  },
  {
    id: 'counters', label: ['Bộ đếm cổng', 'Port counters'], empty: ['Không có cổng.', 'No ports.'],
    read: (d) => ({
      columns: [['Cổng', 'Port'], ['Trạng thái', 'Status'], ['IP', 'IP'], ['Gói vào', 'Packets in'], ['Byte vào', 'Bytes in'], ['Gói ra', 'Packets out'], ['Byte ra', 'Bytes out']],
      rows: d.interfaces.map((i) => [shortName(i.name), !i.adminUp ? 'admin down' : i.isUp ? 'up' : 'down', i.ip ? `${i.ip.address} ${prefixToMask(i.ip.prefix)}` : '', ...COUNTERS.map((k) => String(i.counters[k]))]),
    }),
  },
  {
    id: 'conns', only: 'firewall', label: ['Kết nối đang mở', 'Connections'], empty: ['Chưa có kết nối nào đi qua.', 'Nothing is passing through.'],
    read: (d) => ({
      columns: [['Giao thức', 'Protocol'], ['Từ', 'From'], ['Nguồn', 'Source'], ['Đến', 'To'], ['Đích', 'Destination'], ['Trạng thái', 'State'], ['Rảnh', 'Idle'], ['Byte', 'Bytes']],
      rows: d instanceof Firewall ? connections(d).map((c) => [c.protocol.toUpperCase(), c.inIf.nameif ?? '', `${c.src}:${c.srcPort}${c.mappedSrc !== c.src ? ` (${c.mappedSrc}:${c.mappedSrcPort})` : ''}`, c.outIf.nameif ?? '', `${c.dst}:${c.dstPort}${c.mappedDst !== c.dst ? ` (${c.mappedDst})` : ''}`, `${c.state}${c.inVpn || c.outVpn ? ', VPN' : ''}`, age(clock(d) - c.last), String(c.bytes)]) : [],
    }),
  },
  {
    id: 'xlates', only: 'firewall', label: ['Bản dịch NAT (xlate)', 'NAT translations (xlate)'], empty: ['Chưa có bản dịch nào đang dùng. Bản dịch xuất hiện khi có máy đi qua một quy tắc NAT động.', 'No translations in use. One appears when a host goes out through a dynamic rule.'],
    read: (d) => ({
      columns: [['Giao thức', 'Protocol'], ['Từ', 'From'], ['Địa chỉ thật', 'Real address'], ['Ra', 'To'], ['Đổi thành', 'Translated to'], ['Kiểu', 'Type'], ['Rảnh', 'Idle']],
      rows: d instanceof Firewall ? d.engine.nat.xlates.map((x) => [x.protocol.toUpperCase(), x.realIf, `${x.real}${x.realPort === undefined ? '' : `:${x.realPort}`}`, x.mappedIf, `${x.mapped}${x.mappedPort === undefined ? '' : `:${x.mappedPort}`}`, x.pat ? 'PAT' : 'NAT', age(clock(d) - x.last)]) : [],
    }),
  },
  {
    id: 'zoneSessions', only: 'router', label: ['Phiên qua tường lửa theo vùng', 'Zone firewall sessions'], empty: ['Chưa có phiên nào. Tạo vùng và chính sách ở mục Tường lửa theo vùng.', 'No sessions. Create zones and policies under Zone-based firewall.'],
    read: (d) => ({
      columns: [['Cặp vùng', 'Zone pair'], ['Loại lưu lượng', 'Class'], ['Dịch vụ', 'Service'], ['Nguồn', 'Source'], ['Đích', 'Destination'], ['Trạng thái', 'State'], ['Rảnh', 'Idle'], ['Byte đi / về', 'Bytes out / back']],
      rows: d instanceof Router && !(d instanceof Firewall) ? [...d.zones.sessions.values()].map((s) => [s.pair, s.className, s.service, `${s.src}:${s.srcPort}`, `${s.dst}:${s.dstPort}`, s.state, age(clock(d) - s.last), `${s.bytes.initiator} / ${s.bytes.responder}`]) : [],
    }),
  },
  {
    id: 'mroute', only: ['router', 'switch'], label: ['Cây multicast', 'Multicast trees'], empty: ['Chưa có luồng multicast nào. Bật ở mục Multicast.', 'No multicast streams. Turn it on under Multicast.'],
    read: (d) => ({
      columns: [['Nguồn', 'Source'], ['Nhóm', 'Group'], ['Vào từ', 'Comes in by'], ['Ra', 'Goes out by'], ['Cờ', 'Flags'], ['Gói', 'Packets']],
      rows: d instanceof L3Device ? [...d.multicast.entries.values()].map((e) => [e.source ?? '*', e.group, comesInBy(d, e.source ?? d.multicast.rp(e.group)), [...d.multicast.outgoing(e)].map((i) => shortName(i.name)).join(', '), d.multicast.flags(e), String(e.packets)]) : [],
    }),
  },
  {
    id: 'snooped', only: 'switch', label: ['Nhóm multicast theo cổng', 'Multicast groups by port'], empty: ['Chưa có máy nào xin nhóm multicast.', 'Nobody asked for a multicast group.'],
    read: (d) => ({
      columns: [['VLAN', 'VLAN'], ['Nhóm', 'Group'], ['Cổng', 'Ports']],
      rows: d instanceof Switch ? d.igmpSnooping.list().map((g) => [String(g.vlan), g.group, [...new Set([...g.entry.ports.keys(), ...g.entry.statics])].map((i) => shortName(i.name)).join(', ')]) : [],
    }),
  },
  {
    id: 'rules', only: 'firewall', label: ['Lượt khớp chính sách', 'Policy hits'], empty: ['Chưa có quy tắc nào.', 'No rules yet.'],
    read: (d) => ({
      columns: [['Danh sách', 'List'], ['#', '#'], ['Quy tắc', 'Rule'], ['Số lần khớp', 'Hits']],
      rows: d instanceof Firewall ? [...[...d.engine.policy.acls.values()].flatMap((a) => a.entries.flatMap((e, k) => (e.action === 'remark' ? [] : [[a.name, String(k + 1), formatAce(e), String(e.hits)]]))), ...d.engine.nat.rules().map((r, k) => ['NAT', String(k + 1), `${r.object ? `${r.object}: ` : ''}${formatNat(r)}`, String(r.translated + r.untranslated)])] : [],
    }),
  },
  {
    id: 'drops', only: 'firewall', label: ['Gói bị chặn', 'Dropped packets'], empty: ['Chưa chặn gói nào.', 'Nothing dropped yet.'],
    read: (d) => ({
      columns: [['Lý do', 'Reason'], ['Mã', 'Code'], ['Số gói', 'Packets']],
      rows: d instanceof Firewall ? [...d.engine.drops].sort((a, b) => b[1] - a[1]).map(([code, n]) => [DROP_TEXT[code], code, String(n)]) : [],
    }),
  },
  {
    id: 'tunnels', only: 'firewall', label: ['Đường hầm VPN', 'VPN tunnels'], empty: ['Chưa có đường hầm nào. Đường hầm lên khi có gói đầu tiên cần đi qua.', 'No tunnels yet. One comes up with the first packet that needs it.'],
    read: (d) => ({
      columns: [['Đầu bên kia', 'Peer'], ['Trạng thái', 'State'], ['Mã hóa', 'Encryption'], ['Lên từ', 'Up for'], ['Gói gửi', 'Sent'], ['Gói nhận', 'Received'], ['Lỗi', 'Error']],
      rows: d instanceof Firewall ? [...d.vpn.tunnels.values()].map((t) => [t.peer, t.state, (t.state === 'up' && t.esp) || '', t.upSince === undefined ? '' : age(clock(d) - t.upSince), String(t.sent.packets), String(t.received.packets), t.error ?? '']) : [],
    }),
  },
  {
    id: 'certificates', only: ['router', 'firewall'], label: ['Chứng chỉ', 'Certificates'], empty: ['Chưa có trustpoint nào. Tạo ở mục Chứng chỉ (PKI).', 'No trustpoints. Create one under Certificates (PKI).'],
    read: (d) => {
      const list = [...d.pki.trustpoints.values()];
      return {
        columns: [['Trustpoint', 'Trustpoint'], ['Tên', 'Subject'], ['Người ký', 'Signed by'], ['Hết hạn', 'Expires'], ['Tình trạng', 'State'], ['Dấu vân tay', 'Fingerprint']],
        rows: list.map((t) => {
          const [own, by] = [d.pki.chainOf(t)[0], t.authority?.[0]];
          return [t.name, own?.subject ?? t.subject, own ? (own.issuer === own.subject ? '(tự ký / itself)' : own.issuer) : by?.subject ?? '', own ? new Date(own.to).toISOString().slice(0, 10) : '', own ? (d.pki.problem([own, ...(t.authority ?? [])]) ?? (own.ca ? 'CA' : 'OK')) : by ? 'chưa cấp / not issued' : 'chưa có / none', own ? fingerprint(own).slice(0, 16) : ''];
        }),
        keys: list.map((t) => (t.enrollment === 'url' ? t.name : undefined)),
      };
    },
    action: { label: ['Lấy chứng chỉ', 'Get certificate'], run: (d, name) => {
      const word = d instanceof Firewall ? 'ca' : 'pki';
      const cli = new CliSession(d, { loggedIn: true, privilege: 15 });
      cli.execute('configure terminal');
      if (!d.pki.trustpoints.get(name)?.authority) cli.execute(`crypto ${word} authenticate ${name}`);
      cli.execute(`crypto ${word} enroll ${name}`);
    } },
  },
  {
    id: 'cert-requests', only: ['router', 'firewall'], label: ['Yêu cầu cấp chứng chỉ', 'Certificate requests'], empty: ['Không có yêu cầu nào đang chờ.', 'No requests are waiting.'],
    read: (d) => {
      const list = d.pki.server?.waiting ?? [];
      return { columns: [['Số', 'Number'], ['Từ', 'From'], ['Tên', 'Subject'], ['Loại', 'Kind'], ['Tình trạng', 'State']], rows: list.map((w) => [String(w.id), w.from, w.request.subject, w.request.ca ? 'CA' : '', w.granted ? 'đã duyệt, chờ thiết bị lấy / granted' : 'chờ duyệt / waiting']), keys: list.map((w) => (w.granted ? undefined : String(w.id))) };
    },
    action: { label: ['Duyệt', 'Grant'], run: (d, id) => void d.pki.grant(Number(id)) },
  },
  {
    id: 'cert-issued', only: ['router', 'firewall'], label: ['Chứng chỉ đã cấp', 'Issued certificates'], empty: ['Chưa cấp chứng chỉ nào.', 'No certificates issued.'],
    read: (d) => {
      const list = d.pki.server?.entries ?? [];
      return { columns: [['Số sê-ri', 'Serial'], ['Tên', 'Subject'], ['Hết hạn', 'Expires'], ['Tình trạng', 'State']], rows: list.map((e) => [serialText(e.serial), e.subject, new Date(e.to).toISOString().slice(0, 10), e.revoked ? 'đã thu hồi / revoked' : 'OK']), keys: list.map((e) => (e.revoked ? undefined : String(e.serial))) };
    },
    action: { label: ['Thu hồi', 'Revoke'], run: (d, serial) => void d.pki.revoke(Number(serial)) },
  },
  {
    id: 'port-channels', only: 'firewall', label: ['Port-channel', 'Port-channels'], empty: ['Chưa có port-channel nào.', 'No port-channels.'],
    read: (d) => ({
      columns: [['Port-channel', 'Port-channel'], ['Trạng thái', 'State'], ['Giao thức', 'Protocol'], ['Cổng', 'Port'], ['Trong nhóm', 'In the bundle']],
      rows: d instanceof Firewall ? d.channels().flatMap((v) => v.members.map((m) => [shortName(v.po.name), v.po.isUp ? 'up' : 'down', v.protocol === 'on' ? 'on' : 'LACP', shortName(m.port.name), CHANNEL_FLAG[m.flag] ?? m.flag])) : [],
    }),
  },
  {
    id: 'tls', only: 'firewall', label: ['Giải mã HTTPS', 'HTTPS decryption'], empty: ['Chưa có chính sách giải mã nào.', 'No decryption policies.'],
    read: (d) => ({
      columns: [['Chính sách', 'Policy'], ['Đang dùng', 'In use'], ['Ký lại', 'Signed again'], ['Bằng khóa máy chủ', 'With the server key'], ['Bỏ qua', 'Bypassed'], ['Không đọc', 'Left alone']],
      rows: d instanceof Firewall ? [...d.engine.sslPolicies.values()].map((p) => [p.name, d.engine.activeSsl === p.name ? '✓' : '', String(p.counts.resign), String(p.counts['known-key']), String(p.counts.bypass), String(p.counts.untouched)]) : [],
    }),
  },
  {
    id: 'vpn-users', only: 'firewall', label: ['Người dùng VPN', 'VPN users'], empty: ['Chưa có ai kết nối VPN.', 'Nobody is connected to the VPN.'],
    read: (d) => {
      const list = d instanceof Firewall ? [...d.users.sessions.values()] : [];
      return {
        columns: [['Người dùng', 'User'], ['IP trong VPN', 'VPN address'], ['IP bên ngoài', 'Public address'], ['Kiểu', 'Type'], ['Hồ sơ', 'Profile'], ['Chính sách', 'Policy'], ['Đã kết nối', 'Connected for'], ['Byte gửi', 'Bytes sent'], ['Byte nhận', 'Bytes received']],
        rows: list.map((x) => [x.user, [x.address, x.address6].filter((a, k, l) => a && l.indexOf(a) === k).join(', '), x.publicIp, x.ike ? 'IKEv2/IPsec' : 'TLS', x.profile, x.policy, age(clock(d) - x.since), String(x.sent.bytes), String(x.received.bytes)]),
        keys: list.map((x) => x.user),
      };
    },
    action: { label: ['Ngắt', 'Disconnect'], run: (d, user) => exec(d, `vpn-sessiondb logoff name ${user}`) },
  },
  {
    id: 'pppoe', only: ['router', 'firewall'], label: ['Phiên PPPoE', 'PPPoE sessions'], empty: ['Không có phiên PPPoE nào.', 'No PPPoE sessions.'],
    read: (d) => {
      const p = d instanceof Router || d instanceof Firewall ? d.pppoe : undefined;
      const row = (role: string, x: PppSession | undefined, port: string, error = '') => [role, shortName(port), x?.user ?? '', x ? (x.state === 'up' ? 'up' : x.state) : 'down', x?.local ?? '', x?.peer ?? '', x?.upSince === undefined ? '' : age(clock(d) - x.upSince), x?.auth?.toUpperCase() ?? '', x?.state === 'up' ? '' : error];
      return {
        columns: [['Vai trò', 'Role'], ['Cổng', 'Port'], ['Tài khoản', 'Account'], ['Trạng thái', 'State'], ['IP ở đây', 'Address here'], ['IP bên kia', 'Address there'], ['Đã kết nối', 'Connected for'], ['Xác thực', 'Login'], ['Lỗi gần nhất', 'Last error']],
        rows: p ? [...[...p.dials.values()].map((x) => row('client', x.session, x.spec.ether.name, x.error)), ...[...p.served.values()].map((x) => row('server', x, x.ether.name))] : [],
      };
    },
  },
  {
    id: 'lines', label: ['Đường truyền', 'Lines'], empty: ['Chưa theo dõi đường nào. Đặt ở mục Theo dõi đường truyền.', 'No line is watched yet. Set one up under Line monitoring.'],
    read: (d) => {
      const { slas = new Map<number, SlaProbe>(), tracks = new Map<number, TrackObject>() } = d instanceof L3Device ? d.tracking : {};
      return {
        columns: [['Theo dõi', 'Track'], ['Dựa vào', 'Follows'], ['Trạng thái', 'State'], ['Độ trễ', 'Round trip'], ['Thành công', 'Answered'], ['Mất', 'Lost'], ['Số lần đổi', 'Changes'], ['Route phụ thuộc', 'Routes that depend on it']],
        rows: [...tracks.values()].map((x) => {
          const p = x.sla === undefined ? undefined : slas.get(x.sla);
          return [String(x.id), x.iface ? shortName(x.iface) : `ping ${p?.target ?? '?'}`, x.up ? 'up' : 'down', p?.ok && p.rttMs !== undefined ? `${Math.round(p.rttMs * 10) / 10} ms` : '', p ? String(p.successes) : '', p ? String(p.failures) : '', String(x.changes), d instanceof L3Device ? d.staticRoutes.filter((r) => r.track === x.id).map((r) => `${r.network}/${r.prefix} ${r.nextHop ?? r.exitInterface ?? ''}`).join(', ') : ''];
        }),
      };
    },
  },
  {
    id: 'attacks', only: 'firewall', label: ['Tấn công (IPS)', 'Attacks (IPS)'], empty: ['IPS chưa thấy tấn công nào. Bật IPS ở mục Kiểm tra gói và giới hạn.', 'No attacks seen. Turn IPS on under Inspection and limits.'],
    read: (d) => ({
      columns: [['Cách đây', 'Ago'], ['Mẫu', 'Signature'], ['Nguồn', 'Source'], ['Đích', 'Destination'], ['Xử lý', 'Action'], ['Yêu cầu', 'Request']],
      rows: d instanceof Firewall ? [...d.engine.ips.events].reverse().map((e) => [age(clock(d) - e.at), `${e.signature} ${SIGNATURES.find((s) => s.id === e.signature)?.name ?? ''}`, e.src, e.dst, e.blocked ? 'blocked' : 'reported', e.request]) : [],
    }),
  },
  {
    id: 'files', only: 'firewall', label: ['Tệp (sandbox)', 'Files (sandbox)'], empty: ['Chưa có tệp nào đi qua. Bật kiểm tra tệp ở mục Kiểm tra gói và giới hạn.', 'No files seen. Turn file checks on under Inspection and limits.'],
    read: (d) => ({
      columns: [['Cách đây', 'Ago'], ['Tệp', 'File'], ['Kết luận', 'Verdict'], ['Điểm', 'Score'], ['Hành vi', 'Behaviour'], ['Máy đã nhận', 'Received by'], ['Số lần chặn', 'Blocked'], ['SHA-256', 'SHA-256']],
      rows: d instanceof Firewall ? [...d.engine.sandbox.files.values()].reverse().map((f) => [age(clock(d) - f.since), f.name, f.verdict ?? 'analysing', f.verdict ? String(f.score) : '', f.verdict ? f.does.join(', ') : '', [...f.receivers].join(', '), String(f.blocked), f.hash.slice(0, 16)]) : [],
    }),
    details: { label: ['Tệp đã làm gì trong máy ảo', 'What the file did on the virtual computer'], commands: (d) => (d instanceof Firewall ? [...d.engine.sandbox.files.values()].reverse().filter((f) => f.verdict).map((f) => `show sandbox report ${f.name}`) : []) },
  },
  {
    id: 'scanners', only: 'firewall', label: ['Máy quét cổng', 'Scanners'], empty: ['Chưa phát hiện máy nào quét cổng.', 'No scanning hosts found.'],
    read: (d) => {
      const list = d instanceof Firewall ? [...d.threats.scanners.values()] : [];
      return {
        columns: [['Máy', 'Host'], ['Số đích đã thử', 'Targets tried'], ['Lần cuối cách đây', 'Last seen ago'], ['Xử lý', 'Action']],
        rows: list.map((x) => [x.ip, String(x.targets), age(clock(d) - x.last), x.shunned ? 'shunned' : 'watched']),
        keys: list.map((x) => x.ip),
      };
    },
    action: { label: ['Cho vào lại', 'Let back in'], run: (d, ip) => (d as Firewall).threats.release(ip) },
  },
];

const COUNTERS = ['in', 'inBytes', 'out', 'outBytes'] as const;

/** `show` commands offered as text, by device kind. */
export const SHOW_COMMANDS: Record<'router' | 'switch' | 'firewall', string[]> = {
  firewall: ['show running-config', 'show startup-config', 'show interface ip brief', 'show nameif', 'show route', 'show ipv6 interface brief', 'show ipv6 route', 'show ipv6 neighbors', 'show port-channel summary', 'show lacp neighbor', 'show access-list', 'show nat', 'show xlate', 'show conn', 'show service-policy', 'show url-filter', 'show asp drop', 'show failover', 'show vpn-sessiondb anyconnect', 'show vpn-sessiondb ra-ikev2-ipsec', 'show ssl-policy', 'show crypto ca certificates', 'show vpdn session pppoe state', 'show ip local pool', 'show sla monitor operational-state', 'show track', 'show ips', 'show sandbox', 'show threat-detection scanning-threat', 'show time-range', 'show crypto ikev2 sa', 'show crypto ipsec sa', 'show timeout', 'show arp', 'show ip ospf neighbor', 'show logging', 'show version', 'show dhcpd binding', 'show policy-route', 'show aaa-server', 'show crypto ikev1 sa', 'show traffic', 'show cpu usage', 'show memory', 'show running-config policy-map'],
  router: ['show running-config', 'show startup-config', 'show ip interface brief', 'show interfaces', 'show ip protocols', 'show ip ospf neighbor', 'show ip ospf interface brief', 'show ip ospf database', 'show ip eigrp topology', 'show ip rip database', 'show isis neighbors detail', 'show isis database detail', 'show isis topology', 'show clns interface', 'show ipv6 route', 'show ipv6 ospf neighbor', 'show ipv6 ospf interface brief', 'show ipv6 ospf database', 'show ipv6 protocols', 'show vrf', 'show ip vrf interfaces', 'show zone security', 'show zone-pair security', 'show policy-map type inspect zone-pair', 'show policy-firewall sessions', 'show policy-firewall stats', 'show crypto isakmp sa', 'show crypto ikev2 sa', 'show crypto ipsec sa', 'show crypto session', 'show crypto map', 'show mpls interfaces', 'show mpls ldp neighbor', 'show mpls ldp bindings', 'show mpls forwarding-table', 'show ip mroute', 'show ip mroute count', 'show ip pim interface', 'show ip pim neighbor', 'show ip pim rp mapping', 'show ip pim bsr-router', 'show ip igmp groups', 'show ip igmp interface', 'show ip bgp vpnv4 all', 'show bgp all summary', 'show ip bgp', 'show ip bgp summary', 'show ip dhcp binding', 'show ipv6 dhcp binding', 'show ipv6 dhcp interface', 'show ip nat translations', 'show pppoe session', 'show ppp all', 'show ip local pool', 'show ip sla statistics', 'show track', 'show time-range', 'show access-lists', 'show standby brief', 'show policy-map interface', 'show ntp status', 'show version', 'show ip nat statistics', 'show route-map', 'show ip policy', 'show bfd neighbors', 'show dmvpn', 'show ip nhrp', 'show ip msdp summary', 'show ip msdp sa-cache', 'show ipv6 mroute', 'show ipv6 pim neighbor', 'show ipv6 pim range-list', 'show ipv6 mld groups', 'show bgp vpnv6 unicast all', 'show flow monitor', 'show event manager policy registered', 'show archive', 'show login', 'show object-group', 'show privilege'],
  switch: ['show running-config', 'show startup-config', 'show interfaces status', 'show vlan brief', 'show interfaces trunk', 'show spanning-tree', 'show etherchannel summary', 'show port-security', 'show ip dhcp snooping', 'show ip arp inspection', 'show ip igmp snooping', 'show ip igmp snooping groups', 'show ip igmp snooping mrouter', 'show ip igmp snooping querier', 'show ip mroute', 'show ip pim neighbor', 'show storm-control', 'show policy-map interface', 'show power inline', 'show ip route', 'show ip ospf neighbor', 'show isis neighbors', 'show standby brief', 'show access-lists', 'show cdp neighbors', 'show vtp status', 'show ip interface brief', 'show version', 'show mac address-table', 'show authentication sessions', 'show dot1x all', 'show spanning-tree mst configuration', 'show vlan private-vlan', 'show vlan access-map', 'show vlan filter', 'show monitor', 'show interfaces switchport backup', 'show link state group', 'show ipv6 mld snooping', 'show errdisable recovery', 'show lacp neighbor', 'show udld', 'show ip nat translations', 'show ipv6 mroute', 'show ip msdp summary', 'show object-group'],
};

/** Read-only commands of hosts, servers and wireless devices, each run in the device's own shell. */
export function hostStatusCommands(d: Device): string[] {
  if (d instanceof WirelessController) return ['show ap summary', 'show client summary', 'show wlan summary', 'show interface summary', 'show port summary', 'show arp switch', 'show radius summary', 'show msglog', 'show sysinfo', 'show run-config commands'];
  if (d instanceof LightweightAp) return ['show ip interface brief', 'show capwap ip config', 'show capwap client rcb', 'show dot11 associations'];
  const host = ['show ip', 'show arp', 'show ip route', 'show connections', 'show interfaces', 'show dns', 'show dhcp', ...(d instanceof Pc && d.wifi ? ['show wifi'] : []), 'show version'];
  return d instanceof Server ? [...host, 'journalctl', 'ss'] : [...host, 'netstat -s'];
}

export const runHostStatus = (d: Device, command: string): string => createShell(d).execute(command);

/** Messages a syslog server has received, newest first. */
export function syslogTable(s: Server): Table {
  const list = [...s.syslogMessages].reverse();
  return {
    columns: [['Lúc nhận', 'Received'], ['Mức', 'Severity'], ['Từ', 'From'], ['Nội dung', 'Message']],
    rows: list.map((m) => [age(m.at), String(m.severity), m.hostname && m.hostname !== m.from ? `${m.hostname} (${m.from})` : m.from, m.text]),
    severity: list.map((m) => m.severity),
  };
}

export function runShow(d: IosDevice, command: string): string {
  return new CliSession(d, { loggedIn: true, privilege: 15, internal: true }).execute(command);
}
