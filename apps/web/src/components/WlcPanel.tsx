import { useState } from 'react';
import { wlanSecurity, type WirelessController } from '@ccna-sim/engine';
import { useUiPrefs } from '../i18n/locale';
import { useNetwork } from '../state/network';

type Preset = 'open' | 'wpa2-psk' | 'wpa3-sae' | 'wpa2-enterprise';

const PRESET_LABEL: Record<Preset, string> = {
  open: 'Open',
  'wpa2-psk': 'WPA2-Personal (PSK)',
  'wpa3-sae': 'WPA3-Personal (SAE)',
  'wpa2-enterprise': 'WPA2-Enterprise (802.1X)',
};

/** The AireOS commands a new-WLAN form stands for: created WLANs start as WPA2 + 802.1X. */
function presetCommands(id: number, preset: Preset, key: string, radius: string): string[] {
  const c = (s: string) => `config wlan security wpa ${s} ${id}`;
  switch (preset) {
    case 'open':
      return [c('disable')];
    case 'wpa2-psk':
      return [c('akm 802.1x disable'), c('akm psk enable'), `config wlan security wpa akm psk set-key ascii ${key} ${id}`];
    case 'wpa3-sae':
      return [
        c('wpa3 enable'),
        c('wpa2 disable'),
        c('akm 802.1x disable'),
        c('akm sae enable'),
        `config wlan security wpa akm psk set-key ascii ${key} ${id}`,
      ];
    case 'wpa2-enterprise':
      return radius ? [`config wlan radius_server auth add ${id} ${radius}`] : [];
  }
}

/** The commands that bring an existing (disabled) WLAN to a preset, whatever it was before. */
function editCommands(id: number, preset: Preset, key: string, radius: string): string[] {
  const c = (s: string) => `config wlan security wpa ${s} ${id}`;
  if (preset === 'open') return [c('disable')];
  const [wpa3, psk, sae, dot1x] = [preset === 'wpa3-sae', preset === 'wpa2-psk', preset === 'wpa3-sae', preset === 'wpa2-enterprise'].map((x) => (x ? 'enable' : 'disable'));
  return [
    c('enable'),
    c(`wpa3 ${wpa3}`),
    c(`wpa2 ${preset === 'wpa3-sae' ? 'disable' : 'enable'}`),
    c(`akm 802.1x ${dot1x}`),
    c(`akm psk ${psk}`),
    c(`akm sae ${sae}`),
    ...(key && preset !== 'wpa2-enterprise' ? [`config wlan security wpa akm psk set-key ascii ${key} ${id}`] : []),
    ...(radius && preset === 'wpa2-enterprise' ? [`config wlan radius_server auth add ${id} ${radius}`] : []),
  ];
}

const CHANNELS = { b: [1, 6, 11], a: [36, 40, 44, 48, 52, 56, 60, 64, 149, 153, 157, 161, 165] };

/**
 * A controller's web GUI, cut down to the WLANs, APs and clients pages. Every change runs as the
 * equivalent CLI command, and the panel shows those commands so the two views teach each other.
 */
