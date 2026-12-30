import { PageLoad } from '../../components/PageLoad';
import { myLabScene } from '../nori/scenes';
import { useNoriContext } from '../nori/store';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { isComplete, LabRun, Pc, type LabDefinition, type Objective, type ObjectiveResult } from '@ccna-sim/engine';
import { SandboxToolbar } from '../../components/SandboxToolbar';
import { useNetwork } from '../../state/network';
import { snapshotTopologyToLabDefinition } from '../../state/customContent';
import { labFileName, myLabsRepo, parseDefinition } from '../../state/myLabs';
import { useUiPrefs } from '../../i18n/locale';
import { ObjectiveBuilder } from '../objectives/ObjectiveBuilder';
import type { UserLabActivity, UserLabDetail, UserLabVersion } from '../../services/apiClient';
import { downloadJson } from '../../services/download';
import { relativeTime } from './MyLabsView';

type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

const ACTIVITY_LABEL: Record<string, { vi: string; en: string }> = {
  created: { vi: 'Tạo', en: 'Created' },
  opened: { vi: 'Mở', en: 'Opened' },
  saved: { vi: 'Lưu', en: 'Saved' },
  version: { vi: 'Phiên bản', en: 'Version' },
  restored: { vi: 'Khôi phục', en: 'Restored' },
  graded: { vi: 'Chấm điểm', en: 'Graded' },
  imported: { vi: 'Nhập', en: 'Imported' },
  duplicated: { vi: 'Nhân bản', en: 'Duplicated' },
  renamed: { vi: 'Đổi tên', en: 'Renamed' },
};

/** Rebuilds a stored definition into the live canvas. Returns an error message on failure. */
function loadIntoCanvas(def: LabDefinition): string | null {
  try {
    const run = new LabRun(def);
    useNetwork.getState().load(run.topology, run.positions, run.annotations);
    return null;
  } catch (err) {
    return (err as Error).message;
  }
}

function snapshot(lab: UserLabDetail, objectives: Objective[]): string {
  const { topology, positions, annotations } = useNetwork.getState();
  const original = parseDefinition(lab.definitionJson);
  const def = snapshotTopologyToLabDefinition({
    id: lab.id,
    title: lab.title,
    summary: lab.description || original?.summary || lab.title,
    briefing: original?.briefing || lab.description || lab.title,
    domain: original?.domain ?? '2.0',
    difficulty: original?.difficulty ?? 1,
    kind: original?.kind ?? 'guided',
    topology,
    positions,
    annotations,
    objectives,
  });
  // Keep an authored training profile across saves. Never export a password typed in the laptop UI.
  const authored = original?.topology.devices ?? [];
  if (original?.blueprint) def.blueprint = original.blueprint;
  for (const spec of def.topology.devices) {
    if (!spec.wireless) continue;
    const device = [...topology.devices.values()].find(d => d.hostname === spec.hostname);
    const initial = authored.find(d => d.hostname === spec.hostname)?.wifi;
    if (device instanceof Pc && initial && device.wifi?.profile?.ssid === initial.ssid &&
        device.wifi.profile.username === initial.username) spec.wifi = initial;
  }
  def.objectives = objectives;
  return JSON.stringify(def);
}

