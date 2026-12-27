import { useLearning } from '../../state/learning';
import { useStudy } from '../../state/study';
import { useUiPrefs } from '../../i18n/locale';
import { useMixedHistory } from './MixedExam';
import { bookTitle, edition, placeIn, type Chapter } from './chapters';
import { useShelf } from './library';
import { pathStages } from './pathStages';
import { labText } from '../../seo/labs';
import { findAnyLab, useCustomContent } from '../../state/customContent';
import data from './pathData.json';
import './textbooks.css';

export function StudyChart() {
  const locale = useUiPrefs((s) => s.locale);
  const vi = locale === 'vi';
  const books = useShelf();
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
  const book = books.find((b) => [true, false].some((l) => edition(b, l).file === recent?.resource));
  const place = book && placeIn(marks, book, vi);
  const read = (b: Chapter) => placeIn(marks, b, vi)?.completed;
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
      href: '#/textbooks/' + ((term.find((b) => !read(b)) ?? term[0])?.file ?? 'term-' + n),
      total: term.length,
      done: term.filter(read).length,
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
          {vi ? 'Chương đã đọc' : 'Chapters read'}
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
      {book && place && (
        <a className="study-next" href={'#/textbooks/' + book.file}>
          {vi ? 'Đọc tiếp' : 'Continue'} · {bookTitle(book, vi)} · {vi ? 'trang' : 'page'} {place.position}/{edition(book, vi).pages} →
          <progress aria-label={bookTitle(book, vi)} value={place.position} max={edition(book, vi).pages} />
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
