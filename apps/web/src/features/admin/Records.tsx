import { useState } from 'react';
import type { AuditEvent } from './types';
import { Listing, Module, send, useT, useWork, when } from './ui';

interface Attempt {
  id: string;
  email: string;
  title: string;
  status: string;
  startedAtUtc: string;
  submittedAtUtc: string | null;
  earnedScore: number;
  maxScore: number;
  scaledScore: number;
  passed: boolean;
}

export function Attempts() {
  const { vi, t } = useT();
  const { run, busy, line } = useWork();
  return (
    <Module id="attempts" title={t('Lượt thi', 'Exam attempts')}>
      {line}
      <Listing<Attempt>
        path="/admin/attempts" find={t('Tìm theo email hoặc tên đề', 'Search by email or exam')}
        head={[t('Người thi', 'Learner'), t('Đề', 'Exam'), t('Bắt đầu', 'Started'), t('Kết quả', 'Result'), '']}
        row={(a, reload) => (
          <tr key={a.id}>
            <td>{a.email || t('Khách', 'Guest')}</td>
            <td>{a.title}</td>
            <td>{when(a.startedAtUtc)}</td>
            <td className="num">{a.status === 'submitted' ? `${a.scaledScore} · ${a.earnedScore}/${a.maxScore}` : t('Chưa nộp', 'Not submitted')}</td>
            <td>
              <button type="button" className="btn-xs" disabled={busy} onClick={() => window.confirm(t('Xóa lượt thi này?', 'Delete this attempt?')) && void run(() => send('DELETE', '/admin/attempts/' + a.id), t('Đã xóa.', 'Deleted.'), reload)}>{t('Xóa', 'Delete')}</button>
            </td>
          </tr>
        )}
      />
    </Module>
  );
}

export function Log() {
  const { vi, t } = useT();
  const requested = new URLSearchParams(location.hash.split('?')[1]).get('action');
  const [action, filter] = useState(requested === 'AUTH_LOGIN_GOOGLE' || requested === 'AUTH_LOGIN' ? requested : '');
  const [turn, refresh] = useState(0);
  return (
    <Module id="log" title={t('Nhật ký', 'Audit log')} actions={<button type="button" className="btn-sm" onClick={() => refresh(turn + 1)}>{t('Tải lại', 'Reload')}</button>}>
      <Listing<AuditEvent>
        path="/admin/audit" query={'&action=' + action} refresh={turn}
        filters={<select aria-label={t('Thao tác', 'Action')} value={action} onChange={(e) => {
          filter(e.target.value);
          location.replace('#/admin/log' + (e.target.value ? '?action=' + e.target.value : ''));
        }}>
          <option value="">{t('Mọi thao tác', 'All actions')}</option>
          <option value="AUTH_LOGIN_GOOGLE">{t('Đăng nhập bằng Google', 'Google sign-ins')}</option>
          <option value="AUTH_LOGIN">{t('Đăng nhập bằng mật khẩu', 'Password sign-ins')}</option>
        </select>} find={t('Tìm theo người, thao tác hoặc nội dung', 'Search person, action or text')}
        head={[t('Lúc', 'Time'), t('Người', 'Person'), t('Thao tác', 'Action'), t('Nội dung', 'Details')]}
        row={(e) => (
          <tr key={e.id}>
            <td className="num">{when(e.createdAtUtc)}</td>
            <td style={{ overflowWrap: 'anywhere', minWidth: 150 }}>{e.actorEmail}</td>
            <td><code>{e.action}</code></td>
            <td style={{ overflowWrap: 'anywhere' }}>{e.summary}</td>
          </tr>
        )}
      />
    </Module>
  );
}
