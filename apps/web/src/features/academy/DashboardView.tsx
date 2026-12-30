import { NetworkArt } from './NetworkArt';
import { getLabVi } from './ccnaLabsVi';
import { brandText } from '../../components/BrandLogo';
import {useAuth} from '../../state/auth';
import {myLabsRepo} from '../../state/myLabs';
import type {UserLabSummary} from '../../services/apiClient';
import {pathLabs} from './pathLabs';
import type { MixedHistory } from './MixedExam';
import { useEffect, useState } from 'react';
import { LABS } from '@ccna-sim/engine';
import {
  deleteLabDraft,
  listLabDrafts,
  type SavedLabDraft,
} from '../../storage/academyDb';
import { useStudy } from '../../state/study';
import { addressOfDraft } from '../../state/studio';
import { useCustomContent } from '../../state/customContent';
import { useUiPrefs } from '../../i18n/locale';

export function DashboardView({ onNavigate, active }: { onNavigate: (hash: string) => void; active: MixedHistory['active'] }) {
  const locale = useUiPrefs((s) => s.locale);
  const isVi = locale === 'vi';
  const progress = useStudy((s) => s.progress);
  const { customLabs, hiddenBuiltinLabIds } = useCustomContent();

  const uid=useAuth(s=>s.user?.id);
  const [recent,setRecent]=useState<UserLabSummary[]>([]);
  useEffect(()=>{
    let active=true;
    setRecent([]);
    void myLabsRepo.list().then(r=>{if(active&&r.ok&&Array.isArray(r.data))setRecent(r.data.slice().sort((a,b)=>Date.parse(b.lastOpenedAtUtc??b.updatedAtUtc)-Date.parse(a.lastOpenedAtUtc??a.updatedAtUtc)).slice(0,3))});
    return ()=>{active=false};
  },[uid]);
  const [drafts, setDrafts] = useState<SavedLabDraft[]>([]);
  useEffect(() => {
    let ignore = false;
    void listLabDrafts().then(items => { if (!ignore) setDrafts(items); });
    return () => { ignore = true; };
  }, []);

  const hidden = new Set(hiddenBuiltinLabIds);
  const path=pathLabs[locale].filter(l=>!hidden.has(l.id));
  const visibleSystemLabs = [
    ...path,
    ...customLabs.filter((l) => l.scope === 'admin' && l.published).map((l) => l.definition),
    ...LABS.filter((l) => !hidden.has(l.id)),
  ];
  const personalLabs = customLabs.filter((l) => l.scope === 'personal');
  const next=visibleSystemLabs.filter(l=>progress[l.id]&&!progress[l.id]?.completedAt).sort((a,b)=>progress[b.id]!.startedAt-progress[a.id]!.startedAt)[0]??path.find(l=>!progress[l.id]?.completedAt);

  const started = Boolean(next && progress[next.id]);

  return (
    <div className="academy-page study-dashboard" data-testid="dashboard-view">
      <h1 className="sr-only">{isVi ? 'Tổng quan học tập' : 'Learning Overview'}</h1>
      <section className="study-hero">
        <NetworkArt scene="dashboard" />
        <div data-testid="study-next">
          <p>{active ? (isVi ? 'Đang thi' : 'Exam in progress') : started ? (isVi ? 'Đang làm dở' : 'Pick up where you left off') : isVi ? 'Bài tiếp theo' : 'Next lab'}</p>
          <h2>{active?(active.templateId==='mixed-cnetlab-v1'?brandText('OneNetLab Mixed'):'CCNA 100'):(isVi&&next?getLabVi(next.id)?.titleVi:undefined)??next?.title??'CCNA'}</h2>
          <button className="btn-primary" onClick={()=>onNavigate(active?'#/exam/'+active.id:next?'#/labs/'+next.id:'#/courses')}>
            {active ? (isVi ? 'Tiếp tục thi' : 'Resume exam') : isVi ? 'Học tiếp' : 'Continue'} →
          </button>
        </div>
      </section>

      <nav className="study-links" aria-label={isVi ? 'Lối tắt' : 'Shortcuts'}>
        {(
          [
            ['labs', '#/labs', isVi ? 'Kho Lab' : 'Labs', `${visibleSystemLabs.length} ${isVi ? 'lab' : 'labs'}`],
            ['questions', '#/questions', isVi ? 'Câu hỏi' : 'Questions', isVi ? 'Chọn bộ và số câu' : 'Choose a set and length'],
            ['exam', '#/exam', isVi ? 'Thi thử' : 'Exams', isVi ? '20 hoặc 100 câu' : '20 or 100 questions'],
            ['datacenter', '#/datacenter', isVi ? 'Trung tâm dữ liệu' : 'Data Center', isVi ? 'Lắp rack và đấu cáp' : 'Racks and cabling'],
          ] as const
        ).map(([id, href, name, about]) => (
          <a key={id} href={href} data-page={id}>
            <NetworkArt scene={id} />
            <strong>{name}</strong>
            <span>{about}</span>
          </a>
        ))}
      </nav>

      {(recent.length > 0 || personalLabs.length > 0) && (
        <section className="panel-card">
          <h2>{isVi ? 'Lab của bạn' : 'Your labs'}</h2>
          {recent.map(item=><div key={item.id} className="draft-row"><strong>{item.title}</strong><button className="btn-sm" onClick={()=>onNavigate('#/my-labs/'+item.id)}>{isVi ? 'Mở' : 'Open'}</button></div>)}
          {personalLabs.length > 0 && (
            <div className="drafts-list">
              {personalLabs.slice(0, 4).map((item) => (
                <div key={item.id} className="draft-row">
                  <div>
                    <strong>{item.definition.title}</strong>
                    <div className="small muted">
                      {item.definition.domain} · {item.definition.topology.devices.length} {isVi ? 'thiết bị' : 'devices'}
                    </div>
                  </div>
                  <div className="insp-btn-row">
                    <button type="button" className="btn-primary btn-xs" onClick={() => onNavigate(`#/labs/${item.id}`)}>
                      {isVi ? 'Thực hành' : 'Launch'}
                    </button>
                    <button type="button" className="btn-xs" onClick={() => onNavigate(`#/datacenter?lab=${item.id}`)}>
                      Rack 3D
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {drafts.length > 0 && (
        <section className="panel-card">
          <h2>{isVi ? 'Phòng máy gần đây' : 'Recent racks'}</h2>
          <div className="drafts-list">
            {drafts.map((d) => (
              <div key={d.sessionId} className="draft-row">
                <div>
                  <strong>{d.title}</strong>
                  <div className="small muted">
                    {new Intl.DateTimeFormat(isVi ? 'vi-VN' : 'en-US', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    }).format(new Date(d.updatedAt))}
                  </div>
                </div>
                <div className="insp-btn-row">
                  <button
                    type="button"
                    className="btn-primary btn-sm"
                    onClick={() => onNavigate(addressOfDraft(d.sessionId))}
                  >
                    {isVi ? 'Tiếp tục Lab' : 'Resume Lab'}
                  </button>
                  <button
                    type="button"
                    className="btn-sm btn-danger"
                    onClick={async () => {
                      if (!window.confirm(isVi ? `Xóa bản nháp "${d.title}"?` : `Delete draft "${d.title}"?`)) return;
                      await deleteLabDraft(d.sessionId);
                      setDrafts((prev) => prev.filter((item) => item.sessionId !== d.sessionId));
                    }}
                  >
                    {isVi ? 'Xóa' : 'Delete'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
