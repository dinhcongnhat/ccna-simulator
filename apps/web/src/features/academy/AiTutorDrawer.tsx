import { useState } from 'react';
import { useStudio } from '../../state/studio';
import { apiClient } from '../../services/apiClient';
import { useUiPrefs } from '../../i18n/locale';
import { ORIGINAL_LESSONS } from './curriculumData';

interface TutorMessage {
  role: 'user' | 'assistant';
  text: string;
  citations?: string[];
}

/**
 * Optional read-only AI Tutor Drawer.
 * - Automatically disabled in controlled Exam mode.
 * - Reads live lab state strictly through allowlisted read-only tools (redacted config, port states, objectives).
 * - Never executes real network commands, never fabricates CLI output, and never mutates device configs.
 */
export function AiTutorDrawer({
  open,
  disabledInExam,
  onClose,
}: {
  open: boolean;
  disabledInExam: boolean;
  onClose: () => void;
}) {
  const locale = useUiPrefs((s) => s.locale);
  const { projection, gradeReport, runtime } = useStudio();
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<TutorMessage[]>([]);

  if (!open) return null;

  const buildReadOnlyContext = () => {
    const downPorts = projection.devices.flatMap((d) =>
      d.ports
        .filter((p) => p.role === 'network' && p.supported && p.cabled && !p.operUp)
        .map((p) => `${d.hostname}:${p.nativeName ?? p.label} (${p.statusLabel})`),
    );
    const failedObj = gradeReport?.results.filter((r) => r.status !== 'pass').map((r) => `${r.title}: ${r.observed}`) ?? [];
    const incompletePaths = projection.resolvedPaths.filter((p) => p.status !== 'complete').map((p) => p.hops.join(' → '));
    return {
      deviceCount: projection.devices.length,
      activeLinkCount: projection.logicalLinks.length,
      downPorts,
      incompletePaths,
      failedObj,
      captureCount: projection.totalTraceCount,
      title: runtime.title,
    };
  };

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim() || disabledInExam) return;
    const q = question.trim();
    setMessages((prev) => [...prev, { role: 'user', text: q }]);
    setQuestion('');
    setBusy(true);

    const ctx = buildReadOnlyContext();
    const summaryText = JSON.stringify(ctx);

    // Attempt backend AI provider first; fall back transparently to grounded deterministic hint engine
    const apiRes = await apiClient.askAiTutor({ question: q, contextSummary: summaryText, mode: 'practice' });
    if (apiRes.ok) {
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: apiRes.data.answer, citations: apiRes.data.citations },
      ]);
      setBusy(false);
      return;
    }

    // Grounded local curriculum + live-state diagnostic helper (zero hallucinated CLI output)
    const hints: string[] = [];
    if (ctx.incompletePaths.length > 0) {
      hints.push(
        locale === 'vi'
          ? `Phát hiện ${ctx.incompletePaths.length} đoạn dây chưa thông mạch qua Patch Panel: ${ctx.incompletePaths.join('; ')}. Hãy kiểm tra đủ cả mặt trước (front) và mặt sau (rear).`
          : `Detected ${ctx.incompletePaths.length} incomplete patch path(s): ${ctx.incompletePaths.join('; ')}. Verify both front and rear patch panel segments.`,
      );
    }
    if (ctx.downPorts.length > 0) {
      hints.push(
        locale === 'vi'
          ? `Các cổng đã cắm cáp nhưng vẫn Down: ${ctx.downPorts.slice(0, 5).join(', ')}. Lưu ý cổng Router mặc định bị shutdown (cần \`no shutdown\`) hoặc kiểm tra nguồn PDU.`
          : `Cabled ports currently down: ${ctx.downPorts.slice(0, 5).join(', ')}. Remember Router interfaces default to shutdown (\`no shutdown\`) or check PDU power.`,
      );
    }
    if (ctx.failedObj.length > 0) {
      hints.push(
        locale === 'vi'
          ? `Mục tiêu chưa đạt gần nhất: ${ctx.failedObj.slice(0, 3).join(' | ')}.`
          : `Unmet objectives from last grade: ${ctx.failedObj.slice(0, 3).join(' | ')}.`,
      );
    }
    if (hints.length === 0) {
      hints.push(
        locale === 'vi'
          ? `Topology hiện có ${ctx.deviceCount} thiết bị và ${ctx.activeLinkCount} liên kết active. Hãy chạy "Chấm điểm Lab" hoặc kiểm tra bằng lệnh thật \`show ip interface brief\`, \`show vlan brief\`, \`show interfaces trunk\` trong CLI.`
          : `Current topology has ${ctx.deviceCount} devices and ${ctx.activeLinkCount} active links. Run "Check Objectives" or verify with real CLI commands (\`show ip interface brief\`, \`show vlan brief\`, \`show interfaces trunk\`).`,
      );
    }

    const matchedLessons = ORIGINAL_LESSONS.filter(
      (l) =>
        q.toLowerCase().includes('vlan') && l.id.includes('vlan') ||
        q.toLowerCase().includes('rack') && l.id.includes('rack') ||
        q.toLowerCase().includes('patch') && l.id.includes('rack') ||
        q.toLowerCase().includes('ospf') && l.id.includes('subnet'),
    ).map((l) => (locale === 'vi' ? l.titleVi : l.titleEn));

    setMessages((prev) => [
      ...prev,
      {
        role: 'assistant',
        text: hints.join('\n\n'),
        citations: matchedLessons.length > 0 ? matchedLessons : [ORIGINAL_LESSONS[0]!.titleVi],
      },
    ]);
    setBusy(false);
  };

  return (
    <aside className="tutor-drawer" aria-label="AI Tutor" data-testid="ai-tutor-drawer">
      <div className="dialog-head">
        <strong>{locale === 'vi' ? 'Trợ lý học tập (Read-Only)' : 'Study Assistant (Read-Only)'}</strong>
        <button type="button" className="btn-xs" aria-label="Close tutor" onClick={onClose}>
          ✕
        </button>
      </div>

      {disabledInExam ? (
        <div className="dc-alert dc-alert-error" role="alert">
          {locale === 'vi'
            ? 'Trợ lý bị vô hiệu hóa trong chế độ Thi thử có kiểm soát.'
            : 'Assistant is disabled during controlled Exam mode.'}
        </div>
      ) : (
        <>
          <p className="small muted">
            {locale === 'vi'
              ? 'Chỉ đọc trạng thái cổng, topology và giáo trình hợp lệ; không tự sửa cấu hình hay giả lập kết quả CLI.'
              : 'Read-only access to live port state, topology, and approved lessons; never modifies configs or fabricates CLI output.'}
          </p>
          <div className="tutor-messages">
            {messages.length === 0 ? (
              <p className="small muted">
                {locale === 'vi'
                  ? 'Hỏi về lỗi ping không thông, cổng đang Down, cấu hình VLAN/Trunk hoặc đấu nối Patch Panel…'
                  : 'Ask about ping failures, down ports, VLAN/trunk troubleshooting, or patch panel continuity…'}
              </p>
            ) : (
              messages.map((m, idx) => (
                <div key={idx} className={`tutor-msg role-${m.role}`}>
                  <div>{m.text}</div>
                  {m.citations && m.citations.length > 0 && (
                    <div className="small muted">Ref: {m.citations.join(', ')}</div>
                  )}
                </div>
              ))
            )}
          </div>
          <form className="insp-input-row" onSubmit={(e) => void handleAsk(e)}>
            <label htmlFor="tutor-q" className="sr-only">
              Ask study assistant
            </label>
            <input
              id="tutor-q"
              type="text"
              placeholder={locale === 'vi' ? 'Nhập câu hỏi gợi ý…' : 'Ask for a troubleshooting hint…'}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
            />
            <button type="submit" className="btn-primary btn-sm" disabled={busy}>
              {busy ? '…' : locale === 'vi' ? 'Gửi' : 'Ask'}
            </button>
          </form>
        </>
      )}
    </aside>
  );
}
