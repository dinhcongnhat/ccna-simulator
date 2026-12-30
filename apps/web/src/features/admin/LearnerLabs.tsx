import type { LabDefinition } from '@ccna-sim/engine';
import { Glyph } from '../../components/Glyph';
import { downloadJson } from '../../services/download';
import { labFileName } from '../../state/myLabs';
import { apiClient } from '../../services/apiClient';
import { useCustomContent } from '../../state/customContent';
import { Listing, Module, send, useT, useWork, when } from './ui';

interface LearnerLab {
  id: string;
  email: string;
  title: string;
  description: string;
  deviceCount: number;
  linkCount: number;
  updatedAtUtc: string;
  size: number;
}

export function LearnerLabs() {
  const { vi, t } = useT();
  const { run, busy, line } = useWork();
  const read = async (lab: LearnerLab, then: (definition: LabDefinition) => void) => {
    const res = await apiClient.request<{ definitionJson: string }>('/admin/user-labs/' + lab.id);
    if (res.ok) then(JSON.parse(res.data.definitionJson) as LabDefinition);
    return res;
  };
  const open = (lab: LearnerLab) =>
    run(() => read(lab, (definition) => {
      // A copy to look at: nothing goes back to the learner.
      const copy = { ...definition, id: 'adm-view-' + lab.id };
      useCustomContent.setState((s) => ({ drafts: [copy, ...s.drafts.filter((d) => d.id !== copy.id)] }));
      location.hash = '#/labs/' + copy.id;
    }), '');
  const rename = (lab: LearnerLab, reload: () => void) => {
    const title = window.prompt(t('Tên mới', 'New name'), lab.title)?.trim();
    if (title && title !== lab.title) void run(() => send('PUT', '/admin/user-labs/' + lab.id, { title, description: lab.description }), t('Đã đổi tên.', 'Renamed.'), reload);
  };
  return (
    <Module id="learner-labs" title={t('Lab học viên', 'Learner labs')}>
      {line}
      <Listing<LearnerLab>
        path="/admin/user-labs" find={t('Tìm theo email hoặc tên lab', 'Search by email or title')}
        metrics={[
          ['total', t('Bài lab', 'Labs'), 'layers'], ['owners', t('Người tạo', 'Creators'), 'people'],
          ['devices', t('Thiết bị', 'Devices'), 'computer'], ['links', t('Kết nối', 'Links'), 'ip'],
        ]}
        empty={<>
          <svg viewBox="0 0 200 84" width="200" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6">
            <path d="M100 19V42M42 64V42H158V64" strokeDasharray="4 4" />
            {[42, 100, 158].map(x => <g key={x} transform={`translate(${x - 18},${x === 100 ? 6 : 54})`}>
              <rect width="36" height="21" rx="4" fill="var(--panel)" />
              <path d="M7 8h22M7 13h4m3 0h4M25 13h4" />
            </g>)}
          </svg>
          <strong>{t('Chưa có lab học viên', 'No learner labs yet')}</strong>
          {t('Lab sẽ xuất hiện ở đây khi học viên lưu vào tài khoản.', 'Labs appear here when learners save them to their accounts.')}
        </>}
        head={['Lab', t('Người tạo', 'Owner'), t('Thiết bị', 'Devices'), t('Kết nối', 'Links'), t('Cập nhật', 'Updated'), '']}
        row={(lab, reload) => (
          <tr key={lab.id}>
            <td><Glyph name="ip" /> <strong>{lab.title}</strong>{lab.description && <small>{lab.description}</small>}</td>
            <td style={{ overflowWrap: 'anywhere' }}>{lab.email}</td>
            <td className="num" data-h={t('Thiết bị', 'Devices')}>{lab.deviceCount}</td>
            <td className="num" data-h={t('Kết nối', 'Links')}>{lab.linkCount}</td>
            <td>{when(lab.updatedAtUtc)}</td>
            <td>
              <div className="admin-actions">
                <button type="button" className="btn-xs" disabled={busy} onClick={() => void open(lab)}>{t('Mở xem', 'Open')}</button>
                <button type="button" className="btn-xs" disabled={busy} onClick={() => void run(() => read(lab, (d) => downloadJson(labFileName(lab.title), JSON.stringify(d, null, 2))), t('Đã tải xuống.', 'Downloaded.'))}>{t('Tải', 'Download')}</button>
                <button type="button" className="btn-xs" disabled={busy} onClick={() => rename(lab, reload)}>{t('Đổi tên', 'Rename')}</button>
                <button type="button" className="btn-xs" disabled={busy} onClick={() => window.confirm(t(`Xóa “${lab.title}” của ${lab.email}?`, `Delete “${lab.title}” of ${lab.email}?`)) && void run(() => send('DELETE', '/admin/user-labs/' + lab.id), t('Đã xóa.', 'Deleted.'), reload)}>{t('Xóa', 'Delete')}</button>
              </div>
            </td>
          </tr>
        )}
      />
    </Module>
  );
}
