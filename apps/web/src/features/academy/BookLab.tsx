import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  LabRun,
  PROBE_CHECKS,
  isComplete,
  type ObjectiveResult,
  type Shell,
} from '@ccna-sim/engine';
import { DeviceTerminal } from '../../components/DeviceTerminal';
import { Diagram } from '../../components/pbq/bodies';
import { Glyph } from '../../components/Glyph';
import { Inline, RichText } from '../../components/RichText';
import { useSimClock } from '../../state/clock';
import { track } from '../../state/learning';
import { openConsole, toLab, type BookNet, type BookSpot, type Commands } from './bookDesk';
import '../../components/pbq/pbq.css';
import { bookLabScene } from '../nori/scenes';
import { useNoriContext } from '../nori/store';
import './bookLab.css';

class Bench {
  readonly run: LabRun;
  private readonly shells = new Map<string, Shell>();
  device: string;
  results: ObjectiveResult[];
  constructor(net: BookNet) {
    this.run = new LabRun(toLab(net));
    this.device = (net.topology.devices.find((d) => d.kind !== 'pc') ?? net.topology.devices[0]!).hostname;
    this.results = this.run.grade();
  }
  shell(name: string, commands: Commands) {
    let shell = this.shells.get(name);
    if (!shell) this.shells.set(name, (shell = openConsole(this.run, name, commands)));
    return shell;
  }
}

