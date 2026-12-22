/** The two ways a PC reaches a network it is not plugged into: the company VPN, and dialling a provider with PPPoE. */
import { useEffect, useState } from 'react';
import type { Pc, VpnProfile } from '@ccna-sim/engine';
import type { HostProps } from '../shared';

/** What the client reports, in Vietnamese. Anything not listed is shown as it is. */
const REASONS: [RegExp, string][] = [
  [/^cannot find the address of (.+)$/, 'Không tìm được địa chỉ của $1'],
  [/^(\S+) refused the connection.*$/, '$1 từ chối kết nối: ở đó không có dịch vụ VPN'],
  [/^(\S+) does not answer$/, '$1 không trả lời'],
  [/^(\S+) answers, but not as a VPN server$/, '$1 có trả lời nhưng không phải máy chủ VPN'],
  [/^wrong user name or password$/, 'Sai tên đăng nhập hoặc mật khẩu'],
  [/^choose a group$/, 'Hãy chọn nhóm rồi kết nối lại'],
  [/^there is no group "(.*)"$/, 'Không có nhóm "$1"'],
  [/^the authentication server does not answer$/, 'Máy chủ xác thực không trả lời'],
  [/^VPN client access is not enabled.*$/, 'Tường lửa chưa bật VPN cho người dùng'],
  [/^(\S+) does not answer IKEv2 \(UDP 500\)$/, '$1 không trả lời IKEv2 (UDP 500)'],
  [/^(\S+) and this computer have no IKEv2 encryption in common$/, '$1 và máy này không có kiểu mã hóa IKEv2 nào chung'],
  [/^(\S+) stopped answering \(is UDP 4500 blocked on the way\?\)$/, '$1 ngừng trả lời (UDP 4500 có bị chặn trên đường đi không?)'],
  [/^(\S+) allows no IPsec encryption for computers$/, '$1 chưa có gói mã hóa IPsec cho máy người dùng (dynamic map)'],
  [/^(\S+) refused the group "(.*)" for IKEv2$/, '$1 không nhận nhóm "$2" cho IKEv2'],
  [/^the pre-shared key is wrong, or this is not the company firewall$/, 'Khóa của nhóm sai, hoặc đây không phải tường lửa của công ty'],
  [/^the certificate of (\S+) is not trusted: (.+)$/, 'Không tin cậy chứng chỉ của $1: $2'],
  [/^the firewall wants a certificate of the user, and this computer has none$/, 'Tường lửa cần chứng chỉ của người dùng, mà máy này chưa có. Xin ở mục Chứng chỉ bên dưới'],
  [/^this group needs a certificate of the user$/, 'Nhóm này cần chứng chỉ của người dùng. Xin ở mục Chứng chỉ bên dưới'],
  [/^this firewall proves itself with a pre-shared key, and none is entered here$/, 'Tường lửa này dùng khóa của nhóm, hãy nhập khóa đó'],
  [/^the login was refused$/, 'Đăng nhập bị từ chối'],
  [/^the server has no address left$/, 'Máy chủ đã hết địa chỉ để cấp'],
  [/^no address pool is set.*$/, 'Nhóm này chưa có pool địa chỉ'],
  [/^the VPN server does not answer; trying again$/, 'Máy chủ VPN không trả lời; đang thử lại'],
  [/^the network cable is unplugged$/, 'Chưa cắm dây mạng'],
  [/^no provider answered on this line$/, 'Không có nhà mạng nào trả lời trên đường dây này'],
  [/^The user name is empty\.$/, 'Chưa nhập tên đăng nhập'],
  [/^Give the VPN connection a name$/, 'Hãy đặt tên cho kết nối VPN'],
  [/^Enter the address or name of the VPN server$/, 'Hãy nhập IP hoặc tên của máy chủ VPN'],
  [/^A PC keeps at most 20 VPN connections$/, 'Mỗi PC lưu tối đa 20 kết nối VPN'],
];
const reason = (text: string, isVi: boolean): string => {
  const hit = isVi ? REASONS.find(([r]) => r.test(text)) : undefined;
  return hit ? text.replace(hit[0], hit[1]) : text;
};