function ObjectivesPanel({
  briefing,
  objectives,
  results,
  onChange,
  onGrade,
  grading,
}: {
  briefing?: string;
  objectives: Objective[];
  results: ObjectiveResult[] | null;
  onChange: (next: Objective[]) => void;
  onGrade: () => void;
  grading: boolean;
}) {
  const isVi = useUiPrefs((s) => s.locale) === 'vi';
  const topology = useNetwork((s) => s.topology);
  useNetwork((s) => s.version);

  return (
    <div className="mylab-objectives">
      <div className="mylab-panel-head">
        <strong>{isVi ? 'Mục tiêu tự kiểm tra' : 'Self-check objectives'}</strong>
        <button
          type="button"
          className="btn-xs btn-primary"
          disabled={!objectives.length || grading}
          onClick={onGrade}
          data-testid="mylab-grade"
        >
          {grading ? (isVi ? 'Đang chấm…' : 'Checking…') : isVi ? 'Kiểm tra' : 'Check'}
        </button>
      </div>
      {typeof briefing === 'string' && briefing && (
        <details className="mylab-brief">
          <summary>{isVi ? 'Hướng dẫn thực hành' : 'Lab instructions'}</summary>
          <p>{briefing}</p>
        </details>
      )}
      {objectives.length === 0 && (
        <p className="muted small">
          {isVi ? 'Thêm mục tiêu để tự chấm khi làm xong.' : 'Add objectives to check your work.'}
        </p>
      )}
      <ol className="mylab-objective-list">
        {objectives.map((o, i) => {
          const r = results?.[i];
          return (
            <li key={`${o.text}-${i}`} className={r ? `res-${r.status}` : ''}>
              <span className="mylab-obj-status" aria-label={r?.status ?? 'pending'}>
                {r ? (r.status === 'pass' ? '✓' : r.status === 'fail' ? '✗' : '–') : '○'}
              </span>
              <span>
                {o.text}
                {r?.detail && <small className="muted"> — {r.detail}</small>}
              </span>
              <button
                type="button"
                className="btn-xs"
                aria-label={isVi ? 'Xóa mục tiêu' : 'Remove objective'}
                onClick={() => onChange(objectives.filter((_, k) => k !== i))}
              >
                ×
              </button>
            </li>
          );
        })}
      </ol>
      <ObjectiveBuilder topology={topology} objectives={objectives} onAdd={(added) => onChange([...objectives, ...added])} />
    </div>
  );
}