/** The console beside the page: the same network as in the book, graded where it runs. */
export default function BookLab({ net, spot, vi, close }: { net: BookNet; spot?: BookSpot; vi: boolean; close: () => void }) {
  const t = (vn: string, en: string) => (vi ? vn : en);
  // Networks stay as the reader left them until the book is closed.
  const benches = useRef(new Map<string, Bench>());
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const graded = net.objectives.length > 0;
  const [tab, setTab] = useState<'map' | 'steps' | 'goals'>('map');
  const [step, setStep] = useState(0);
  let bench = benches.current.get(net.id);
  if (!bench) benches.current.set(net.id, (bench = new Bench(net)));
  const live = bench;

  const page = spot?.use === net.id ? spot : undefined;
  useEffect(() => {
    setTab('map');
    setStep(0);
  }, [net.id]);
  useEffect(() => {
    if (!page?.step) return;
    setStep(page.step - 1);
    setTab('steps');
  }, [page?.step, net.id]);

  useEffect(() => useSimClock.subscribe((s, old) => live.run.topology.advance(Math.min(30, s.seconds - old.seconds) * 1000)), [live]);

  // After every command the settings are read again. Pings wait for the button: they change ARP and MAC tables.
  const typed = useCallback(() => {
    live.results = live.run.grade();
    redraw();
  }, [live]);
  const check = () => {
    live.results = live.run.grade({ probes: true });
    setTab('goals');
    if (graded) track('lab', net.id, isComplete(live.results));
    redraw();
  };
  const restart = () => {
    benches.current.delete(net.id);
    redraw();
  };
  const answer = (index: number, option: number) => {
    live.run.answers.set(index, option);
    typed();
  };
  const passed = live.results.filter((r) => r.status === 'pass').length;
  const done = graded && passed === live.results.length;
  const steps = net.steps ?? [];
  const current = steps[step];
  const lines = useMemo((): Commands => (current ? current.cmds : (page?.cmds ?? []).map(([d, l]) => [d, [l]])), [current, page]);
  const printed = steps.length ? steps.flatMap((s) => s.cmds) : lines;
  useNoriContext(
    bookLabScene(net.id, live.run, () => ({
      device: live.device,
      shell: live.shell(live.device, printed),
      results: live.results,
      step: current && `${current.title}\n${current.text}\nCommands printed in the book: ${current.cmds.map(([d, l]) => `${d}: ${l.join('; ')}`).join(' | ')}`,
    })),
  );
  const pick = (name: string) => {
    live.device = name;
    redraw();
  };
  const tabs = (
    [
      ['map', t('Sơ đồ', 'Topology')],
      ['steps', graded ? t('Các bước', 'Steps') : t('Lệnh trên trang', 'Commands')],
      ...(graded ? [['goals', `${t('Kết quả', 'Results')} ${passed}/${live.results.length}`]] : []),
    ] as ['map' | 'steps' | 'goals', string][]
  );
  return (
    <aside className="book-lab" aria-label={t('Console của trang này', 'Console for this page')} data-testid="book-lab" data-lab={net.id}>
      <header>
        <strong title={net.title}>{net.title}</strong>
        <button onClick={restart} title={t('Làm lại từ đầu', 'Start again')} aria-label={t('Làm lại từ đầu', 'Start again')}>
          <Glyph name="replay" size={17} />
        </button>
        {graded && (
          <button className="lab-check" onClick={check} data-done={done}>
            <Glyph name="check" size={16} />
            {t('Kiểm tra', 'Check')}
          </button>
        )}
        <button onClick={close} title={t('Đóng console', 'Close console')} aria-label={t('Đóng console', 'Close console')}>
          <Glyph name="close" size={17} />
        </button>
      </header>
      <div className="lab-tabs">
        {tabs.map(([id, label]) => (
          <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      <div className="lab-info" data-tab={tab}>
        {tab === 'map' ? (
          <Diagram q={{ topology: net.topology }} active={live.device} onPick={pick} />
        ) : tab === 'steps' ? (
          <>
            {current && (
              <div className="lab-step-head">
                <button disabled={!step} onClick={() => setStep(step - 1)} aria-label={t('Bước trước', 'Previous step')}>
                  <Glyph name="chevron" size={15} />
                </button>
                <b>
                  {step + 1}/{steps.length} · <Inline text={current.title} />
                </b>
                <button disabled={step === steps.length - 1} onClick={() => setStep(step + 1)} aria-label={t('Bước sau', 'Next step')}>
                  <Glyph name="chevron" size={15} />
                </button>
              </div>
            )}
            {current && <RichText text={current.text.replace(/^!. /gm, '')} />}
            {lines.length ? (
              <details open={!graded}>
                <summary>{graded ? t('Xem lệnh mẫu', 'Show commands') : t('Gõ thử theo thứ tự', 'Try in this order')}</summary>
                {lines.map(([device, cmds], i) => (
                  <div key={i} className="lab-lines">
                    <button onClick={() => pick(device)}>{device}</button>
                    <pre>{cmds.join('\n')}</pre>
                  </div>
                ))}
              </details>
            ) : (
              !current && <p>{t('Trang này không có lệnh. Bạn có thể thử tự do.', 'This page has no commands. Explore freely.')}</p>
            )}
          </>
        ) : (
          <>
            {done && (
              <p className="lab-done" role="status">
                {t('Đúng hết. Kết quả của bạn khớp với giáo trình.', 'All correct. Your result matches the book.')}
              </p>
            )}
            <ul>
              {live.results.map(({ objective, status, detail }, i) => {
                const quiz = objective.check.type === 'quiz' ? objective.check : undefined;
                const probe = PROBE_CHECKS.includes(objective.check.type);
                return (
                  <li key={i} data-status={status}>
                    <span aria-hidden="true">{status === 'pass' ? '✓' : status === 'fail' ? '✗' : '○'}</span>
                    <div>
                      <Inline text={objective.text} />
                      <span className="sr-only">
                        {status === 'pass' ? t('Đạt', 'Passed') : status === 'fail' ? t('Chưa đạt', 'Not yet') : t('Chưa thử', 'Not tested')}
                      </span>
                      {status === 'untested' && probe && <small>{t('Bấm Kiểm tra để chạy thử', 'Press Check to run this test')}</small>}
                      {status === 'fail' && detail && !quiz && <small lang="en">{detail}</small>}
                      {quiz && (
                        <div className="lab-quiz">
                          <Inline text={quiz.question} />
                          {quiz.options.map((o, k) => (
                            <button key={k} aria-pressed={live.run.answers.get(i) === k} onClick={() => answer(i, k)}>
                              <Inline text={o} />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
      <div className="lab-tabs lab-devices">
        <Glyph name="cli" size={16} />
        {net.topology.devices.map((d) => (
          <button key={d.hostname} aria-pressed={live.device === d.hostname} onClick={() => pick(d.hostname)}>
            {d.hostname}
          </button>
        ))}
      </div>
      <div className="lab-console">
        <DeviceTerminal key={net.id + live.device} device={live.run.device(live.device)} shell={live.shell(live.device, printed)} onCommand={typed} />
      </div>
    </aside>
  );
}