const lasted = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, '0')).join(':');
};

/** Redraws once a second, for times and counters. */
function useSeconds(): void {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, []);
}

function Facts({ rows, testid }: { rows: [label: string, value: string | undefined][]; testid: string }) {
  return (
    <dl className="remote-facts" data-testid={testid}>
      {rows.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
    </dl>
  );
}

const NEW = '';

export function VpnPanel({ pc, isVi, notify }: HostProps) {
  useSeconds();
  const { remote } = pc;
  const { state } = remote;
  const names = [...remote.profiles.keys()];
  const start = remote.profiles.get(state.profile ?? names[0] ?? NEW);
  const [name, setName] = useState(start?.name ?? NEW);
  const [form, setForm] = useState<VpnProfile>(() => start ?? { name: '', server: '' });
  const [password, setPassword] = useState(start?.password ?? '');
  const [remember, setRemember] = useState(Boolean(start?.password));
  const [error, setError] = useState('');
  const busy = state.status !== 'disconnected';
  const now = pc.network?.scheduler.now ?? 0;

  const choose = (n: string) => {
    const p = remote.profiles.get(n);
    setName(n);
    setForm(p ?? { name: '', server: '' });
    setPassword(p?.password ?? '');
    setRemember(Boolean(p?.password));
    setError('');
  };
  const connect = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const title = form.name.trim() || form.server.trim();
    try {
      remote.saveProfile({ ...form, name: title, password: remember ? password : undefined });
    } catch (x) {
      return setError(reason((x as Error).message, isVi));
    }
    // Renaming a saved connection moves it.
    if (name && name !== title) remote.removeProfile(name);
    setName(title);
    setForm({ ...form, name: title });
    remote.connect(title, { username: form.username, password, group: form.group });
    pc.network?.converge();
    const s = remote.state;
    if (s.status === 'connected') notify(isVi ? `Đã kết nối VPN. IP trong mạng công ty: ${s.settings!.address ?? s.settings!.address6}` : `VPN connected. Address in the company network: ${s.settings!.address ?? s.settings!.address6}`, `vpn connect "${title}"`);
    else {
      setError(reason(s.error ?? 'no answer', isVi));
      notify(isVi ? 'Không kết nối được VPN.' : 'The VPN did not connect.');
    }
  };
  const status = { disconnected: isVi ? 'Chưa kết nối' : 'Disconnected', connecting: isVi ? 'Đang kết nối' : 'Connecting', connected: isVi ? 'Đã kết nối' : 'Connected', reconnecting: isVi ? 'Đang kết nối lại' : 'Reconnecting' }[state.status];
  const s = state.settings;
  const ike = form.type === 'ikev2';
  const text = (key: 'name' | 'server' | 'username' | 'group', label: string, example: string) => (
    <label className="devcfg-field">
      {label}
      <input type="text" autoComplete="off" spellCheck={false} data-testid={`vpn-${key}`} value={form[key] ?? ''} placeholder={example} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </label>
  );
  return (
    <>
      <div className="devcfg-section">
        <div className="devcfg-section-head">
          <h3>VPN</h3>
          <span className="remote-status" data-state={state.status} data-testid="vpn-status" role="status">{status}</span>
        </div>
        {busy ? (
          <>
            {s?.banner && <p className="remote-banner" data-testid="vpn-banner">{s.banner}</p>}
            <Facts testid="vpn-facts" rows={[
              [isVi ? 'Kết nối' : 'Connection', state.profile],
              [isVi ? 'Máy chủ' : 'Server', state.server],
              [isVi ? 'Kiểu' : 'Type', s && (state.ike ? `IKEv2/IPsec (${state.ike.esp})` : 'TLS')],
              [isVi ? 'Người dùng' : 'User', state.user],
              [isVi ? 'Nhóm' : 'Group', s?.group],
              [isVi ? 'IP trong VPN' : 'VPN address', s?.address && `${s.address}/${s.prefix}`],
              [isVi ? 'IPv6 trong VPN' : 'VPN IPv6 address', s?.address6 && `${s.address6}/${s.prefix6}`],
              ['DNS', s?.dns.join(', ')],
              [isVi ? 'Tên miền' : 'Domain', s?.domain],
              [isVi ? 'Đi qua VPN' : 'Through the VPN', s && (s.routes ? s.routes.map((r) => `${r.network}/${r.prefix}`).join(', ') : isVi ? 'Tất cả, kể cả Internet' : 'Everything, Internet too')],
              [isVi ? 'Thời gian' : 'Connected for', state.since === undefined ? undefined : lasted(now - state.since)],
              [isVi ? 'Đã gửi / nhận' : 'Sent / received', `${state.sent.bytes} / ${state.received.bytes} bytes`],
            ]} />
            {state.error && <p className="ioscfg-error" role="alert">{reason(state.error, isVi)}</p>}
            {state.warning && <p className="ioscfg-note" data-testid="vpn-warning">{isVi ? 'Lưu ý: ' : 'Note: '}{state.warning === 'the firewall shows a temporary certificate nobody signed' && isVi ? 'tường lửa dùng chứng chỉ tạm, chưa ai ký' : state.warning}</p>}
            <div>
              <button type="button" className="btn-primary" data-testid="vpn-disconnect" onClick={() => { remote.disconnect(); pc.network?.converge(); notify(isVi ? 'Đã ngắt VPN.' : 'VPN disconnected.', 'vpn disconnect'); }}>{isVi ? 'Ngắt kết nối' : 'Disconnect'}</button>
            </div>
          </>
        ) : (
          <form className="remote-form" onSubmit={connect}>
            {names.length > 0 && (
              <label className="devcfg-field">
                {isVi ? 'Kết nối đã lưu' : 'Saved connections'}
                <select value={name} data-testid="vpn-saved" onChange={(e) => choose(e.target.value)}>
                  {names.map((n) => <option key={n}>{n}</option>)}
                  <option value={NEW}>{isVi ? '+ Kết nối mới' : '+ New connection'}</option>
                </select>
              </label>
            )}
            <div className="devcfg-grid-2">
              {text('server', isVi ? 'Máy chủ VPN (IP ngoài của tường lửa)' : 'VPN server (outside address of the firewall)', '203.0.113.2')}
              {text('name', isVi ? 'Tên kết nối' : 'Connection name', isVi ? 'Công ty' : 'Office')}
              {text('username', isVi ? 'Tên đăng nhập' : 'User name', 'an.nguyen')}
              <label className="devcfg-field">
                {isVi ? 'Mật khẩu' : 'Password'}
                <input type="password" autoComplete="new-password" data-testid="vpn-password" value={password} onChange={(e) => setPassword(e.target.value)} />
              </label>
              <label className="devcfg-field">
                {isVi ? 'Kiểu kết nối' : 'Connection type'}
                <select value={form.type ?? 'ssl'} data-testid="vpn-type" onChange={(e) => setForm({ ...form, type: e.target.value === 'ikev2' ? 'ikev2' : undefined, key: e.target.value === 'ikev2' ? form.key : undefined })}>
                  <option value="ssl">{isVi ? 'TLS (cổng 443)' : 'TLS (port 443)'}</option>
                  <option value="ikev2">IKEv2/IPsec</option>
                </select>
              </label>
              {ike && text('group', isVi ? 'Nhóm (hồ sơ trên tường lửa)' : 'Group (profile on the firewall)', 'STAFF-VPN')}
              {ike && (
                <label className="devcfg-field">
                  {isVi ? 'Khóa của nhóm (bỏ trống nếu dùng chứng chỉ)' : 'Group key (empty with certificates)'}
                  <input type="password" autoComplete="new-password" data-testid="vpn-key" value={form.key ?? ''} onChange={(e) => setForm({ ...form, key: e.target.value })} />
                </label>
              )}
              {!ike && (state.groups?.length || form.group) && (
                <label className="devcfg-field">
                  {isVi ? 'Nhóm' : 'Group'}
                  <select value={form.group ?? ''} data-testid="vpn-group" onChange={(e) => setForm({ ...form, group: e.target.value || undefined })}>
                    <option value="">{isVi ? '(chọn nhóm)' : '(choose a group)'}</option>
                    {[...new Set([...(state.groups ?? []), ...(form.group ? [form.group] : [])])].map((g) => <option key={g}>{g}</option>)}
                  </select>
                </label>
              )}
            </div>
            <label className="remote-check"><input type="checkbox" checked={remember} data-testid="vpn-remember" onChange={(e) => setRemember(e.target.checked)} /> {isVi ? 'Nhớ mật khẩu (lưu trong bài lab)' : 'Remember the password (kept in the lab)'}</label>
            <label className="remote-check"><input type="checkbox" checked={form.trustAll ?? false} data-testid="vpn-trust-all" onChange={(e) => setForm({ ...form, trustAll: e.target.checked || undefined })} /> {isVi ? 'Vẫn kết nối khi không tin cậy được chứng chỉ của tường lửa (không an toàn)' : 'Connect even if the certificate of the firewall cannot be trusted (unsafe)'}</label>
            {(error || state.error) && <p className="ioscfg-error" role="alert" data-testid="vpn-error">{error || reason(state.error!, isVi)}</p>}
            <div className="remote-buttons">
              <button type="submit" className="btn-primary" data-testid="vpn-connect" disabled={!form.server.trim() || (!form.username?.trim() && !pc.pki.trustpoints.size) || (ike && !form.group?.trim())}>{isVi ? 'Kết nối' : 'Connect'}</button>
              {name !== NEW && <button type="button" data-testid="vpn-remove" onClick={() => { remote.removeProfile(name); choose([...remote.profiles.keys()][0] ?? NEW); notify(isVi ? 'Đã xóa kết nối.' : 'Connection removed.', `vpn remove "${name}"`); }}>{isVi ? 'Xóa kết nối này' : 'Remove this connection'}</button>}
            </div>
          </form>
        )}
      </div>
      <CertificatePanel pc={pc} isVi={isVi} notify={notify} />
    </>
  );
}

