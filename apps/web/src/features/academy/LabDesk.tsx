import { useCallback, useRef, useState, type ReactNode } from 'react';
import { ExamConsole, type ConsoleAction } from '@ccna-sim/engine';
import { useUiPrefs } from '../../i18n/locale';
import { Diagram } from '../../components/pbq/bodies';
import { DeviceTerminal } from '../../components/DeviceTerminal';
import { Glyph } from '../../components/Glyph';
import { assess, schedule, type Logs, type Task } from './labTasks';
import '../../components/pbq/pbq.css';
import { AskNori } from '../nori/AskNori';
import { deskScene } from '../nori/scenes';
import { useNoriContext } from '../nori/store';
import './assessment.css';

const useVi = () => useUiPrefs((s) => s.locale === 'vi');
export function LabDesk({
  id,
  initial,
  onEdit,
  locked = false,
  children,
  task,
  onGrade,
}: {
  id: string;
  initial: ConsoleAction[];
  onEdit: (actions: ConsoleAction[]) => void;
  locked?: boolean;
  children?: ReactNode;
  task?: Task;
  onGrade?: (marks: boolean[]) => void;
}) {
  const vi = useVi();
  const [session] = useState(() => new ExamConsole(id, initial));
  const devices = session.spec.devices;
  const [active, pick] = useState(devices.find((d) => d.kind !== 'pc') ?? devices[0]!);
  const [tab, setTab] = useState(0);
  const [zoom, setZoom] = useState(100);
  const [marks, mark] = useState<boolean[]>();
  const listener = useRef(onEdit);
  listener.current = onEdit;
  const record = useCallback(() => {
    mark(undefined);
    listener.current(session.log.slice());
  }, [session]);
  // Only a practice lab has a task of its own; the ones of an exam are locked.
  useNoriContext(task && deskScene(id, task.title, session, () => active.hostname, () => task.objectives.map(({ label }, i) => ({ label, ok: marks?.[i] }))));
  const labels = vi ? ['Sơ đồ', 'Nhiệm vụ', 'Hướng dẫn'] : ['Topology', 'Tasks', 'Guidelines'];
  return (
    <div className="lab-desk">
      <section className="desk-left">
        <div className="desk-tabs">
          {labels.map((label, i) => (
            <button key={label} aria-pressed={tab === i} onClick={() => setTab(i)}>
              {label}
            </button>
          ))}
        </div>
        <div className="desk-info">
          {tab === 0 && (
            <div className="desk-map">
              <div className="map-tools">
                <button aria-label={vi ? 'Thu nhỏ' : 'Zoom out'} disabled={zoom <= 75} onClick={() => setZoom(zoom - 25)}>
                  −
                </button>
                <button aria-label={vi ? 'Đặt lại mức thu phóng' : 'Reset zoom'} onClick={() => setZoom(100)}>{zoom}%</button>
                <button aria-label={vi ? 'Phóng to' : 'Zoom in'} disabled={zoom >= 200} onClick={() => setZoom(zoom + 25)}>
                  +
                </button>
              </div>
              <div className="map-scroll">
                <div style={{ width: zoom + '%' }}>
                  <Diagram
                    q={{ topology: session.spec }}
                    active={active.hostname}
                    onPick={(name) => pick(devices.find((d) => d.hostname === name)!)}
                  />
                </div>
              </div>
            </div>
          )}
          {tab === 2 ? (
            <div className="desk-copy">
              <h3>{vi ? 'Thao tác trên thiết bị' : 'Device controls'}</h3>
              <p>
                {vi
                  ? 'Chọn thiết bị trên sơ đồ hoặc thanh tab bên phải. Bấm vào cửa sổ CLI để nhập lệnh. Dùng ? để xem trợ giúp.'
                  : 'Select a device in the diagram or the console tabs. Click the console to type. Use ? for help.'}
              </p>
              <p>
                {vi
                  ? 'Dùng show running-config để kiểm tra cấu hình và ping từ PC để thử kết nối.'
                  : 'Inspect settings with show running-config and test reachability with ping from a PC.'}
              </p>
              <p>
                {task
                  ? vi
                    ? 'Chấm lại sau khi sửa cấu hình. Điểm lab được tính riêng.'
                    : 'Recheck after editing. Labs are scored separately.'
                  : vi
                    ? 'Máy chủ chấm cấu hình khi nộp bài.'
                    : 'The server grades your configuration on submission.'}
              </p>
            </div>
          ) : (
            <div className="desk-copy">
              {task ? (
                <>
                  <h3>{task.title}</h3>
                  <p>
                    {vi
                      ? 'Cấu hình các cổng theo yêu cầu và kiểm tra kết nối. Giữ nguyên địa chỉ PC.'
                      : 'Configure the ports as specified and verify connectivity. Keep PC addresses unchanged.'}
                  </p>
                  <ul>
                    {task.objectives.map(({ label }, i) => (
                      <li key={label}>
                        <b>{marks ? (marks[i] ? '✓' : '✗') : i + 1}</b>
                        {label}
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                children
              )}
            </div>
          )}
        </div>
        {task && (
          <footer>
            <span role="status">
              {marks && (vi ? 'Đạt ' : 'Passed ') + marks.filter(Boolean).length + '/' + marks.length}
            </span>
            <button
              className="btn-primary"
              onClick={() => {
                const result = assess(task, session.log);
                mark(result);
                onGrade?.(result);
                setTab(1);
              }}
            >
              {vi ? 'Chấm lab' : 'Grade lab'}
            </button>
            <AskNori testId="desk-ask-nori" />
          </footer>
        )}
      </section>
      <section className="desk-right">
        <div className="desk-tabs">
          <Glyph name="cli" size={19} />
          {devices.map((d) => (
            <button key={d.key} aria-pressed={active === d} onClick={() => pick(d)}>
              {d.hostname}
            </button>
          ))}
        </div>
        <div className="mixed-term" inert={locked}>
          <DeviceTerminal
            key={active.key}
            device={session.run.device(active.hostname)}
            shell={session.shells.get(active.key)}
            onCommand={record}
          />
        </div>
      </section>
    </div>
  );
}

export function useLabSteps(
  count: number,
  index: number,
  go: (i: number) => void,
  saved?: { logs: Logs; save: (id: string, c: ConsoleAction[]) => void },
) {
  const vi = useVi();
  const [open, setOpen] = useState<number>();
  const [local, setLocal] = useState<Logs>({});
  const [grades, setGrades] = useState<Record<string, string>>({});
  const steps = schedule(count);
  const next = steps.findIndex((s) => s.after === index + 1);
  const active = open === undefined ? undefined : steps[open];
  const logs = saved?.logs ?? local;
  const show = (i: number | undefined) => {
    setOpen(i);
    document.querySelector('.catalog-wrap')?.scrollTo(0, 0);
  };
  const grade = (task: Task, marks: boolean[]) => {
    setGrades((prev) => ({ ...prev, [task.id]: marks.filter(Boolean).length + '/' + marks.length }));
  };
  const toolbar = steps.length > 0 && (
    <div className="assessment-labs">
      <Glyph name="cli" size={18} />
      {steps.map(({ task, after }, i) => (
        <button key={task.id} title={task.title} aria-pressed={open === i} onClick={() => show(i)}>
          Lab {i + 1} · {task.title} <small>{grades[task.id] || (vi ? 'sau câu ' : 'after ') + after}</small>
        </button>
      ))}
    </div>
  );
  const desk = active && (
    <div className="lab-step">
      <LabDesk
        key={active.task.id}
        id={active.task.id}
        initial={logs[active.task.id] ?? []}
        task={active.task}
        onGrade={(marks) => grade(active.task, marks)}
        onEdit={(commands) => {
          setGrades((prev) => ({ ...prev, [active.task.id]: '' }));
          if (saved) saved.save(active.task.id, commands);
          else setLocal((prev) => ({ ...prev, [active.task.id]: commands }));
        }}
      />
      <div className="step-foot">
        <button onClick={() => show(undefined)}>← {vi ? 'Quay lại' : 'Back'}</button>
        <strong>
          Lab {(open ?? 0) + 1} · {active.task.title}
        </strong>
        <button
          className="btn-primary"
          onClick={() => {
            show(undefined);
            go(active.after);
          }}
        >
          {vi ? 'Câu' : 'Question'} {active.after + 1} →
        </button>
      </div>
    </div>
  );
  return {
    desk,
    toolbar,
    advance: () => (next < 0 ? go(index + 1) : show(next)),
    reset: () => {
      setLocal({});
      setGrades({});
      setOpen(undefined);
    },
  };
}
