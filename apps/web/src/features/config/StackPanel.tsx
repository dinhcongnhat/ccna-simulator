/** A stack of switches: who is active, the stack cables, and the power, number and priority of each member. */
import { useState } from 'react';
import { CliSession, createShell, takesExecEverywhere, MAX_MEMBER_NUMBER, modelOf, STACK_MODELS, type Shell, type Stack, type StackMember, type Switch } from '@ccna-sim/engine';
import { explain } from '../rack/messages';
import { DeviceTerminal } from '../../components/DeviceTerminal';
import { useStudio } from '../../state/studio';
import { connect, setPower, unplug } from '../rack/actions';

interface Props {
  device: Switch;
  stack: Stack;
  isVi: boolean;
  onDone: (message: string) => void;
}

const MAC_TIMES: [string, [string, string]][] = [
  ['0', ['Giữ nguyên mãi', 'Never']],
  ['off', ['Đổi ngay', 'At once']],
  ['4', ['Sau 4 phút', 'After 4 minutes']],
  ['30', ['Sau 30 phút', 'After 30 minutes']],
  ['60', ['Sau 60 phút', 'After 60 minutes']],
];

/** The console of each part that lost touch. */
const consoles = new WeakMap<Switch, Shell>();
const consoleOf = (unit: Switch): Shell => {
  let shell = consoles.get(unit);
  if (!shell) consoles.set(unit, (shell = takesExecEverywhere(createShell(unit))));
  return shell;
};