function HistoryPanel({ labId, onRestored, refreshKey }: { labId: string; onRestored: (lab: UserLabDetail) => void; refreshKey: number }) {
  const isVi = useUiPrefs((s) => s.locale) === 'vi';
  const [tab, setTab] = useState<'versions' | 'activity'>('versions');
  const [versions, setVersions] = useState<UserLabVersion[]>([]);
  const [activity, setActivity] = useState<UserLabActivity[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [v, a] = await Promise.all([myLabsRepo.versions(labId), myLabsRepo.activity(labId)]);
    setLoading(false);
    if (v.ok) setVersions(v.data);
    if (a.ok) setActivity(a.data);
    setError(!v.ok ? v.message : !a.ok ? a.message : null);
  }, [labId]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  return (
    <div className="mylab-history">
      <div className="segmented-control" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'versions'}
          className={tab === 'versions' ? 'active' : ''}
          onClick={() => setTab('versions')}
        >
          {isVi ? 'Phiên bản' : 'Versions'} ({versions.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'activity'}
          className={tab === 'activity' ? 'active' : ''}
          onClick={() => setTab('activity')}
        >
          {isVi ? 'Hoạt động' : 'Activity'}
        </button>
      </div>
      {error && <p className="bad-text small">{error}</p>}
      {loading && <p className="muted small">{isVi ? 'Đang tải…' : 'Loading…'}</p>}
      {tab === 'versions' ? (
        <ol className="mylab-timeline">
          {versions.map((v, i) => (
            <li key={v.revision}>
              <div>
                <strong>v{v.revision}</strong> {i === 0 && <span className="pill-meta">{isVi ? 'mới nhất' : 'latest'}</span>}
                <p>{v.note}</p>
                <small className="muted">
                  {new Date(v.createdAtUtc).toLocaleString(isVi ? 'vi-VN' : 'en-GB')} · {v.deviceCount} {isVi ? 'thiết bị' : 'devices'} ·{' '}
                  {v.linkCount} {isVi ? 'kết nối' : 'links'}
                </small>
              </div>
              {i > 0 && (
                <button
                  type="button"
                  className="btn-xs"
                  onClick={async () => {
                    if (
                      !window.confirm(
                        isVi
                          ? `Khôi phục lab về phiên bản ${v.revision}? Trạng thái hiện tại vẫn còn trong lịch sử nếu bạn đã lưu phiên bản.`
                          : `Restore version ${v.revision}?`,
                      )
                    )
                      return;
                    const res = await myLabsRepo.restore(labId, v.revision);
                    if (res.ok) {
                      onRestored(res.data);
                      void load();
                    } else setError(res.message);
                  }}
                >
                  {isVi ? 'Khôi phục' : 'Restore'}
                </button>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <ol className="mylab-timeline activity">
          {activity.map((a, i) => (
            <li key={`${a.createdAtUtc}-${i}`}>
              <div>
                <span className={`mylab-kind kind-${a.kind}`}>
                  {(isVi ? ACTIVITY_LABEL[a.kind]?.vi : ACTIVITY_LABEL[a.kind]?.en) ?? a.kind}
                </span>
                <p>{a.summary}</p>
                <small className="muted">{relativeTime(a.createdAtUtc, isVi)}</small>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/**
 * The My Lab workspace chrome above the shared topology canvas: loads the lab into the canvas,
 * autosaves edits, records versions, shows history and runs the learner's own objectives.
 */
export function MyLabWorkspace({ contextBar, labId, onBack }: { contextBar: HTMLDivElement|null; labId: string; onBack: () => void }) {
  const isVi = useUiPrefs((s) => s.locale) === 'vi';
  const [lab, setLab] = useState<UserLabDetail | null>(null);
  const [objectives, setObjectives] = useState<Objective[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [lastSaved, setLastSaved] = useState<string | null>(null);
  const [panel, setPanel] = useState<'none' | 'history' | 'objectives'>('none');
  const [results, setResults] = useState<ObjectiveResult[] | null>(null);
  const [grading, setGrading] = useState(false);
  const [historyKey, setHistoryKey] = useState(0);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const baseline = useRef<{ version: number } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  /** The save that is on its way: the next one waits for it, so an older lab never replaces a newer one. */
  const under = useRef<Promise<unknown>>(Promise.resolve());
  const labRef = useRef<UserLabDetail | null>(null);
  const objectivesRef = useRef<Objective[]>([]);
  /** The sandbox canvas the user had before opening this lab; put back when they leave. */
  const parked = useRef<{
    topology: ReturnType<typeof useNetwork.getState>['topology'];
    positions: ReturnType<typeof useNetwork.getState>['positions'];
    annotations: ReturnType<typeof useNetwork.getState>['annotations'];
  } | null>(null);
  labRef.current = lab;
  objectivesRef.current = objectives;

  const version = useNetwork((s) => s.version);
  // The side panel floats over the diagram area, which App renders as a sibling of this chrome.
  const [flowHost, setFlowHost] = useState<HTMLElement | null>(null);
  useEffect(() => setFlowHost(document.querySelector<HTMLElement>('#main-content .flow')), []);

  const applyLab = useCallback((data: UserLabDetail) => {
    const def = parseDefinition(data.definitionJson);
    if (!def) {
      setError(isVi ? 'Dữ liệu lab bị hỏng, không thể mở.' : 'Lab data is corrupt and cannot be opened.');
      return;
    }
    const loadError = loadIntoCanvas(def);
    if (loadError) setError(`${isVi ? 'Không dựng được topology' : 'Could not build the topology'}: ${loadError}`);
    setLab(data);
    setObjectives(def.objectives ?? []);
    setResults(null);
    setTitleDraft(data.title);
    baseline.current = { version: useNetwork.getState().version };
    setSaveState('saved');
    setLastSaved(data.updatedAtUtc);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load the lab once per id.
  useEffect(() => {
    let cancelled = false;
    setLab(null);
    setError(null);
    void (async () => {
      const res = await myLabsRepo.get(labId);
      if (cancelled) return;
      // Parked here rather than on mount: a lab being exited in the same render restores the
      // sandbox in its own effect first, and that sandbox is what must come back afterwards.
      if (!parked.current) {
        const { topology, positions, annotations } = useNetwork.getState();
        parked.current = { topology, positions, annotations };
      }
      if (!res.ok) {
        setError(
          res.status === 404
            ? isVi
              ? 'Không tìm thấy lab (có thể đã bị xóa).'
              : 'Lab not found (it may have been deleted).'
            : res.message,
        );
        return;
      }
      applyLab(res.data);
      void myLabsRepo.log(labId, 'opened', isVi ? 'Mở lab để thực hành.' : 'Opened the lab.');
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [labId]);

  const save = useCallback(async (opts: { createVersion?: boolean; note?: string } = {}) => {
    const current = labRef.current;
    if (!current) return false;
    window.clearTimeout(timer.current);
    setSaveState('saving');
    // Taken now: what changes while it is on its way is saved after it.
    const taken = useNetwork.getState().version;
    const definitionJson = snapshot(current, objectivesRef.current);
    const sending = under.current.then(() => myLabsRepo.update(current.id, { definitionJson, ...opts }));
    under.current = sending.catch(() => {});
    const res = await sending;
    if (!res.ok) {
      setSaveState('error');
      setError(res.message);
      return false;
    }
    setLab(res.data);
    setSaveState(useNetwork.getState().version === taken ? 'saved' : 'dirty');
    setLastSaved(res.data.updatedAtUtc);
    if (baseline.current) baseline.current = { version: taken };
    if (opts.createVersion) setHistoryKey((k) => k + 1);
    return true;
  }, []);

  // Autosave 2.5 s after the last change to the canvas or the objectives.
  useEffect(() => {
    if (!lab || !baseline.current || version === baseline.current.version) return;
    setSaveState('dirty');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(), 2500);
    return () => window.clearTimeout(timer.current);
  }, [version, lab, save]);

  // Flush pending edits when leaving the lab or closing the tab.
  useEffect(() => {
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (saveState === 'dirty' || saveState === 'saving') {
        e.preventDefault();
      }
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [saveState]);
  useEffect(
    () => () => {
      // save() snapshots the canvas synchronously, so the sandbox can be restored right after.
      if (baseline.current && useNetwork.getState().version !== baseline.current.version) void save();
      baseline.current = null;
      if (parked.current) useNetwork.getState().load(parked.current.topology, parked.current.positions, parked.current.annotations);
      parked.current = null;
    },
    [save],
  );

  const changeObjectives = (next: Objective[]) => {
    setObjectives(next);
    objectivesRef.current = next;
    setResults(null);
    useNetwork.getState().touch(false);
  };

  const grade = async () => {
    const current = labRef.current;
    if (!current) return null;
    setGrading(true);
    try {
      const def = parseDefinition(snapshot(current, objectivesRef.current))!;
      const run = new LabRun(def);
      // The copy has only just started. Judge it once it has settled, and give slow protocols more time.
      let res: ObjectiveResult[] = [];
      for (const seconds of [15, 30, 45]) {
        await new Promise((r) => setTimeout(r));
        run.settle(seconds);
        res = run.grade({ probes: true });
        if (isComplete(res)) break;
      }
      setResults(res);
      const passed = res.filter((r) => r.status === 'pass').length;
      await myLabsRepo.log(current.id, 'graded', `${passed}/${res.length} ${isVi ? 'mục tiêu đạt' : 'objectives passed'}.`);
      setHistoryKey((k) => k + 1);
      return res;
    } catch (err) {
      setError((err as Error).message);
      return null;
    } finally {
      setGrading(false);
    }
  };
  // The goals the learner set are marked again for each question, on the network as it is now.
  useNoriContext(lab ? myLabScene(lab.id, lab.title, parseDefinition(lab.definitionJson)?.briefing, () => (objectivesRef.current.length ? grade() : null)) : undefined);

  const saveVersion = async () => {
    const note = window.prompt(isVi ? 'Ghi chú cho phiên bản này (không bắt buộc):' : 'Note for this version (optional):', '');
    if (note === null) return;
    await save({ createVersion: true, note: note.trim() });
  };

  const rename = async () => {
    const current = labRef.current;
    setEditingTitle(false);
    if (!current || !titleDraft.trim() || titleDraft.trim() === current.title) return;
    const res = await myLabsRepo.update(current.id, {
      title: titleDraft.trim(),
    });
    if (res.ok) {
      setLab(res.data);
      setHistoryKey((k) => k + 1);
    }
  };

  const statusText =
    saveState === 'saving'
      ? isVi
        ? 'Đang lưu…'
        : 'Saving…'
      : saveState === 'dirty'
        ? isVi
          ? 'Có thay đổi chưa lưu'
          : 'Unsaved changes'
        : saveState === 'error'
          ? isVi
            ? 'Lưu thất bại'
            : 'Save failed'
          : lastSaved
            ? `${isVi ? 'Đã lưu' : 'Saved'} ${relativeTime(lastSaved, isVi)}`
            : '';

  return (
    <>
      {!lab && !error && <div className="lab-opening"><PageLoad label={['Đang mở lab…', 'Opening the lab…']} /></div>}
      {contextBar && createPortal(<div className="mylab-ws-head">
        <button type="button" className="btn-xs" onClick={onBack}>
          ← {isVi ? 'Lab của tôi' : 'My Lab'}
        </button>
        {editingTitle ? (
          <input
            className="mylab-title-input"
            value={titleDraft}
            autoFocus
            maxLength={160}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={() => void rename()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void rename();
              if (e.key === 'Escape') setEditingTitle(false);
            }}
            aria-label={isVi ? 'Tên lab' : 'Lab name'}
          />
        ) : (
          <button type="button" className="mylab-title" onClick={() => setEditingTitle(true)} title={isVi ? 'Đổi tên' : 'Rename'}>
            {lab?.title ?? (isVi ? 'Đang mở lab…' : 'Opening lab…')}
          </button>
        )}
        {lab && <span className="pill-meta">v{lab.revision}</span>}
        <span className={`mylab-save-state state-${saveState}`} role="status" aria-live="polite">
          {statusText}
        </span>
        <span className="tb-spacer" />
        <button
          type="button"
          className={`btn-xs${panel === 'objectives' ? ' btn-active-soft' : ''}`}
          onClick={() => setPanel(panel === 'objectives' ? 'none' : 'objectives')}
          aria-pressed={panel === 'objectives'}
        >
          {isVi ? 'Mục tiêu' : 'Objectives'} ({objectives.length})
        </button>
        <button
          type="button"
          className={`btn-xs${panel === 'history' ? ' btn-active-soft' : ''}`}
          onClick={() => setPanel(panel === 'history' ? 'none' : 'history')}
          aria-pressed={panel === 'history'}
          data-testid="mylab-history-btn"
        >
          {isVi ? 'Lịch sử' : 'History'}
        </button>
        <button
          type="button"
          className="btn-xs"
          disabled={!lab}
          onClick={() => lab && downloadJson(labFileName(lab.title), snapshot(lab, objectives))}
        >
          {isVi ? 'Xuất' : 'Export'}
        </button>
      </div>,contextBar)}
      <SandboxToolbar
        saveLabel={isVi ? 'Lưu phiên bản' : 'Save version'}
        onSave={() => void saveVersion()}
        onClear={() => {
          if (
            window.confirm(
              isVi
                ? 'Xóa toàn bộ thiết bị trong lab này? (Có thể khôi phục từ Lịch sử)'
                : 'Remove every device from this lab? (Restorable from History)',
            )
          )
            useNetwork.getState().clear();
        }}
      />
      {error && (
        <div className="sandbox-error-strip" role="alert">
          {error}
          <button type="button" className="btn-xs" onClick={() => setError(null)}>
            ×
          </button>
        </div>
      )}
      {panel !== 'none' &&
        lab &&
        flowHost &&
        createPortal(
          <aside
            className="mylab-side"
            aria-label={panel === 'history' ? (isVi ? 'Lịch sử lab' : 'Lab history') : isVi ? 'Mục tiêu' : 'Objectives'}
          >
            <button type="button" className="mylab-side-close" onClick={() => setPanel('none')} aria-label={isVi ? 'Đóng' : 'Close'}>
              ×
            </button>
            {panel === 'history' ? (
              <HistoryPanel labId={lab.id} refreshKey={historyKey} onRestored={applyLab} />
            ) : (
              <ObjectivesPanel
                briefing={parseDefinition(lab.definitionJson)?.briefing}
                objectives={objectives}
                results={results}
                onChange={changeObjectives}
                onGrade={() => void grade()}
                grading={grading}
              />
            )}
          </aside>,
          flowHost,
        )}
    </>
  );
}
