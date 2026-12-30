import { useEffect, useState } from 'react';
import type { AcademyObjective, LabSnapshotV1 } from '@ccna-sim/contracts';
import type { Objective } from '@ccna-sim/engine';
import { LabSessionRuntime } from '@ccna-sim/lab-runtime';
import { academyDb, type LocalAuthoredTemplate } from '../../storage/academyDb';
import { useStudio } from '../../state/studio';
import { newId } from '../rack/actions';
import { useUiPrefs } from '../../i18n/locale';
import { toAcademyObjective } from '../objectives/academy';
import { ObjectiveBuilder } from '../objectives/ObjectiveBuilder';

interface PublishGateReport {
  ok: boolean;
  checks: { label: string; pass: boolean; detail: string }[];
}

export function AuthoringView({ onNavigate }: { onNavigate: (hash: string) => void }) {
  const locale = useUiPrefs((s) => s.locale);
  const { exportSnapshotJson, importSnapshotJson, projection, runtime, roomId, openRoom } = useStudio();
  // A template starts from what is in the Data Center; without a visit there, from the one-rack room.
  useEffect(() => {
    if (!roomId) void openRoom('rack-42u').then(() => setObjectives(structuredClone(useStudio.getState().runtime.currentObjectives)));
  }, [roomId, openRoom]);
  const [objectives, setObjectives] = useState<AcademyObjective[]>(() => structuredClone(runtime.currentObjectives));
  const [refused, setRefused] = useState<string[]>([]);

  const [templates, setTemplates] = useState<LocalAuthoredTemplate[]>([]);
  const [title, setTitle] = useState('Custom Rack 42U: Inter-VLAN Troubleshooting');
  const [domain, setDomain] = useState('2.0');
  const [rightsConfirmed, setRightsConfirmed] = useState(true);
  const [negativeCableId, setNegativeCableId] = useState('c2');
  const [solutionText, setSolutionText] = useState(
    JSON.stringify(
      {
        sw1: [
          'enable',
          'conf t',
          'vlan 10',
          'vlan 20',
          'int g0/1',
          'switchport mode trunk',
          'switchport trunk allowed vlan 10,20',
          'int g0/2',
          'switchport mode access',
          'switchport access vlan 10',
          'int g0/3',
          'switchport mode access',
          'switchport access vlan 20',
          'end',
        ],
        r1: [
          'enable',
          'conf t',
          'int g0/0',
          'no shut',
          'int g0/0.10',
          'encapsulation dot1q 10',
          'ip address 192.168.10.1 255.255.255.0',
          'int g0/0.20',
          'encapsulation dot1q 20',
          'ip address 192.168.20.1 255.255.255.0',
          'end',
        ],
      },
      null,
      2,
    ),
  );
  const [gateReport, setGateReport] = useState<PublishGateReport | null>(null);

  useEffect(() => {
    academyDb.authoredTemplates.toArray().then(setTemplates).catch(() => {});
  }, []);

  const addObjectives = (added: Objective[]) => {
    const made = added.map((o) => ({ from: o, to: toAcademyObjective(runtime, o, newId('obj'), 20) }));
    const have = new Set(objectives.map((o) => JSON.stringify(o.check)));
    setObjectives((list) => [...list, ...made.flatMap((m) => (m.to && !have.has(JSON.stringify(m.to.check)) ? [m.to] : []))]);
    setRefused(made.filter((m) => !m.to).map((m) => m.from.text));
  };

  /**
   * Publish Gate (Acceptance Case A18):
   * Rejects unsolvable labs! Replays current snapshot in an isolated LabSessionRuntime,
   * applies the instructor's model solution, asserts 100% pass, then executes the negative
   * cable-disconnect fault and asserts grading fails, plus verifies copyright confirmation.
   */
  const runPublishGate = async (publish: boolean) => {
    const checks: PublishGateReport['checks'] = [];
    const snapshotJson = JSON.stringify({ ...(JSON.parse(exportSnapshotJson()) as LabSnapshotV1), objectives });

    // 1. Rights approval gate
    checks.push({
      label: locale === 'vi' ? 'Xác nhận bản quyền nội dung' : 'Content Rights Approved',
      pass: rightsConfirmed,
      detail: rightsConfirmed ? 'Original/licensed rights confirmed.' : 'Rights confirmation checkbox is unchecked.',
    });

    // 2. Parse solution CLI commands (pure JSON — ZERO eval/JS execution!)
    let solMap: Record<string, string[]> = {};
    let solValid = true;
    try {
      solMap = JSON.parse(solutionText) as Record<string, string[]>;
      if (typeof solMap !== 'object' || Array.isArray(solMap)) throw new Error('Expected JSON object of deviceId -> string[]');
    } catch (err) {
      solValid = false;
      checks.push({
        label: locale === 'vi' ? 'Cú pháp bài giải mẫu' : 'Model Solution JSON',
        pass: false,
        detail: (err as Error).message,
      });
    }

    if (solValid) {
      // 3. Isolated sandbox replay: verify initial snapshot loads & has objectives
      const testRt = new LabSessionRuntime({ sessionId: 'author-gate-verify' });
      const loaded = testRt.loadSnapshotJson(snapshotJson);
      if (!loaded.ok) {
        checks.push({ label: 'Snapshot Validity', pass: false, detail: loaded.message });
      } else {
        const hasObjectives = testRt.currentObjectives.length > 0;
        checks.push({
          label: locale === 'vi' ? 'Có bộ mục tiêu chấm điểm (Typed DSL)' : 'Has Typed Grading Objectives',
          pass: hasObjectives,
          detail: `${testRt.currentObjectives.length} typed check objective(s).`,
        });

        // Apply model solution commands
        for (const [devId, cmds] of Object.entries(solMap)) {
          for (const line of cmds) {
            testRt.execute({ type: 'cli.execute', deviceId: devId, sessionId: 'console', line });
          }
        }
        const gradePass = testRt.grade({ mode: 'authoritative-exam', runProbes: true });
        checks.push({
          label: locale === 'vi' ? 'Bài giải mẫu vượt qua 100% mục tiêu' : 'Model Solution Passes 100%',
          pass: gradePass.passed,
          detail: `Earned ${gradePass.earnedPoints}/${gradePass.maxPoints} pts.`,
        });

        // 4. Negative test: unplug specified cable and verify grading fails!
        if (negativeCableId.trim()) {
          const unplug = testRt.execute({ type: 'cable.disconnect', cableId: negativeCableId.trim() });
          const gradeNeg = testRt.grade({ mode: 'authoritative-exam', runProbes: true });
          const negPassed = unplug.ok && !gradeNeg.passed;
          checks.push({
            label: locale === 'vi' ? `Kiểm thử âm tính (rút cáp ${negativeCableId} phải FAIL)` : `Negative Fault Test (unplug ${negativeCableId} must fail)`,
            pass: negPassed,
            detail: !unplug.ok
              ? `Cable "${negativeCableId}" not found in template.`
              : gradeNeg.passed
                ? 'FAIL: Lab still passed after disconnecting fault cable!'
                : `Confirmed fail (${gradeNeg.earnedPoints}/${gradeNeg.maxPoints} pts after unplug).`,
          });
        }
      }
    }

    const allOk = checks.every((c) => c.pass);
    setGateReport({ ok: allOk, checks });

    const tpl: LocalAuthoredTemplate = {
      id: `tpl-${Date.now().toString(36)}`,
      title: title.trim() || 'Untitled Lab Template',
      domain,
      status: publish && allOk ? 'published' : 'draft',
      version: 1,
      rightsConfirmed,
      snapshotJson,
      solutionCommands: solMap,
      negativeDisconnectCableId: negativeCableId.trim() || undefined,
      updatedAt: Date.now(),
    };
    await academyDb.authoredTemplates.put(tpl).catch(() => {});
    setTemplates((prev) => [tpl, ...prev]);
  };

  return (
    <div className="academy-page" data-testid="authoring-view">
      <div className="page-header">
        <div>
          <h1>{locale === 'vi' ? 'Soạn thảo Lab Template' : 'Lab Authoring'}</h1>
          <p className="muted">
            {locale === 'vi' ? 'Đóng gói topology & kiểm chứng mục tiêu tự động.' : 'Package topologies and verify typed lab objectives.'}
          </p>
        </div>
        <button type="button" onClick={() => onNavigate('#/datacenter')}>
          {locale === 'vi' ? 'Mở trung tâm dữ liệu' : 'Open Studio'}
        </button>
      </div>

      <div className="dash-two-col">
        <section className="panel-card">
          <h2>{locale === 'vi' ? 'Cấu hình Template mới từ phiên Studio hiện tại' : 'Author Template from Current Studio Session'}</h2>
          <p className="small muted">
            Snapshot nguồn: <strong>{projection.racks.length} rack(s)</strong>,{' '}
            <strong>{projection.devices.length} devices</strong>,{' '}
            <strong>{projection.cables.length} physical cables</strong>.
          </p>

          <div className="form-stack">
            <label>
              {locale === 'vi' ? 'Tên Lab Template' : 'Template Title'}
              <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>

            <label>
              CCNA Domain
              <select value={domain} onChange={(e) => setDomain(e.target.value)}>
                <option value="1.0">1.0 Network Infrastructure</option>
                <option value="2.0">2.0 Switching & VLANs</option>
                <option value="3.0">3.0 IP Routing</option>
                <option value="4.0">4.0 Security & Services</option>
                <option value="5.0">5.0 Operations & Automation</option>
              </select>
            </label>

            <label>
              {locale === 'vi' ? 'Cable ID cho kiểm thử âm tính (rút cáp phải fail)' : 'Negative Test Cable ID (unplug must fail grading)'}
              <input
                type="text"
                spellCheck={false}
                value={negativeCableId}
                onChange={(e) => setNegativeCableId(e.target.value)}
                placeholder="c2"
              />
            </label>

            <fieldset className="author-objectives">
              <legend>
                {locale === 'vi' ? 'Mục tiêu chấm điểm' : 'Graded objectives'} ({objectives.length})
              </legend>
              <ol data-testid="author-objectives">
                {objectives.map((o) => (
                  <li key={o.id}>
                    <span>{o.titleVi ?? o.title ?? o.id}</span>
                    <input
                      type="number"
                      min={0}
                      max={1000}
                      value={o.points}
                      aria-label={locale === 'vi' ? 'Điểm' : 'Points'}
                      onChange={(e) => {
                        const points = Math.min(1000, Math.max(0, Number(e.target.value) || 0));
                        setObjectives((list) => list.map((x) => (x.id === o.id ? { ...x, points } : x)));
                      }}
                    />
                    <button type="button" className="btn-xs" aria-label={locale === 'vi' ? 'Xóa mục tiêu' : 'Remove objective'} onClick={() => setObjectives((list) => list.filter((x) => x.id !== o.id))}>
                      ✕
                    </button>
                  </li>
                ))}
              </ol>
              <ObjectiveBuilder topology={runtime.engineAdapter.topology} objectives={[]} onAdd={addObjectives} />
              {refused.length > 0 && (
                <p className="small" role="alert">
                  {locale === 'vi' ? 'Bài thi không chấm được: ' : 'Not available for graded labs: '}
                  {refused.join('; ')}
                </p>
              )}
            </fieldset>

            <label>
              {locale === 'vi' ? 'Lệnh CLI bài giải mẫu (JSON deviceId → commands[])' : 'Model Solution CLI Commands (JSON deviceId → commands[])'}
              <textarea
                rows={10}
                spellCheck={false}
                value={solutionText}
                onChange={(e) => setSolutionText(e.target.value)}
              />
            </label>

            <label className="policy-toggle">
              <input
                type="checkbox"
                checked={rightsConfirmed}
                onChange={(e) => setRightsConfirmed(e.target.checked)}
              />
              <span>
                {locale === 'vi'
                  ? 'Xác nhận bản quyền hợp lệ (tự biên soạn / MIT)'
                  : 'Confirm original / licensed content rights'}
              </span>
            </label>

            <div className="insp-btn-row">
              <button
                type="button"
                data-testid="author-publish-btn"
                className="btn-primary"
                onClick={() => void runPublishGate(true)}
              >
                {locale === 'vi' ? 'Kiểm chứng và lưu' : 'Validate and save'}
              </button>
              <button type="button" onClick={() => void runPublishGate(false)}>
                {locale === 'vi' ? 'Lưu bản nháp (Draft)' : 'Save Draft'}
              </button>
            </div>
          </div>

          {gateReport && (
            <div
              className={`quiz-feedback ${gateReport.ok ? 'pass' : 'fail'}`}
              role="status"
              data-testid="author-gate-result"
            >
              <strong>
                {gateReport.ok
                  ? locale === 'vi'
                    ? 'PASS — Template đạt đủ tiêu chí, đã lưu trên trình duyệt này.'
                    : 'PASS — All checks passed; saved in this browser.'
                  : locale === 'vi'
                    ? 'BLOCKED — Template chưa đạt tiêu chí (giữ ở trạng thái Draft).'
                    : 'BLOCKED — Publish gate failed; kept in Draft.'}
              </strong>
              <ul>
                {gateReport.checks.map((c, idx) => (
                  <li key={idx}>
                    {c.pass ? '✓' : '✗'} <strong>{c.label}:</strong> {c.detail}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <section className="panel-card">
          <h2>{locale === 'vi' ? 'Danh sách Template đã tạo' : 'Authored Templates'} ({templates.length})</h2>
          {templates.length === 0 ? (
            <p className="muted small">
              {locale === 'vi' ? 'Chưa có template nào được lưu.' : 'No authored templates saved yet.'}
            </p>
          ) : (
            <div className="drafts-list">
              {templates.map((tpl) => (
                <div key={tpl.id} className="draft-row">
                  <div>
                    <strong>{tpl.title}</strong>{' '}
                    <span className={`tag status-${tpl.status}`}>{tpl.status}</span>
                    <div className="small muted">
                      v{tpl.version} · Domain {tpl.domain}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn-sm"
                    onClick={() => {
                      importSnapshotJson(tpl.snapshotJson);
                      onNavigate('#/datacenter');
                    }}
                  >
                    {locale === 'vi' ? 'Mở xem trước' : 'Preview in Studio'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
