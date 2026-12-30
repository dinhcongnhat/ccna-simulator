import { useEffect, useState } from 'react';
import { LABS } from '@ccna-sim/engine';
import { academyDb } from '../../storage/academyDb';
import { pathLabs } from './pathLabs';
import { useLearning } from '../../state/learning';
import { useStudy } from '../../state/study';
import { useUiPrefs } from '../../i18n/locale';
import type { MixedHistory } from './MixedExam';
import { bookTitle, edition, placeIn, type Chapter } from './chapters';
import { useShelf } from './library';
import { pathStages } from './pathStages';
import { labText } from '../../seo/labs';
import { findAnyLab, useCustomContent } from '../../state/customContent';
import data from './pathData.json';
import { MetricRing } from '../../components/MetricRing';
import { Glyph } from '../../components/Glyph';
import { onlineResults, percent } from './studyMetrics';
import './study-chart.css';

export function StudyChart({ history }: {
  history: MixedHistory['history'];
}) {
  const locale = useUiPrefs((s) => s.locale);
  const vi = locale === 'vi';
  const books = useShelf();
  const { marks, offline, loading } = useLearning();
  const progress = useStudy((s) => s.progress);
  const hidden = useCustomContent((s) => s.hiddenBuiltinLabIds);
  const custom = useCustomContent(s => s.customLabs);
  const path = pathLabs[locale].filter(l => !hidden.includes(l.id));
  const finished = path.filter(l => progress[l.id]?.completedAt).length;
  const published = custom.filter(l => l.scope === 'admin' && l.published).map(l => l.definition);
  const completedLabs = [...path, ...published, ...LABS.filter(l => !hidden.includes(l.id))].filter(l => progress[l.id]?.completedAt).length;
  const [due, setDue] = useState(0);
  useEffect(() => {
    let ignore = false;
    void academyDb.spacedReviews.where('dueAt').belowOrEqual(Date.now()).count()
      .then(count => { if (!ignore) setDue(count); }).catch(() => {});
    return () => { ignore = true; };
  }, []);
  const exams = onlineResults(history);
  const recentExams = exams.slice(0, 8).reverse();
  const list = Object.values(marks);
  const latest = (kind: 'lab' | 'book') => list.reduce<typeof list[number] | undefined>((last, mark) => {
    if (mark.kind !== kind || (kind === 'lab' && (mark.completed || hidden.includes(mark.resource)))) return last;
    return !last || last.updatedAtUtc < mark.updatedAtUtc ? mark : last;
  }, undefined);
  const questions = list.filter((m) => m.kind === 'question');
  const lastLab = latest('lab');
  const lab = lastLab && findAnyLab(lastLab.resource);
  const recent = latest('book');
  const book = books.find((b) => [true, false].some((l) => edition(b, l).file === recent?.resource));
  const place = book && placeIn(marks, book, vi);
  const read = (b: Chapter) => placeIn(marks, b, vi)?.completed;
  const lessons = data.units.filter((u) => marks['lesson:' + u.url]?.completed).length;
  const stages = pathStages(locale, hidden).map(({ slug, title, labs }) => ({
    title,
    href: '#/courses/' + slug,
    total: slug === 'foundations' ? data.units.length : labs.length,
    done:
      slug === 'foundations'
        ? lessons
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
  const stats = [
    { href: '#/courses/foundations', label: vi ? 'Bài lý thuyết đã học' : 'Lessons completed', done: lessons, total: data.units.length },
    { href: '#/textbooks', label: vi ? 'Chương đã đọc' : 'Chapters read', done: books.filter(read).length, total: books.length },
    { href: '#/questions', label: vi ? 'Câu đúng / đã luyện' : 'Correct / practised', done: questions.filter((q) => q.completed).length, total: questions.length },
  ];
  const group = (title: string, rows: typeof reading) => (
    <section className="progress-group">
      <h3>{title}</h3>
      {rows.map((r) => (
        <a className="progress-row" href={r.href} key={r.href}>
          <span>{r.title}</span>
          <span className="progress-track" aria-hidden="true">
            <i style={{ width: r.total ? (100 * r.done / r.total) + '%' : 0 }} />
          </span>
          <b>{r.done}/{r.total}</b>
          <Glyph name="chevron" size={14} />
        </a>
      ))}
    </section>
  );
  return (
    <section className="study-chart" data-testid="study-chart">
      <h2>{vi ? 'Tiến độ học tập' : 'Learning progress'}</h2>
      {loading && <progress aria-label={vi ? 'Đang tải tiến độ' : 'Loading progress'} />}
      {offline && <p role="alert">{vi ? 'Chưa đồng bộ được với máy chủ.' : 'Unable to sync with the server.'}</p>}
      <div className="study-facts" data-testid="study-facts">
        <a href="#/courses" className="study-path">
          {vi ? 'Lab theo lộ trình' : 'Path labs'} <strong>{finished}/{path.length}</strong>
        </a>
        <a href="#/labs"><strong>{completedLabs}</strong> {vi ? 'lab đã xong' : 'labs completed'}</a>
        {due > 0 && <a href="#/questions"><strong>{due}</strong> {vi ? 'câu cần ôn hôm nay' : 'due for review'}</a>}
      </div>
      <div className="progress-summary">
        {stats.map(({ href, label, done, total }) => (
          <a href={href} key={href}>
            <MetricRing value={done} total={total}><strong>{percent(done, total)}</strong></MetricRing>
            <span>{label}<b>{done}<small> / {total}</small></b></span>
          </a>
        ))}
      </div>
      <div className="progress-detail">
        {group(vi ? 'Tiến độ từng chặng' : 'Progress by stage', stages)}
        <div className="progress-side">
          <section className="progress-group exam-trend">
            <div className="panel-head-row">
              <h3>{vi ? 'Điểm thi trực tuyến' : 'Online exam scores'}</h3>
              <a href="#/history">{vi ? 'Lịch sử' : 'History'} ({exams.length})</a>
            </div>
            {exams.length ? <>
              <ol aria-label={vi ? 'Tối đa 8 lần thi gần nhất, thang điểm 1000' : 'Up to 8 latest scores out of 1000'}>
                {recentExams.map((exam) => {
                  const date = new Date(exam.startedAtUtc);
                  return (
                    <li key={exam.id} title={date.toLocaleString(vi ? 'vi-VN' : 'en-GB')}>
                      <div><i style={{ height: Math.min(100, Math.max(0, exam.scaledScore / 10)) + '%' }}>
                        <b>{exam.scaledScore}</b>
                      </i></div>
                      <time dateTime={exam.startedAtUtc}>{date.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' })}</time>
                    </li>
                  );
                })}
              </ol>
              <a href="#/history">{vi ? 'Điểm thi gần nhất' : 'Latest exam'} · {exams[0]!.scaledScore}/1000</a>
            </> : <p>{vi ? 'Nộp bài thi trực tuyến để xem điểm qua từng lần thi.' : 'Submit an online exam to track your scores.'} <a href="#/exam">{vi ? 'Thi thử' : 'Take an exam'}</a></p>}
          </section>
          {group(vi ? 'Tiến độ đọc' : 'Reading progress', reading)}
        </div>
      </div>
      {book && place && !place.completed && (
        <a className="study-next" href={'#/textbooks/' + book.file}>
          <Glyph name="book" /> {vi ? 'Đọc tiếp' : 'Continue'} · {bookTitle(book, vi)} · {vi ? 'trang' : 'page'} {place.position}/{edition(book, vi).pages}
          <progress aria-label={bookTitle(book, vi)} value={place.position} max={edition(book, vi).pages} />
        </a>
      )}
      {lab && (
        <a className="study-next" href={'#/labs/' + lab.id}>
          <Glyph name="ip" /> {vi ? 'Lab đang học' : 'Lab in progress'} · {labText(lab, locale).title}
        </a>
      )}
    </section>
  );
}
