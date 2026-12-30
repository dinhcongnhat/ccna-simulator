import { NetworkArt } from './NetworkArt';
import { track, useLearning } from '../../state/learning';
import { useAuth } from '../../state/auth';
import { Glyph } from '../../components/Glyph';
import { brandText } from '../../components/BrandLogo';
import { Suspense, useState, useEffect } from 'react';
import { useStudy } from '../../state/study';
import { useCustomContent } from '../../state/customContent';
import { useUiPrefs } from '../../i18n/locale';
import { academyDb } from '../../storage/academyDb';
import { getLabVi } from './ccnaLabsVi';
import { PathCable } from './PathCable';
import { pathStages } from './pathStages';
import { concepts, reading } from './foundations';
import { AskNori } from '../nori/AskNori';
import { useNoriContext } from '../nori/store';
import data from './pathData.json';
import { CodeLoad } from '../../components/PageLoad';
import { lazyPage } from '../../services/pageLoad';

// It brings the whole question bank with it: only for who opens it.
const CoursesView = lazyPage(() => import('./CoursesView').then((m) => ({ default: m.CoursesView })));

const topics = [
  ['cli', 'Chế độ lệnh, cấu hình và SSH', 'CLI modes, configuration and SSH'],
  ['browser', 'Thiết bị, kết nối và gói tin', 'Devices, connections and packets'],
  ['site', 'VLAN, trunk, STP và EtherChannel', 'VLANs, trunks, STP and EtherChannel'],
  ['ip', 'Địa chỉ IPv4, SVI và tuyến tĩnh', 'IPv4 addressing, SVIs and static routes'],
  ['tools', 'DHCP, chuyển tiếp và NAT', 'DHCP, relay and NAT'],
  ['vpn', 'ACL, bảo mật cổng và truy cập từ xa', 'ACLs, port security and remote access'],
  ['code', 'RESTCONF và Ansible', 'RESTCONF and Ansible'],
  ['office', 'Kết nối chi nhánh và Internet', 'Branch networks and Internet access'],
] as const;
const Knowledge = lazyPage(() => import('./Knowledge'));
function Unit({ unit, index, done, complete }: { unit: (typeof data.units)[number]; index: number; done: boolean; complete: () => void }) {
  const vi = useUiPrefs((s) => s.locale === 'vi');
  const [title, vn, en, answer, b, c] = concepts[unit.url.split('/').at(-1)!]!;
  const [note, related] = reading[unit.url.split('/').at(-1)!]!;
  const hidden = useCustomContent((s) => s.hiddenBuiltinLabIds);
  const [open, setOpen] = useState(false);
  const [picked, pick] = useState('');
  useNoriContext(
    open
      ? {
          key: `unit:${unit.url}`,
          place: 'lesson',
          context: () => [`# ${vi ? title : unit.title}`, vi ? note : unit.summary, ...unit.activities.flatMap((a) => [`\n## ${a.title}`, a.summary, ...a.notes])].join('\n').slice(0, 12_000),
        }
      : undefined,
  );
  const [practised, setPractised] = useState(done);
  function passedCheck() {
    setPractised(true);
    if (picked === answer) complete();
  }
  const choices = [b, c];
  choices.splice(index % 3, 0, answer);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)} className="mark-review">
      <summary>
        {done ? '✓' : index + 1 + '.'} {vi ? title : unit.title}
      </summary>
      <p>{vi ? note : unit.summary}</p>
      {open && <AskNori testId="unit-ask-nori" />}{' '}
      {related && !hidden.includes(related) && (
        <a href={'#/labs/' + related}>
          {brandText(vi ? 'Luyện chủ đề này trên console OneNetLab' : 'Related OneNetLab console exercise')} →
        </a>
      )}
      <details className="activity-notes">
        <summary>{vi ? 'Tài liệu bổ sung bằng tiếng Anh' : 'Further reading'}</summary>
        {unit.activities.map((a) => (
          <div className="foundation" lang="en" key={a.url}>
            <strong lang="en">{a.title}</strong>
            <p>{a.summary}</p>
            {a.notes.map((note) => (
              <p key={note}>{note}</p>
            ))}
          </div>
        ))}
      </details>
      {open && (
        <Suspense fallback={<CodeLoad />}>
          <Knowledge vi={vi} urls={unit.activities.map((a) => a.url)} onPass={passedCheck} />
        </Suspense>
      )}
      <strong>
        {brandText('OneNetLab')} · {vi ? vn : en}
      </strong>
      <div className="attempt-actions">
        {choices.map((x) => (
          <button
            key={x}
            aria-pressed={x === picked}
            onClick={() => {
              pick(x);
              if (x === answer && practised) complete();
            }}
          >
            {x}
          </button>
        ))}
      </div>
      <span role="status">
        {picked &&
          (picked === answer
            ? practised
              ? vi
                ? '✓ Đã hoàn thành'
                : '✓ Completed'
              : vi
                ? '✓ Chính xác. Hãy hoàn thành các câu hỏi phía trên.'
                : '✓ Correct. Finish the questions above.'
            : vi
              ? 'Thử lại'
              : 'Try again')}
      </span>
    </details>
  );
}
export function LearningPath({ stage }: { stage?: string }) {
  const locale = useUiPrefs((s) => s.locale),
    vi = locale === 'vi';
  const progress = useStudy((s) => s.progress);
  const hidden = useCustomContent((s) => s.hiddenBuiltinLabIds);
  const uid = useAuth(s => s.user?.id);
  const marks = useLearning(s => s.marks);
  const [passed, setPassed] = useState<string[]>([]);
  const [lessons, setLessons] = useState(false);
  useEffect(() => {
    if (uid) return;
    void academyDb.lessonProgress
      .toArray()
      .then((rows) => setPassed(rows.filter((r) => r.completed).map((r) => r.lessonId)))
      .catch(() => {});
  }, [uid]);
  const finished = (url: string) => !!marks['lesson:'+url]?.completed || (!uid && passed.includes(url));
  const units = data.units;
  const list = pathStages(locale, hidden).map(({ slug, title, labs }, i) => {
    const done = i === 1 ? units.filter((u) => finished(u.url)).length : labs.filter((l) => progress[l.id]?.completedAt).length;
    return { slug, index: i + 1, title, labs, done, total: i === 1 ? units.length : labs.length };
  });
  const current = list.find((x) => x.slug === stage);
  const next = list.find((x) => x.done < x.total);
  const total = list.reduce((n, s) => n + s.total, 0);
  const done = list.reduce((n, s) => n + s.done, 0);
  const later = current && list[current.index];
  return (
    <div className="learn-page" data-testid="ccna-path">
      <div className="learning-banner path-banner">
        <NetworkArt scene="courses" />
        <div>
          {current && <a href="#/courses">← {vi ? 'Lộ trình CCNA' : 'CCNA path'}</a>}
          <h1>{current ? current.index + '. ' + current.title : vi ? 'Lộ trình CCNA' : 'CCNA path'}</h1>
          <p>
            {current
              ? topics[current.index - 1]![vi ? 1 : 2]
              : vi
                ? `8 chặng · ${total - units.length} bài lab · ${units.length} bài nền tảng`
                : `8 stages · ${total - units.length} labs · ${units.length} foundation lessons`}
          </p>
          {!current && next && (
            <a className="btn-primary" href={'#/courses/' + next.slug}>
              {done ? (vi ? 'Học tiếp' : 'Continue') : vi ? 'Bắt đầu' : 'Start'} · {next.title} <Glyph name="chevron" />
            </a>
          )}
        </div>
      </div>
      {!current ? (
        <>
          <PathCable
            next={next?.slug}
            stages={list.map((s) => ({
              slug: s.slug,
              done: s.total > 0 && s.done === s.total,
              body: (
                <>
                  <span className="stage-top">
                    <Glyph name={topics[s.index - 1]![0]} size={21} />
                    <span>
                      {vi ? 'Chặng' : 'Stage'} {s.index}
                    </span>
                    <span className="stage-count">
                      {s.total} {s.index === 2 ? (vi ? 'bài' : 'units') : 'lab'}
                    </span>
                  </span>
                  <strong>{s.title}</strong>
                  <p className="muted">{topics[s.index - 1]![vi ? 1 : 2]}</p>
                </>
              ),
            }))}
          />
          <details className="mark-review" onToggle={(e) => e.currentTarget.open && setLessons(true)}>
            <summary>{brandText(vi ? 'Bài đọc OneNetLab' : 'OneNetLab lessons')}</summary>
            {lessons && (
              <Suspense fallback={<CodeLoad />}>
                <CoursesView
                  onNavigate={(h) => {
                    location.hash = h;
                  }}
                />
              </Suspense>
            )}
          </details>
        </>
      ) : (
        <>
          {current.slug === 'foundations' ? (
            <>
              <p>
                {vi
                  ? 'Đọc từng chủ đề và hoàn thành các câu hỏi để lưu tiến độ.'
                  : 'Read each topic and answer the questions to save progress.'}
              </p>
              {units.map((unit, index) => (
                <Unit
                  key={unit.url}
                  unit={unit}
                  index={index}
                  done={finished(unit.url)}
                  complete={() => {
                    track('lesson', unit.url, true);
                    if (uid) return;
                    setPassed((prev) => [...new Set([...prev, unit.url])]);
                    void academyDb.lessonProgress
                      .put({ lessonId: unit.url, completed: true, bookmarked: false, updatedAt: Date.now(), quizScore: 100 })
                      .catch(() => {});
                  }}
                />
              ))}
            </>
          ) : (
            <>
              {current.labs.map((l, i) => (
                <a key={l.id} className="learn-row" href={'#/labs/' + l.id}>
                  <span className="step-number">{progress[l.id]?.completedAt ? '✓' : i + 1}</span>
                  <div>
                    <strong>{vi ? (getLabVi(l.id)?.titleVi ?? l.title) : l.title}</strong>
                    <div className="muted">{vi ? (getLabVi(l.id)?.summaryVi ?? l.summary) : l.summary}</div>
                  </div>
                  <span>→</span>
                </a>
              ))}
            </>
          )}
          {later && (
            <a className="learn-row" href={'#/courses/' + later.slug}>
              {vi ? 'Chặng tiếp theo' : 'Next stage'} · {later.title} →
            </a>
          )}
        </>
      )}
    </div>
  );
}