export function StackPanel({ device, stack, isVi, onDone }: Props) {
  const L = (vi: string, en: string) => (isVi ? vi : en);
  const [error, setError] = useState('');
  const [slot, setSlot] = useState('');
  const [model, setModel] = useState(Object.keys(STACK_MODELS)[0]!);

  /** Types a command, answers what it asks with Enter, and reports what the switch said. */
  const send = (done: string, config: boolean, line: string) => {
    const cli = new CliSession(device, { loggedIn: true, privilege: 15 });
    if (config) cli.execute('configure terminal');
    const said = [cli.execute(line), config ? '' : cli.execute('')].join('\n').split('\n').find((l) => /^% ?(?!\w+-\d-)/.test(l));
    setError(said?.replace(/^% ?/, '') ?? '');
    onDone(said ? L('Switch từ chối lệnh.', 'The switch refused.') : done);
  };
  // Switches of their own in the room: their cords and stack cables are the real ones there.
  const { projection, runtime } = useStudio();
  const joined = projection.devices.find((d) => d.stack && runtime.engineAdapter.getEngineDevice(d.stack.leadId) === device)?.stack;
  const alone = !joined && stack.members.length === 1;
  const refused = () => {
    const why = useStudio.getState().lastError;
    if (why) setError(explain(why, isVi));
  };
  const power = (m: StackMember) => {
    if (joined) {
      setError('');
      if (setPower([joined.members[m.place]!], !m.on)) onDone(m.on ? L(`Đã tắt switch ${m.number}.`, `Switch ${m.number} is off.`) : L(`Switch ${m.number} đang khởi động.`, `Switch ${m.number} is booting.`));
      else refused();
      return;
    }
    try {
      stack.setPower(m, !m.on);
      setError('');
      onDone(m.on ? L(`Switch ${m.number} đang khởi động.`, `Switch ${m.number} is booting.`) : L(`Đã tắt switch ${m.number}.`, `Switch ${m.number} is off.`));
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const cable = (m: StackMember) => {
    if (joined) {
      const [from, to] = [joined.members[m.place]!, joined.members[(m.place + 1) % joined.members.length]!];
      const wire = projection.devices.find((d) => d.id === from)?.ports.find((p) => p.id === 'stack2')?.cableId;
      setError('');
      if (wire ? unplug([wire]) : connect({ deviceId: from, portId: 'stack2' }, { deviceId: to, portId: 'stack1' })) onDone(wire ? L('Đã rút cáp stack.', 'Stack cable pulled.') : L('Đã nối lại cáp stack.', 'Stack cable joined.'));
      else refused();
      return;
    }
    stack.plug(m, 2, !m.cable);
    device.network?.converge();
    setError('');
    onDone(m.cable ? L('Đã nối lại cáp stack.', 'Stack cable joined.') : L('Đã rút cáp stack.', 'Stack cable pulled.'));
  };
  const [open, setOpen] = useState<number>();
  /** The part a member runs in when the stack broke. */
  const part = (m: StackMember) => device.halfAt(m.place);
  const seen = (m: StackMember) => part(m)?.stack?.members[m.place]?.role ?? m.role;
  const half = open === undefined ? undefined : device.halfAt(open);
  const role = (m: StackMember) => (part(m) ? `${{ Active: L('Đang điều khiển', 'Active'), Standby: L('Dự phòng', 'Standby'), Member: L('Thành viên', 'Member') }[seen(m) ?? 'Member']} (${L('cụm tách ra', 'split-off stack')})` : m.role ? { Active: L('Đang điều khiển', 'Active'), Standby: L('Dự phòng', 'Standby'), Member: L('Thành viên', 'Member') }[m.role]
    : !m.on ? L('Đã tắt', 'Off') : !m.fed ? L('Mất nguồn', 'No power') : m.bootsAt !== undefined ? L('Đang khởi động', 'Booting') : L('Mất liên lạc', 'Unreachable'));
  const mac = stack.macTimer === undefined ? 'off' : String(stack.macTimer);
  const last = stack.members.length - 1;
  const free = Array.from({ length: MAX_MEMBER_NUMBER }, (_, k) => k + 1).filter((n) => !stack.members.some((m) => m.number === n));

  return (
    <>
      <h3>{L('Cụm stack', 'Switch stack')}</h3>
      <p className="ioscfg-intro">
        {alone
          ? L('Switch này đang chạy một mình. Cắm dây Stack ở mặt sau, từ STACK 2 sang STACK 1 của switch kế, để ghép tối đa 8 chiếc thành một.', 'This switch runs on its own. Run a stack cable at the back, from STACK 2 to STACK 1 of the next switch, to make up to 8 of them one.')
          : L('Các switch nối bằng cáp stack hoạt động như một máy. Một chiếc điều khiển, một chiếc dự phòng sẵn. Tắt thử một chiếc để xem cụm tự chuyển quyền.', 'Switches joined by stack cables act as one. One is active and one stands by. Turn one off to see the stack hand over.')}
      </p>
      <div className="stack-ring" data-testid="stack-ring" data-full={stack.fullRing || undefined}>
        <strong>{alone ? L('Chưa ghép với switch nào', 'Not joined to another switch') : stack.fullRing ? L('Vòng kín, 480G', 'Full ring, 480G') : L('Vòng hở, 240G: đứt thêm một chỗ là tách cụm', 'Half ring, 240G: one more break splits the stack')}</strong>
        {stack.members.map((m) => (
          <div key={m.place}>
            <div className="stack-member" data-role={seen(m) ?? 'gone'} data-apart={part(m) ? '' : undefined} data-testid={`stack-member-${m.place + 1}`}>
              <b>{m.number}</b>
              <span>
                <strong>{role(m)}</strong>
                <small>{modelOf(m.layout).toUpperCase()} · {stack.macOf(m)}</small>
              </span>
              <label className="ioscfg-param">
                <span>{L('Ưu tiên', 'Priority')}</span>
                <select value={m.priority} disabled={!m.role} data-testid={`stack-prio-${m.place + 1}`} onChange={(e) => send(L('Đã đổi ưu tiên. Có hiệu lực ở lần bầu tới.', 'Priority changed. It counts at the next election.'), false, `switch ${m.number} priority ${e.target.value}`)}>
                  {Array.from({ length: 15 }, (_, k) => <option key={k} value={k + 1}>{k + 1}</option>)}
                </select>
              </label>
              <label className="ioscfg-param">
                <span>{L('Số mới', 'New number')}</span>
                <select value={m.next ?? m.number} disabled={!m.role} data-testid={`stack-number-${m.place + 1}`} onChange={(e) => send(L('Số mới có hiệu lực khi switch này khởi động lại.', 'The new number counts once this switch reloads.'), false, `switch ${m.number} renumber ${e.target.value}`)}>
                  {[m.number, ...free].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
              <div className="stack-buttons">
              <button type="button" className="btn-sm" data-testid={`stack-power-${m.place + 1}`} disabled={!joined && !alone && m.on && !stack.canLose(m)} hidden={alone} aria-pressed={m.on} onClick={() => power(m)}>{m.on ? L('Tắt nguồn', 'Power off') : L('Bật nguồn', 'Power on')}</button>
              <button type="button" className="btn-sm" data-testid={`stack-reload-${m.place + 1}`} disabled={!m.role || !stack.canLose(m)} onClick={() => send(L(`Switch ${m.number} đang khởi động lại.`, `Switch ${m.number} is reloading.`), false, `reload slot ${m.number}`)}>{L('Khởi động lại', 'Reload')}</button>
              {part(m) && <button type="button" className="btn-sm" data-testid={`stack-console-${m.place + 1}`} aria-pressed={open === m.place} onClick={() => setOpen(open === m.place ? undefined : m.place)}>{L('Mở console', 'Console')}</button>}
              </div>
            </div>
            {!alone && <button
              type="button"
              className="stack-cable"
              data-up={Boolean(stack.neighbor(m, 2)) || undefined}
              data-testid={`stack-cable-${m.place + 1}`}
              onClick={() => cable(m)}
            >
              {m.place === last ? L('Cáp vòng về switch trên cùng', 'Cable back to the top switch') : L('Cáp stack', 'Stack cable')}: {m.cable ? (stack.neighbor(m, 2) ? L('thông', 'up') : L('không có tín hiệu', 'no signal')) : L('đã rút', 'pulled')} · {m.cable ? L('bấm để rút', 'click to pull') : L('bấm để nối', 'click to join')}
            </button>}
          </div>
        ))}
      </div>
      {device.halves.length > 0 && (
        <p className="ioscfg-note" role="status" data-testid="stack-split">
          {L('Cụm đã đứt đôi. Mỗi nửa chạy riêng với cùng địa chỉ IP và MAC, nên mạng sẽ chập chờn nếu hai nửa còn nối với nhau qua switch khác. Form và CLI của thiết bị này điều khiển nửa đầu; nửa kia dùng nút Mở console. Nối lại cáp thì nửa thua bầu cử khởi động lại.', 'The stack is in two parts. Each runs on its own with the same IP and MAC addresses, so the network will flap if another switch still joins them. The forms and the CLI of this device control the first part; use Console for the other. Join the cable and the part that loses the election starts again.')}
        </p>
      )}
      {half && <div className="stack-console" data-testid="stack-console"><DeviceTerminal key={half.id} device={half} shell={consoleOf(half)} onCommand={() => onDone('')} /></div>}
      {error && <p className="ioscfg-note" role="alert" data-testid="stack-error">{error}</p>}
      <div className="ioscfg-actions">
        <button type="button" className="btn-sm" data-testid="stack-switchover" disabled={!stack.standby} onClick={() => send(L('Switch dự phòng đã lên điều khiển.', 'The standby took over.'), false, 'redundancy force-switchover')}>{L('Chuyển quyền sang máy dự phòng', 'Hand over to the standby')}</button>
        <label className="ioscfg-param">
          <span>{L('Khi đổi máy điều khiển, đổi địa chỉ MAC của cụm', 'When the active switch changes, change the stack MAC')}</span>
          <select value={mac} data-testid="stack-mac" onChange={(e) => send(L('Đã lưu.', 'Saved.'), true, e.target.value === 'off' ? 'no stack-mac persistent timer' : `stack-mac persistent timer ${e.target.value}`)}>
            {(MAC_TIMES.some(([v]) => v === mac) ? MAC_TIMES : [...MAC_TIMES, [mac, [`Sau ${mac} phút`, `After ${mac} minutes`]] as (typeof MAC_TIMES)[number]]).map(([v, label]) => <option key={v} value={v}>{L(...label)}</option>)}
          </select>
        </label>
      </div>
      <h4 className="ioscfg-block-title">{L('Khai báo trước switch sẽ lắp thêm', 'Switches expected later')}</h4>
      {[...stack.provisioned].map(([n, p]) => (
        <p key={n} className="ioscfg-present">
          Switch {n}: {p.model.toUpperCase()} <button type="button" className="btn-sm" data-testid={`stack-unprovision-${n}`} onClick={() => send(L('Đã bỏ khai báo.', 'Removed.'), true, `no switch ${n} provision`)}>{L('Bỏ', 'Remove')}</button>
        </p>
      ))}
      <form className="ioscfg-new" onSubmit={(e) => { e.preventDefault(); send(L('Đã khai báo. Có thể cấu hình cổng của switch này trước.', 'Provisioned. Its ports can be configured now.'), true, `switch ${slot || free[0]} provision ${model}`); setSlot(''); }}>
        <label className="ioscfg-param"><span>{L('Số', 'Number')}</span><select value={slot || free[0]} data-testid="stack-prov-number" onChange={(e) => setSlot(e.target.value)}>{free.filter((n) => !stack.provisioned.has(n)).map((n) => <option key={n}>{n}</option>)}</select></label>
        <label className="ioscfg-param"><span>{L('Loại', 'Model')}</span><select value={model} data-testid="stack-prov-model" onChange={(e) => setModel(e.target.value)}>{Object.keys(STACK_MODELS).map((x) => <option key={x} value={x}>{x.toUpperCase()}</option>)}</select></label>
        <button type="submit" className="btn-sm" data-testid="stack-provision">{L('Khai báo', 'Provision')}</button>
      </form>
    </>
  );
}