export function WlcPanel({ wlc }: { wlc: WirelessController }) {
  useNetwork((s) => s.version);
  const isVi = useUiPrefs((s) => s.locale) === 'vi';
  const { shellFor, touch } = useNetwork.getState();
  const [log, setLog] = useState<{ cmd: string; out: string }[]>([]);
  const [editing, setEditing] = useState<number | null>(null);
  const blank = { id: '', ssid: '', preset: 'wpa2-psk' as Preset, key: '', iface: 'management', radius: '' };
  const [form, setForm] = useState(blank);

  const run = (cmds: string[]) => {
    const shell = shellFor(wlc);
    const results: { cmd: string; out: string }[] = [];
    for (const cmd of cmds) {
      const out = shell.execute(cmd);
      results.push({
        cmd: cmd.startsWith('config radius auth add ') ? cmd.replace(/(ascii ).*$/, '$1****') : cmd.replace(/(set-key ascii ).*( \d+)$/, '$1****$2'),
        out,
      });
      if (out) break;
    }
    setLog(results);
    touch();
  };

  const create = () => {
    const id = Number(form.id) || [...Array(16).keys()].map((n) => n + 1).find((n) => !wlc.wlans.has(n))!;
    const ssid = form.ssid.trim();
    if (!ssid || /\s/.test(ssid)) return setLog([{ cmd: 'New WLAN', out: 'Enter an SSID without spaces.' }]);
    run([
      `config wlan create ${id} ${ssid} ${ssid}`,
      ...(form.iface !== 'management' ? [`config wlan interface ${id} ${form.iface}`] : []),
      ...presetCommands(id, form.preset, form.key, form.radius),
      `config wlan enable ${id}`,
    ]);
  };

  const edit = (w: (typeof wlans)[number]) => {
    const sec = wlanSecurity(w);
    setEditing(w.id);
    setForm({ id: String(w.id), ssid: w.ssid, preset: typeof sec === 'string' ? sec : 'wpa2-psk', key: '', iface: w.interface, radius: '' });
  };
  const stopEditing = () => {
    setEditing(null);
    setForm(blank);
  };
  /** A WLAN has to be stopped to be changed, and is started again if it was running. */
  const save = (id: number) => {
    const was = wlc.wlans.get(id);
    if (!was) return stopEditing();
    run([
      ...(was.enabled ? [`config wlan disable ${id}`] : []),
      ...(form.iface !== was.interface ? [`config wlan interface ${id} ${form.iface}`] : []),
      ...editCommands(id, form.preset, form.key, form.radius),
      ...(was.enabled ? [`config wlan enable ${id}`] : []),
    ]);
    stopEditing();
  };
  const channel = (band: 'a' | 'b', ap: string, now: number | undefined) => {
    const byHand = wlc.radioConfig.get(ap)?.[band];
    return (
      <select aria-label={`${ap} ${band === 'b' ? '2.4 GHz' : '5 GHz'}`} value={byHand ?? 'global'} onChange={(e) => run([`config 802.11${band} channel ap ${ap} ${e.target.value}`])}>
        <option value="global">{isVi ? 'Tự động' : 'Auto'}{now && byHand === undefined ? ` (${now})` : ''}</option>
        {[...new Set([...CHANNELS[band], ...(byHand === undefined ? [] : [byHand])])].map((ch) => (
          <option key={ch} value={ch}>
            {ch}
          </option>
        ))}
      </select>
    );
  };
  const radius = [...wlc.aaa.servers].filter(([, srv]) => srv.protocol === 'radius');

  const interfaces = wlc.wlcInterfaces();
  const wlans = [...wlc.wlans.values()].sort((a, b) => a.id - b.id);

  return (
    <div className="wlc-panel">
      <h3>WLANs</h3>
      <table>
        <thead>
          <tr>
            <th>ID</th>
            <th>SSID</th>
            <th>Security</th>
            <th>Interface</th>
            <th>Status</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {wlans.length === 0 && (
            <tr>
              <td colSpan={6} className="muted">
                No WLANs yet.
              </td>
            </tr>
          )}
          {wlans.map((w) => {
            const sec = wlanSecurity(w);
            return (
              <tr key={w.id}>
                <td>{w.id}</td>
                <td>{w.ssid}</td>
                <td>{typeof sec === 'string' ? PRESET_LABEL[sec] : <span className="bad">incomplete</span>}</td>
                <td>
                  {w.interface} (VLAN {wlc.vlanOf(w) ?? '?'})
                </td>
                <td>{w.enabled ? 'Enabled' : 'Disabled'}</td>
                <td>
                  <button onClick={() => run([`config wlan ${w.enabled ? 'disable' : 'enable'} ${w.id}`])}>{w.enabled ? 'Disable' : 'Enable'}</button>
                  <button onClick={() => edit(w)}>{isVi ? 'Sửa' : 'Edit'}</button>
                  {!w.enabled && <button onClick={() => run([`config wlan delete ${w.id}`])}>Delete</button>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <fieldset className="wlc-form">
        <legend>{editing === null ? 'New WLAN' : `WLAN ${editing}`}</legend>
        <label>
          ID <input type="text" aria-label="WLAN ID" value={form.id} disabled={editing !== null} placeholder="auto" size={4} onChange={(e) => setForm({ ...form, id: e.target.value })} />
        </label>
        <label>
          SSID <input type="text" aria-label="SSID" value={form.ssid} disabled={editing !== null} onChange={(e) => setForm({ ...form, ssid: e.target.value })} />
        </label>
        <label>
          Security{' '}
          <select aria-label="Security" value={form.preset} onChange={(e) => setForm({ ...form, preset: e.target.value as Preset })}>
            {(Object.keys(PRESET_LABEL) as Preset[]).map((p) => (
              <option key={p} value={p}>
                {PRESET_LABEL[p]}
              </option>
            ))}
          </select>
        </label>
        {(form.preset === 'wpa2-psk' || form.preset === 'wpa3-sae') && (
          <label>
            Passphrase <input aria-label="Passphrase" type="password" value={form.key} placeholder={editing === null ? '' : isVi ? 'giữ nguyên' : 'unchanged'} onChange={(e) => setForm({ ...form, key: e.target.value })} />
          </label>
        )}
        {form.preset === 'wpa2-enterprise' && (
          <label>
            RADIUS{' '}
            <select aria-label="RADIUS server" value={form.radius} onChange={(e) => setForm({ ...form, radius: e.target.value })}>
              <option value="">all servers</option>
              {radius.map(([index, srv]) => (
                <option key={index} value={index}>
                  {index}: {srv.address}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Interface{' '}
          <select aria-label="Interface" value={form.iface} onChange={(e) => setForm({ ...form, iface: e.target.value })}>
            {interfaces.map((i) => (
              <option key={i.name} value={i.name}>
                {i.name} (VLAN {i.vlan})
              </option>
            ))}
          </select>
        </label>
        <button onClick={editing === null ? create : () => save(editing)}>Apply</button>
        {editing !== null && <button onClick={stopEditing}>{isVi ? 'Hủy' : 'Cancel'}</button>}
      </fieldset>

      {log.length > 0 && (
        <pre className="wlc-log" aria-label="Equivalent CLI">
          {log.map((l) => `(${wlc.hostname}) >${l.cmd}${l.out ? `\n${l.out}` : ''}`).join('\n')}
        </pre>
      )}

      <h3>Interfaces</h3>
      <ul>
        {interfaces.map((i) => (
          <li key={i.name}>
            {i.name} · VLAN {i.vlan} · {i.address ?? '—'}/{i.prefix ?? '—'} · {i.gateway ?? '—'}
            {i.name !== 'management' && <button onClick={() => run(['config interface delete ' + i.name])}>Delete {i.name}</button>}
          </li>
        ))}
      </ul>
      <form
        className="wlc-form"
        onSubmit={(e) => {
          e.preventDefault();
          const fields = new FormData(e.currentTarget);
          const name = String(fields.get('name'));
          const vlan = fields.get('vlan');
          const create = interfaces.some((i) => i.name === name) ? 'vlan' : 'create';
          run([
            `config interface ${create} ${name} ${vlan}`,
            `config interface address ${name === 'management' ? '' : 'dynamic-interface '}${name} ${fields.get('ip')} ${fields.get('mask')} ${fields.get('gateway')}`,
          ]);
        }}
      >
        <label>
          Name <input type="text" required name="name" pattern="[a-zA-Z0-9_]+" />
        </label>
        <label>
          VLAN <input required type="number" min={1} max={4094} name="vlan" />
        </label>
        <label>
          IPv4 <input type="text" required name="ip" />
        </label>
        <label>
          Mask <input type="text" required name="mask" defaultValue="255.255.255.0" />
        </label>
        <label>
          Gateway <input type="text" required name="gateway" />
        </label>
        <button type="submit">Save VLAN</button>
      </form>
      <h3>RADIUS · 802.1X</h3>
      {radius.length > 0 && (
        <ul>
          {radius.map(([index, srv]) => (
            <li key={index}>
              {index} · {srv.address}{' '}
              <button onClick={() => run([`config radius auth delete ${index}`])}>
                {isVi ? 'Xóa' : 'Delete'} RADIUS {index}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="wlc-form"
        onSubmit={(e) => {
          e.preventDefault();
          const fields = new FormData(e.currentTarget);
          run([`config radius auth add ${fields.get('id')} ${fields.get('address')} 1812 ascii ${fields.get('secret')}`]);
          e.currentTarget.reset();
        }}
      >
        <label>
          Index <input required type="number" name="id" min={1} max={17} />
        </label>
        <label>
          Server IP <input type="text" required name="address" />
        </label>
        <label>
          Shared secret <input type="password" required name="secret" pattern="\S+" />
        </label>
        <button type="submit">Add RADIUS</button>
      </form>
      <h3>Access points</h3>
      <table>
        <thead>
          <tr>
            <th>AP</th>
            <th>IP</th>
            <th>2.4 GHz</th>
            <th>5 GHz</th>
          </tr>
        </thead>
        <tbody>
          {wlc.aps.size === 0 && (
            <tr>
              <td colSpan={4} className="muted">
                No APs joined.
              </td>
            </tr>
          )}
          {[...wlc.aps.values()].map((ap) => {
            const [b, a] = wlc.assigned.get(ap.name) ?? [];
            return (
              <tr key={ap.name}>
                <td>{ap.name}</td>
                <td>{ap.address}</td>
                <td>{channel('b', ap.name, b)}</td>
                <td>{channel('a', ap.name, a)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <h3>Clients</h3>
      <table>
        <thead>
          <tr>
            <th>MAC</th>
            <th>AP</th>
            <th>WLAN</th>
            <th>State</th>
            <th>IP</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {wlc.clients.size === 0 && (
            <tr>
              <td colSpan={6} className="muted">
                No clients.
              </td>
            </tr>
          )}
          {[...wlc.clients.values()].map((c) => (
            <tr key={c.mac}>
              <td>{c.mac}</td>
              <td>{c.ap}</td>
              <td>{c.wlan}</td>
              <td>{c.state}</td>
              <td>{c.ip ?? ''}</td>
              <td>
                <button onClick={() => run([`config client deauthenticate ${c.mac}`])}>{isVi ? 'Ngắt' : 'Disconnect'}</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <details>
        <summary>{isVi ? 'Nhật ký sự kiện' : 'Event log'}</summary>
        <pre className="wlc-log">{wlc.msglog.slice(-40).join('\n') || '—'}</pre>
      </details>
    </div>
  );
}