/** The certificates of this computer, and the authorities it trusts. */
export function CertificatePanel({ pc, isVi, notify }: Pick<HostProps, 'pc' | 'isVi' | 'notify'>) {
  const [form, setForm] = useState({ url: '', name: '', site: '', san: '' });
  const [message, setMessage] = useState('');
  const [, redraw] = useState(0);
  const own = [...pc.pki.trustpoints.values()];
  const sites = [...pc.web.sites.keys()];
  const field = (key: 'url' | 'name' | 'san', label: string, example: string) => (
    <label className="devcfg-field">{label}<input type="text" autoComplete="off" spellCheck={false} data-testid={`cert-${key}`} value={form[key]} placeholder={example} onChange={(e) => setForm({ ...form, [key]: e.target.value })} /></label>
  );
  const ask = (e: React.FormEvent) => {
    e.preventDefault();
    const url = /^http:/.test(form.url) ? form.url.trim() : `http://${form.url.trim()}`;
    const subject = /^CN=/i.test(form.name) ? form.name.trim() : `CN=${form.name.trim()}`;
    const result = pc.web.enroll(url, subject, { ...(form.site ? { site: form.site } : {}), ...(form.san.trim() ? { san: form.san.trim().split(/[\s,]+/) } : {}) });
    setMessage(result === 'granted' ? (isVi ? 'Đã có chứng chỉ.' : 'The certificate is here.') : result === 'pending' ? (isVi ? 'Đã gửi yêu cầu. Quản trị viên phải duyệt trên thiết bị cấp chứng chỉ, rồi bấm lại nút này.' : 'Request sent. An administrator has to grant it on the authority; then press the button again.') : `${isVi ? 'Không lấy được chứng chỉ' : 'No certificate'}: ${result}`);
    notify(isVi ? 'Đã xin chứng chỉ.' : 'Asked for a certificate.', `certreq -enroll${form.site ? ` -site ${form.site}` : ''} ${url} "${subject}"`);
  };
  const trust = (name: string, on: boolean) => {
    if (on) pc.web.trust(name);
    else pc.web.distrust(name);
    notify(on ? (isVi ? `Đã tin cậy ${name}` : `${name} is trusted`) : isVi ? `Không còn tin cậy ${name}` : `${name} is no longer trusted`, `certutil -${on ? 'add' : 'del'}store Root "${name}"`);
    redraw((n) => n + 1);
  };
  return (
    <div className="devcfg-section" data-testid="cert-panel">
      <h3>{isVi ? 'Chứng chỉ' : 'Certificates'}</h3>
      {own.map((t) => <p key={t.name} className="small" data-testid={`cert-own-${t.name}`}><strong>{t.subject}</strong>: {t.certificate ? `${isVi ? 'do' : 'signed by'} ${t.certificate.issuer}${isVi ? ' ký, hết hạn' : ', expires'} ${new Date(t.certificate.to).toISOString().slice(0, 10)}` : isVi ? 'chưa được cấp' : 'not issued yet'}</p>)}
      {[...pc.web.trusted.values()].map((n) => <p key={n} className="small">{isVi ? 'Tin cậy' : 'Trusted'}: <strong>{n}</strong> <button type="button" className="btn-sm" onClick={() => trust(n, false)}>{isVi ? 'Bỏ tin cậy' : 'Stop trusting'}</button></p>)}
      {[...pc.web.met.values()].map((n) => <p key={n} className="small">{isVi ? 'Đã gặp, chưa tin cậy' : 'Seen, not trusted'}: <strong>{n}</strong> <button type="button" className="btn-sm" data-testid="cert-trust" onClick={() => trust(n, true)}>{isVi ? 'Tin cậy' : 'Trust'}</button></p>)}
      <form className="remote-form" onSubmit={ask}>
        <div className="devcfg-grid-2">
          {field('url', isVi ? 'Xin ở thiết bị (IP của nơi cấp chứng chỉ)' : 'Ask at (address of the authority)', '203.0.113.1')}
          {field('name', isVi ? 'Tên (người dùng hoặc trang web)' : 'Name (user or web site)', 'an.nguyen')}
          <label className="devcfg-field">{isVi ? 'Dùng cho' : 'Used for'}<select value={form.site} data-testid="cert-site" onChange={(e) => setForm({ ...form, site: e.target.value })}><option value="">{isVi ? 'Người dùng (đăng nhập VPN)' : 'The user (VPN login)'}</option>{sites.map((s) => <option key={s} value={s}>{s === '*' ? (isVi ? 'Trang web mặc định' : 'The default web site') : s}</option>)}</select></label>
          {form.site && field('san', isVi ? 'Tên và IP khác của trang' : 'Other names and addresses', '10.0.0.10')}
        </div>
        {message && <p className="ioscfg-note" role="status" data-testid="cert-message">{message}</p>}
        <div className="remote-buttons"><button type="submit" data-testid="cert-ask" disabled={!form.url.trim() || !form.name.trim()}>{isVi ? 'Xin chứng chỉ' : 'Ask for a certificate'}</button></div>
      </form>
    </div>
  );
}

