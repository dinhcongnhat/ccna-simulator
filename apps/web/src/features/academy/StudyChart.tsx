import { useLearning } from '../../state/learning';
import { useStudy } from '../../state/study';
import { useUiPrefs } from '../../i18n/locale';
import { useMixedHistory } from './MixedExam';
import { documentTitle } from './Documents';
import { pathStages } from './pathStages';
import { labText } from '../../seo/labs';
import { findAnyLab, useCustomContent } from '../../state/customContent';
import data from './pathData.json';
import books from './textbooks.json';
import './textbooks.css';

export function StudyChart() {
  const locale = useUiPrefs((s) => s.locale);
  const vi = locale === 'vi';
  const { marks, offline, loading } = useLearning();
  const progress = useStudy((s) => s.progress);
  const hidden = useCustomContent((s) => s.hiddenBuiltinLabIds);
  const { history } = useMixedHistory();
  const exams = history.filter((a) => a.status === 'submitted');
  const list = Object.values(marks).sort((a, b) => b.updatedAtUtc.localeCompare(a.updatedAtUtc));
  const questions = list.filter((m) => m.kind === 'question');
  const lastLab = list.find((m) => m.kind === 'lab' && !m.completed && !hidden.includes(m.resource));
  const lab = lastLab && findAnyLab(lastLab.resource);
  const recent = list.find((m) => m.kind === 'book');
  const book = books.find((b) => b.file === recent?.resource);
  const stages = pathStages(locale, hidden).map(({ slug, title, labs }, i) => ({
    title,
    href: '#/courses/' + slug,
    total: i === 1 ? data.units.length : labs.length,
    done:
      i === 1
        ? data.units.filter((u) => marks['lesson:' + u.url]?.completed).length
        : labs.filter((l) => progress[l.id]?.completedAt).length,
  }));
  const reading = [1, 2, 3].map((n) => {
    const term = books.filter((b) => b.term === n);
    return {
      title: (vi ? 'Giáo trình kỳ ' : 'Textbooks · Term ') + n,
      href: '#/textbooks/' + (term.find((b) => !marks['book:' + b.file]?.completed) ?? term[0])!.file,
      total: term.length,
      done: term.filter((b) => marks['book:' + b.file]?.completed).length,
    };
  });
  return (
    <section className="account-card study-chart" data-testid="study-chart">
      <h2>{vi ? 'Tiến độ học tập' : 'Learning progress'}</h2>
      {loading && <progress />}
      {offline && <p role="alert">{vi ? 'Chưa đồng bộ được với máy chủ.' : 'Unable to sync with the server.'}</p>}
      <div className="study-stats">
        <span>
          <b>
            {reading.reduce((n, r) => n + r.done, 0)}/{books.length}
          </b>
          {vi ? 'Học phần đã đọc' : 'Modules read'}
        </span>
        <span>
          <b>
            {questions.filter((q) => q.completed).length}/{questions.length}
          </b>
          {vi ? 'Câu đúng / đã luyện' : 'Correct / practised'}
        </span>
        <span>
          <b>{exams.length}</b>
          {vi ? 'Bài thi trực tuyến' : 'Online exams'}
        </span>
      </div>
      {book && recent && (
        <a className="study-next" href={'#/textbooks/' + book.file}>
          {vi ? 'Đọc tiếp' : 'Continue'} · {documentTitle(book, vi)} · {vi ? 'trang' : 'page'} {recent.position}/{book.pages} →
          <progress aria-label={documentTitle(book, vi)} value={recent.position} max={book.pages} />
        </a>
      )}
      {lab && (
        <a className="study-next" href={'#/labs/' + lab.id}>
          {vi ? 'Lab đang học' : 'Lab in progress'} · {labText(lab, locale).title} →
        </a>
      )}
      {[...reading, ...stages].map((r) => (
        <a className="study-row" href={r.href} key={r.title}>
          <span>{r.title}</span>
          <progress aria-label={r.title} value={r.done} max={r.total || 1} />
          <b>
            {r.done}/{r.total}
          </b>
        </a>
      ))}
      {exams.length > 0 && (
        <a href="#/history">
          {vi ? 'Điểm thi gần nhất' : 'Latest exam'} · {exams[0]!.scaledScore}/1000 →
        </a>
      )}
    </section>
  );
}