export function DialPanel({ pc, isVi, notify }: HostProps) {
  useSeconds();
  const { remote } = pc;
  const session = remote.dialSession;
  const [username, setUsername] = useState(remote.dial?.username ?? '');
  const [password, setPassword] = useState(remote.dial?.password ?? '');
  const [error, setError] = useState('');
  const now = pc.network?.scheduler.now ?? 0;
  const status = session ? (isVi ? 'Đã kết nối' : 'Connected') : remote.dialling ? (isVi ? 'Đang quay lại' : 'Redialling') : isVi ? 'Chưa kết nối' : 'Disconnected';
  return (
    <div className="devcfg-section">
      <div className="devcfg-section-head">
        <h3>{isVi ? 'Kết nối băng rộng (PPPoE)' : 'Broadband connection (PPPoE)'}</h3>
        <span className="remote-status" data-state={session ? 'connected' : remote.dialling ? 'reconnecting' : 'disconnected'} data-testid="dial-status" role="status">{status}</span>
      </div>
      <p className="muted small">{isVi ? 'Dùng khi PC cắm thẳng vào modem hoặc ONT của nhà mạng. Nếu router hoặc tường lửa đã quay số thì PC không cần quay.' : 'For a PC plugged straight into the modem or ONT of a provider. When a router or firewall already dials, the PC does not have to.'}</p>
      {session || remote.dialling ? (
        <>
          <Facts testid="dial-facts" rows={[
            [isVi ? 'Tài khoản' : 'Account', remote.dial?.username],
            [isVi ? 'IP được cấp' : 'Address', session?.local],
            ['Gateway', session?.peer],
            ['DNS', session?.dns.join(', ')],
            [isVi ? 'Bộ tập trung (AC)' : 'Concentrator (AC)', session?.ac],
            [isVi ? 'Xác thực' : 'Login', session?.auth?.toUpperCase()],
            [isVi ? 'Số phiên' : 'Session', session && String(session.id)],
            [isVi ? 'Thời gian' : 'Connected for', session?.upSince === undefined ? undefined : lasted(now - session.upSince)],
            [isVi ? 'Đã gửi / nhận' : 'Sent / received', session && `${session.sent.bytes} / ${session.received.bytes} bytes`],
          ]} />
          <div><button type="button" className="btn-primary" data-testid="dial-hangup" onClick={() => { remote.hangUp(); notify(isVi ? 'Đã ngắt kết nối băng rộng.' : 'Broadband disconnected.', 'rasdial "Broadband Connection" /disconnect'); }}>{isVi ? 'Ngắt kết nối' : 'Disconnect'}</button></div>
        </>
      ) : (
        <form
          className="remote-form"
          onSubmit={(e) => {
            e.preventDefault();
            const why = remote.connectDial({ ...remote.dial, username: username.trim(), password });
            setError(why ? reason(why, isVi) : '');
            notify(why ? (isVi ? 'Không quay số được.' : 'Dialling failed.') : isVi ? `Đã kết nối. IP: ${remote.dialSession?.local ?? ''}` : `Connected. Address: ${remote.dialSession?.local ?? ''}`, `rasdial "Broadband Connection" ${username.trim()} ****`);
          }}
        >
          <div className="devcfg-grid-2">
            <label className="devcfg-field">
              {isVi ? 'Tên đăng nhập nhà mạng cấp' : 'User name from the provider'}
              <input type="text" autoComplete="off" spellCheck={false} data-testid="dial-username" value={username} placeholder="nha@isp" onChange={(e) => setUsername(e.target.value)} />
            </label>
            <label className="devcfg-field">
              {isVi ? 'Mật khẩu' : 'Password'}
              <input type="password" autoComplete="new-password" data-testid="dial-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
          </div>
          {error && <p className="ioscfg-error" role="alert" data-testid="dial-error">{error}</p>}
          <div><button type="submit" className="btn-primary" data-testid="dial-connect" disabled={!username.trim()}>{isVi ? 'Kết nối' : 'Connect'}</button></div>
        </form>
      )}
    </div>
  );
}

/** For the taskbar: whether this PC is on the VPN or dialled in. */
export const remoteState = (pc: Pc): 'vpn' | 'dial' | undefined => (pc.remote.connected ? 'vpn' : pc.remote.dialSession ? 'dial' : undefined);
